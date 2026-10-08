import { Router } from "express";
import { DownloadConfirm, DownloadStart, PageQuery } from "@gs/contracts";
import { withStorage, type AppDeps } from "../deps";
import { asyncHandler, currentUser, ok, parse } from "../lib/http";
import { cancelDownload, confirmDownload, listDownloads, requestDownload } from "../services/downloads";

/**
 *   POST /files/:id/downloads    ask for the original: returns the cost estimate (and the link at once for small files)
 *   POST /downloads/:id/confirm  the user accepts the cost: returns the signed link
 *   POST /downloads/:id/cancel   cancel a request that was not used
 *   GET  /downloads              my requests
 * The file itself goes straight from S3 to the browser. Only the (short-lived) link passes through here.
 */
export function downloadsRouter(deps: AppDeps): Router {
  const r = Router();

  r.post(
    "/files/:id/downloads",
    asyncHandler(async (req, res) => {
      const d = withStorage(deps);
      const body = parse(DownloadStart, req.body ?? {});
      const result = await requestDownload(d, currentUser(req), req, String(req.params.id), body);
      ok(res, result, result.status === "URL_ISSUED" ? 200 : 201);
    })
  );

  r.post(
    "/downloads/:id/confirm",
    asyncHandler(async (req, res) => {
      const d = withStorage(deps);
      const body = parse(DownloadConfirm, req.body ?? {});
      ok(res, await confirmDownload(d, currentUser(req), req, String(req.params.id), body));
    })
  );

  r.post(
    "/downloads/:id/cancel",
    asyncHandler(async (req, res) => {
      ok(res, await cancelDownload(withStorage(deps), currentUser(req), req, String(req.params.id)));
    })
  );

  r.get(
    "/downloads",
    asyncHandler(async (req, res) => {
      const q = parse(PageQuery, req.query);
      const status = typeof req.query.status === "string" ? req.query.status : undefined;
      ok(res, await listDownloads(withStorage(deps), currentUser(req), { ...q, status }));
    })
  );

  return r;
}
