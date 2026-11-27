import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { dbIsUp, makeApp, prisma, resetDb, seedFile, seedFolder, signIn } from "../test/helpers";

let up = false;
const app = makeApp();

beforeAll(async () => {
  up = await dbIsUp();
});
beforeEach(async () => {
  if (up) await resetDb();
});
afterAll(async () => {
  await prisma.$disconnect();
});

const db = (name: string, fn: () => Promise<void>) =>
  it(name, async (ctx) => {
    if (!up) ctx.skip();
    await fn();
  });

const names = (r: { body: { data: { items: { fileName?: string; name?: string }[] } } }) => r.body.data.items.map((x) => x.fileName ?? x.name);

describe("folders", () => {
  db("creates folders with any name and any depth", async () => {
    const me = await signIn(app);
    let parentId: string | null = null;
    for (const name of ["Events", "2026 / Q1 not allowed?", "Çlient – ñame 日本語"]) {
      const res: request.Response = await request(app).post("/api/v1/folders").set(me.auth).send({ name: name.replace("/", "-"), parentId });
      expect(res.status).toBe(201);
      parentId = res.body.data.id;
    }
    // 60 levels deep is fine
    for (let i = 0; i < 60; i++) {
      const res: request.Response = await request(app).post("/api/v1/folders").set(me.auth).send({ name: `level ${i}`, parentId });
      expect(res.status).toBe(201);
      parentId = res.body.data.id;
    }
    const detail = await request(app).get(`/api/v1/folders/${parentId}`).set(me.auth);
    expect(detail.body.data.path).toHaveLength(63);
    expect(detail.body.data.path[0].name).toBe("Events");
  });

  db("refuses slashes, control characters, . and .. in a name", async () => {
    const me = await signIn(app);
    for (const name of ["a/b", "a\\b", "..", ".", "", "   ", "bad\u0007name"]) {
      expect((await request(app).post("/api/v1/folders").set(me.auth).send({ name })).status).toBe(422);
    }
  });

  db("two folders in the same place cannot share a name (case is ignored), but other places can", async () => {
    const me = await signIn(app);
    const a = (await request(app).post("/api/v1/folders").set(me.auth).send({ name: "Alpha" })).body.data;
    expect((await request(app).post("/api/v1/folders").set(me.auth).send({ name: "alpha" })).status).toBe(409);
    expect((await request(app).post("/api/v1/folders").set(me.auth).send({ name: "alpha", parentId: a.id })).status).toBe(201);
  });

  db("lists the top level and a folder, with counts, sorted by name", async () => {
    const me = await signIn(app);
    const b = await seedFolder(me.userId, "Beta");
    const a = await seedFolder(me.userId, "Alpha");
    await seedFolder(me.userId, "Inner", a.id);
    await seedFile(a.id, me.userId, { fileName: "x.mp4" });
    await seedFile(a.id, me.userId, { fileName: "gone.mp4", status: "DELETED", deletedAt: new Date() });
    const top = await request(app).get("/api/v1/folders").set(me.auth);
    expect(names(top)).toEqual(["Alpha", "Beta"]);
    expect(top.body.data.items[0]).toMatchObject({ fileCount: 1, folderCount: 1 });
    expect(top.body.data.items[1]).toMatchObject({ fileCount: 0, folderCount: 0 });
    const inside = await request(app).get(`/api/v1/folders?parentId=${a.id}`).set(me.auth);
    expect(names(inside)).toEqual(["Inner"]);
    expect((await request(app).get(`/api/v1/folders?parentId=${b.id}`).set(me.auth)).body.data.items).toEqual([]);
    expect((await request(app).get("/api/v1/folders?parentId=root").set(me.auth)).body.data.items).toHaveLength(2);
  });

  db("every employee sees every folder; only the creator can rename, move or delete", async () => {
    const a = await signIn(app);
    const b = await signIn(app);
    const f = await seedFolder(a.userId, "Mine");
    expect((await request(app).get("/api/v1/folders").set(b.auth)).body.data.items).toHaveLength(1);
    expect((await request(app).patch(`/api/v1/folders/${f.id}`).set(b.auth).send({ name: "Stolen" })).status).toBe(403);
    expect((await request(app).delete(`/api/v1/folders/${f.id}`).set(b.auth)).status).toBe(403);
    const renamed = await request(app).patch(`/api/v1/folders/${f.id}`).set(a.auth).send({ name: "Renamed" });
    expect(renamed.status).toBe(200);
    expect(renamed.body.data.name).toBe("Renamed");
  });

  db("moves a folder, but never into itself or below itself, and never onto a taken name", async () => {
    const me = await signIn(app);
    const a = await seedFolder(me.userId, "A");
    const b = await seedFolder(me.userId, "B", a.id);
    const c = await seedFolder(me.userId, "C", b.id);
    expect((await request(app).patch(`/api/v1/folders/${a.id}`).set(me.auth).send({ parentId: a.id })).status).toBe(422);
    expect((await request(app).patch(`/api/v1/folders/${a.id}`).set(me.auth).send({ parentId: c.id })).status).toBe(422);
    const ok = await request(app).patch(`/api/v1/folders/${c.id}`).set(me.auth).send({ parentId: null });
    expect(ok.status).toBe(200);
    expect(ok.body.data.parentId).toBeNull();
    await seedFolder(me.userId, "C", a.id);
    expect((await request(app).patch(`/api/v1/folders/${c.id}`).set(me.auth).send({ parentId: a.id })).status).toBe(409);
  });

  db("a full folder is deleted with everything inside; its files are soft deleted and restorable at the top level", async () => {
    const me = await signIn(app);
    const a = await seedFolder(me.userId, "A");
    const inner = await seedFolder(me.userId, "Inner", a.id);
    const deep = await seedFolder(me.userId, "Deep", inner.id);
    const f1 = await seedFile(a.id, me.userId, { fileName: "one.mp4" });
    await seedFile(deep.id, me.userId, { fileName: "two.mp4" });
    await seedFile(inner.id, me.userId, { fileName: "old.mp4", status: "DELETED", deletedAt: new Date() });

    const check = await request(app).get(`/api/v1/folders/${a.id}/delete-check`).set(me.auth);
    expect(check.status).toBe(200);
    expect(check.body.data).toMatchObject({ folderCount: 2, fileCount: 2, othersCount: 0, canDelete: true, reason: null });

    const del = await request(app).delete(`/api/v1/folders/${a.id}`).set(me.auth);
    expect(del.status).toBe(200);
    expect(del.body.data).toMatchObject({ folders: 2, files: 2 });
    expect(await prisma.folder.count()).toBe(0);
    const files = await prisma.file.findMany();
    expect(files.every((f) => f.status === "DELETED" && f.folderId === null)).toBe(true);
    expect(await prisma.activityLog.count({ where: { action: "FOLDER_DELETED" } })).toBe(1);

    const restored = await request(app).post(`/api/v1/files/${f1.id}/restore`).set(me.auth).send({});
    expect(restored.status).toBe(200);
    expect(restored.body.data).toMatchObject({ status: "ACTIVE", folderId: null });
  });

  db("an empty folder is still deleted as before", async () => {
    const me = await signIn(app);
    const a = await seedFolder(me.userId, "A");
    expect((await request(app).get(`/api/v1/folders/${a.id}/delete-check`).set(me.auth)).body.data).toMatchObject({ folderCount: 0, fileCount: 0 });
    expect((await request(app).delete(`/api/v1/folders/${a.id}`).set(me.auth)).status).toBe(200);
    expect(await prisma.folder.count()).toBe(0);
  });

  db("the creator cannot delete a folder that holds other people's files or folders", async () => {
    const me = await signIn(app);
    const other = await signIn(app);
    const a = await seedFolder(me.userId, "A");
    await seedFile(a.id, other.userId);
    const check = await request(app).get(`/api/v1/folders/${a.id}/delete-check`).set(me.auth);
    expect(check.body.data).toMatchObject({ canDelete: false, othersCount: 1 });
    expect(check.body.data.reason).toMatch(/other people/);
    expect((await request(app).delete(`/api/v1/folders/${a.id}`).set(me.auth)).status).toBe(403);
    expect(await prisma.folder.count()).toBe(1);
  });

  db("never while a file inside is still uploading", async () => {
    const me = await signIn(app);
    const a = await seedFolder(me.userId, "A");
    await seedFile(a.id, me.userId, { status: "UPLOADING" });
    expect((await request(app).delete(`/api/v1/folders/${a.id}`).set(me.auth)).status).toBe(409);
  });

  db("the founder can delete any folder, even one full of other people's files", async () => {
    const left = await signIn(app); // an employee who has left the company
    const founder = await signIn(app, { email: "Nishchal@vohnetwork.com" });
    const a = await seedFolder(left.userId, "Old team");
    const inner = await seedFolder(left.userId, "Inner", a.id);
    const file = await seedFile(inner.id, left.userId);

    expect((await request(app).get("/api/v1/me").set(founder.auth)).body.data.isFounder).toBe(true);
    expect((await request(app).get("/api/v1/me").set(left.auth)).body.data.isFounder).toBe(false);

    const check = await request(app).get(`/api/v1/folders/${a.id}/delete-check`).set(founder.auth);
    expect(check.body.data).toMatchObject({ canDelete: true, othersCount: 3, fileCount: 1, folderCount: 1 });
    expect((await request(app).delete(`/api/v1/folders/${a.id}`).set(founder.auth)).status).toBe(200);
    expect(await prisma.folder.count()).toBe(0);
    expect((await prisma.file.findUniqueOrThrow({ where: { id: file.id } })).status).toBe("DELETED");
    // The founder can open and restore the file they deleted.
    expect((await request(app).get(`/api/v1/files/${file.id}`).set(founder.auth)).status).toBe(200);
    expect((await request(app).post(`/api/v1/files/${file.id}/restore`).set(founder.auth).send({})).status).toBe(200);
  });

  db("404 for an unknown folder", async () => {
    const me = await signIn(app);
    expect((await request(app).get("/api/v1/folders/00000000-0000-0000-0000-000000000000").set(me.auth)).status).toBe(404);
    expect((await request(app).get("/api/v1/folders?parentId=00000000-0000-0000-0000-000000000000").set(me.auth)).status).toBe(404);
  });
});

