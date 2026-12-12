import { db } from "../db";
import { eq, and, or, gt, isNull, asc, desc, inArray, sql } from "drizzle-orm";
import {
  LessonNote,
  LessonNoteVersion,
  LessonNoteShare,
  LessonNoteImage,
  LessonNotePromptPreset,
  SchemeOfWorkEntry,
  CompetencyPerformanceCriteria,
  SchemeEntryCriteria,
  Subject,
  ClassGroup,
  TeacherSubjectAssignment,
  StudentSubjectEnrollment,
  StudentClassGroup,
  UserProfile,
  Course,
  CourseSection,
  CourseItem,
} from "../db/schema";
import { asyncHandler } from "../middleware/asyncHandler";
import { successResponse } from "../utils/response";
import {
  NotFoundError,
  ValidationError,
  AuthorizationError,
  ConflictError,
} from "../errors/CustomError";
import { recordActivity } from "../utils/activityLogger";
import { sanitizeNoteHtml } from "../utils/sanitizeNoteHtml";
import storageService from "../utils/fileServer";
import logger from "../utils/logger";
import { renderLessonNotePdf } from "../services/pdfExport";
import {
  extractLessonNotePdf,
  looksLikePdf,
  sanitizeShortText,
} from "../utils/lessonNotePdf";
import {
  parseCriteriaIds,
  loadCurriculumSelection,
  setNoteCriteria,
  loadNoteCurriculumContext,
} from "../services/lessonNoteCurriculum";
import { LessonNoteCriteria } from "../db/schema";
import { getCurrentAcademicYearId } from "../utils/academicYear";
import { resolveNotePlacements } from "../services/elearning/notePlacement";
import { computeNoteReach } from "../services/elearning/noteReach";

// ======================
// STATUS MANAGEMENT
// ======================
// Every note is created DRAFT (both manual "Start blank" and AI generation) — publishing
// is always a separate, explicit teacher action. The one rule enforced here: a note can't
// move into PUBLISHED with no real content, since PUBLISHED is what makes a note shareable
// and visible to students — an empty published note would just be a blank page for them.
export const NEW_NOTE_STATUS = "DRAFT" as const;

export const hasVisibleContent = (html: string | null | undefined): boolean =>
  !!html && html.replace(/<[^>]*>/g, "").trim().length > 0;

// A PDF-backed note is publishable as soon as its file is stored, even when text
// extraction found nothing (a scanned PDF) — students read the PDF itself, and the
// extracted text only feeds the AI tutor / excerpts, which degrade gracefully.
export const isPublishable = (note: {
  source: string | null;
  file_path?: string | null;
  content_html?: string | null;
}): boolean =>
  isPdfNote(note) ? !!note.file_path : hasVisibleContent(note.content_html);

// A stored file is the authoritative signal that a note is PDF-backed. `source` is
// checked too, but a note whose PDF is in storage must never fall back to the rich
// editor (which would show the extracted text as if it were editable content).
export const isPdfNote = (note: {
  source: string | null;
  file_path?: string | null;
}) => note.source === "PDF_UPLOAD" || !!note.file_path;

const safePdfFilename = (title: string) =>
  `${
    title
      .replace(/[^a-z0-9]+/gi, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 80) || "lesson-note"
  }.pdf`;

// ======================
// ACCESS HELPERS
// ======================

async function assertTeacherOwnsSubject(userId: number, subjectId: number) {
  const [assignment] = await db
    .select({ subject_id: TeacherSubjectAssignment.subject_id })
    .from(TeacherSubjectAssignment)
    .where(
      and(
        eq(TeacherSubjectAssignment.user_id, userId),
        eq(TeacherSubjectAssignment.subject_id, subjectId),
      ),
    )
    .limit(1);
  if (!assignment) {
    throw new AuthorizationError("You are not assigned to teach this subject");
  }
}

// Lesson notes are a teacher's own authoring workspace — deliberately owner-only,
// not "anyone who can manage this subject's curriculum" (MANAGE_CURRICULUM is held
// broadly, by every TEACHER in this platform's role data, so using it as an
// ownership override here would let any teacher edit/delete/share another
// teacher's private notes).
async function loadOwnedNote(noteId: number, userId: number) {
  const [note] = await db
    .select()
    .from(LessonNote)
    .where(eq(LessonNote.note_id, noteId))
    .limit(1);
  if (!note) throw new NotFoundError("Lesson note not found");
  if (note.user_id !== userId) {
    throw new AuthorizationError("You do not have access to this lesson note");
  }
  return note;
}

// ======================
// CRUD
// ======================

/**
 * Where each of these notes sits in e-learning, if anywhere. A note reaches students through a
 * CourseItem of type LESSON_NOTE (ref_id = note_id) inside a section of the subject's Course —
 * being PUBLISHED and shared is not the same thing as being on the course, and the notes list
 * had no way to tell the two apart. Returned per note so the UI can say "Week 3 of Web3
 * Applications" rather than just "linked".
 */
type NotePlacement = {
  item_id: number;
  is_published: boolean;
  section_id: number;
  section_status: "HIDDEN" | "SCHEDULED" | "PUBLISHED";
  section_unlock_at: Date | null;
  section_title: string;
  course_id: number;
  course_title: string;
  course_status: "DRAFT" | "PUBLISHED" | "ARCHIVED";
};

async function loadNotePlacements(
  noteIds: number[],
): Promise<Map<number, NotePlacement>> {
  const out = new Map<number, NotePlacement>();
  if (noteIds.length === 0) return out;
  const rows = await db
    .select({
      note_id: CourseItem.ref_id,
      item_id: CourseItem.item_id,
      is_published: CourseItem.is_published,
      section_id: CourseSection.section_id,
      section_title: CourseSection.title,
      section_status: CourseSection.status,
      section_unlock_at: CourseSection.unlock_at,
      course_id: Course.course_id,
      course_title: Course.title,
      course_status: Course.status,
    })
    .from(CourseItem)
    .innerJoin(
      CourseSection,
      eq(CourseSection.section_id, CourseItem.section_id),
    )
    .innerJoin(Course, eq(Course.course_id, CourseSection.course_id))
    .where(
      and(
        eq(CourseItem.item_type, "LESSON_NOTE"),
        inArray(CourseItem.ref_id, noteIds),
      ),
    )
    .orderBy(asc(CourseSection.position), asc(CourseItem.position));
  for (const r of rows) {
    if (r.note_id == null || out.has(r.note_id)) continue; // first placement wins
    out.set(r.note_id, {
      item_id: r.item_id,
      is_published: !!r.is_published,
      section_id: r.section_id,
      section_title: r.section_title,
      section_status: r.section_status as NotePlacement["section_status"],
      section_unlock_at: r.section_unlock_at ?? null,
      course_id: r.course_id,
      course_title: r.course_title,
      course_status: r.course_status as NotePlacement["course_status"],
    });
  }
  return out;
}

/** The course a note could be placed into, keyed "subjectId:classGroupId". */
async function loadCourseTargets(
  pairs: { subject_id: number; class_group_id: number | null }[],
): Promise<Map<string, { course_id: number; title: string; status: string }>> {
  const out = new Map<
    string,
    { course_id: number; title: string; status: string }
  >();
  const subjectIds = [...new Set(pairs.map((p) => p.subject_id))];
  if (subjectIds.length === 0) return out;
  const rows = await db
    .select({
      course_id: Course.course_id,
      subject_id: Course.subject_id,
      class_group_id: Course.class_group_id,
      title: Course.title,
      status: Course.status,
    })
    .from(Course)
    .where(inArray(Course.subject_id, subjectIds));
  for (const r of rows) {
    out.set(`${r.subject_id}:${r.class_group_id}`, {
      course_id: r.course_id,
      title: r.title,
      status: r.status,
    });
  }
  return out;
}

/**
 * One row per subject the teacher can write notes for, so the list page asks "which subject?"
 * before rendering anything.
 *
 * Driven by the teacher's subject assignments, not by the notes that happen to exist: a
 * subject you teach but haven't written for yet still needs a way in, and that is exactly the
 * subject a teacher is looking for. Subjects with notes but no current assignment (last year's
 * teaching, a handover) are appended and flagged, so nothing a teacher wrote can disappear
 * from this page.
 */
