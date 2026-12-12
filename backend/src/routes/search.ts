import express from "express";
import { authenticate } from "../middleware/auth";
import { asyncHandler } from "../middleware/asyncHandler";
import { perMinute, TokenBucket } from "../middleware/rateLimit";
import { contextFromRequest, isSearchType, SearchContext, universalSearch, MAX_LIMIT } from "../services/search";

/**
 * Universal search (services/search).
 *
 *   GET /search?q=uwase&types=person,subject&limit=5&academic_year_id=4
 *     -> { query, groups: [{ type, hits, more }], available, partial, tookMs }
 *
 * Open to every signed-in person: each kind of result is gated inside by the
 * same permission and scope as the page it opens, so the answer is always a
 * subset of what that person can already see. An empty or one-letter query
 * returns no hits, only `available` (which filter chips to offer).
 */
export function searchRouter(
  auth: express.RequestHandler = authenticate,
  buildContext: (req: any, yearId: number | null) => Promise<SearchContext> = contextFromRequest,
  bucket: TokenBucket = perMinute(240),
) {
  const router = express.Router();
  router.use(auth);

  router.get(
    "/",
    asyncHandler(async (req: any, res: any) => {
      // Typing fires a request per pause; a whole school shares one IP, so limit per person.
      if (process.env.NODE_ENV !== "test" || req.get("X-Test-Rate-Limit")) {
        if (!bucket.take(`u:${req.user.userId}`)) {
          res.set("Retry-After", "30");
          return res.status(429).json({ success: false, message: "Searching too fast, please slow down." });
        }
      }
      const types = String(req.query.types ?? "")
        .split(",")
        .map((t) => t.trim())
        .filter(isSearchType);
      const limit = Math.min(MAX_LIMIT, Math.max(1, Math.trunc(Number(req.query.limit)) || 5));
      const year = Math.trunc(Number(req.query.academic_year_id));
      const ctx = await buildContext(req, year > 0 ? year : null);
      const data = await universalSearch(ctx, String(req.query.q ?? ""), { types, limit });
      res.set("Cache-Control", "private, no-store");
      res.json({ success: true, data });
    }),
  );

  return router;
}

export default searchRouter();