describe("files: browse, search, and the single role", () => {
  db("every employee sees the same ACTIVE files (single role)", async () => {
    const a = await signIn(app);
    const b = await signIn(app);
    const f = await seedFolder(a.userId);
    await seedFile(f.id, a.userId, { fileName: "one.mp4" });
    await seedFile(f.id, a.userId, { fileName: "two.mp4" });
    const la = await request(app).get("/api/v1/files").set(a.auth);
    const lb = await request(app).get("/api/v1/files").set(b.auth);
    expect(la.body.data.items.map((x: { id: string }) => x.id).sort()).toEqual(lb.body.data.items.map((x: { id: string }) => x.id).sort());
    expect(la.body.data.items).toHaveLength(2);
  });

  db("lists the files of one folder or of the top level, and shows the folder path", async () => {
    const me = await signIn(app);
    const events = await seedFolder(me.userId, "Events");
    const y = await seedFolder(me.userId, "2026", events.id);
    await seedFile(y.id, me.userId, { fileName: "deep.mp4" });
    await seedFile(null, me.userId, { fileName: "top.mp4" });
    const inY = await request(app).get(`/api/v1/files?folderId=${y.id}`).set(me.auth);
    expect(names(inY)).toEqual(["deep.mp4"]);
    expect(inY.body.data.items[0].path.map((c: { name: string }) => c.name)).toEqual(["Events", "2026"]);
    const top = await request(app).get("/api/v1/files?folderId=root").set(me.auth);
    expect(names(top)).toEqual(["top.mp4"]);
    expect(top.body.data.items[0].path).toEqual([]);
    expect((await request(app).get("/api/v1/files").set(me.auth)).body.data.items).toHaveLength(2);
  });

  db("never shows S3 bucket, key or version to the browser, and sends sizes as text", async () => {
    const me = await signIn(app);
    const f = await seedFolder(me.userId);
    await seedFile(f.id, me.userId, { sizeBytes: 128849018880n });
    const res = await request(app).get("/api/v1/files").set(me.auth);
    expect(res.body.data.items[0].sizeBytes).toBe("128849018880");
    expect(JSON.stringify(res.body)).not.toMatch(/s3Key|s3Bucket|s3VersionId|test-bucket/);
  });

  db("hides unfinished, deleted files from other people; the uploader sees their own", async () => {
    const a = await signIn(app);
    const b = await signIn(app);
    const f = await seedFolder(a.userId);
    await seedFile(f.id, a.userId, { fileName: "live.mp4" });
    await seedFile(f.id, a.userId, { fileName: "half.mp4", status: "UPLOADING" });
    await seedFile(f.id, a.userId, { fileName: "gone.mp4", status: "DELETED", deletedAt: new Date() });
    expect(names(await request(app).get("/api/v1/files").set(b.auth))).toEqual(["live.mp4"]);
    expect((await request(app).get("/api/v1/files?status=UPLOADING").set(b.auth)).body.data.items).toHaveLength(0);
    expect(names(await request(app).get("/api/v1/files?status=UPLOADING").set(a.auth))).toEqual(["half.mp4"]);
  });

  db("searches by name and tag", async () => {
    const me = await signIn(app);
    const f = await seedFolder(me.userId);
    await seedFile(f.id, me.userId, { fileName: "opening-highlight.mp4", tags: ["keynote"] });
    await seedFile(f.id, me.userId, { fileName: "panel.mp4", tags: ["panel"] });
    expect((await request(app).get("/api/v1/files?q=HIGHLIGHT").set(me.auth)).body.data.items).toHaveLength(1);
    expect(names(await request(app).get("/api/v1/files?tag=panel").set(me.auth))).toEqual(["panel.mp4"]);
    expect(names(await request(app).get("/api/v1/files?q=keynote").set(me.auth))).toEqual(["opening-highlight.mp4"]);
  });

  db("paginates with a cursor and returns every file exactly once", async () => {
    const me = await signIn(app);
    const f = await seedFolder(me.userId);
    for (let i = 1; i <= 5; i++) await seedFile(f.id, me.userId, { fileName: `f${i}.mp4` });
    const seen: string[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 5; page++) {
      const url: string = `/api/v1/files?limit=2&sort=name${cursor ? `&cursor=${cursor}` : ""}`;
      const res = await request(app).get(url).set(me.auth);
      for (const x of res.body.data.items) seen.push(x.fileName);
      cursor = res.body.data.nextCursor;
      if (!cursor) break;
    }
    expect(seen).toEqual(["f1.mp4", "f2.mp4", "f3.mp4", "f4.mp4", "f5.mp4"]);
  });

  db("rejects a bad filter with 422", async () => {
    const me = await signIn(app);
    expect((await request(app).get("/api/v1/files?limit=500").set(me.auth)).status).toBe(422);
    expect((await request(app).get("/api/v1/files?kind=NOPE").set(me.auth)).status).toBe(422);
  });

  db("any employee can edit tags; tags are stored lowercase", async () => {
    const a = await signIn(app);
    const b = await signIn(app);
    const f = await seedFolder(a.userId);
    const file = await seedFile(f.id, a.userId);
    const res = await request(app).patch(`/api/v1/files/${file.id}`).set(b.auth).send({ tags: ["Keynote", "2026"] });
    expect(res.status).toBe(200);
    expect(res.body.data.tags).toEqual(["keynote", "2026"]);
  });
});

