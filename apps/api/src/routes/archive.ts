import { Router } from "express";
import { ArchiveConfirm, ArchiveItemUpload, ArchiveItemVerify, ArchiveItemsAdd, ArchiveJobCreate, PageQuery } from "@gs/contracts";
import { withStorage, type AppDeps } from "../deps";
import { asyncHandler, currentUser, ok, parse } from "../lib/http";
import { addItems, cancelJob, confirmCleanup, createJob, getJob, getReport, listItems, listJobs, startItemUpload, verifyItem } from "../services/archive";

/**
 * Archive endpoints (technical document, Section 9.5). The archive is a manual upload by the team:
 * a checklist of files, one normal upload per file, a verification per file, a report, and a typed confirmation.
 * Nothing here talks to SharePoint.
 */
export function archiveRouter(deps: AppDeps): Router {
  const r = Router();
  const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);

  r.post(
    "/archive-jobs",
    asyncHandler(async (req, res) => {
      const body = parse(ArchiveJobCreate, req.body);
      ok(res, await createJob(withStorage(deps), currentUser(req), req, body), 201);
    })
  );

  r.post(
    "/archive-jobs/:id/items",
    asyncHandler(async (req, res) => {
      const body = parse(ArchiveItemsAdd, req.body);
      ok(res, await addItems(withStorage(deps), currentUser(req), String(req.params.id), body));
    })
  );

  r.get(
    "/archive-jobs",
    asyncHandler(async (req, res) => {
      const q = parse(PageQuery, req.query);
      ok(res, await listJobs(deps.prisma, { ...q, status: str(req.query.status), folderId: str(req.query.folderId) }));
    })
  );

  r.get(
    "/archive-jobs/:id",
    asyncHandler(async (req, res) => {
      ok(res, await getJob(deps.prisma, String(req.params.id)));
    })
  );

  r.get(
    "/archive-jobs/:id/items",
    asyncHandler(async (req, res) => {
      const q = parse(PageQuery, req.query);
      ok(res, await listItems(deps.prisma, String(req.params.id), { ...q, status: str(req.query.status) }));
    })
  );

  r.post(
    "/archive-jobs/:id/items/:itemId/upload",
    asyncHandler(async (req, res) => {
      const d = withStorage(deps);
      const body = parse(ArchiveItemUpload, req.body ?? {});
      const result = await startItemUpload(d, currentUser(req), req, String(req.params.id), String(req.params.itemId), body);
      ok(res, result.body, result.status);
    })
  );

  r.post(
    "/archive-jobs/:id/items/:itemId/verify",
    asyncHandler(async (req, res) => {
      const body = parse(ArchiveItemVerify, req.body);
      ok(res, await verifyItem(withStorage(deps), currentUser(req), req, String(req.params.id), String(req.params.itemId), body));
    })
  );

  r.post(
    "/archive-jobs/:id/cancel",
    asyncHandler(async (req, res) => {
      ok(res, await cancelJob(withStorage(deps), currentUser(req), req, String(req.params.id)));
    })
  );

  r.get(
    "/archive-jobs/:id/report",
    asyncHandler(async (req, res) => {
      const format = req.query.format === "csv" ? "csv" : "json";
      const report = await getReport(deps.prisma, String(req.params.id), format);
      if ("csv" in report) {
        res.setHeader("Content-Type", "text/csv; charset=utf-8");
        res.setHeader("Content-Disposition", `attachment; filename="archive-report-${String(req.params.id).slice(0, 8)}.csv"`);
        res.send(report.csv);
        return;
      }
      ok(res, report);
    })
  );

  r.post(
    "/archive-jobs/:id/confirm-cleanup",
    asyncHandler(async (req, res) => {
      const body = parse(ArchiveConfirm, req.body);
      ok(res, await confirmCleanup(withStorage(deps), currentUser(req), req, String(req.params.id), body));
    })
  );

  return r;
}
