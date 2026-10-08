import { Router } from "express";
import type { AppDeps } from "../deps";
import { monthStart } from "../lib/cost";
import { asyncHandler, currentUser, ok } from "../lib/http";

/** GET /summary - read-only: how much is stored per top-level folder, and what was downloaded this month. */
export function summaryRouter({ prisma }: AppDeps): Router {
  const r = Router();

  r.get(
    "/summary",
    asyncHandler(async (req, res) => {
      const me = currentUser(req);
      const from = monthStart();

      // Every folder knows its top-level ancestor; add up the active files below each one.
      const perFolder = await prisma.$queryRaw<{ id: string; name: string; files: number; bytes: string }[]>`
        WITH RECURSIVE tree AS (
          SELECT id, id AS root FROM folders WHERE parent_id IS NULL
          UNION ALL
          SELECT f.id, t.root FROM folders f JOIN tree t ON f.parent_id = t.id
        )
        SELECT r.id::text AS id, r.name, COUNT(f.id)::int AS files, COALESCE(SUM(f.size_bytes), 0)::text AS bytes
        FROM tree t
        JOIN folders r ON r.id = t.root
        JOIN files f ON f.folder_id = t.id AND f.status = 'ACTIVE'
        GROUP BY r.id, r.name
        ORDER BY SUM(f.size_bytes) DESC
        LIMIT 50`;

      const total = await prisma.file.aggregate({ where: { status: "ACTIVE" }, _count: { _all: true }, _sum: { sizeBytes: true } });
      const issued = { status: "URL_ISSUED" as const, urlIssuedAt: { gte: from } };
      const all = await prisma.downloadRequest.aggregate({ where: issued, _count: { _all: true }, _sum: { sizeBytes: true, estimateTotalUsd: true } });
      const mine = await prisma.downloadRequest.aggregate({ where: { ...issued, userId: me.id }, _count: { _all: true }, _sum: { sizeBytes: true, estimateTotalUsd: true } });

      const pack = (a: typeof all) => ({
        count: a._count._all,
        bytes: (a._sum.sizeBytes ?? 0n).toString(),
        estimatedUsd: a._sum.estimateTotalUsd ? a._sum.estimateTotalUsd.toNumber() : 0,
      });

      ok(res, {
        month: from.toISOString().slice(0, 7),
        totals: { files: total._count._all, bytes: (total._sum.sizeBytes ?? 0n).toString() },
        perFolder,
        downloadsThisMonth: { everyone: pack(all), me: pack(mine) },
        note: "Cost figures are estimates. The real bill comes from AWS.",
      });
    })
  );

  return r;
}
