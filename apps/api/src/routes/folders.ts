import { Router } from "express";
import { FolderCreate, FolderListQuery, FolderUpdate } from "@gs/contracts";
import { Prisma } from "@gs/database";
import type { AppDeps } from "../deps";
import { ConflictError, ForbiddenError, NotFoundError } from "../lib/errors";
import { assertFolder, assertNotInside, breadcrumbs, findChild, nameTaken } from "../lib/folders";
import { asyncHandler, currentUser, ok, parse } from "../lib/http";
import { writeActivity } from "../services/audit";

const folderSelect = {
  id: true,
  name: true,
  parentId: true,
  createdAt: true,
  createdById: true,
  createdBy: { select: { id: true, displayName: true } },
} satisfies Prisma.FolderSelect;

/** Files that still need their folder: everything except failed and purged leftovers. */
const LIVE_FILE = { status: { notIn: ["FAILED", "PURGED"] as ("FAILED" | "PURGED")[] } };

/**
 * Folders work like on a PC: any name, any depth, any number of files.
 * Everybody can see and create folders; only the person who created a folder can rename, move or delete it,
 * and only an empty folder can be deleted (so nothing is ever lost by deleting a folder).
 */
export function foldersRouter({ prisma }: AppDeps): Router {
  const r = Router();

  async function loadOwned(id: string, userId: string) {
    const f = await prisma.folder.findUnique({ where: { id }, select: folderSelect }).catch(() => null);
    if (!f) throw new NotFoundError("Folder");
    if (f.createdById !== userId) throw new ForbiddenError("Only the person who created this folder can change it");
    return f;
  }

  /** The folders directly inside a folder (or the top level), with simple counts. */
  r.get(
    "/folders",
    asyncHandler(async (req, res) => {
      const q = parse(FolderListQuery, req.query);
      const parentId = !q.parentId || q.parentId === "root" ? null : q.parentId;
      if (parentId) await assertFolder(prisma, parentId);

      const rows = await prisma.folder.findMany({
        where: { parentId },
        orderBy: [{ name: "asc" }, { id: "asc" }],
        take: q.limit + 1,
        ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
        select: folderSelect,
      });
      const page = rows.slice(0, q.limit);
      const ids = page.map((f) => f.id);
      const [files, folders] = await Promise.all([
        prisma.file.groupBy({ by: ["folderId"], where: { folderId: { in: ids }, status: "ACTIVE" }, _count: { _all: true } }),
        prisma.folder.groupBy({ by: ["parentId"], where: { parentId: { in: ids } }, _count: { _all: true } }),
      ]);
      ok(res, {
        items: page.map((f) => ({
          ...f,
          fileCount: files.find((x) => x.folderId === f.id)?._count._all ?? 0,
          folderCount: folders.find((x) => x.parentId === f.id)?._count._all ?? 0,
        })),
        nextCursor: rows.length > q.limit ? page[page.length - 1]?.id ?? null : null,
      });
    })
  );

  r.get(
    "/folders/:id",
    asyncHandler(async (req, res) => {
      const id = String(req.params.id);
      const f = await prisma.folder.findUnique({ where: { id }, select: folderSelect }).catch(() => null);
      if (!f) throw new NotFoundError("Folder");
      ok(res, { ...f, path: await breadcrumbs(prisma, f.id) });
    })
  );

  r.post(
    "/folders",
    asyncHandler(async (req, res) => {
      const me = currentUser(req);
      const body = parse(FolderCreate, req.body);
      const parentId = await assertFolder(prisma, body.parentId);
      if (await findChild(prisma, parentId, body.name)) throw nameTaken("folder");
      try {
        const f = await prisma.folder.create({ data: { name: body.name, parentId, createdById: me.id }, select: folderSelect });
        await writeActivity(prisma, req, { action: "FOLDER_CREATED", entityType: "folder", entityId: f.id });
        ok(res, f, 201);
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") throw nameTaken("folder");
        throw e;
      }
    })
  );

  /** Rename and/or move. Only the creator. Database only: nothing changes in S3. */
  r.patch(
    "/folders/:id",
    asyncHandler(async (req, res) => {
      const me = currentUser(req);
      const body = parse(FolderUpdate, req.body);
      const folder = await loadOwned(String(req.params.id), me.id);

      const parentId = body.parentId === undefined ? folder.parentId : await assertFolder(prisma, body.parentId);
      if (body.parentId !== undefined) await assertNotInside(prisma, folder.id, parentId);
      const name = body.name ?? folder.name;
      const same = await findChild(prisma, parentId, name);
      if (same && same.id !== folder.id) throw nameTaken("folder");
      try {
        const updated = await prisma.folder.update({ where: { id: folder.id }, data: { name, parentId }, select: folderSelect });
        await writeActivity(prisma, req, { action: "FOLDER_UPDATED", entityType: "folder", entityId: folder.id, details: { fields: Object.keys(body) } });
        ok(res, updated);
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") throw nameTaken("folder");
        throw e;
      }
    })
  );

  r.delete(
    "/folders/:id",
    asyncHandler(async (req, res) => {
      const me = currentUser(req);
      const folder = await loadOwned(String(req.params.id), me.id);
      const [children, files, archives] = await Promise.all([
        prisma.folder.count({ where: { parentId: folder.id } }),
        prisma.file.count({ where: { folderId: folder.id, ...LIVE_FILE } }),
        prisma.archiveJob.count({ where: { folderId: folder.id } }),
      ]);
      if (children > 0 || files > 0) throw new ConflictError("Only an empty folder can be deleted. Move or delete what is inside first");
      if (archives > 0) throw new ConflictError("This folder belongs to an archive job and cannot be deleted");
      await prisma.$transaction([
        // Leftovers of failed uploads must not block the delete.
        prisma.file.updateMany({ where: { folderId: folder.id }, data: { folderId: null } }),
        prisma.folder.delete({ where: { id: folder.id } }),
      ]);
      await writeActivity(prisma, req, { action: "FOLDER_DELETED", entityType: "folder", entityId: folder.id });
      ok(res, { status: "DELETED" });
    })
  );

  return r;
}
