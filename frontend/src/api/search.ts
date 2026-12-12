import api from "../services/api";

/** Kinds of record GET /search can return (backend services/search/types.ts). */
export type SearchType =
  | "person"
  | "subject"
  | "class"
  | "course"
  | "lesson_note"
  | "scheme"
  | "document"
  | "folder"
  | "project"
  | "concern"
  | "system";

export interface SearchHit {
  type: SearchType;
  id: number;
  title: string;
  subtitle?: string | null;
  url: string;
  badges?: string[];
  avatarUserId?: number | null;
  score: number;
}

export interface SearchGroup {
  type: SearchType;
  hits: SearchHit[];
  more: boolean;
}

export interface SearchResponse {
  query: string;
  groups: SearchGroup[];
  /** Kinds this person can search at all. */
  available: SearchType[];
  /** Kinds that failed this time; the rest answered. */
  partial: SearchType[];
  tookMs: number;
}

export const searchApi = {
  /**
   * Every record the signed-in person may open, grouped by kind. Each kind is
   * filtered on the server by the same rule as the page it opens.
   */
  search: async (
    q: string,
    opts: { types?: SearchType[]; limit?: number; academicYearId?: number | null; signal?: AbortSignal } = {},
  ): Promise<SearchResponse> => {
    const res = await api.get("/search", {
      params: {
        q,
        types: opts.types?.length ? opts.types.join(",") : undefined,
        limit: opts.limit,
        academic_year_id: opts.academicYearId ?? undefined,
      },
      signal: opts.signal,
    });
    return res.data.data as SearchResponse;
  },
};
