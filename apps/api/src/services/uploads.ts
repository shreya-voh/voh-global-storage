import { createHash, randomUUID } from "node:crypto";
import type { Request } from "express";
import type { PartsRequest, CompleteRequest, UploadStart } from "@gs/contracts";
import { Prisma, type File as DbFile, type PrismaClient, type UploadSession } from "@gs/database";
import type { Env } from "../lib/env";
import { classifyFile, safeContentType } from "../lib/fileTypes";
import { ConflictError, ForbiddenError, NotFoundError, PayloadTooLargeError, ValidationError } from "../lib/errors";
import { assertFolder, ensureFolderPath } from "../lib/folders";
import { buildKey } from "../lib/keys";
import { GIB, MIB, expectedPartSize, partSizeFor, totalPartsFor } from "../lib/multipart";
import { ORIGINAL_STORAGE_CLASS, type PartInfo, type Storage, type StorageClassName } from "../lib/s3";
import { writeActivity } from "./audit";

/**
 * Upload logic (technical document, Sections 9.4 and 12).
 * The API NEVER receives file bytes. It only:
 *   1. decides the S3 key and records the upload in the database,
 *   2. starts the multipart upload in S3,
 *   3. signs short-lived links so the browser can send the parts straight to S3,
 *   4. at the end, asks S3 what it really stored and only then marks the file ACTIVE.
 */

export interface UploadDeps {
  prisma: PrismaClient;
  env: Env;
  storage: Storage;
}
export interface SessionUser {
  id: string;
  email: string;
  displayName: string;
}

type SessionWithFile = UploadSession & { file: DbFile };