export const listMyLessonNoteSubjects = asyncHandler(
  async (req: any, res: any) => {
    const { academic_term_id, academic_year_id } = req.query;
    const userId = req.user.userId;

    const noteConditions = [eq(LessonNote.user_id, userId)];
    if (academic_term_id) {
      noteConditions.push(
        eq(LessonNote.academic_term_id, parseInt(academic_term_id, 10)),
      );
    }

    const yearId = academic_year_id
      ? parseInt(academic_year_id, 10)
      : await getCurrentAcademicYearId();

    const assignmentWhere = yearId
      ? and(
          eq(TeacherSubjectAssignment.user_id, userId),
          eq(TeacherSubjectAssignment.academic_year_id, yearId),
        )
      : eq(TeacherSubjectAssignment.user_id, userId);

    const assignments = await db
      .select({
        subject_id: TeacherSubjectAssignment.subject_id,
        subject_name: Subject.name,
        subject_code: Subject.code,
        class_group_name: ClassGroup.name,
      })
      .from(TeacherSubjectAssignment)
      .innerJoin(
        Subject,
        eq(Subject.subject_id, TeacherSubjectAssignment.subject_id),
      )
      .innerJoin(
        ClassGroup,
        eq(ClassGroup.class_group_id, TeacherSubjectAssignment.class_group_id),
      )
      .where(assignmentWhere)
      .orderBy(asc(Subject.name), asc(ClassGroup.name));

    const noteRows = await db
      .select({
        subject_id: LessonNote.subject_id,
        subject_name: Subject.name,
        subject_code: Subject.code,
        note_count: sql<number>`COUNT(*)`,
        published_count: sql<number>`SUM(${LessonNote.status} = 'PUBLISHED')`,
        draft_count: sql<number>`SUM(${LessonNote.status} = 'DRAFT')`,
        last_updated: sql<string>`MAX(${LessonNote.updated_at})`,
        class_group_names: sql<
          string | null
        >`GROUP_CONCAT(DISTINCT ${ClassGroup.name} ORDER BY ${ClassGroup.name} SEPARATOR ', ')`,
      })
      .from(LessonNote)
      .innerJoin(Subject, eq(LessonNote.subject_id, Subject.subject_id))
      .leftJoin(
        ClassGroup,
        eq(LessonNote.class_group_id, ClassGroup.class_group_id),
      )
      .where(and(...noteConditions))
      .groupBy(LessonNote.subject_id, Subject.name, Subject.code)
      .orderBy(asc(Subject.name));
    const bySubject = new Map(noteRows.map((r) => [r.subject_id, r]));

    // How many of each subject's notes actually reach students through e-learning — the number
    // the teacher needs before picking a subject to work on.
    const ids = await db
      .select({
        subject_id: LessonNote.subject_id,
        note_id: LessonNote.note_id,
        status: LessonNote.status,
      })
      .from(LessonNote)
      .where(and(...noteConditions));
    const placements = await loadNotePlacements(ids.map((n) => n.note_id));
    const onCourse = new Map<number, number>();
    // Placed is not the same as readable: count the notes students can open today.
    const live = new Map<number, number>();
    for (const n of ids) {
      const placement = placements.get(n.note_id);
      if (placement) {
        onCourse.set(n.subject_id, (onCourse.get(n.subject_id) || 0) + 1);
        if (computeNoteReach({ note_status: n.status, placement }).state === "LIVE") {
          live.set(n.subject_id, (live.get(n.subject_id) || 0) + 1);
        }
      }
    }

    // Assigned subjects first (each once, with every class group it is taught to), then any
    // subject that only exists through older notes.
    const assignedGroups = new Map<
      number,
      { name: string; code: string | null; groups: string[] }
    >();
    for (const a of assignments) {
      const entry = assignedGroups.get(a.subject_id) || {
        name: a.subject_name,
        code: a.subject_code,
        groups: [],
      };
      if (a.class_group_name && !entry.groups.includes(a.class_group_name)) {
        entry.groups.push(a.class_group_name);
      }
      assignedGroups.set(a.subject_id, entry);
    }

    // E-learning weeks per subject (LESSON_STUDIO plan §5.2): the teacher's most recent
    // course for the subject (this term when one is selected) — how many scheme weeks it has
    // and how many are live with at least one published item. Drives "Fill all weeks with AI".
    const subjectIdsForWeeks = [
      ...new Set([...assignments.map((a) => a.subject_id), ...noteRows.map((r) => r.subject_id)]),
    ];
    const weeksBySubject = new Map<number, { course_id: number; weeks_total: number; weeks_live: number }>();
    if (subjectIdsForWeeks.length) {
      const courseRows = await db
        .select({
          course_id: Course.course_id,
          subject_id: Course.subject_id,
          weeks_total: sql<number>`COUNT(${CourseSection.section_id})`,
          weeks_live: sql<number>`SUM(CASE WHEN ${CourseSection.status} <> 'HIDDEN' AND EXISTS (
            SELECT 1 FROM CourseItem ci WHERE ci.section_id = ${CourseSection.section_id} AND ci.is_published = 1 AND ci.item_type <> 'HEADER'
          ) THEN 1 ELSE 0 END)`,
        })
        .from(Course)
        .leftJoin(CourseSection, eq(CourseSection.course_id, Course.course_id))
        .where(
          and(
            eq(Course.owner_user_id, userId),
            inArray(Course.subject_id, subjectIdsForWeeks),
            academic_term_id ? eq(Course.academic_term_id, parseInt(academic_term_id, 10)) : undefined,
          ),
        )
        .groupBy(Course.course_id, Course.subject_id)
        .orderBy(desc(Course.course_id));
      for (const c of courseRows) {
        if (!weeksBySubject.has(c.subject_id)) {
          weeksBySubject.set(c.subject_id, { course_id: c.course_id, weeks_total: Number(c.weeks_total || 0), weeks_live: Number(c.weeks_live || 0) });
        }
      }
    }

    const shape = (
      subjectId: number,
      name: string,
      code: string | null,
      classGroups: string | null,
      isAssigned: boolean,
    ) => {
      const n = bySubject.get(subjectId);
      return {
        subject_id: subjectId,
        subject_name: name,
        subject_code: code,
        is_assigned: isAssigned,
        note_count: Number(n?.note_count || 0),
        published_count: Number(n?.published_count || 0),
        draft_count: Number(n?.draft_count || 0),
        on_course_count: onCourse.get(subjectId) || 0,
        live_count: live.get(subjectId) || 0,
        course_id: weeksBySubject.get(subjectId)?.course_id ?? null,
        weeks_total: weeksBySubject.get(subjectId)?.weeks_total ?? 0,
        weeks_live: weeksBySubject.get(subjectId)?.weeks_live ?? 0,
        last_updated: n?.last_updated || null,
        class_group_names: classGroups,
      };
    };

    const assigned = [...assignedGroups.entries()]
      .map(([subjectId, v]) =>
        shape(
          subjectId,
          v.name,
          v.code,
          v.groups.join(", ") ||
            bySubject.get(subjectId)?.class_group_names ||
            null,
          true,
        ),
      )
      .sort((a, b) => a.subject_name.localeCompare(b.subject_name));

    const unassigned = noteRows
      .filter((r) => !assignedGroups.has(r.subject_id))
      .map((r) =>
        shape(
          r.subject_id,
          r.subject_name,
          r.subject_code,
          r.class_group_names,
          false,
        ),
      );

    successResponse(res, "Lesson note subjects", [...assigned, ...unassigned]);
  },
);

