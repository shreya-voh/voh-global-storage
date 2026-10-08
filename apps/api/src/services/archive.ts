import type { Request } from "express";
import { ItemName, type ArchiveConfirm, type ArchiveItemVerify, type ArchiveItemsAdd, type ArchiveJobCreate, type UploadStart } from "@gs/contracts";
import { Prisma, type ArchiveJob, type ArchiveJobItem, type PrismaClient } from "@gs/database";
import type { Env } from "../lib/env";
import { guessContentType } from "../lib/fileTypes";
import { AppError, ConflictError, ForbiddenError, NotFoundError, ValidationError } from "../lib/errors";
import { assertFolder, ensureFolderPath, pathText, pathsFor } from "../lib/folders";
import { GIB } from "../lib/multipart";
import type { Storage } from "../lib/s3";
import { writeActivity } from "./audit";
import { startUpload, type SessionUser } from "./uploads";

/**
 * Archive of a finished local folder (technical document, Section 13). The folder structure is kept as it is. It is a MANUAL upload by the team:
 *   1. the browser lists the files of the synced SharePoint folder -> the CHECKLIST (items),
 *   2. every file is uploaded with the normal upload flow, directly to S3,
 *   3. every file is VERIFIED (S3 confirmed it, and the local file did not change while uploading),
 *   4. the system gives a REPORT (file count, total size); the team compares it with SharePoint BY HAND,
 *   5. the team removes the SharePoint copy by hand and confirms here by typing the folder name.
 * The system never connects to SharePoint and never deletes anything there.
 */

export interface ArchiveDeps {
  prisma: PrismaClient;
  env: Env;
  storage: Storage;
}

const OPEN: ArchiveJob["status"][] = ["PREPARING", "IN_PROGRESS"];

/**
 * Folder names and file name from a path in the selected folder ("Day 1/Camera A/clip.mov").
 * Every part must be an allowed name (no slashes or control characters, not "." or "..").
 */
function splitPath(rel: string): { dirPath: string[]; fileName: string } {
  const parts = rel.replace(/\\/g, "/").split("/").map((s) => s.trim()).filter((s) => s !== "" && s !== ".");
  if (parts.length === 0 || parts.length > 51) throw new ValidationError("Invalid file path");
  for (const p of parts) {
    const r = ItemName.safeParse(p);
    if (!r.success) throw new ValidationError(r.error.issues[0]?.message ?? "Invalid file path");
  }
  const fileName = parts.pop()!;
  return { dirPath: parts, fileName };
}

async function loadJob(prisma: PrismaClient, id: string, owner?: string) {
  const job = await prisma.archiveJob
    .findUnique({ where: { id }, include: { folder: { select: { id: true, name: true } }, startedBy: { select: { id: true, displayName: true } } } })
    .catch(() => null);
  if (!job) throw new NotFoundError("Archive job");
  if (owner && job.startedById !== owner) throw new ForbiddenError("This archive job belongs to someone else");
  return job;
}

async function loadItem(prisma: PrismaClient, jobId: string, itemId: string) {
  const item = await prisma.archiveJobItem.findUnique({ where: { id: itemId }, include: { file: true } }).catch(() => null);
  if (!item || item.jobId !== jobId) throw new NotFoundError("Archive item");
  return item;
}

const serializeItem = (i: ArchiveJobItem) => ({
  id: i.id,
  relativePath: i.relativePath,
  sizeBytes: i.sizeBytes.toString(),
  status: i.status,
  attempts: i.attempts,
  failureReason: i.failureReason,
  verifiedAt: i.verifiedAt,
});

type JobWithRefs = Awaited<ReturnType<typeof loadJob>>;
const serializeJob = (j: JobWithRefs, folderPath = j.folder.name) => ({
  id: j.id,
  status: j.status,
  localFolderName: j.localFolderName,
  totalItems: j.totalItems,
  totalBytes: j.totalBytes.toString(),
  verifiedItems: j.verifiedItems,
  failedItems: j.failedItems,
  folder: { id: j.folder.id, name: j.folder.name, path: folderPath },
  startedBy: j.startedBy,
  createdAt: j.createdAt,
  cleanupConfirmedAt: j.cleanupConfirmedAt,
});