const sha256Hex = (s: string) => createHash("sha256").update(s).digest("hex");
const normEtag = (e: string) => e.replace(/"/g, "");

function describe(s: UploadSession, fileId: string, resumed: boolean) {
  return {
    uploadId: s.id,
    fileId,
    mode: s.mode,
    partSizeBytes: s.partSizeBytes,
    totalParts: s.totalParts,
    resumed,
  };
}

async function loadOwned(prisma: PrismaClient, uploadId: string, userId: string): Promise<SessionWithFile> {
  const session = await prisma.uploadSession
    .findUnique({ where: { id: uploadId }, include: { file: true } })
    .catch(() => null);
  if (!session) throw new NotFoundError("Upload");
  if (session.userId !== userId) throw new ForbiddenError("This upload belongs to someone else");
  return session;
}

/** An upload that S3 no longer knows (for example the 7-day cleanup removed it) cannot continue. */
async function markExpired(prisma: PrismaClient, s: SessionWithFile, reason: string): Promise<void> {
  await prisma.$transaction([
    prisma.uploadSession.update({ where: { id: s.id }, data: { status: "EXPIRED", failureReason: reason } }),
    prisma.file.updateMany({ where: { id: s.fileId, status: "UPLOADING" }, data: { status: "FAILED" } }),
  ]);
}

// ───────────────────────────── POST /uploads ─────────────────────────────
/** opts.archiveItemId links this upload to an archive checklist item (manual archive flow). */
export interface StartOptions {
  archiveItemId?: string;
  source?: "UPLOAD" | "ARCHIVE";
}

export async function startUpload(deps: UploadDeps, user: SessionUser, req: Request, body: UploadStart, opts: StartOptions = {}) {
  const { prisma, env, storage } = deps;

  if (body.sizeBytes > env.UPLOAD_MAX_FILE_SIZE_GB * GIB) {
    throw new PayloadTooLargeError(`Files can be at most ${env.UPLOAD_MAX_FILE_SIZE_GB} GB`);
  }
  const kind = classifyFile(body.fileName); 
  const contentType = safeContentType(body.contentType);

  const fileName = body.fileName;
  // Folders typed by the person are created when they do not exist yet (unlimited nesting).
  const parentId = await assertFolder(prisma, body.folderId);
  const folderId = await ensureFolderPath(prisma, user.id, parentId, body.dirPath);
  const fingerprint = sha256Hex(`${folderId ?? "root"}|${fileName.toLowerCase()}|${body.sizeBytes}|${body.lastModified}`);
  const mode = body.sizeBytes <= env.S3_MULTIPART_THRESHOLD_MB * MIB ? "SINGLE" : "MULTIPART";
  const storageClass: StorageClassName = ORIGINAL_STORAGE_CLASS;

  if (mode === "SINGLE" && env.UPLOAD_PART_CHECKSUM && !body.checksumSha256) {
    throw new ValidationError("checksumSha256 is required for this upload");
  }

  // 1. Same person, same file, still open? Then continue it instead of starting again.
  const open = await prisma.uploadSession.findFirst({
    where: { userId: user.id, clientFileFingerprint: fingerprint, status: "ACTIVE" },
    include: { file: true },
  });
  if (open) {
    if (open.mode === "MULTIPART") {
      const parts = open.s3UploadId ? await storage.listParts(open.file.s3Key, open.s3UploadId) : null;
      if (parts !== null) return { status: 200, body: describe(open, open.fileId, true) };
      await markExpired(prisma, open, "S3 no longer has this upload");
    } else {
      const put = await storage.presignPut(open.file.s3Key, open.file.contentType, body.checksumSha256, open.file.storageClass as StorageClassName);
      return { status: 200, body: { ...describe(open, open.fileId, true), put } };
    }
  }

  // 2. The name must be free in this folder (deleted and failed files do not count).
  const clash = await prisma.file.findFirst({
    where: { folderId, fileName: { equals: fileName, mode: "insensitive" }, status: { notIn: ["DELETED", "FAILED", "PURGED"] } },
    select: { id: true },
  });
  if (clash) throw new ConflictError("A file with this name already exists in this folder");
  const fileId = randomUUID();
  const key = buildKey(env.S3_KEY_PREFIX, fileId, fileName);

  // 3. Start the upload in S3 FIRST. If the database step fails afterwards we abort it again.
  const partSizeBytes = mode === "MULTIPART" ? partSizeFor(body.sizeBytes, env.S3_PART_SIZE_MB) : null;
  const totalParts = mode === "MULTIPART" ? totalPartsFor(body.sizeBytes, partSizeBytes!) : null;
  const s3UploadId = mode === "MULTIPART" ? await storage.createMultipart(key, contentType, env.UPLOAD_PART_CHECKSUM, storageClass) : null;

  const fileData = {
    id: fileId,
    folderId,
    fileName,
    kind,
    contentType,
    sizeBytes: BigInt(body.sizeBytes),
    s3Bucket: storage.bucket,
    s3Key: key,
    s3VersionId: null,
    storageClass,
    checksumSha256: null,
    checksumType: null,
    etag: null,
    status: "UPLOADING" as const,
    tags: [...new Set(body.tags.map((t) => t.toLowerCase()))],
    uploadedById: user.id,
    uploadedAt: null,
    verifiedAt: null,
    deletedAt: null,
    deletedById: null,
    source: opts.source ?? ("UPLOAD" as const),
    localLastModified: new Date(body.lastModified),
  };

  let created: { file: DbFile; session: UploadSession };
  try {
    created = await prisma.$transaction(async (tx) => {
      const file = await tx.file.create({ data: fileData });
      const session = await tx.uploadSession.create({
        data: { fileId: file.id, userId: user.id, s3UploadId, mode, partSizeBytes, totalParts, clientFileFingerprint: fingerprint, archiveJobItemId: opts.archiveItemId ?? null },
      });
      return { file, session };
    });
  } catch (e) {
    if (s3UploadId) await storage.abortMultipart(key, s3UploadId).catch(() => undefined);
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      throw new ConflictError("A file with this name already exists in this folder");
    }
    throw e;
  }

  await writeActivity(prisma, req, {
    action: "UPLOAD_STARTED",
    entityType: "file",
    entityId: created.file.id,
    details: { mode, sizeBytes: body.sizeBytes, folderId },
  });

  const put = mode === "SINGLE" ? await storage.presignPut(key, contentType, body.checksumSha256, storageClass) : undefined;
  return { status: 201, body: { ...describe(created.session, created.file.id, false), ...(put ? { put } : {}) } };
}

// ───────────────────────────── GET /uploads/:id ─────────────────────────────
export async function getUpload(deps: UploadDeps, user: SessionUser, uploadId: string) {
  const { prisma, storage } = deps;
  const s = await loadOwned(prisma, uploadId, user.id);
  const base = {
    uploadId: s.id,
    fileId: s.fileId,
    status: s.status,
    mode: s.mode,
    partSizeBytes: s.partSizeBytes,
    totalParts: s.totalParts,
  };
  if (s.status !== "ACTIVE") return { ...base, parts: [] as PartInfo[] };

  if (s.mode === "SINGLE") return { ...base, parts: [] as PartInfo[] };

  const parts = s.s3UploadId ? await storage.listParts(s.file.s3Key, s.s3UploadId) : null;
  if (parts === null) {
    await markExpired(prisma, s, "S3 no longer has this upload");
    return { ...base, status: "EXPIRED" as const, parts: [] as PartInfo[] };
  }
  return { ...base, parts: parts.map((p) => ({ partNumber: p.partNumber, size: p.size, checksumSha256: p.checksumSha256 })) };
}