export const listMyLessonNotes = asyncHandler(async (req: any, res: any) => {
  const { subject_id, class_group_id, academic_term_id, status } = req.query;

  const conditions = [eq(LessonNote.user_id, req.user.userId)];
  if (subject_id)
    conditions.push(eq(LessonNote.subject_id, parseInt(subject_id, 10)));
  if (class_group_id)
    conditions.push(
      eq(LessonNote.class_group_id, parseInt(class_group_id, 10)),
    );
  if (academic_term_id)
    conditions.push(
      eq(LessonNote.academic_term_id, parseInt(academic_term_id, 10)),
    );
  if (status) conditions.push(eq(LessonNote.status, status));

  const notes = await db
    .select({
      note_id: LessonNote.note_id,
      subject_id: LessonNote.subject_id,
      subject_name: Subject.name,
      class_group_id: LessonNote.class_group_id,
      class_group_name: ClassGroup.name,
      scheme_entry_id: LessonNote.scheme_entry_id,
      title: LessonNote.title,
      status: LessonNote.status,
      source: LessonNote.source,
      file_name: LessonNote.file_name,
      page_count: LessonNote.page_count,
      created_at: LessonNote.created_at,
      updated_at: LessonNote.updated_at,
      // Which performance criteria this note covers, so the "new note" picker can show
      // which parts of the curriculum already have notes.
      criteria_ids: sql<string | null>`(
        SELECT GROUP_CONCAT(${LessonNoteCriteria.criteria_id})
        FROM ${LessonNoteCriteria}
        WHERE ${LessonNoteCriteria.note_id} = ${LessonNote.note_id}
      )`,
      // Publishing a note does NOT make it visible to students -- it only makes it
      // shareable. Without this count the list gives a teacher no way to tell a note
      // students can actually read from one that is published but never shared, which
      // is exactly how notes ended up sitting published-but-invisible.
      share_count: sql<number>`(
        SELECT COUNT(*) FROM ${LessonNoteShare}
        WHERE ${LessonNoteShare.note_id} = ${LessonNote.note_id}
          AND (${LessonNoteShare.expires_at} IS NULL OR ${LessonNoteShare.expires_at} > NOW())
      )`,
    })
    .from(LessonNote)
    .innerJoin(Subject, eq(LessonNote.subject_id, Subject.subject_id))
    .leftJoin(
      ClassGroup,
      eq(LessonNote.class_group_id, ClassGroup.class_group_id),
    )
    .leftJoin(
      SchemeOfWorkEntry,
      eq(LessonNote.scheme_entry_id, SchemeOfWorkEntry.entry_id),
    )
    .where(and(...conditions))
    // Curriculum order: group by subject, then walk the Scheme of Work week-by-week
    // (start_date) rather than by whenever the note was last edited — a note with no
    // scheme entry (e.g. generated straight from the Curriculum, or a blank note)
    // sorts after every dated week, then alphabetically as a final tiebreaker.
    .orderBy(
      asc(Subject.name),
      sql`${SchemeOfWorkEntry.start_date} IS NULL`,
      asc(SchemeOfWorkEntry.start_date),
      asc(LessonNote.title),
    );

  const placements = await loadNotePlacements(notes.map((n) => n.note_id));
  const courseTargets = await loadCourseTargets(
    notes.map((n) => ({
      subject_id: n.subject_id,
      class_group_id: n.class_group_id,
    })),
  );

  successResponse(
    res,
    "Lesson notes",
    notes.map((n) => ({
      ...n,
      criteria_ids: n.criteria_ids
        ? String(n.criteria_ids)
            .split(",")
            .map((id) => parseInt(id, 10))
        : [],
      elearning: placements.get(n.note_id) || null,
      // Present even when the note isn't placed, so the UI can offer "Add to e-learning"
      // instead of a dead end when a course does exist for this subject + class group.
      course_target: placements.get(n.note_id)
        ? null
        : courseTargets.get(`${n.subject_id}:${n.class_group_id}`) || null,
      // Whether students can actually open it on the course, and what's in the way if not.
      reach: computeNoteReach({
        note_status: n.status,
        placement: placements.get(n.note_id) || null,
        has_course: !!courseTargets.get(`${n.subject_id}:${n.class_group_id}`),
      }),
    })),
  );
});

export const createLessonNote = asyncHandler(async (req: any, res: any) => {
  const {
    subject_id,
    class_group_id,
    scheme_entry_id,
    academic_term_id,
    title,
  } = req.body;
  if (!subject_id || !title) {
    throw new ValidationError("subject_id and title are required");
  }

  await assertTeacherOwnsSubject(req.user.userId, parseInt(subject_id, 10));
  const selection = await loadCurriculumSelection(
    parseInt(subject_id, 10),
    parseCriteriaIds(req.body.criteria_ids),
  );

  const [result] = await db.insert(LessonNote).values({
    user_id: req.user.userId,
    subject_id: parseInt(subject_id, 10),
    class_group_id: class_group_id ? parseInt(class_group_id, 10) : null,
    scheme_entry_id: scheme_entry_id ? parseInt(scheme_entry_id, 10) : null,
    academic_term_id: academic_term_id ? parseInt(academic_term_id, 10) : null,
    title,
    status: NEW_NOTE_STATUS,
    source: "MANUAL",
  });

  const noteId = (result as any).insertId as number;
  await setNoteCriteria(noteId, selection.criteriaIds);

  await recordActivity(
    req.user.userId,
    "LESSON_NOTE_CREATE",
    `Created lesson note "${title}"`,
    "LessonNote",
    noteId,
  );

  successResponse(res, "Lesson note created", { note_id: noteId }, 201);
});

// ======================
// PDF-BACKED NOTES — the third way to create a note: upload a PDF prepared elsewhere.
// The PDF is the note (read-only in the editor; students read the file itself), but it
// goes through the exact same DRAFT -> PUBLISHED -> share lifecycle. Text is extracted on
// upload into content_html so the student AI tutor and the library excerpt keep working
// without any special-casing downstream — it is never shown as the note itself.
// ======================

const pdfStoragePath = (noteId: number) =>
  `/lesson-notes/${noteId}/source-${Date.now()}.pdf`;

async function readUploadedPdf(file: Express.Multer.File | undefined) {
  if (!file) throw new ValidationError("A PDF file is required");
  if (!looksLikePdf(file.buffer)) {
    throw new ValidationError(
      "That file doesn't look like a PDF. Only PDF files can be uploaded as a lesson note.",
    );
  }
  try {
    const extracted = await extractLessonNotePdf(file.buffer);
    if (extracted.pageCount < 1) throw new Error("no pages");
    return extracted;
  } catch (err) {
    logger.warn(`Lesson note PDF could not be parsed: ${err}`);
    throw new ValidationError(
      "This PDF couldn't be read. It may be corrupted or password-protected.",
    );
  }
}

export const createLessonNoteFromPdf = asyncHandler(
  async (req: any, res: any) => {
    const { subject_id, class_group_id, scheme_entry_id, academic_term_id } =
      req.body;
    const title = sanitizeShortText(
      (req.body.title || "").trim() ||
        (req.file?.originalname || "").replace(/\.pdf$/i, ""),
      255,
    );
    if (!subject_id || !title) {
      throw new ValidationError("subject_id and title are required");
    }

    await assertTeacherOwnsSubject(req.user.userId, parseInt(subject_id, 10));
    const selection = await loadCurriculumSelection(
      parseInt(subject_id, 10),
      parseCriteriaIds(req.body.criteria_ids),
    );
    const extracted = await readUploadedPdf(req.file);

    const [result] = await db.insert(LessonNote).values({
      user_id: req.user.userId,
      subject_id: parseInt(subject_id, 10),
      class_group_id: class_group_id ? parseInt(class_group_id, 10) : null,
      scheme_entry_id: scheme_entry_id ? parseInt(scheme_entry_id, 10) : null,
      academic_term_id: academic_term_id
        ? parseInt(academic_term_id, 10)
        : null,
      title,
      content_html: extracted.contentHtml,
      content_json: null,
      status: NEW_NOTE_STATUS,
      source: "PDF_UPLOAD",
      file_name:
        sanitizeShortText(req.file.originalname, 255) || "lesson-note.pdf",
      file_size: req.file.size,
      page_count: extracted.pageCount,
    });
    const noteId = (result as any).insertId as number;

    // The row is inserted first so the storage path can be keyed by note id (same layout
    // as embedded images). If the upload itself fails we roll the row back rather than
    // leave a PDF note that has no PDF.
    const remotePath = pdfStoragePath(noteId);
    try {
      await storageService.uploadFile(req.file.buffer, remotePath);
    } catch (err) {
      await db.delete(LessonNote).where(eq(LessonNote.note_id, noteId));
      logger.error(`Lesson note PDF upload failed for note ${noteId}: ${err}`);
      throw new ValidationError(
        "The PDF could not be stored right now. Please try again.",
      );
    }
    await db
      .update(LessonNote)
      .set({ file_path: remotePath })
      .where(eq(LessonNote.note_id, noteId));
    await setNoteCriteria(noteId, selection.criteriaIds);

    await recordActivity(
      req.user.userId,
      "LESSON_NOTE_CREATE",
      `Uploaded lesson note "${title}" (PDF, ${extracted.pageCount} page${extracted.pageCount === 1 ? "" : "s"})`,
      "LessonNote",
      noteId,
    );

    successResponse(
      res,
      "Lesson note created from PDF",
      {
        note_id: noteId,
        page_count: extracted.pageCount,
        is_textless: extracted.isTextless,
      },
      201,
    );
  },
);

