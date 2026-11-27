import { Router } from "express";
import { FolderCreate, FolderListQuery, FolderUpdate } from "@gs/contracts";
import { Prisma } from "@gs/database";
import type { AppDeps } from "../deps";
import { ConflictError, ForbiddenError, NotFoundError } from "../lib/errors";
import { assertFolder, assertNotInside, breadcrumbs, findChild, folderTreeIds, nameTaken, pathText } from "../lib/folders";
import { asyncHandler, currentUser, ok, parse } from "../lib/http";
import { isFounder } from "../services/access";
import { writeActivity } from "../services/audit";

const folderSelect = {
  id: true,
  name: true,
  parentId: true,
  createdAt: true,
  createdById: true,
  createdBy: { select: { id: true, displayName: true } },
} satisfies Prisma.FolderSelect;

/** Files someone still uses: not deleted, not failed, not purged. */
const IN_USE: Prisma.FileWhereInput = { status: { in: ["ACTIVE", "UPLOADING", "VERIFYING"] } };

/**
 * Folders work like on a PC: any name, any depth, any number of files.
 * Everybody can see and create folders; only the person who created a folder can rename or move it.
 *
 * Deleting a folder deletes everything inside it (sub-folders and files), after a warning in the browser.
 *  - Allowed for the person who created the folder, when everything inside was also added by them.
 *  - Allowed for the founder (FOUNDER_EMAILS) for any folder, even with other people's files inside.
 *  - Files inside are SOFT deleted (like deleting one file): they can be restored for RETENTION_DAYS
 *    and come back at the top level ("All files"), because their folder no longer exists.
 *  - Never while a file inside is still uploading, and never for folders used by an archive job.
 */
export function foldersRouter({ prisma, env }: AppDeps): Router {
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

  /**
   * What deleting this folder would remove, and whether this person may do it.
   * The browser shows these numbers in the warning before it asks for the real delete.
   */
  async function deletePlan(folderId: string, me: { id: string; email: string }) {
    const folder = await prisma.folder.findUnique({ where: { id: folderId }, select: folderSelect }).catch(() => null);
    if (!folder) throw new NotFoundError("Folder");
    const founder = isFounder(me.email, env.FOUNDER_EMAILS);
    const ids = await folderTreeIds(prisma, folder.id);
    const inTree = { folderId: { in: ids } };
    const [fileCount, uploading, archives, othersFolders, othersFiles] = await Promise.all([
      prisma.file.count({ where: { ...inTree, status: "ACTIVE" } }),
      prisma.file.count({ where: { ...inTree, status: { in: ["UPLOADING", "VERIFYING"] } } }),
      prisma.archiveJob.count({ where: inTree }),
      prisma.folder.count({ where: { id: { in: ids }, createdById: { not: me.id } } }),
      prisma.file.count({ where: { ...inTree, ...IN_USE, uploadedById: { not: me.id } } }),
    ]);

    // The first reason that applies; null = may delete.
    let problem: { code: 403 | 409; message: string } | null = null;
    if (!founder && folder.createdById !== me.id) {
      problem = { code: 403, message: "Only the person who created this folder (or the founder) can delete it" };
    } else if (archives > 0) {
      problem = { code: 409, message: "This folder (or a folder inside it) belongs to an archive job and cannot be deleted" };
    } else if (uploading > 0) {
      problem = { code: 409, message: `${uploading} file${uploading > 1 ? "s are" : " is"} still uploading in this folder. Wait until the upload finishes, then try again` };
    } else if (!founder && othersFolders + othersFiles > 0) {
      problem = {
        code: 403,
        message: "This folder has files or folders added by other people. Only they or the founder can delete them. Move or delete your own items instead",
      };
    }

    return {
      folder,
      ids,
      summary: {
        folderCount: ids.length - 1,
        fileCount,
        othersCount: othersFolders + othersFiles,
        canDelete: problem === null,
        reason: problem?.message ?? null,
      },
      problem,
    };
  }

  r.get(
    "/folders/:id/delete-check",
    asyncHandler(async (req, res) => {
      const { summary } = await deletePlan(String(req.params.id), currentUser(req));
      ok(res, summary);
    })
  );

  r.delete(
    "/folders/:id",
    asyncHandler(async (req, res) => {
      const me = currentUser(req);
      const { folder, ids, summary, problem } = await deletePlan(String(req.params.id), me);
      if (problem) throw problem.code === 403 ? new ForbiddenError(problem.message) : new ConflictError(problem.message);

      const path = pathText(await breadcrumbs(prisma, folder.id));
      await prisma.$transaction([
        // Soft delete every file inside (restorable like a single deleted file).
        prisma.file.updateMany({
          where: { folderId: { in: ids }, status: "ACTIVE" },
          data: { status: "DELETED", deletedAt: new Date(), deletedById: me.id },
        }),
        // Files keep no link to the removed folders; a restored file comes back at the top level.
        prisma.file.updateMany({ where: { folderId: { in: ids } }, data: { folderId: null } }),
        prisma.folder.deleteMany({ where: { id: { in: ids } } }),
      ]);
      await writeActivity(prisma, req, {
        action: "FOLDER_DELETED",
        entityType: "folder",
        entityId: folder.id,
        details: { path, folders: summary.folderCount, files: summary.fileCount, othersItems: summary.othersCount },
      });
      ok(res, { status: "DELETED", folders: summary.folderCount, files: summary.fileCount });
    })
  );

  return r;
}