// ───────────────────────────── POST /uploads/:id/parts ─────────────────────────────
export async function signParts(deps: UploadDeps, user: SessionUser, uploadId: string, body: PartsRequest) {
  const { prisma, env, storage } = deps;
  const s = await loadOwned(prisma, uploadId, user.id);
  if (s.status !== "ACTIVE") throw new ConflictError(`This upload is ${s.status.toLowerCase()}`);
  if (s.mode !== "MULTIPART" || !s.s3UploadId || !s.totalParts) throw new ConflictError("This upload has no parts (it is a single upload)");

  const seen = new Set<number>();
  for (const p of body.parts) {
    if (p.partNumber > s.totalParts) throw new ValidationError(`Part ${p.partNumber} is beyond the last part (${s.totalParts})`);
    if (seen.has(p.partNumber)) throw new ValidationError(`Part ${p.partNumber} is listed twice`);
    seen.add(p.partNumber);
    if (env.UPLOAD_PART_CHECKSUM && !p.checksumSha256) throw new ValidationError(`Part ${p.partNumber} needs a checksumSha256`);
  }

  const urls = await Promise.all(
    body.parts.map(async (p) => ({
      partNumber: p.partNumber,
      ...(await storage.presignPart(s.file.s3Key, s.s3UploadId!, p.partNumber, p.checksumSha256)),
    }))
  );
  await prisma.uploadSession.update({ where: { id: s.id }, data: { lastActivityAt: new Date() } });
  return { urls };
}