// Swap the PDF behind an existing PDF note (a corrected version, say) without losing its
// status, shares or place in the notes list.
export const replaceLessonNotePdf = asyncHandler(async (req: any, res: any) => {
  const noteId = parseInt(req.params.id, 10);
  const note = await loadOwnedNote(noteId, req.user.userId);
  if (!isPdfNote(note)) {
    throw new ValidationError(
      "Only a note that was created from a PDF can have its PDF replaced",
    );
  }
  const extracted = await readUploadedPdf(req.file);

  const remotePath = pdfStoragePath(noteId);
  await storageService.uploadFile(req.file.buffer, remotePath);

  await db
    .update(LessonNote)
    .set({
      file_path: remotePath,
      file_name:
        sanitizeShortText(req.file.originalname, 255) || "lesson-note.pdf",
      file_size: req.file.size,
      page_count: extracted.pageCount,
      content_html: extracted.contentHtml,
      updated_at: new Date(),
    })
    .where(eq(LessonNote.note_id, noteId));

  if (note.file_path) {
    storageService
      .deleteFile(note.file_path)
      .catch((err) =>
        logger.warn(`Could not delete replaced PDF ${note.file_path}: ${err}`),
      );
  }

  await recordActivity(
    req.user.userId,
    "LESSON_NOTE_UPDATE",
    `Replaced the PDF of lesson note "${note.title}"`,
    "LessonNote",
    noteId,
  );

  successResponse(res, "PDF replaced", {
    page_count: extracted.pageCount,
    is_textless: extracted.isTextless,
  });
});

// Serves the stored PDF to its owner, or to a student the note reaches (published +
// natural audience / share — the same gate as reading the note). Registered ahead of
// the teacher-only gate in the router for that reason. Inline, not attachment: the
// frontend viewers fetch it as a blob and render pages themselves.
export const streamLessonNotePdf = asyncHandler(async (req: any, res: any) => {
  const noteId = parseInt(req.params.id, 10);
  const [note] = await db
    .select({
      user_id: LessonNote.user_id,
      title: LessonNote.title,
      status: LessonNote.status,
      source: LessonNote.source,
      file_path: LessonNote.file_path,
    })
    .from(LessonNote)
    .where(eq(LessonNote.note_id, noteId))
    .limit(1);
  if (!note || !note.file_path) throw new NotFoundError("PDF not found");

  const isOwner = note.user_id === req.user.userId;
  if (!isOwner) {
    const allowed =
      note.status === "PUBLISHED" &&
      (await hasSharedAccessToNote(noteId, req.user.userId));
    if (!allowed)
      throw new AuthorizationError(
        "This lesson note has not been shared with you",
      );
  }

  // Streamed with Range support so pdf.js can load a long PDF page by page.
  await storageService.streamTo(res, note.file_path, {
    range: req.headers.range,
    contentType: "application/pdf",
    filename: safePdfFilename(note.title),
    disposition: "inline",
    cacheSeconds: 3600,
  });
});

export const getLessonNote = asyncHandler(async (req: any, res: any) => {
  const noteId = parseInt(req.params.id, 10);
  const note = await loadOwnedNote(noteId, req.user.userId);

  let schemeContext: any = null;
  if (note.scheme_entry_id) {
    const [entry] = await db
      .select()
      .from(SchemeOfWorkEntry)
      .where(eq(SchemeOfWorkEntry.entry_id, note.scheme_entry_id))
      .limit(1);
    if (entry) {
      const criteria = await db
        .select({
          criteria_id: CompetencyPerformanceCriteria.criteria_id,
          criteria_number: CompetencyPerformanceCriteria.criteria_number,
          description: CompetencyPerformanceCriteria.description,
        })
        .from(SchemeEntryCriteria)
        .innerJoin(
          CompetencyPerformanceCriteria,
          eq(
            SchemeEntryCriteria.criteria_id,
            CompetencyPerformanceCriteria.criteria_id,
          ),
        )
        .where(eq(SchemeEntryCriteria.entry_id, note.scheme_entry_id));
      schemeContext = { entry, criteria };
    }
  }

  // The editor uses this to tell "published" apart from "students can actually read it" --
  // publishing alone shares nothing.
  const activeShares = await db
    .select({ share_id: LessonNoteShare.share_id })
    .from(LessonNoteShare)
    .where(
      and(
        eq(LessonNoteShare.note_id, noteId),
        or(
          isNull(LessonNoteShare.expires_at),
          gt(LessonNoteShare.expires_at, new Date()),
        ),
      ),
    );

  const curriculumContext = await loadNoteCurriculumContext(
    noteId,
    note.subject_id,
  );

  // Names + placement for the "Edit details" form: it must show the note's own subject and
  // class even when the teacher no longer teaches them, and explain why they're locked while
  // the note is on a course.
  const [[subject], [classGroup], placements] = await Promise.all([
    db
      .select({ name: Subject.name })
      .from(Subject)
      .where(eq(Subject.subject_id, note.subject_id))
      .limit(1),
    note.class_group_id
      ? db
          .select({ name: ClassGroup.name })
          .from(ClassGroup)
          .where(eq(ClassGroup.class_group_id, note.class_group_id))
          .limit(1)
      : Promise.resolve([] as { name: string }[]),
    loadNotePlacements([noteId]),
  ]);

  successResponse(res, "Lesson note", {
    ...note,
    subject_name: subject?.name ?? null,
    class_group_name: classGroup?.name ?? null,
    elearning: placements.get(noteId) ?? null,
    scheme_context: schemeContext,
    curriculum_context: curriculumContext
      ? {
          outcomes: curriculumContext.outcomes,
          criteria_ids: curriculumContext.criteriaIds,
        }
      : null,
    share_count: activeShares.length,
  });
});