describe("files: rename and move (database only, uploader only)", () => {
  db("the uploader renames a file to any name; another person cannot", async () => {
    const a = await signIn(app);
    const b = await signIn(app);
    const f = await seedFolder(a.userId);
    const file = await seedFile(f.id, a.userId, { fileName: "old.mp4" });
    expect((await request(app).patch(`/api/v1/files/${file.id}`).set(b.auth).send({ fileName: "new.mp4" })).status).toBe(403);
    const res = await request(app).patch(`/api/v1/files/${file.id}`).set(a.auth).send({ fileName: "Final Cut (v2) – ñ.mp4" });
    expect(res.status).toBe(200);
    expect(res.body.data.fileName).toBe("Final Cut (v2) – ñ.mp4");
    expect((await request(app).patch(`/api/v1/files/${file.id}`).set(a.auth).send({ fileName: "a/b.mp4" })).status).toBe(422);
    // the S3 key does not change
    expect((await prisma.file.findUniqueOrThrow({ where: { id: file.id } })).s3Key).toMatch(/^files\//);
  });

  db("moves a file to another folder or to the top level, and refuses a taken name", async () => {
    const a = await signIn(app);
    const one = await seedFolder(a.userId, "One");
    const two = await seedFolder(a.userId, "Two");
    const file = await seedFile(one.id, a.userId, { fileName: "x.mp4" });
    await seedFile(two.id, a.userId, { fileName: "X.MP4" });
    expect((await request(app).patch(`/api/v1/files/${file.id}`).set(a.auth).send({ folderId: two.id })).status).toBe(409);
    expect((await request(app).patch(`/api/v1/files/${file.id}`).set(a.auth).send({ folderId: "00000000-0000-0000-0000-000000000000" })).status).toBe(404);
    const top = await request(app).patch(`/api/v1/files/${file.id}`).set(a.auth).send({ folderId: null });
    expect(top.status).toBe(200);
    expect(top.body.data.folderId).toBeNull();
  });
});

describe("files: delete and restore (ownership rule, database only)", () => {
  db("another employee cannot delete or restore; the uploader can", async () => {
    const a = await signIn(app);
    const b = await signIn(app);
    const f = await seedFolder(a.userId);
    const file = await seedFile(f.id, a.userId);

    expect((await request(app).delete(`/api/v1/files/${file.id}`).set(b.auth)).status).toBe(403);
    expect((await request(app).delete(`/api/v1/files/${file.id}`).set(a.auth)).status).toBe(200);
    expect((await request(app).get(`/api/v1/files/${file.id}`).set(b.auth)).status).toBe(404);
    expect((await request(app).get("/api/v1/files").set(b.auth)).body.data.items).toHaveLength(0);
    expect((await request(app).delete(`/api/v1/files/${file.id}`).set(a.auth)).status).toBe(409);
    expect((await request(app).post(`/api/v1/files/${file.id}/restore`).set(b.auth)).status).toBe(403);
    expect((await request(app).post(`/api/v1/files/${file.id}/restore`).set(a.auth)).status).toBe(200);
    expect((await request(app).get("/api/v1/files").set(b.auth)).body.data.items).toHaveLength(1);
  });

  db("restore is refused when the name was used again, and after the retention window", async () => {
    const a = await signIn(app);
    const f = await seedFolder(a.userId);
    const file = await seedFile(f.id, a.userId, { fileName: "same.mp4" });
    await request(app).delete(`/api/v1/files/${file.id}`).set(a.auth);
    await seedFile(f.id, a.userId, { fileName: "Same.mp4" });
    const clash = await request(app).post(`/api/v1/files/${file.id}/restore`).set(a.auth);
    expect(clash.status).toBe(409);
    expect(clash.body.error.message).toMatch(/now exists/);

    const old = await seedFile(f.id, a.userId, { fileName: "old.mp4", status: "DELETED", deletedAt: new Date(Date.now() - 31 * 86_400_000) });
    const res = await request(app).post(`/api/v1/files/${old.id}/restore`).set(a.auth);
    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/30 days/);
  });

  db("restoring a file that is not deleted is a conflict", async () => {
    const a = await signIn(app);
    const file = await seedFile(null, a.userId);
    expect((await request(app).post(`/api/v1/files/${file.id}/restore`).set(a.auth)).status).toBe(409);
  });

  db("delete and restore are written to the audit log, and /me/activity shows only my own", async () => {
    const a = await signIn(app);
    const b = await signIn(app);
    const file = await seedFile(null, a.userId);
    await request(app).delete(`/api/v1/files/${file.id}`).set(a.auth);
    await request(app).post(`/api/v1/files/${file.id}/restore`).set(a.auth);
    const mineA = await request(app).get("/api/v1/me/activity").set(a.auth);
    expect(mineA.body.data.items.map((x: { action: string }) => x.action)).toEqual(expect.arrayContaining(["FILE_DELETED", "FILE_RESTORED"]));
    const mineB = await request(app).get("/api/v1/me/activity").set(b.auth);
    expect(mineB.body.data.items.map((x: { action: string }) => x.action)).not.toContain("FILE_DELETED");
  });

  db("the founder can delete and restore any file", async () => {
    const left = await signIn(app);
    const founder = await signIn(app, { email: "nishchal@vohnetwork.com" });
    const file = await seedFile(null, left.userId);
    expect((await request(app).delete(`/api/v1/files/${file.id}`).set(founder.auth)).status).toBe(200);
    expect((await request(app).post(`/api/v1/files/${file.id}/restore`).set(founder.auth).send({})).status).toBe(200);
  });
});