/** Recount the items and move the job to VERIFIED when every single file is verified. */
export async function refreshJob(prisma: PrismaClient, jobId: string): Promise<void> {
  const groups = await prisma.archiveJobItem.groupBy({ by: ["status"], where: { jobId }, _count: { _all: true }, _sum: { sizeBytes: true } });
  const count = (s: string) => groups.find((g) => g.status === s)?._count._all ?? 0;
  const total = groups.reduce((n, g) => n + g._count._all, 0);
  const totalBytes = groups.reduce((n, g) => n + (g._sum.sizeBytes ?? 0n), 0n);
  const verified = count("VERIFIED");
  const job = await prisma.archiveJob.findUniqueOrThrow({ where: { id: jobId }, select: { status: true } });
  await prisma.archiveJob.update({
    where: { id: jobId },
    data: {
      totalItems: total,
      totalBytes,
      verifiedItems: verified,
      failedItems: count("FAILED"),
      ...(job.status === "IN_PROGRESS" && total > 0 && verified === total ? { status: "VERIFIED" as const } : {}),
    },
  });
}

// ───────────── POST /archive-jobs ─────────────
export async function createJob(deps: ArchiveDeps, user: SessionUser, req: Request, body: ArchiveJobCreate) {
  const { prisma } = deps;
  const parentId = await assertFolder(prisma, body.parentFolderId);
  // The local folder becomes a folder here with the same name (reused when it already exists).
  const folderId = (await ensureFolderPath(prisma, user.id, parentId, [body.localFolderName]))!;

  try {
    const job = await prisma.archiveJob.create({ data: { folderId, localFolderName: body.localFolderName, startedById: user.id } });
    await writeActivity(prisma, req, { action: "ARCHIVE_STARTED", entityType: "archive_job", entityId: job.id, details: { folderId, plannedItems: body.itemCount } });
    return { jobId: job.id, folderId };
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      throw new ConflictError("There is already an open archive job for this folder. Finish or cancel it first");
    }
    throw e;
  }
}

// ───────────── POST /archive-jobs/:id/items ─────────────
export async function addItems(deps: ArchiveDeps, user: SessionUser, jobId: string, body: ArchiveItemsAdd) {
  const { prisma, env } = deps;
  const job = await loadJob(prisma, jobId, user.id);
  if (!OPEN.includes(job.status)) throw new ConflictError(`This archive job is ${job.status.toLowerCase()}`);

  const rejected: { relativePath: string; reason: string }[] = [];
  const accepted: Prisma.ArchiveJobItemCreateManyInput[] = [];
  const seen = new Set<string>();
  const already = new Set(
    (await prisma.archiveJobItem.findMany({ where: { jobId, relativePath: { in: body.items.map((i) => i.relativePath) } }, select: { relativePath: true } })).map((i) => i.relativePath)
  );

  for (const it of body.items) {
    const reject = (reason: string) => rejected.push({ relativePath: it.relativePath, reason });
    if (already.has(it.relativePath)) { reject("Already in the checklist"); continue; }
    if (it.sizeBytes > env.UPLOAD_MAX_FILE_SIZE_GB * GIB) { reject(`Larger than ${env.UPLOAD_MAX_FILE_SIZE_GB} GB`); continue; }
    try {
      splitPath(it.relativePath);
    } catch (e) {
      reject(e instanceof AppError ? e.message : "Invalid path");
      continue;
    }
    // Names are compared ignoring upper/lower case, like on Windows.
    const same = it.relativePath.toLowerCase();
    if (seen.has(same)) { reject("Another file in this list has the same name"); continue; }
    seen.add(same);
    accepted.push({ jobId, relativePath: it.relativePath, sizeBytes: BigInt(it.sizeBytes), localLastModified: new Date(it.lastModified) });
  }

  if (accepted.length > 0) await prisma.archiveJobItem.createMany({ data: accepted, skipDuplicates: true });
  await refreshJob(prisma, jobId);
  return { accepted: accepted.length, rejected };
}

// ───────────── GET /archive-jobs, /archive-jobs/:id, /archive-jobs/:id/items ─────────────
export async function listJobs(prisma: PrismaClient, q: { status?: string; folderId?: string; cursor?: string; limit: number }) {
  const rows = await prisma.archiveJob.findMany({
    where: { ...(q.status ? { status: q.status as ArchiveJob["status"] } : {}), ...(q.folderId ? { folderId: q.folderId } : {}) },
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    take: q.limit + 1,
    ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
    include: { folder: { select: { id: true, name: true } }, startedBy: { select: { id: true, displayName: true } } },
  });
  const page = rows.slice(0, q.limit);
  const paths = await pathsFor(prisma, page.map((j) => j.folderId));
  return { items: page.map((j) => serializeJob(j, pathText(paths.get(j.folderId)))), nextCursor: rows.length > q.limit ? page[page.length - 1]?.id ?? null : null };
}