export const exportLessonNotePdf = asyncHandler(async (req: any, res: any) => {
  const noteId = parseInt(req.params.id, 10);
  const note = await loadOwnedNote(noteId, req.user.userId);

  // A PDF note *is* a PDF already — hand back the teacher's original, byte for byte,
  // rather than re-rendering the extracted text into a worse-looking copy.
  if (isPdfNote(note) && note.file_path) {
    await storageService.streamTo(res, note.file_path, {
      contentType: "application/pdf",
      filename: safePdfFilename(note.title),
      disposition: "attachment",
    });
    return;
  }

  if (!hasVisibleContent(note.content_html)) {
    throw new ValidationError("Add some content before exporting this note.");
  }

  const [subject] = await db
    .select({ name: Subject.name })
    .from(Subject)
    .where(eq(Subject.subject_id, note.subject_id))
    .limit(1);

  let classGroupName: string | null = null;
  if (note.class_group_id) {
    const [group] = await db
      .select({ name: ClassGroup.name })
      .from(ClassGroup)
      .where(eq(ClassGroup.class_group_id, note.class_group_id))
      .limit(1);
    classGroupName = group?.name ?? null;
  }

  let weekLabel: string | null = null;
  if (note.scheme_entry_id) {
    const [entry] = await db
      .select({
        week_number: SchemeOfWorkEntry.week_number,
        topic: SchemeOfWorkEntry.topic,
      })
      .from(SchemeOfWorkEntry)
      .where(eq(SchemeOfWorkEntry.entry_id, note.scheme_entry_id))
      .limit(1);
    if (entry) weekLabel = `${entry.week_number}: ${entry.topic}`;
  }

  const [profile] = await db
    .select({
      first_name: UserProfile.first_name,
      last_name: UserProfile.last_name,
    })
    .from(UserProfile)
    .where(eq(UserProfile.user_id, req.user.userId))
    .limit(1);
  const teacherName = profile
    ? `${profile.first_name || ""} ${profile.last_name || ""}`.trim()
    : "";

  const pdf = await renderLessonNotePdf({
    title: note.title,
    subjectName: subject?.name || "",
    classGroupName,
    weekLabel,
    teacherName: teacherName || "Teacher",
    contentHtml: note.content_html || "",
  });

  res.setHeader("Content-Type", "application/pdf");
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="${safePdfFilename(note.title)}"`,
  );
  res.send(pdf);
});

export const updateLessonNote = asyncHandler(async (req: any, res: any) => {
  const noteId = parseInt(req.params.id, 10);
  const note = await loadOwnedNote(noteId, req.user.userId);

  const {
    title,
    content_json,
    content_html,
    status,
    snapshot_prompt,
    criteria_ids,
    subject_id,
    class_group_id,
  } = req.body;

  // ---- Everything is validated before anything is written, so a rejected edit
  // changes nothing (coverage used to be saved before the PDF read-only check).

  if (title !== undefined && (typeof title !== "string" || !title.trim())) {
    throw new ValidationError("The note needs a title");
  }

  // Moving a note to another subject / class: the same rules as creating one there.
  const nextSubjectId =
    subject_id !== undefined && subject_id !== null && subject_id !== ""
      ? parseInt(subject_id, 10)
      : note.subject_id;
  if (!Number.isInteger(nextSubjectId) || nextSubjectId <= 0) {
    throw new ValidationError("subject_id must be a valid subject");
  }
  const nextClassGroupId =
    class_group_id === undefined
      ? note.class_group_id
      : class_group_id === null || class_group_id === ""
        ? null
        : parseInt(class_group_id, 10);
  if (nextClassGroupId !== null && (!Number.isInteger(nextClassGroupId) || nextClassGroupId <= 0)) {
    throw new ValidationError("class_group_id must be a valid class");
  }
  const subjectChanged = nextSubjectId !== note.subject_id;
  const classChanged = nextClassGroupId !== note.class_group_id;

  if (subjectChanged) {
    await assertTeacherOwnsSubject(req.user.userId, nextSubjectId);
  }
  if (classChanged && nextClassGroupId !== null) {
    const [group] = await db
      .select({ class_group_id: ClassGroup.class_group_id })
      .from(ClassGroup)
      .where(eq(ClassGroup.class_group_id, nextClassGroupId))
      .limit(1);
    if (!group) throw new ValidationError("Class not found");
  }
  if (subjectChanged || classChanged) {
    // A course is one subject + one class. A note placed on one can't silently move out
    // from under it — the course item would then point at another class's material.
    const placement = (await loadNotePlacements([noteId])).get(noteId);
    if (placement) {
      throw new ConflictError(
        `This note is on the "${placement.course_title}" e-learning course (${placement.section_title}). Remove it from that course before moving it to another ${subjectChanged ? "subject" : "class"}.`,
      );
    }
  }

  // Coverage can be re-pointed at any time, for every kind of note (typed, AI, PDF). It is
  // always checked against the subject the note will belong to after this edit; moving to
  // another subject without new coverage clears it (the old criteria aren't that subject's).
  const coverage =
    criteria_ids !== undefined
      ? await loadCurriculumSelection(nextSubjectId, parseCriteriaIds(criteria_ids))
      : subjectChanged
        ? { criteriaIds: [] as number[] }
        : null;

  // The PDF is the note: its body can only change by replacing the file (POST /:id/pdf).
  // Title and status stay editable so publishing/renaming work exactly like any note.
  if (
    isPdfNote(note) &&
    (content_json !== undefined ||
      content_html !== undefined ||
      snapshot_prompt !== undefined)
  ) {
    throw new ValidationError(
      "This note was created from a PDF and is read-only — replace the PDF to change its content.",
    );
  }

  const sanitizedHtml =
    content_html !== undefined ? sanitizeNoteHtml(content_html) : undefined;
  if (status !== undefined) {
    if (!["DRAFT", "PUBLISHED"].includes(status)) {
      throw new ValidationError("status must be DRAFT or PUBLISHED");
    }
    if (status === "PUBLISHED") {
      // Use the html this same request is setting, if any, else what's already saved —
      // covers "type then immediately hit Publish" in one call as well as publishing a
      // note that already has content from an earlier save.
      const effectiveHtml =
        sanitizedHtml !== undefined ? sanitizedHtml : note.content_html;
      if (!isPublishable({ ...note, content_html: effectiveHtml })) {
        throw new ValidationError(
          "Add some content before publishing this note.",
        );
      }
    }
  }

  // ---- Writes.

  if (snapshot_prompt && note.content_json) {
    await db.insert(LessonNoteVersion).values({
      note_id: noteId,
      content_json: note.content_json,
      created_by: "AI",
      prompt_text: snapshot_prompt,
    });
  }

  const updates: Record<string, any> = { updated_at: new Date() };
  if (title !== undefined) updates.title = title.trim();
  if (subjectChanged) {
    updates.subject_id = nextSubjectId;
    // A legacy Scheme of Work anchor belongs to the old subject's scheme.
    updates.scheme_entry_id = null;
  }
  if (classChanged) updates.class_group_id = nextClassGroupId;
  if (content_json !== undefined) updates.content_json = content_json;
  if (sanitizedHtml !== undefined) updates.content_html = sanitizedHtml;
  if (status !== undefined) updates.status = status;
  if (snapshot_prompt !== undefined && note.source === "MANUAL") {
    updates.source = "AI_ASSISTED";
  }
  const contentEdited = content_html !== undefined || content_json !== undefined;
  // A teacher editing an AI-written note makes it a co-authored one (so the Lesson Studio
  // never deletes it as an untouched draft).
  if (contentEdited && note.source === "AI_GENERATED") updates.source = "AI_ASSISTED";

  await db
    .update(LessonNote)
    .set(updates)
    .where(eq(LessonNote.note_id, noteId));

  if (coverage) await setNoteCriteria(noteId, coverage.criteriaIds);

  if (contentEdited) {
    // Same for its place on e-learning: a Studio draft the teacher has edited is theirs.
    await db
      .update(CourseItem)
      .set({ review_state: "EDITED" })
      .where(and(eq(CourseItem.item_type, "LESSON_NOTE"), eq(CourseItem.ref_id, noteId), eq(CourseItem.review_state, "PENDING_REVIEW")));
  }

  if (status === "PUBLISHED" && note.status !== "PUBLISHED") {
    await recordActivity(
      req.user.userId,
      "LESSON_NOTE_PUBLISH",
      `Published lesson note "${note.title}"`,
      "LessonNote",
      noteId,
    );
  }

  // Details edits (rename / move) are audited; body autosaves are not — they'd flood the log.
  const renamed = title !== undefined && title.trim() !== note.title;
  if (renamed || subjectChanged || classChanged) {
    const what = [renamed && "title", subjectChanged && "subject", classChanged && "class"]
      .filter(Boolean)
      .join(", ");
    await recordActivity(
      req.user.userId,
      "LESSON_NOTE_UPDATE",
      `Edited the ${what} of lesson note "${updates.title ?? note.title}"`,
      "LessonNote",
      noteId,
    );
  }

  successResponse(res, "Lesson note updated");
});

export const deleteLessonNote = asyncHandler(async (req: any, res: any) => {
  const noteId = parseInt(req.params.id, 10);
  const note = await loadOwnedNote(noteId, req.user.userId);

  const images = await db
    .select({ file_path: LessonNoteImage.file_path })
    .from(LessonNoteImage)
    .where(eq(LessonNoteImage.note_id, noteId));

  // CourseItem.ref_id is polymorphic (no FK), so deleting the note alone left a "missing"
  // item on every course it was placed on. Remove those items with it, atomically; their
  // criteria/progress rows go by the CourseItem cascades.
  const placements = await db.transaction(async (tx) => {
    const items = await tx
      .select({ item_id: CourseItem.item_id })
      .from(CourseItem)
      .where(and(eq(CourseItem.item_type, "LESSON_NOTE"), eq(CourseItem.ref_id, noteId)));
    if (items.length) {
      await tx.delete(CourseItem).where(inArray(CourseItem.item_id, items.map((i) => i.item_id)));
    }
    await tx.delete(LessonNote).where(eq(LessonNote.note_id, noteId));
    return items.length;
  });

  if (note.file_path) {
    try {
      await storageService.deleteFile(note.file_path);
    } catch (err) {
      logger.warn(`Could not delete storage file ${note.file_path}: ${err}`);
    }
  }

  for (const img of images) {
    try {
      await storageService.deleteFile(img.file_path);
    } catch (err) {
      logger.warn(`Could not delete storage file ${img.file_path}: ${err}`);
    }
  }

  await recordActivity(
    req.user.userId,
    "LESSON_NOTE_DELETE",
    `Deleted lesson note "${note.title}"${placements ? ` and removed it from ${placements} e-learning course item${placements === 1 ? "" : "s"}` : ""}`,
    "LessonNote",
    noteId,
  );

  successResponse(res, "Lesson note deleted", { removed_course_items: placements });
});

// ======================
// IMAGES
// ======================

export const uploadLessonNoteImage = asyncHandler(
  async (req: any, res: any) => {
    const noteId = parseInt(req.params.id, 10);
    await loadOwnedNote(noteId, req.user.userId);

    if (!req.file) {
      throw new ValidationError("An image file is required");
    }
    if (!req.file.mimetype.startsWith("image/")) {
      throw new ValidationError(
        "Only image files can be embedded in a lesson note",
      );
    }

    const ext = req.file.originalname.split(".").pop() || "png";
    const remoteFileName = `${Date.now()}-${Math.round(Math.random() * 1e9)}.${ext}`;
    const remoteFilePath = `/lesson-notes/${noteId}/${remoteFileName}`;

    await storageService.uploadFile(req.file.buffer, remoteFilePath);

    const [result] = await db.insert(LessonNoteImage).values({
      note_id: noteId,
      user_id: req.user.userId,
      file_path: remoteFilePath,
      mime_type: req.file.mimetype,
      original_name: req.file.originalname,
    });

    const imageId = (result as any).insertId as number;

    successResponse(
      res,
      "Image uploaded",
      { image_id: imageId, url: `/lesson-notes/images/${imageId}/raw` },
      201,
    );
  },
);

export const streamLessonNoteImage = asyncHandler(
  async (req: any, res: any) => {
    const imageId = parseInt(req.params.imageId, 10);

    const [image] = await db
      .select()
      .from(LessonNoteImage)
      .where(eq(LessonNoteImage.image_id, imageId))
      .limit(1);
    if (!image) throw new NotFoundError("Image not found");

    await loadOwnedNote(image.note_id, req.user.userId).catch(async (err) => {
      // Fall back to share-based access for students viewing a shared note.
      const hasShareAccess = await hasSharedAccessToNote(
        image.note_id,
        req.user.userId,
      );
      if (!hasShareAccess) throw err;
    });

    const buffer = await storageService.downloadToBuffer(image.file_path);
    res.setHeader("Content-Type", image.mime_type);
    res.setHeader("Cache-Control", "private, max-age=86400");
    res.send(buffer);
  },
);

// ======================
// VERSIONS
// ======================

export const listLessonNoteVersions = asyncHandler(
  async (req: any, res: any) => {
    const noteId = parseInt(req.params.id, 10);
    await loadOwnedNote(noteId, req.user.userId);

    const versions = await db
      .select({
        version_id: LessonNoteVersion.version_id,
        created_by: LessonNoteVersion.created_by,
        prompt_text: LessonNoteVersion.prompt_text,
        created_at: LessonNoteVersion.created_at,
      })
      .from(LessonNoteVersion)
      .where(eq(LessonNoteVersion.note_id, noteId))
      .orderBy(desc(LessonNoteVersion.created_at));

    successResponse(res, "Lesson note versions", versions);
  },
);

export const restoreLessonNoteVersion = asyncHandler(
  async (req: any, res: any) => {
    const noteId = parseInt(req.params.id, 10);
    const versionId = parseInt(req.params.versionId, 10);
    const note = await loadOwnedNote(noteId, req.user.userId);
    if (isPdfNote(note)) {
      throw new ValidationError(
        "A note created from a PDF has no editable versions to restore",
      );
    }

    const [version] = await db
      .select()
      .from(LessonNoteVersion)
      .where(
        and(
          eq(LessonNoteVersion.version_id, versionId),
          eq(LessonNoteVersion.note_id, noteId),
        ),
      )
      .limit(1);
    if (!version) throw new NotFoundError("Version not found");

    // Snapshot current state before overwriting, so a restore is itself reversible.
    if (note.content_json) {
      await db.insert(LessonNoteVersion).values({
        note_id: noteId,
        content_json: note.content_json,
        created_by: "USER",
        prompt_text: `Replaced by restoring version #${versionId}`,
      });
    }

    await db
      .update(LessonNote)
      .set({ content_json: version.content_json, updated_at: new Date() })
      .where(eq(LessonNote.note_id, noteId));

    successResponse(res, "Version restored", {
      content_json: version.content_json,
    });
  },
);