describe("files: delete many at once (checkboxes)", () => {
  db("deletes all selected own files and skips ones already deleted", async () => {
    const me = await signIn(app);
    const a = await seedFile(null, me.userId, { fileName: "a.mp4" });
    const b = await seedFile(null, me.userId, { fileName: "b.mp4" });
    const gone = await seedFile(null, me.userId, { fileName: "c.mp4", status: "DELETED", deletedAt: new Date() });
    const res = await request(app).post("/api/v1/files/delete-many").set(me.auth).send({ ids: [a.id, b.id, gone.id, a.id] });
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ deleted: 2, skipped: 1 });
    expect(await prisma.file.count({ where: { status: "DELETED" } })).toBe(3);
    expect(await prisma.activityLog.count({ where: { action: "FILE_DELETED" } })).toBe(2);
  });

  db("all or nothing: one file of someone else blocks the whole request", async () => {
    const me = await signIn(app);
    const other = await signIn(app);
    const mine = await seedFile(null, me.userId, { fileName: "mine.mp4" });
    const theirs = await seedFile(null, other.userId, { fileName: "theirs.mp4" });
    const res = await request(app).post("/api/v1/files/delete-many").set(me.auth).send({ ids: [mine.id, theirs.id] });
    expect(res.status).toBe(403);
    expect(await prisma.file.count({ where: { status: "DELETED" } })).toBe(0);
  });

  db("the founder can delete many files of other people", async () => {
    const other = await signIn(app);
    const founder = await signIn(app, { email: "nishchal@vohnetwork.com" });
    const x = await seedFile(null, other.userId, { fileName: "x.mp4" });
    const y = await seedFile(null, other.userId, { fileName: "y.mp4" });
    const res = await request(app).post("/api/v1/files/delete-many").set(founder.auth).send({ ids: [x.id, y.id] });
    expect(res.status).toBe(200);
    expect(res.body.data.deleted).toBe(2);
  });

  db("refuses an empty list and unknown ids", async () => {
    const me = await signIn(app);
    expect((await request(app).post("/api/v1/files/delete-many").set(me.auth).send({ ids: [] })).status).toBe(422);
    const res = await request(app).post("/api/v1/files/delete-many").set(me.auth).send({ ids: ["00000000-0000-0000-0000-000000000000"] });
    expect(res.status).toBe(404);
  });
});

