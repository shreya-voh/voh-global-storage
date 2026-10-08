import type { Request } from "express";
import type { DownloadConfirm, DownloadStart } from "@gs/contracts";
import type { DownloadRequest, PrismaClient } from "@gs/database";
import type { Env } from "../lib/env";
import { AppError, ConflictError, ForbiddenError, NotFoundError } from "../lib/errors";
import { estimateCost, monthStart } from "../lib/cost";
import { GIB } from "../lib/multipart";
import type { Storage } from "../lib/s3";
import { writeActivity } from "./audit";

/**
 * Download logic (technical document, Section 14). The flow:
 *   request -> cost estimate -> (confirm when big) -> a signed link that works for a short time -> the browser
 *   downloads straight from S3. The link itself is NEVER saved; only the fact that it was issued.
 */

export interface DownloadDeps {
  prisma: PrismaClient;
  env: Env;
  storage: Storage;
}
interface User {
  id: string;
  email: string;
  displayName: string;
}

/** After asking, the user has this long to confirm the cost. */
const CONFIRM_WINDOW_MS = 30 * 60 * 1000;

const num = (d: { toNumber(): number }) => d.toNumber();

function describeRequest(r: DownloadRequest, fileName: string, extra: { url?: string; expiresAt?: string } = {}) {
  return {
    requestId: r.id,
    fileId: r.fileId,
    fileName,
    status: r.status,
    sizeBytes: r.sizeBytes.toString(),
    estimate: { retrievalUsd: num(r.estimateRetrievalUsd), transferUsd: num(r.estimateTransferUsd), totalUsd: num(r.estimateTotalUsd) },
    requiresConfirm: r.status === "AWAITING_CONFIRM",
    strongWarning: r.strongWarningShown,
    createdAt: r.createdAt,
    ...extra,
  };
}

async function usedBytesThisMonth(prisma: PrismaClient, userId: string): Promise<number> {
  const agg = await prisma.downloadRequest.aggregate({
    where: { userId, status: "URL_ISSUED", urlIssuedAt: { gte: monthStart() } },
    _sum: { sizeBytes: true },
  });
  return Number(agg._sum.sizeBytes ?? 0n);
}

async function assertWithinMonthlyLimit(deps: DownloadDeps, userId: string, sizeBytes: number): Promise<void> {
  const limit = deps.env.DOWNLOAD_MONTHLY_LIMIT_GB_PER_USER * GIB;
  const used = await usedBytesThisMonth(deps.prisma, userId);
  if (used + sizeBytes > limit) {
    throw new AppError(
      429,
      `This download would pass your monthly limit of ${deps.env.DOWNLOAD_MONTHLY_LIMIT_GB_PER_USER} GB. Please ask the technical owner.`,
      "MONTHLY_LIMIT"
    );
  }
}

async function sign(deps: DownloadDeps, file: { s3Key: string; fileName: string }) {
  return deps.storage.presignGet(file.s3Key, file.fileName, deps.env.S3_DOWNLOAD_URL_TTL_SECONDS);
}

// ───────────── POST /files/:id/downloads ─────────────
export async function requestDownload(deps: DownloadDeps, user: User, req: Request, fileId: string, body: DownloadStart) {
  const { prisma, env } = deps;
  const file = await prisma.file.findUnique({ where: { id: fileId } }).catch(() => null);
  if (!file || file.status === "PURGED") throw new NotFoundError("File");
  if (file.status !== "ACTIVE") throw new ConflictError("This file is not available for download");

  const sizeBytes = Number(file.sizeBytes);
  const gb = sizeBytes / GIB;
  await assertWithinMonthlyLimit(deps, user.id, sizeBytes);

  const estimate = estimateCost(sizeBytes, file.storageClass, env);
  const strongWarning = gb > env.DOWNLOAD_STRONG_WARNING_THRESHOLD_GB;
  const requiresConfirm = strongWarning || gb > env.DOWNLOAD_CONFIRM_THRESHOLD_GB;

  const base = {
    fileId: file.id,
    userId: user.id,
    sizeBytes: file.sizeBytes,
    estimateRetrievalUsd: estimate.retrievalUsd,
    estimateTransferUsd: estimate.transferUsd,
    estimateTotalUsd: estimate.totalUsd,
    strongWarningShown: strongWarning,
    purpose: body.purpose ?? null,
    ipAddress: req.ip ?? null,
    userAgent: req.header("user-agent")?.slice(0, 300) ?? null,
  };

  if (strongWarning) {
    // The technical owner is told about very large downloads. (Email delivery is a later step; the alert is logged.)
    console.warn(JSON.stringify({ level: "warn", msg: "owner_alert", kind: "large_download_requested", user: user.email, fileId: file.id, sizeGb: Math.round(gb), estimateUsd: estimate.totalUsd }));
  }

  if (requiresConfirm) {
    const created = await prisma.downloadRequest.create({ data: { ...base, status: "AWAITING_CONFIRM" } });
    await writeActivity(prisma, req, { action: "DOWNLOAD_REQUESTED", entityType: "file", entityId: file.id, details: { sizeBytes, estimateUsd: estimate.totalUsd, strongWarning } });
    return describeRequest(created, file.fileName);
  }

  // Small file: the link is issued at once.
  const signed = await sign(deps, file);
  const now = new Date();
  const created = await prisma.downloadRequest.create({
    data: { ...base, status: "URL_ISSUED", urlIssuedAt: now, urlExpiresAt: new Date(signed.expiresAt), confirmedAt: now },
  });
  await writeActivity(prisma, req, { action: "DOWNLOAD_URL_ISSUED", entityType: "file", entityId: file.id, details: { sizeBytes, estimateUsd: estimate.totalUsd } });
  return describeRequest(created, file.fileName, { url: signed.url, expiresAt: signed.expiresAt });
}

