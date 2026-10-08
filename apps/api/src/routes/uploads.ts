import { Router } from "express";
import { CompleteRequest, PartsRequest, UploadStart } from "@gs/contracts";
import type { AppDeps } from "../deps";
import { ServiceUnavailableError } from "../lib/errors";
import { asyncHandler, currentUser, ok, parse } from "../lib/http";
import { abortUpload, completeUpload, getUpload, signParts, startUpload, type UploadDeps } from "../services/uploads";

/**
 * Upload endpoints (technical document, Section 9.4). Thin on purpose: validate, call the service, answer.
 *
 *   POST   /uploads              start (or continue) an upload
 *   GET    /uploads/:id          status and the parts S3 already has (for resume)
 *   POST   /uploads/:id/parts    signed links for up to 50 parts
 *   POST   /uploads/:id/complete finish and verify
 *   DELETE /uploads/:id          cancel
 *
 * The browser sends the file bytes straight to S3 with the signed links. They never come here.
 */
export function uploadsRouter(deps: AppDeps): Router {
  const r = Router();

  /** 503 with a clear message while the bucket is not set up yet (instead of a cryptic AWS error). */
  const need = (): UploadDeps => {
    if (!deps.storage) throw new ServiceUnavailableError("File storage is not set up on this server yet");
    return { prisma: deps.prisma, env: deps.env, storage: deps.storage };
  };

  r.post(
    "/uploads",
    asyncHandler(async (req, res) => {
      const d = need(); // storage first: a missing bucket is a server problem, not the user's mistake
      const body = parse(UploadStart, req.body);
      const result = await startUpload(d, currentUser(req), req, body);
      ok(res, result.body, result.status);
    })
  );

  r.get(
    "/uploads/:id",
    asyncHandler(async (req, res) => {
      ok(res, await getUpload(need(), currentUser(req), String(req.params.id)));
    })
  );

  r.post(
    "/uploads/:id/parts",
    asyncHandler(async (req, res) => {
      const body = parse(PartsRequest, req.body);
      ok(res, await signParts(need(), currentUser(req), String(req.params.id), body));
    })
  );

  r.post(
    "/uploads/:id/complete",
    asyncHandler(async (req, res) => {
      const body = parse(CompleteRequest, req.body ?? {});
      ok(res, await completeUpload(need(), currentUser(req), req, String(req.params.id), body));
    })
  );

  r.delete(
    "/uploads/:id",
    asyncHandler(async (req, res) => {
      ok(res, await abortUpload(need(), currentUser(req), req, String(req.params.id)));
    })
  );

  return r;
}
