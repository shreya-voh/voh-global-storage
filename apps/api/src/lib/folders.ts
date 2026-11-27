import { Prisma, type PrismaClient } from "@gs/database";
import { ConflictError, NotFoundError, ValidationError } from "./errors";

/** Prisma client or a transaction. */
export type Db = PrismaClient | Prisma.TransactionClient;

export interface Crumb {
  id: string;
  name: string;
}

/** For each folder id: its path from the top level down to itself, as [{id, name}, ...]. */
export async function pathsFor(db: Db, ids: string[]): Promise<Map<string, Crumb[]>> {
  const unique = [...new Set(ids)];
  const out = new Map<string, Crumb[]>();
  if (unique.length === 0) return out;
  const rows = await db.$queryRaw<{ start: string; id: string; name: string; depth: number }[]>(Prisma.sql`
    WITH RECURSIVE up AS (
      SELECT id AS start, id, parent_id, name, 0 AS depth FROM folders WHERE id = ANY(${unique}::uuid[])
      UNION ALL
      SELECT up.start, f.id, f.parent_id, f.name, up.depth + 1 FROM folders f JOIN up ON f.id = up.parent_id
    )
    SELECT start, id, name, depth FROM up ORDER BY start, depth DESC`);
  for (const r of rows) {
    const list = out.get(r.start) ?? [];
    list.push({ id: r.id, name: r.name });
    out.set(r.start, list);
  }
  return out;
}

/** The id of this folder plus the ids of every folder inside it, at any depth. */
export async function folderTreeIds(db: Db, folderId: string): Promise<string[]> {
  const rows = await db.$queryRaw<{ id: string }[]>(Prisma.sql`
    WITH RECURSIVE down AS (
      SELECT id FROM folders WHERE id = ${folderId}::uuid
      UNION ALL
      SELECT f.id FROM folders f JOIN down ON f.parent_id = down.id
    )
    SELECT id FROM down`);
  return rows.map((r) => r.id);
}

/** "Events / 2026 / Annual Meet" for a path; "" for the top level. */
export function pathText(crumbs: Crumb[] | undefined): string {
  return (crumbs ?? []).map((c) => c.name).join(" / ");
}

export async function breadcrumbs(db: Db, folderId: string): Promise<Crumb[]> {
  const found = (await pathsFor(db, [folderId])).get(folderId);
  if (!found) throw new NotFoundError("Folder");
  return found;
}

/** null = top level. Throws 404 when the folder does not exist. */
export async function assertFolder(db: Db, folderId: string | null | undefined): Promise<string | null> {
  if (!folderId) return null;
  const f = await db.folder.findUnique({ where: { id: folderId }, select: { id: true } }).catch(() => null);
  if (!f) throw new NotFoundError("Folder");
  return f.id;
}

/** Find a folder by name (ignoring upper/lower case) inside a parent. */
export async function findChild(db: Db, parentId: string | null, name: string) {
  return db.folder.findFirst({ where: { parentId, name: { equals: name, mode: "insensitive" } } });
}

/** Walks down a list of names, creating each folder that does not exist yet. Returns the last folder id. */
export async function ensureFolderPath(db: Db, userId: string, parentId: string | null, names: string[]): Promise<string | null> {
  let current = parentId;
  for (const name of names) {
    const existing = await findChild(db, current, name);
    if (existing) {
      current = existing.id;
      continue;
    }
    try {
      const created = await db.folder.create({ data: { name, parentId: current, createdById: userId } });
      current = created.id;
    } catch (e) {
      // Another request created it a moment ago.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
        const again = await findChild(db, current, name);
        if (again) {
          current = again.id;
          continue;
        }
      }
      throw e;
    }
  }
  return current;
}

/** A folder cannot be moved into itself or into one of its own sub-folders. */
export async function assertNotInside(db: Db, folderId: string, newParentId: string | null): Promise<void> {
  if (!newParentId) return;
  if (newParentId === folderId) throw new ValidationError("A folder cannot be moved into itself");
  const crumbs = await breadcrumbs(db, newParentId);
  if (crumbs.some((c) => c.id === folderId)) throw new ValidationError("A folder cannot be moved into one of its own sub-folders");
}

export function nameTaken(what: "folder" | "file"): ConflictError {
  return new ConflictError(`A ${what} with this name already exists here`);
}