// ───────────── POST /downloads/:id/confirm ─────────────
export async function confirmDownload(deps: DownloadDeps, user: User, req: Request, requestId: string, _body: DownloadConfirm) {
  const { prisma } = deps;
  const dr = await loadOwned(prisma, requestId, user.id);

  if (dr.status === "URL_ISSUED") throw new ConflictError("A link was already issued for this request. Make a new request to get another link");
  if (dr.status !== "AWAITING_CONFIRM") throw new ConflictError(`This request is ${dr.status.toLowerCase().replace("_", " ")}`);
  if (Date.now() - dr.createdAt.getTime() > CONFIRM_WINDOW_MS) {
    await prisma.downloadRequest.update({ where: { id: dr.id }, data: { status: "EXPIRED" } });
    throw new AppError(410, "This request expired. Please ask for the file again", "EXPIRED");
  }

  const file = await prisma.file.findUnique({ where: { id: dr.fileId } });
  if (!file || file.status !== "ACTIVE") throw new ConflictError("This file is not available for download any more");
  await assertWithinMonthlyLimit(deps, user.id, Number(dr.sizeBytes));

  // One confirm only: the status change is the lock.
  const lock = await prisma.downloadRequest.updateMany({ where: { id: dr.id, status: "AWAITING_CONFIRM" }, data: { status: "URL_ISSUED" } });
  if (lock.count !== 1) throw new ConflictError("This request was already used");

  const signed = await sign(deps, file);
  const now = new Date();
  const updated = await prisma.downloadRequest.update({
    where: { id: dr.id },
    data: { confirmedAt: now, urlIssuedAt: now, urlExpiresAt: new Date(signed.expiresAt) },
  });
  await writeActivity(prisma, req, { action: "DOWNLOAD_URL_ISSUED", entityType: "file", entityId: file.id, details: { sizeBytes: Number(dr.sizeBytes), estimateUsd: num(dr.estimateTotalUsd) } });
  return describeRequest(updated, file.fileName, { url: signed.url, expiresAt: signed.expiresAt });
}

// ───────────── POST /downloads/:id/cancel ─────────────
export async function cancelDownload(deps: DownloadDeps, user: User, req: Request, requestId: string) {
  const { prisma } = deps;
  const dr = await loadOwned(prisma, requestId, user.id);
  if (dr.status !== "AWAITING_CONFIRM" && dr.status !== "ESTIMATED") {
    throw new ConflictError("Only a request that has not been used yet can be cancelled. A link that was already issued cannot be called back");
  }
  await prisma.downloadRequest.update({ where: { id: dr.id }, data: { status: "CANCELLED" } });
  await writeActivity(prisma, req, { action: "DOWNLOAD_CANCELLED", entityType: "file", entityId: dr.fileId });
  return { requestId: dr.id, status: "CANCELLED" as const };
}

// ───────────── GET /downloads (mine) ─────────────
export async function listDownloads(deps: DownloadDeps, user: User, q: { status?: string; cursor?: string; limit: number }) {
  const rows = await deps.prisma.downloadRequest.findMany({
    where: { userId: user.id, ...(q.status ? { status: q.status as DownloadRequest["status"] } : {}) },
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    take: q.limit + 1,
    ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
    include: { file: { select: { fileName: true } } },
  });
  const page = rows.slice(0, q.limit);
  return {
    items: page.map((r) => describeRequest(r, r.file.fileName)),
    nextCursor: rows.length > q.limit ? page[page.length - 1]?.id ?? null : null,
  };
}

async function loadOwned(prisma: PrismaClient, id: string, userId: string): Promise<DownloadRequest> {
  const dr = await prisma.downloadRequest.findUnique({ where: { id } }).catch(() => null);
  if (!dr) throw new NotFoundError("Download request");
  if (dr.userId !== userId) throw new ForbiddenError("This request belongs to someone else");
  return dr;
}