describe("summary", () => {
  db("adds up active files below each top-level folder", async () => {
    const me = await signIn(app);
    const a = await seedFolder(me.userId, "A");
    const inner = await seedFolder(me.userId, "Inner", a.id);
    const b = await seedFolder(me.userId, "B");
    await seedFile(a.id, me.userId, { fileName: "1.mp4", sizeBytes: 100n });
    await seedFile(inner.id, me.userId, { fileName: "2.mp4", sizeBytes: 50n });
    await seedFile(inner.id, me.userId, { fileName: "3.mp4", sizeBytes: 999n, status: "DELETED", deletedAt: new Date() });
    await seedFile(b.id, me.userId, { fileName: "4.mp4", sizeBytes: 10n });
    const res = await request(app).get("/api/v1/summary").set(me.auth);
    expect(res.body.data.totals).toEqual({ files: 3, bytes: "160" });
    expect(res.body.data.perFolder).toEqual([
      expect.objectContaining({ name: "A", files: 2, bytes: "150" }),
      expect.objectContaining({ name: "B", files: 1, bytes: "10" }),
    ]);
  });
});

describe("database rules", () => {
  db("a live file name is unique in its folder (ignoring case), but can be reused after a failure", async () => {
    const me = await signIn(app);
    const f = await seedFolder(me.userId);
    const first = await seedFile(f.id, me.userId, { fileName: "same.mp4" });
    await expect(seedFile(f.id, me.userId, { fileName: "SAME.mp4" })).rejects.toThrow();
    await expect(seedFile(null, me.userId, { fileName: "same.mp4" })).resolves.toBeTruthy(); // top level is another place
    await prisma.file.update({ where: { id: first.id }, data: { status: "FAILED" } });
    await expect(seedFile(f.id, me.userId, { fileName: "same.mp4" })).resolves.toBeTruthy();
  });

  db("two files at the top level cannot share a name either", async () => {
    const me = await signIn(app);
    await seedFile(null, me.userId, { fileName: "top.mp4" });
    await expect(seedFile(null, me.userId, { fileName: "top.mp4" })).rejects.toThrow();
  });

  db("only one open archive job per folder", async () => {
    const me = await signIn(app);
    const f = await seedFolder(me.userId);
    await prisma.archiveJob.create({ data: { folderId: f.id, localFolderName: "a", startedById: me.userId } });
    await expect(prisma.archiveJob.create({ data: { folderId: f.id, localFolderName: "b", startedById: me.userId } })).rejects.toThrow();
  });

  db("emails must be lowercase in the database", async () => {
    await expect(prisma.user.create({ data: { email: "Mixed@VohNetwork.com", displayName: "x", entraObjectId: "o1" } })).rejects.toThrow();
  });
});