// ======================
// SHARING
// ======================

export const shareLessonNote = asyncHandler(async (req: any, res: any) => {
  const noteId = parseInt(req.params.id, 10);
  const note = await loadOwnedNote(noteId, req.user.userId);

  const { filter_type, filter_ids, expires_at } = req.body;
  if (
    !["class_group", "subject_enrolled", "specific_students"].includes(
      filter_type,
    )
  ) {
    throw new ValidationError(
      "filter_type must be class_group, subject_enrolled, or specific_students",
    );
  }
  if (!Array.isArray(filter_ids) || filter_ids.length === 0) {
    throw new ValidationError("filter_ids must be a non-empty array");
  }
  if (note.status !== "PUBLISHED") {
    throw new ValidationError(
      "Publish the note before sharing it with students",
    );
  }
  let expiresAtDate: Date | null = null;
  if (expires_at) {
    expiresAtDate = new Date(expires_at);
    if (isNaN(expiresAtDate.getTime())) {
      throw new ValidationError("expires_at must be a valid date");
    }
  }

  const [result] = await db.insert(LessonNoteShare).values({
    note_id: noteId,
    shared_by: req.user.userId,
    filter_type,
    filter_ids,
    expires_at: expiresAtDate,
  });

  await recordActivity(
    req.user.userId,
    "LESSON_NOTE_SHARE",
    `Shared lesson note "${note.title}" (${filter_type})`,
    "LessonNote",
    noteId,
  );

  successResponse(
    res,
    "Lesson note shared",
    { share_id: (result as any).insertId },
    201,
  );
});

export const listLessonNoteShares = asyncHandler(async (req: any, res: any) => {
  const noteId = parseInt(req.params.id, 10);
  await loadOwnedNote(noteId, req.user.userId);

  const shares = await db
    .select()
    .from(LessonNoteShare)
    .where(eq(LessonNoteShare.note_id, noteId))
    .orderBy(desc(LessonNoteShare.created_at));

  successResponse(res, "Lesson note shares", shares);
});

export const revokeLessonNoteShare = asyncHandler(
  async (req: any, res: any) => {
    const noteId = parseInt(req.params.id, 10);
    const shareId = parseInt(req.params.shareId, 10);
    await loadOwnedNote(noteId, req.user.userId);

    await db
      .delete(LessonNoteShare)
      .where(
        and(
          eq(LessonNoteShare.share_id, shareId),
          eq(LessonNoteShare.note_id, noteId),
        ),
      );

    successResponse(res, "Share revoked");
  },
);

