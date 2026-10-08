import { Router } from "express";
import { FileListQuery, FileUpdate } from "@gs/contracts";
import { Prisma, type PrismaClient } from "@gs/database";
import type { AppDeps } from "../deps";
import { ConflictError, ForbiddenError, NotFoundError } from "../lib/errors";
import { assertFolder, nameTaken, pathsFor } from "../lib/folders";
import { asyncHandler, currentUser, ok, parse } from "../lib/http";
import { assertCanDeleteOrRestore } from "../services/access";
import { writeActivity } from "../services/audit";

/**
 * What the browser may see of a file. S3 bucket, key and version are NOT included:
 * they are only used on the server to create short-lived links.
 */
const fileSelect = {
  id: true,
  fileName: true,
  folderId: true,
  kind: true,
  contentType: true,
  sizeBytes: true,
  status: true,
  tags: true,
  description: true,
  sensitivity: true,
  uploadedAt: true,
  uploadedById: true,
  deletedAt: true,
  uploadedBy: { select: { id: true, displayName: true } },
} satisfies Prisma.FileSelect;

type FileRow = Prisma.FileGetPayload<{ select: typeof fileSelect }>;

/** Adds the folder path ("Events / 2026") to each file, with one database query for the whole list. */
export async function serializeFiles(prisma: PrismaClient, rows: FileRow[]) {
  const paths = await pathsFor(prisma, rows.map((r) => r.folderId).filter((x): x is string => Boolean(x)));
  return rows.map((f) => ({ ...f, sizeBytes: f.sizeBytes.toString(), path: f.folderId ? paths.get(f.folderId) ?? [] : [] }));
}

const SORT: Record<string, Prisma.FileOrderByWithRelationInput[]> = {
  name: [{ fileName: "asc" }, { id: "asc" }],
  "-name": [{ fileName: "desc" }, { id: "asc" }],
  date: [{ uploadedAt: "asc" }, { id: "asc" }],
  "-date": [{ uploadedAt: "desc" }, { id: "asc" }],
  size: [{ sizeBytes: "asc" }, { id: "asc" }],
  "-size": [{ sizeBytes: "desc" }, { id: "asc" }],
};

