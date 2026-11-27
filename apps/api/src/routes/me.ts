import { Router } from "express";
import type { AppDeps } from "../deps";
import { asyncHandler, currentUser, ok } from "../lib/http";
import { isFounder } from "../services/access";

export function meRouter({ prisma, env }: AppDeps): Router {
  const r = Router();

  r.get("/me", (req, res) => {
    const u = currentUser(req);
    // isFounder: may delete any file or folder (see services/access.ts). Not a role.
    ok(res, { user: { id: u.id, name: u.displayName, email: u.email }, isFounder: isFounder(u.email, env.FOUNDER_EMAILS) });
  });

  /** My own audit entries. Cursor = the id of the last row I received. */
  r.get(
    "/me/activity",
    asyncHandler(async (req, res) => {
      const u = currentUser(req);
      const limit = Math.min(Math.max(Number(req.query.limit ?? 50) || 50, 1), 100);
      const cursor = typeof req.query.cursor === "string" && /^\d+$/.test(req.query.cursor) ? BigInt(req.query.cursor) : undefined;
      const rows = await prisma.activityLog.findMany({
        where: { userId: u.id, ...(typeof req.query.action === "string" ? { action: req.query.action } : {}) },
        orderBy: { id: "desc" },
        take: limit + 1,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        select: { id: true, occurredAt: true, action: true, entityType: true, entityId: true, result: true },
      });
      const page = rows.slice(0, limit);
      ok(res, {
        items: page.map((x) => ({ ...x, id: x.id.toString() })),
        nextCursor: rows.length > limit ? page[page.length - 1]?.id.toString() ?? null : null,
      });
    })
  );

  return r;
}