/**
 * A PUBLISHED note is readable by its natural audience without any further action by the
 * teacher. Publishing used to only make a note *shareable*, so notes sat published-but-invisible
 * while the class saw an empty "Notes Shared With Me" and nothing in the UI explained the missing
 * step.
 *
 * The natural audience is the note's own year group, never the whole subject: one Subject row is
 * often taught to several grades (GradeSubject is many-to-many -- e.g. a general module taken by
 * Year 1 and Year 2), so "everyone enrolled in the subject" handed Year 2's notes to Year 1 and
 * the reverse. A note written for a class reaches:
 *   - the students of that class, and
 *   - students enrolled in its subject who sit in a class of the same grade (Year 1 A's note
 *     reaches Year 1 B, not Year 2).
 * A note with no class has no year to go by, so it falls back to the subject's enrolled students.
 *
 * LessonNoteShare rows widen that audience (hand-picked students, a second class group, an expiry
 * window) -- they are additive on top of the default, never a gate in front of it. "All enrolled"
 * follows the same year-group rule; reaching another year takes an explicit class or student share.
 */
interface StudentNoteAudience {
  classGroupIds: number[];
  gradeIds: number[];
  subjectIds: number[];
}

/**
 * Where the student sits now. Memberships are kept per academic year and old years' rows stay
 * ACTIVE after promotion, so only the student's latest year counts -- otherwise a Year 2 student
 * still reads Year 1 through last year's class row. "Latest" is the newest year they have a class
 * in (else the newest year they are enrolled in), the same newest-year-wins rule the student
 * placement views use.
 */
async function loadStudentNoteAudience(studentId: number): Promise<StudentNoteAudience> {
  const [classRows, enrollmentRows] = await Promise.all([
    db
      .select({
        class_group_id: StudentClassGroup.class_group_id,
        grade_id: ClassGroup.grade_id,
        academic_year_id: StudentClassGroup.academic_year_id,
      })
      .from(StudentClassGroup)
      .innerJoin(ClassGroup, eq(ClassGroup.class_group_id, StudentClassGroup.class_group_id))
      .where(and(eq(StudentClassGroup.user_id, studentId), eq(StudentClassGroup.status, "ACTIVE"))),
    db
      .select({
        subject_id: StudentSubjectEnrollment.subject_id,
        academic_year_id: StudentSubjectEnrollment.academic_year_id,
      })
      .from(StudentSubjectEnrollment)
      .where(
        and(
          eq(StudentSubjectEnrollment.user_id, studentId),
          eq(StudentSubjectEnrollment.status, "ACTIVE"),
        ),
      ),
  ]);

  const newest = (rows: { academic_year_id: number }[]) =>
    rows.reduce<number | null>((max, r) => (max == null || r.academic_year_id > max ? r.academic_year_id : max), null);
  const yearId = newest(classRows) ?? newest(enrollmentRows);
  const classes = classRows.filter((r) => r.academic_year_id === yearId);

  return {
    classGroupIds: classes.map((r) => r.class_group_id),
    gradeIds: classes.map((r) => r.grade_id),
    subjectIds: enrollmentRows.filter((r) => r.academic_year_id === yearId).map((r) => r.subject_id),
  };
}

interface NoteAudienceFacts {
  subject_id: number;
  class_group_id: number | null;
  /** Grade of the note's class group; null when the note has no class. */
  class_grade_id: number | null;
}

interface NoteShareRule {
  filter_type: string | null;
  filter_ids: unknown;
  expires_at: Date | string | null;
}

/**
 * A share's target ids. MySQL 8 hands the JSON column back as an array, but MariaDB (XAMPP on dev
 * machines) hands back its text -- and String#includes would then match ids by substring.
 */
function shareTargetIds(raw: unknown): number[] {
  let value = raw;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return [];
    }
  }
  return Array.isArray(value) ? value.map(Number) : [];
}

/** The note's year group taking its subject: same grade as its class, or the subject alone when classless. */
function inNoteYearGroup(note: NoteAudienceFacts, audience: StudentNoteAudience): boolean {
  if (!audience.subjectIds.includes(note.subject_id)) return false;
  return note.class_grade_id == null || audience.gradeIds.includes(note.class_grade_id);
}

/** Single source of truth for "can this student read this published note" (list and detail alike). */
export function noteReachesStudent(
  note: NoteAudienceFacts,
  shares: NoteShareRule[],
  audience: StudentNoteAudience,
  studentId: number,
  now: Date = new Date(),
): boolean {
  if (note.class_group_id && audience.classGroupIds.includes(note.class_group_id)) return true;
  if (inNoteYearGroup(note, audience)) return true;

  return shares.some((share) => {
    if (!share.filter_type) return false;
    if (share.expires_at && new Date(share.expires_at) < now) return false;
    const ids = shareTargetIds(share.filter_ids);
    if (share.filter_type === "specific_students") return ids.includes(studentId);
    if (share.filter_type === "class_group") return ids.some((id) => audience.classGroupIds.includes(id));
    if (share.filter_type === "subject_enrolled") return inNoteYearGroup(note, audience);
    return false;
  });
}

export async function hasSharedAccessToNote(
  noteId: number,
  studentUserId: number,
): Promise<boolean> {
  const [note] = await db
    .select({
      subject_id: LessonNote.subject_id,
      class_group_id: LessonNote.class_group_id,
      class_grade_id: ClassGroup.grade_id,
    })
    .from(LessonNote)
    .leftJoin(ClassGroup, eq(ClassGroup.class_group_id, LessonNote.class_group_id))
    .where(eq(LessonNote.note_id, noteId))
    .limit(1);
  if (!note) return false;

  const [audience, shares] = await Promise.all([
    loadStudentNoteAudience(studentUserId),
    db
      .select({
        filter_type: LessonNoteShare.filter_type,
        filter_ids: LessonNoteShare.filter_ids,
        expires_at: LessonNoteShare.expires_at,
      })
      .from(LessonNoteShare)
      .where(eq(LessonNoteShare.note_id, noteId)),
  ]);
  return noteReachesStudent(note, shares, audience, studentUserId);
}

// Used by listSharedWithMe — resolves which published notes this student can read (see
// noteReachesStudent). Deduped by note, since a note can qualify several ways at once, with
// teacher names attached.
export async function resolveVisibleSharedNotes(studentId: number) {
  const audience = await loadStudentNoteAudience(studentId);

  // Every published note, with the shares (if any) that widen its audience. A left join, not
  // an inner one: a note with no share row at all is still readable by its own year group.
  const rows = await db
    .select({
      note_id: LessonNote.note_id,
      note_title: LessonNote.title,
      note_subject_id: LessonNote.subject_id,
      note_class_group_id: LessonNote.class_group_id,
      note_class_grade_id: ClassGroup.grade_id,
      subject_name: Subject.name,
      content_html: LessonNote.content_html,
      source: LessonNote.source,
      page_count: LessonNote.page_count,
      updated_at: LessonNote.updated_at,
      teacher_id: LessonNote.user_id,
      scheme_start_date: SchemeOfWorkEntry.start_date,
      filter_type: LessonNoteShare.filter_type,
      filter_ids: LessonNoteShare.filter_ids,
      expires_at: LessonNoteShare.expires_at,
    })
    .from(LessonNote)
    .innerJoin(Subject, eq(LessonNote.subject_id, Subject.subject_id))
    .leftJoin(ClassGroup, eq(ClassGroup.class_group_id, LessonNote.class_group_id))
    .leftJoin(LessonNoteShare, eq(LessonNoteShare.note_id, LessonNote.note_id))
    .leftJoin(
      SchemeOfWorkEntry,
      eq(LessonNote.scheme_entry_id, SchemeOfWorkEntry.entry_id),
    )
    .where(eq(LessonNote.status, "PUBLISHED"));

  const now = new Date();
  const visible = rows.filter((r) =>
    noteReachesStudent(
      { subject_id: r.note_subject_id, class_group_id: r.note_class_group_id, class_grade_id: r.note_class_grade_id },
      [r],
      audience,
      studentId,
      now,
    ),
  );

  const byNote = new Map<number, (typeof visible)[number]>();
  for (const v of visible) byNote.set(v.note_id, v);

  const teacherIds = [
    ...new Set([...byNote.values()].map((v) => v.teacher_id)),
  ];
  const teachers = teacherIds.length
    ? await db
        .select({
          user_id: UserProfile.user_id,
          first_name: UserProfile.first_name,
          last_name: UserProfile.last_name,
        })
        .from(UserProfile)
        .where(inArray(UserProfile.user_id, teacherIds))
    : [];
  const teacherName = new Map(
    teachers.map((t) => [
      t.user_id,
      `${t.first_name || ""} ${t.last_name || ""}`.trim(),
    ]),
  );

  return (
    [...byNote.values()]
      .map((v) => ({
        note_id: v.note_id,
        title: v.note_title,
        subject_name: v.subject_name,
        content_html: v.content_html,
        source: v.source,
        page_count: v.page_count,
        teacher_name: teacherName.get(v.teacher_id) || "",
        // Lets the card show the teacher's photo (POST /users/avatars/lookup).
        teacher_id: v.teacher_id,
        updated_at: v.updated_at,
        scheme_start_date: v.scheme_start_date,
      }))
      // Same curriculum ordering as the teacher's own notes list: subject, then Scheme
      // of Work week order (notes with no scheme entry sort after every dated week).
      .sort((a, b) => {
        const subjectCmp = a.subject_name.localeCompare(b.subject_name);
        if (subjectCmp !== 0) return subjectCmp;
        if (!a.scheme_start_date && !b.scheme_start_date)
          return a.title.localeCompare(b.title);
        if (!a.scheme_start_date) return 1;
        if (!b.scheme_start_date) return -1;
        const dateCmp =
          new Date(a.scheme_start_date).getTime() -
          new Date(b.scheme_start_date).getTime();
        return dateCmp !== 0 ? dateCmp : a.title.localeCompare(b.title);
      })
      .map(({ scheme_start_date, ...rest }) => rest)
  );
}