export function filesRouter({ prisma, env }: AppDeps): Router {
  const r = Router();

  const one = async (row: FileRow) => (await serializeFiles(prisma, [row]))[0]!;

  /** Browse and search. Everyone sees all ACTIVE files. Unfinished or deleted files are shown only to their uploader. */
  r.get(
    "/files",
    asyncHandler(async (req, res) => {
      const q = parse(FileListQuery, req.query);
      const me = currentUser(req);

      const status = q.status ?? "ACTIVE";
      const where: Prisma.FileWhereInput = {
        status,
        ...(q.folderId ? { folderId: q.folderId === "root" ? null : q.folderId } : {}),
        kind: q.kind,
        uploadedById: status !== "ACTIVE" ? me.id : q.uploader,
        ...(q.tag ? { tags: { has: q.tag.toLowerCase() } } : {}),
        ...(q.q ? { OR: [{ fileName: { contains: q.q, mode: "insensitive" } }, { tags: { has: q.q.toLowerCase() } }] } : {}),
      };

      const rows = await prisma.file.findMany({
        where,
        orderBy: SORT[q.sort] ?? SORT["-date"]!,
        take: q.limit + 1,
        ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
        select: fileSelect,
      });
      const page = rows.slice(0, q.limit);
      ok(res, {
        items: await serializeFiles(prisma, page),
        nextCursor: rows.length > q.limit ? page[page.length - 1]?.id ?? null : null,
      });
    })
  );

  r.get(
    "/files/:id",
    asyncHandler(async (req, res) => {
      const me = currentUser(req);
      ok(res, await one(await findVisible(String(req.params.id), me.id)));
    })
  );

  /**
   * Tags, description and sensitivity: any signed-in user may edit them.
   * Renaming or moving a file: only the person who uploaded it. Database only; the stored object does not change.
   */
  r.patch(
    "/files/:id",
    asyncHandler(async (req, res) => {
      const me = currentUser(req);
      const body = parse(FileUpdate, req.body);
      const file = await findVisible(String(req.params.id), me.id);

      const renaming = body.fileName !== undefined || body.folderId !== undefined;
      if (renaming && file.uploadedById !== me.id) throw new ForbiddenError("Only the person who uploaded this file can rename or move it");
      const folderId = body.folderId === undefined ? file.folderId : await assertFolder(prisma, body.folderId);
      const fileName = body.fileName ?? file.fileName;
      if (renaming && file.status === "ACTIVE") {
        const clash = await prisma.file.findFirst({
          where: { id: { not: file.id }, folderId, fileName: { equals: fileName, mode: "insensitive" }, status: { notIn: ["DELETED", "FAILED", "PURGED"] } },
          select: { id: true },
        });
        if (clash) throw nameTaken("file");
      }

      const { fileName: _n, folderId: _f, ...rest } = body;
      void _n;
      void _f;
      try {
        const updated = await prisma.file.update({
          where: { id: file.id },
          data: { ...rest, ...(renaming ? { fileName, folderId } : {}), ...(body.tags ? { tags: body.tags.map((t) => t.toLowerCase()) } : {}) },
          select: fileSelect,
        });
        await writeActivity(prisma, req, { action: "FILE_UPDATED", entityType: "file", entityId: file.id, details: { fields: Object.keys(body) } });
        ok(res, await one(updated));
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") throw nameTaken("file");
        throw e;
      }
    })
  );

  /**
   * Soft delete: the DATABASE changes, the S3 object is not touched. Only the uploader may do it.
   * (This lets the API role have no delete right on S3 at all.)
   */
  r.delete(
    "/files/:id",
    asyncHandler(async (req, res) => {
      const me = currentUser(req);
      const file = await findVisible(String(req.params.id), me.id);
      assertCanDeleteOrRestore(me.id, file);
      if (file.status === "DELETED") throw new ConflictError("This file is already deleted");
      await prisma.file.update({ where: { id: file.id }, data: { status: "DELETED", deletedAt: new Date(), deletedById: me.id } });
      await writeActivity(prisma, req, {
        action: "FILE_DELETED",
        entityType: "file",
        entityId: file.id,
        details: typeof req.query.reason === "string" ? { reason: req.query.reason.slice(0, 200) } : undefined,
      });
      ok(res, { status: "DELETED" });
    })
  );

  r.post(
    "/files/:id/restore",
    asyncHandler(async (req, res) => {
      const me = currentUser(req);
      const file = await prisma.file.findUnique({ where: { id: String(req.params.id) }, select: fileSelect }).catch(() => null);
      if (!file || file.status === "PURGED") throw new NotFoundError("File");
      assertCanDeleteOrRestore(me.id, file);
      if (file.status !== "DELETED") throw new ConflictError("This file is not deleted");
      const days = (Date.now() - (file.deletedAt?.getTime() ?? 0)) / 86_400_000;
      if (days > env.RETENTION_DAYS) {
        throw new ConflictError(`The restore window of ${env.RETENTION_DAYS} days has passed. Ask the technical owner.`);
      }
      // The folder may have been deleted or the name used again in the meantime.
      const taken = await prisma.file.findFirst({
        where: { id: { not: file.id }, folderId: file.folderId, fileName: { equals: file.fileName, mode: "insensitive" }, status: { notIn: ["DELETED", "FAILED", "PURGED"] } },
        select: { id: true },
      });
      if (taken) throw new ConflictError("A file with this name now exists in the folder. Rename that file or this one first");
      const restored = await prisma.file.update({
        where: { id: file.id },
        data: { status: "ACTIVE", deletedAt: null, deletedById: null },
        select: fileSelect,
      });
      await writeActivity(prisma, req, { action: "FILE_RESTORED", entityType: "file", entityId: file.id });
      ok(res, await one(restored));
    })
  );

  /** A file is visible when it is ACTIVE, or when it is the caller's own (unfinished/failed/deleted). */
  async function findVisible(id: string, userId: string): Promise<FileRow> {
    const file = await prisma.file.findUnique({ where: { id }, select: fileSelect }).catch(() => null);
    if (!file || file.status === "PURGED") throw new NotFoundError("File");
    if (file.status !== "ACTIVE" && file.uploadedById !== userId) throw new NotFoundError("File");
    return file;
  }

  return r;
}