// ───────────────────────────── POST /uploads/:id/complete ─────────────────────────────
export async function completeUpload(deps: UploadDeps, user: SessionUser, req: Request, uploadId: string, body: CompleteRequest) {
  const { prisma, storage } = deps;
  const s = await loadOwned(prisma, uploadId, user.id);

  if (s.status === "COMPLETED") return { fileId: s.fileId, status: "ACTIVE" as const }; // safe to call twice
  if (s.status !== "ACTIVE") throw new ConflictError(`This upload is ${s.status.toLowerCase()}`);

  // Only one "complete" at a time.
  const lock = await prisma.uploadSession.updateMany({ where: { id: s.id, status: "ACTIVE" }, data: { status: "COMPLETING", lastActivityAt: new Date() } });
  if (lock.count !== 1) throw new ConflictError("This upload is already being completed");
  const unlock = () => prisma.uploadSession.update({ where: { id: s.id }, data: { status: "ACTIVE" } });
  const key = s.file.s3Key;
  const sizeBytes = Number(s.file.sizeBytes);

  try {
    if (s.mode === "MULTIPART") {
      const listed = s.s3UploadId ? await storage.listParts(key, s.s3UploadId) : null;
      if (listed === null && !(await storage.head(key))) {
        await markExpired(prisma, { ...s, status: "COMPLETING" }, "S3 no longer has this upload");
        throw new ConflictError("This upload no longer exists in storage. Please start it again");
      }
      // listed === null but the object exists: an earlier "complete" finished in S3 and only our
      // database step was lost. Skip straight to the final check below.
      const parts = listed ?? [];
      const alreadyAssembled = listed === null;

      // Check against what S3 holds, not against what the browser says.
      const total = s.totalParts ?? 0;
      const byNumber = new Map(parts.map((p) => [p.partNumber, p]));
      const missing: number[] = [];
      for (let n = 1; n <= total; n++) if (!byNumber.has(n)) missing.push(n);
      if (!alreadyAssembled && missing.length > 0) {
        await unlock();
        throw new ConflictError(`Parts are missing: ${missing.slice(0, 10).join(", ")}${missing.length > 10 ? ` and ${missing.length - 10} more` : ""}`);
      }
      const wrongSize = alreadyAssembled ? undefined : parts.find((p) => p.size !== expectedPartSize(p.partNumber, sizeBytes, s.partSizeBytes ?? 0));
      if (wrongSize) {
        await unlock();
        throw new ConflictError(`Part ${wrongSize.partNumber} has the wrong size. Send that part again`);
      }
      if (body.parts && !alreadyAssembled) {
        for (const claimed of body.parts) {
          const real = byNumber.get(claimed.partNumber);
          if (!real || normEtag(real.etag) !== normEtag(claimed.etag)) {
            await unlock();
            throw new ValidationError(`Part ${claimed.partNumber} does not match what storage received`);
          }
        }
      }

      if (!alreadyAssembled) {
        try {
          await storage.completeMultipart(key, s.s3UploadId!, parts);
        } catch (e) {
          await unlock();
          throw e;
        }
      }
    }

    // Final proof: ask S3 what it really stored.
    const info = await storage.head(key);
    const problem =
      !info ? "The file is not in storage"
      : info.size !== sizeBytes ? `Stored size ${info.size} is different from the expected ${sizeBytes}`
      : info.storageClass !== s.file.storageClass ? `Stored as ${info.storageClass} instead of ${s.file.storageClass}`
      : info.encryption !== "aws:kms" ? "The file is not encrypted with the KMS key"
      : null;
    if (problem) {
      await prisma.$transaction([
        prisma.uploadSession.update({ where: { id: s.id }, data: { status: "FAILED", failureReason: problem } }),
        prisma.file.update({ where: { id: s.fileId }, data: { status: "FAILED" } }),
      ]);
      if (s.archiveJobItemId) {
        await prisma.archiveJobItem.update({ where: { id: s.archiveJobItemId }, data: { status: "FAILED", failureReason: problem } });
      }
      await writeActivity(prisma, req, { action: "UPLOAD_FAILED", result: "FAILED", entityType: "file", entityId: s.fileId, details: { reason: problem } });
      throw new ConflictError(`The upload could not be verified. ${problem}`);
    }

    const now = new Date();
    await prisma.$transaction([
      prisma.file.update({
        where: { id: s.fileId },
        data: {
          status: "ACTIVE",
          uploadedAt: now,
          verifiedAt: now,
          s3VersionId: info!.versionId ?? null,
          etag: info!.etag ? normEtag(info!.etag) : null,
          checksumSha256: info!.checksumSha256 ?? null,
          checksumType: info!.checksumSha256 ? (info!.checksumType === "FULL_OBJECT" ? "FULL_OBJECT" : "COMPOSITE") : null,
        },
      }),
      prisma.uploadSession.update({ where: { id: s.id }, data: { status: "COMPLETED", completedAt: now } }),
      ...(s.archiveJobItemId
        ? [prisma.archiveJobItem.update({ where: { id: s.archiveJobItemId }, data: { status: "UPLOADED", checksumSha256: info!.checksumSha256 ?? null, failureReason: null } })]
        : []),
    ]);
    await writeActivity(prisma, req, {
      action: "UPLOAD_COMPLETED",
      entityType: "file",
      entityId: s.fileId,
      details: { mode: s.mode, sizeBytes },
    });
    return { fileId: s.fileId, status: "ACTIVE" as const };
  } catch (e) {
    // Any unexpected failure leaves the upload open so the user can try "complete" again.
    const now = await prisma.uploadSession.findUnique({ where: { id: s.id }, select: { status: true } });
    if (now?.status === "COMPLETING") await unlock().catch(() => undefined);
    throw e;
  }
}

// ───────────────────────────── DELETE /uploads/:id ─────────────────────────────
export async function abortUpload(deps: UploadDeps, user: SessionUser, req: Request, uploadId: string) {
  const { prisma, storage } = deps;
  const s = await loadOwned(prisma, uploadId, user.id);
  if (s.status === "COMPLETED") throw new ConflictError("This upload is finished. Delete the file instead");
  if (s.status === "COMPLETING") throw new ConflictError("This upload is being completed right now");
  if (s.status === "ABORTED") return { status: "ABORTED" as const };

  if (s.mode === "MULTIPART" && s.s3UploadId) await storage.abortMultipart(s.file.s3Key, s.s3UploadId);
  await prisma.$transaction([
    prisma.uploadSession.update({ where: { id: s.id }, data: { status: "ABORTED" } }),
    prisma.file.updateMany({ where: { id: s.fileId, status: "UPLOADING" }, data: { status: "FAILED" } }),
    ...(s.archiveJobItemId
      ? [prisma.archiveJobItem.updateMany({ where: { id: s.archiveJobItemId, status: "UPLOADING" }, data: { status: "PENDING" } })]
      : []),
  ]);
  await writeActivity(prisma, req, { action: "UPLOAD_ABORTED", entityType: "file", entityId: s.fileId });
  return { status: "ABORTED" as const };
}