// The reader's library cards show a preview line and a "x min read" estimate. Both are
// derived from content_html, which resolveVisibleSharedNotes already has in memory — doing
// it here avoids shipping every note's full body to the client just to compute them.
const PLAIN_TEXT_EXCERPT_LENGTH = 220;
const WORDS_PER_MINUTE = 200;

const htmlToPlainText = (html: string | null): string =>
  (html || "")
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/\s+/g, " ")
    .trim();

export const listSharedWithMe = asyncHandler(async (req: any, res: any) => {
  const notes = await resolveVisibleSharedNotes(req.user.userId);
  // Where each note sits on a course the student is actually a member of, so
  // the library can send them to the place the reading counts.
  const placements = await resolveNotePlacements(
    notes.map((n: any) => n.note_id),
    req.user.userId,
  );
  successResponse(
    res,
    "Notes shared with me",
    notes.map(({ content_html, ...rest }) => {
      const text = htmlToPlainText(content_html);
      const wordCount = text ? text.split(" ").length : 0;
      return {
        ...rest,
        word_count: wordCount,
        reading_minutes: Math.max(1, Math.round(wordCount / WORDS_PER_MINUTE)),
        excerpt:
          text.length > PLAIN_TEXT_EXCERPT_LENGTH
            ? `${text.slice(0, PLAIN_TEXT_EXCERPT_LENGTH).trimEnd()}...`
            : text,
        placement: placements.get((rest as any).note_id) ?? null,
      };
    }),
  );
});

export const getSharedLessonNote = asyncHandler(async (req: any, res: any) => {
  const noteId = parseInt(req.params.id, 10);
  const allowed = await hasSharedAccessToNote(noteId, req.user.userId);
  if (!allowed) {
    throw new AuthorizationError(
      "This lesson note has not been shared with you",
    );
  }

  const [note] = await db
    .select({
      note_id: LessonNote.note_id,
      title: LessonNote.title,
      content_html: LessonNote.content_html,
      status: LessonNote.status,
      source: LessonNote.source,
      file_name: LessonNote.file_name,
      page_count: LessonNote.page_count,
      subject_id: LessonNote.subject_id,
      subject_name: Subject.name,
      updated_at: LessonNote.updated_at,
      teacher_id: LessonNote.user_id,
      teacher_first_name: UserProfile.first_name,
      teacher_last_name: UserProfile.last_name,
    })
    .from(LessonNote)
    .innerJoin(Subject, eq(LessonNote.subject_id, Subject.subject_id))
    .leftJoin(UserProfile, eq(LessonNote.user_id, UserProfile.user_id))
    .where(and(eq(LessonNote.note_id, noteId), eq(LessonNote.status, "PUBLISHED")))
    .limit(1);
  if (!note) throw new NotFoundError("Lesson note not found");

  // The reader's header credits the teacher and states how long the note takes to
  // read -- the same two facts the library card already shows, so opening a note
  // doesn't lose information the student just saw. Derived here from content_html
  // exactly as the list does, rather than making the client count words.
  const { teacher_first_name, teacher_last_name, ...rest } = note;
  const wordCount = htmlToPlainText(note.content_html).split(" ").filter(Boolean).length;

  // Opened outside its course (a bookmark, a shared link): the reader points the
  // student back to the week, where reading it counts towards their progress.
  const placement = (await resolveNotePlacements([noteId], req.user.userId)).get(noteId) ?? null;

  successResponse(res, "Lesson note", {
    ...rest,
    teacher_name: `${teacher_first_name || ""} ${teacher_last_name || ""}`.trim(),
    word_count: wordCount,
    reading_minutes: Math.max(1, Math.round(wordCount / WORDS_PER_MINUTE)),
    placement,
  });
});

// ======================
// SAVED AI PROMPTS — a teacher's own reusable "Ask AI" instructions, shown as quick-pick
// chips next to the built-in prompt library in the editor.
// ======================

export const listPromptPresets = asyncHandler(async (req: any, res: any) => {
  const presets = await db
    .select()
    .from(LessonNotePromptPreset)
    .where(eq(LessonNotePromptPreset.user_id, req.user.userId))
    .orderBy(desc(LessonNotePromptPreset.created_at));
  successResponse(res, "Saved prompts", presets);
});

export const createPromptPreset = asyncHandler(async (req: any, res: any) => {
  const { label, prompt_text } = req.body;
  if (!label || !label.trim()) throw new ValidationError("label is required");
  if (!prompt_text || !prompt_text.trim())
    throw new ValidationError("prompt_text is required");

  // A teacher scrolling through dozens of saved prompts defeats the point of a quick-pick
  // list — cap it generously but firmly rather than letting it grow unbounded.
  const count = await db
    .select({ preset_id: LessonNotePromptPreset.preset_id })
    .from(LessonNotePromptPreset)
    .where(eq(LessonNotePromptPreset.user_id, req.user.userId));
  if (count.length >= 30) {
    throw new ValidationError(
      "You've saved the maximum of 30 prompts — delete one to save another.",
    );
  }

  const [result] = await db.insert(LessonNotePromptPreset).values({
    user_id: req.user.userId,
    label: label.trim().slice(0, 80),
    prompt_text: prompt_text.trim(),
  });

  const [preset] = await db
    .select()
    .from(LessonNotePromptPreset)
    .where(eq(LessonNotePromptPreset.preset_id, (result as any).insertId))
    .limit(1);

  successResponse(res, "Prompt saved", preset, 201);
});

export const deletePromptPreset = asyncHandler(async (req: any, res: any) => {
  const presetId = parseInt(req.params.presetId, 10);
  const [preset] = await db
    .select()
    .from(LessonNotePromptPreset)
    .where(eq(LessonNotePromptPreset.preset_id, presetId))
    .limit(1);
  if (!preset) throw new NotFoundError("Saved prompt not found");
  if (preset.user_id !== req.user.userId) {
    throw new AuthorizationError("You do not have access to this saved prompt");
  }
  await db
    .delete(LessonNotePromptPreset)
    .where(eq(LessonNotePromptPreset.preset_id, presetId));
  successResponse(res, "Prompt deleted", null);
});
