import { Router } from "express";
import type { AppDeps } from "../deps";
import { asyncHandler } from "../lib/http";

/** No login needed: a probe must be able to ask an unready service how it is. */
export function healthRouter({ prisma }: AppDeps): Router {
  const r = Router();
  r.get(
    "/health",
    asyncHandler(async (_req, res) => {
      let db = false;
      try {
        await prisma.$queryRaw`SELECT 1`;
        db = true;
      } catch {
        db = false;
      }
      res.status(db ? 200 : 503).json({ ok: db, db });
    })
  );
  return r;
}