export async function getJob(prisma: PrismaClient, id: string) {
  const job = await loadJob(prisma, id);
  const groups = await prisma.archiveJobItem.groupBy({ by: ["status"], where: { jobId: id }, _count: { _all: true } });
  const path = pathText((await pathsFor(prisma, [job.folderId])).get(job.folderId));
  return { ...serializeJob(job, path), counts: Object.fromEntries(groups.map((g) => [g.status, g._count._all])) };
}

export async function listItems(prisma: PrismaClient, jobId: string, q: { status?: string; cursor?: string; limit: number }) {
  await loadJob(prisma, jobId);
  const rows = await prisma.archiveJobItem.findMany({
    where: { jobId, ...(q.status ? { status: q.status as ArchiveJobItem["status"] } : {}) },
    orderBy: [{ relativePath: "asc" }, { id: "asc" }],
    take: q.limit + 1,
    ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
  });
  const page = rows.slice(0, q.limit);
  return { items: page.map(serializeItem), nextCursor: rows.length > q.limit ? page[page.length - 1]?.id ?? null : null };
}

// ───────────── POST /archive-jobs/:id/items/:itemId/upload ─────────────
export async function startItemUpload(deps: ArchiveDeps, user: SessionUser, req: Request, jobId: string, itemId: string, body: { checksumSha256?: string }) {
  const { prisma } = deps;
  const job = await loadJob(prisma, jobId, user.id);
  if (!OPEN.includes(job.status)) throw new ConflictError(`This archive job is ${job.status.toLowerCase()}`);
  const item = await loadItem(prisma, jobId, itemId);
  if (item.status === "VERIFIED") throw new ConflictError("This file is already verified");

  const { dirPath, fileName } = splitPath(item.relativePath);
  const upload: UploadStart = {
    folderId: job.folderId,
    dirPath,
    fileName,
    sizeBytes: Number(item.sizeBytes),
    contentType: guessContentType(fileName),
    lastModified: item.localLastModified.getTime(),
    tags: [],
    checksumSha256: body.checksumSha256,
  };

  try {
    const result = await startUpload(deps, user, req, upload, { archiveItemId: item.id, source: "ARCHIVE" });
    await prisma.archiveJobItem.update({ where: { id: item.id }, data: { status: "UPLOADING", fileId: (result.body as { fileId: string }).fileId, attempts: { increment: 1 }, failureReason: null } });
    if (job.status === "PREPARING") await prisma.archiveJob.update({ where: { id: jobId }, data: { status: "IN_PROGRESS" } });
    return result;
  } catch (e) {
    if (e instanceof AppError && e.statusCode < 500) {
      await prisma.archiveJobItem.update({ where: { id: item.id }, data: { status: "FAILED", failureReason: e.message } });
      await refreshJob(prisma, jobId);
    }
    throw e;
  }
}

// ───────────── POST /archive-jobs/:id/items/:itemId/verify ─────────────
export async function verifyItem(deps: ArchiveDeps, user: SessionUser, req: Request, jobId: string, itemId: string, body: ArchiveItemVerify) {
  const { prisma } = deps;
  await loadJob(prisma, jobId, user.id);
  const item = await loadItem(prisma, jobId, itemId);
  if (item.status === "VERIFIED") return { status: "VERIFIED" as const, reasons: [] as string[] };
  if (item.status !== "UPLOADED" || !item.file || item.file.status !== "ACTIVE") {
    throw new ConflictError("This file has not been uploaded and checked in storage yet");
  }

  const reasons: string[] = [];
  if (item.file.sizeBytes !== item.sizeBytes) reasons.push("The stored size is different from the checklist");
  if (body.localSizeAfter !== Number(item.sizeBytes)) reasons.push("The file changed while it was uploading (its size is different now)");
  if (body.localLastModifiedAfter !== item.localLastModified.getTime()) reasons.push("The file changed while it was uploading (its date is different now)");

  if (reasons.length > 0) {
    await prisma.$transaction([
      prisma.archiveJobItem.update({ where: { id: item.id }, data: { status: "FAILED", failureReason: reasons.join("; ") } }),
      // The stored copy may be torn, so it must not be offered to anybody.
      prisma.file.update({ where: { id: item.file.id }, data: { status: "FAILED" } }),
    ]);
    await refreshJob(prisma, jobId);
    await writeActivity(prisma, req, { action: "ARCHIVE_ITEM_FAILED", result: "FAILED", entityType: "archive_job", entityId: jobId, details: { reasons } });
    return { status: "FAILED" as const, reasons };
  }

  await prisma.archiveJobItem.update({ where: { id: item.id }, data: { status: "VERIFIED", verifiedAt: new Date(), failureReason: null, checksumSha256: item.file.checksumSha256 ?? item.checksumSha256 } });
  await refreshJob(prisma, jobId);
  return { status: "VERIFIED" as const, reasons: [] as string[] };
}

