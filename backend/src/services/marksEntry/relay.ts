import { tenantHeaders } from "../../tenancy/claims";
import { configuredApps } from "../home/apps";

// ============================================================================
// "Record marks" in the MIS <- Task Mentor's marks.
//
// Marks live in Task Mentor (its Grades and report cards read them). The MIS
// shortcut and the "Marks this term" card relay to Task Mentor's
// /api/integration/marks/* with the person's own MIS token, like the Home and
// Code Playground relays, so Task Mentor applies its own rules: the
// MANUAL_ASSESSMENTS_* permissions, the person's MIS-assigned subjects only,
// roster students only, the approval lock, and the end-of-term exam going
// straight to CA/EOT. Nothing about marks is stored in the MIS.
// ============================================================================

export class MarksRelayError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

const taskMentor = () => configuredApps().find((a) => a.source === "taskmentor") ?? null;
const timeoutMs = () => Number(process.env.MARKS_RELAY_TIMEOUT_MS) || 15_000;

/** Test hook: replace the HTTP call. */
let fetcher: typeof fetch = (...args) => fetch(...args);
export const setMarksFetcher = (fn: typeof fetch | null) => {
  fetcher = fn ?? ((...args) => fetch(...args));
};

/** Relays one call; returns Task Mentor's `data` (or the whole body when it has none). */
export async function relay(path: string, token: string, init: { method: "GET" | "POST"; body?: unknown; query?: Record<string, string> } = { method: "GET" }): Promise<any> {
  const tm = taskMentor();
  if (!tm) throw new MarksRelayError(503, "TASK_MENTOR_NOT_CONNECTED", "Task Mentor is not connected to the MIS yet.");
  const qs = init.query && Object.keys(init.query).length ? `?${new URLSearchParams(init.query).toString()}` : "";
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs());
  let res: Response;
  try {
    res = await fetcher(`${tm.apiBaseUrl}/api/integration/marks${path}${qs}`, {
      method: init.method,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, ...tenantHeaders() },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: controller.signal,
    });
  } catch (e: any) {
    throw new MarksRelayError(
      503,
      e?.name === "AbortError" ? "TASK_MENTOR_TIMEOUT" : "TASK_MENTOR_UNAVAILABLE",
      e?.name === "AbortError" ? "Task Mentor took too long to answer. Try again." : "Task Mentor can't be reached right now. Try again in a moment.",
    );
  } finally {
    clearTimeout(timer);
  }
  const json: any = await res.json().catch(() => null);
  if (res.ok && json?.success !== false) {
    // Create answers { data, report_card_category } -- keep both.
    if (json && "report_card_category" in json) return { ...json.data, report_card_category: json.report_card_category ?? null };
    return json?.data ?? json ?? null;
  }
  const code = typeof json?.code === "string" ? json.code : res.status === 403 ? "FORBIDDEN" : "MARKS_FAILED";
  const message = typeof json?.message === "string" ? json.message.slice(0, 300) : "Task Mentor couldn't do that. Try again.";
  if (res.status === 401) throw new MarksRelayError(401, "SESSION_EXPIRED", "Your session expired. Sign in again.");
  if (res.status >= 400 && res.status < 500) throw new MarksRelayError(res.status, code, message);
  throw new MarksRelayError(503, code, message);
}