// ───────────── POST /archive-jobs/:id/cancel ─────────────
export async function cancelJob(deps: ArchiveDeps, user: SessionUser, req: Request, jobId: string) {
  const { prisma, storage } = deps;
  const job = await loadJob(prisma, jobId, user.id);
  if (job.status === "COMPLETED" || job.status === "CANCELLED") throw new ConflictError(`This archive job is already ${job.status.toLowerCase()}`);

  const sessions = await prisma.uploadSession.findMany({
    where: { status: "ACTIVE", archiveJobItem: { jobId } },
    include: { file: true },
  });
  for (const s of sessions) {
    if (s.mode === "MULTIPART" && s.s3UploadId) await storage.abortMultipart(s.file.s3Key, s.s3UploadId).catch(() => undefined);
  }
  await prisma.$transaction([
    prisma.uploadSession.updateMany({ where: { id: { in: sessions.map((s) => s.id) } }, data: { status: "ABORTED" } }),
    prisma.file.updateMany({ where: { id: { in: sessions.map((s) => s.fileId) }, status: "UPLOADING" }, data: { status: "FAILED" } }),
    prisma.archiveJobItem.updateMany({ where: { jobId, status: "UPLOADING" }, data: { status: "PENDING" } }),
    prisma.archiveJob.update({ where: { id: jobId }, data: { status: "CANCELLED" } }),
  ]);
  await writeActivity(prisma, req, { action: "ARCHIVE_CANCELLED", entityType: "archive_job", entityId: jobId });
  return { status: "CANCELLED" as const };
}

// ───────────── GET /archive-jobs/:id/report ─────────────
const csvCell = (v: string | number | null | undefined): string => {
  let s = v === null || v === undefined ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // stops spreadsheet programs from running a cell as a formula
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export async function getReport(prisma: PrismaClient, jobId: string, format: "json" | "csv") {
  const job = await loadJob(prisma, jobId);
  if (job.status !== "VERIFIED" && job.status !== "COMPLETED") throw new ConflictError("The report is available when every file is verified");
  const items = await prisma.archiveJobItem.findMany({ where: { jobId, status: "VERIFIED" }, orderBy: { relativePath: "asc" } });
  await prisma.archiveJob.update({ where: { id: jobId }, data: { reportGeneratedAt: new Date() } });

  const totalBytes = items.reduce((n, i) => n + i.sizeBytes, 0n);
  if (format === "csv") {
    const lines = ["relative_path,size_bytes,checksum_sha256,verified_at"];
    for (const i of items) lines.push([i.relativePath, i.sizeBytes.toString(), i.checksumSha256, i.verifiedAt?.toISOString()].map(csvCell).join(","));
    return { csv: lines.join("\r\n") + "\r\n", fileCount: items.length };
  }
  return {
    job: serializeJob(job),
    totals: { files: items.length, bytes: totalBytes.toString() },
    how_to_check: "Compare the number of files and the total size with the SharePoint folder. Remove the SharePoint copy only when they match.",
    items: items.map(serializeItem),
  };
}

// ───────────── POST /archive-jobs/:id/confirm-cleanup ─────────────
export async function confirmCleanup(deps: ArchiveDeps, user: SessionUser, req: Request, jobId: string, body: ArchiveConfirm) {
  const { prisma } = deps;
  const job = await loadJob(prisma, jobId, user.id);
  if (job.status !== "VERIFIED") throw new ConflictError("Every file must be verified before the archive can be completed");
  if (body.typedFolderName !== job.localFolderName) throw new ValidationError("The typed name does not match the folder name");

  await prisma.$transaction([
    prisma.archiveJob.update({ where: { id: jobId }, data: { status: "COMPLETED", cleanupConfirmedById: user.id, cleanupConfirmedAt: new Date() } }),
  ]);
  await writeActivity(prisma, req, { action: "ARCHIVE_COMPLETED", entityType: "archive_job", entityId: jobId, details: { note: body.note ?? null, files: job.verifiedItems } });
  return { status: "COMPLETED" as const };
}
