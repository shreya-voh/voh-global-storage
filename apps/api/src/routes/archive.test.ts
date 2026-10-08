import { AbortMultipartUploadCommand, CreateMultipartUploadCommand, HeadObjectCommand } from "@aws-sdk/client-s3";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { MIB } from "../lib/multipart";
import { CHECKSUM, dbIsUp, goodHead, makeAppWith, makeStorageMock, prisma, resetDb, seedFile, seedFolder, signIn } from "../test/helpers";

let up = false;
const { mock, storage } = makeStorageMock();
const app = makeAppWith(storage);

beforeAll(async () => {
  up = await dbIsUp();
});
beforeEach(async () => {
  mock.reset();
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

const ITEM = { relativePath: "graphics/poster.png", sizeBytes: 1 * MIB, lastModified: 1767225600000 };

/** A person, a destination folder, and a job for the local folder "Annual Summit". */
async function setup() {
  const me = await signIn(app);
  const parent = await seedFolder(me.userId, "Events");
  const post = (url: string, body: object = {}, who = me) => request(app).post(`/api/v1${url}`).set(who.auth).send(body);
  const get = (url: string, who = me) => request(app).get(`/api/v1${url}`).set(who.auth);
  const created = await post("/archive-jobs", { parentFolderId: parent.id, localFolderName: "Annual Summit", itemCount: 1, totalBytes: MIB });
  return { me, parent, post, get, jobId: created.body.data?.jobId as string, created };
}

/** A job with one checklist item that is already uploaded (ready to verify). */
async function uploadedItem() {
  const s = await setup();
  const added = await s.post(`/archive-jobs/${s.jobId}/items`, { items: [ITEM] });
  expect(added.body.data.accepted).toBe(1);
  const itemId = (await prisma.archiveJobItem.findFirstOrThrow()).id;
  const up = await s.post(`/archive-jobs/${s.jobId}/items/${itemId}/upload`, { checksumSha256: CHECKSUM });
  expect(up.status).toBe(201);
  mock.on(HeadObjectCommand).resolves(goodHead(MIB));
  const done = await s.post(`/uploads/${up.body.data.uploadId}/complete`, {});
  expect(done.status).toBe(200);
  return { ...s, itemId, uploadId: up.body.data.uploadId as string };
}

describe("create a job", () => {
  db("creates a folder with the local folder's name and allows only one open job per folder", async () => {
    const { created, parent, post, jobId } = await setup();
    expect(created.status).toBe(201);
    const folder = await prisma.folder.findFirstOrThrow({ where: { name: "Annual Summit" } });
    expect(folder.parentId).toBe(parent.id);
    expect(created.body.data.folderId).toBe(folder.id);
    const second = await post("/archive-jobs", { parentFolderId: parent.id, localFolderName: "annual summit", itemCount: 1, totalBytes: 1 });
    expect(second.status).toBe(409);
    expect(await prisma.archiveJob.count()).toBe(1);
    expect(await prisma.folder.count({ where: { name: { equals: "annual summit", mode: "insensitive" } } })).toBe(1);
    expect(jobId).toBeTruthy();
    expect(await prisma.activityLog.count({ where: { action: "ARCHIVE_STARTED" } })).toBe(1);
  });

  db("can archive into the top level, and refuses an unknown parent or a bad name", async () => {
    const me = await signIn(app);
    const ok = await request(app).post("/api/v1/archive-jobs").set(me.auth).send({ localFolderName: "Top Level Job", itemCount: 1, totalBytes: 1 });
    expect(ok.status).toBe(201);
    const missing = await request(app).post("/api/v1/archive-jobs").set(me.auth).send({ parentFolderId: "00000000-0000-0000-0000-000000000000", localFolderName: "x", itemCount: 1, totalBytes: 1 });
    expect(missing.status).toBe(404);
    const bad = await request(app).post("/api/v1/archive-jobs").set(me.auth).send({ localFolderName: "a/b", itemCount: 1, totalBytes: 1 });
    expect(bad.status).toBe(422);
  });

  db("reuses a folder that already exists", async () => {
    const me = await signIn(app);
    const existing = await seedFolder(me.userId, "Annual Summit");
    const res = await request(app).post("/api/v1/archive-jobs").set(me.auth).send({ localFolderName: "Annual Summit", itemCount: 1, totalBytes: 1 });
    expect(res.status).toBe(201);
    expect(res.body.data.folderId).toBe(existing.id);
    expect(await prisma.folder.count()).toBe(1);
  });
});

describe("the checklist", () => {
  db("accepts any file (also empty ones and any type) and rejects bad or repeated paths, with a reason each", async () => {
    const { post, jobId, get } = await setup();
    const res = await post(`/archive-jobs/${jobId}/items`, {
      items: [
        ITEM,
        { ...ITEM, relativePath: "tools/setup.exe" },
        { ...ITEM, relativePath: "graphics/empty.png", sizeBytes: 0 },
        { ...ITEM, relativePath: "graphics/Poster.PNG" }, // same name as poster.png (case ignored)
        { ...ITEM, relativePath: "../escape.png" },
        { ...ITEM, relativePath: "video/camera a/clip 1.mp4", sizeBytes: 5 * MIB },
      ],
    });
    expect(res.status).toBe(200);
    const d = res.body.data;
    expect(d.accepted).toBe(4);
    const reasons = Object.fromEntries(d.rejected.map((r: { relativePath: string; reason: string }) => [r.relativePath, r.reason]));
    expect(reasons["graphics/Poster.PNG"]).toMatch(/same name/);
    expect(reasons["../escape.png"]).toBeTruthy();
    expect(Object.keys(reasons)).toHaveLength(2);

    const job = await get(`/archive-jobs/${jobId}`);
    expect(job.body.data).toMatchObject({ totalItems: 4, status: "PREPARING", counts: { PENDING: 4 }, folder: { name: "Annual Summit", path: "Events / Annual Summit" } });
    expect(job.body.data.totalBytes).toBe(String(7 * MIB));
  });

  db("adding the same path again is refused", async () => {
    const { post, jobId } = await setup();
    await post(`/archive-jobs/${jobId}/items`, { items: [ITEM] });
    const again = await post(`/archive-jobs/${jobId}/items`, { items: [ITEM] });
    expect(again.body.data.accepted).toBe(0);
    expect(again.body.data.rejected[0].reason).toMatch(/Already/);
  });

  db("only the person who started the job can change it", async () => {
    const { post, jobId, get } = await setup();
    const other = await signIn(app);
    expect((await post(`/archive-jobs/${jobId}/items`, { items: [ITEM] }, other)).status).toBe(403);
    expect((await post(`/archive-jobs/${jobId}/cancel`, {}, other)).status).toBe(403);
    expect((await post(`/archive-jobs/${jobId}/confirm-cleanup`, { typedFolderName: "x" }, other)).status).toBe(403);
    expect((await get(`/archive-jobs/${jobId}`, other)).status).toBe(200); // everybody can read
  });
});

describe("upload and verify each file", () => {
  db("an item goes PENDING -> UPLOADING -> UPLOADED -> VERIFIED, keeps its folders, and the job becomes VERIFIED", async () => {
    const { post, get, jobId, itemId } = await uploadedItem();
    const file = await prisma.file.findFirstOrThrow();
    expect(file).toMatchObject({ source: "ARCHIVE", fileName: "poster.png", status: "ACTIVE", storageClass: "GLACIER_IR" });
    // Events / Annual Summit / graphics / poster.png
    const crumbs = await get(`/files/${file.id}`);
    expect(crumbs.body.data.path.map((c: { name: string }) => c.name)).toEqual(["Events", "Annual Summit", "graphics"]);
    expect(file.localLastModified?.getTime()).toBe(ITEM.lastModified);
    expect((await prisma.archiveJobItem.findUniqueOrThrow({ where: { id: itemId } })).status).toBe("UPLOADED");
    expect((await get(`/archive-jobs/${jobId}`)).body.data.status).toBe("IN_PROGRESS");

    const verified = await post(`/archive-jobs/${jobId}/items/${itemId}/verify`, { localSizeAfter: MIB, localLastModifiedAfter: ITEM.lastModified });
    expect(verified.body.data).toEqual({ status: "VERIFIED", reasons: [] });
    expect((await get(`/archive-jobs/${jobId}`)).body.data).toMatchObject({ status: "VERIFIED", verifiedItems: 1, failedItems: 0 });
    // verifying twice is harmless
    expect((await post(`/archive-jobs/${jobId}/items/${itemId}/verify`, { localSizeAfter: MIB, localLastModifiedAfter: ITEM.lastModified })).body.data.status).toBe("VERIFIED");
  });

  db("a file that changed while uploading FAILS, is hidden, and can be uploaded again", async () => {
    const { post, jobId, itemId, get } = await uploadedItem();
    const bad = await post(`/archive-jobs/${jobId}/items/${itemId}/verify`, { localSizeAfter: MIB + 5, localLastModifiedAfter: ITEM.lastModified + 1000 });
    expect(bad.body.data.status).toBe("FAILED");
    expect(bad.body.data.reasons).toHaveLength(2);
    expect((await prisma.file.findFirstOrThrow()).status).toBe("FAILED"); // never offered to anybody
    expect((await get(`/archive-jobs/${jobId}`)).body.data).toMatchObject({ status: "IN_PROGRESS", failedItems: 1 });

    const retry = await post(`/archive-jobs/${jobId}/items/${itemId}/upload`, { checksumSha256: CHECKSUM });
    expect(retry.status).toBe(201);
    expect(await prisma.file.count()).toBe(2); // the failed row stays, the retry is a new row
    expect((await prisma.archiveJobItem.findUniqueOrThrow({ where: { id: itemId } })).attempts).toBe(2);
  });

  db("an item whose name already exists in the folder FAILS with a clear reason", async () => {
    const s = await setup();
    const folder = await prisma.folder.findFirstOrThrow({ where: { name: "Annual Summit" } });
    const g = await seedFolder(s.me.userId, "graphics", folder.id);
    await seedFile(g.id, s.me.userId, { fileName: "Poster.png" });
    await s.post(`/archive-jobs/${s.jobId}/items`, { items: [ITEM] });
    const itemId = (await prisma.archiveJobItem.findFirstOrThrow()).id;
    expect((await s.post(`/archive-jobs/${s.jobId}/items/${itemId}/upload`, { checksumSha256: CHECKSUM })).status).toBe(409);
    const item = await prisma.archiveJobItem.findUniqueOrThrow({ where: { id: itemId } });
    expect(item.status).toBe("FAILED");
    expect(item.failureReason).toMatch(/already exists/);
  });

  db("verify is refused for a file that was not uploaded yet", async () => {
    const s = await setup();
    await s.post(`/archive-jobs/${s.jobId}/items`, { items: [ITEM] });
    const itemId = (await prisma.archiveJobItem.findFirstOrThrow()).id;
    expect((await s.post(`/archive-jobs/${s.jobId}/items/${itemId}/verify`, { localSizeAfter: MIB, localLastModifiedAfter: ITEM.lastModified })).status).toBe(409);
  });

  db("an upload that fails verification in S3 marks the item FAILED with the reason", async () => {
    const s = await setup();
    await s.post(`/archive-jobs/${s.jobId}/items`, { items: [ITEM] });
    const itemId = (await prisma.archiveJobItem.findFirstOrThrow()).id;
    const up = await s.post(`/archive-jobs/${s.jobId}/items/${itemId}/upload`, { checksumSha256: CHECKSUM });
    mock.on(HeadObjectCommand).resolves(goodHead(MIB, { StorageClass: undefined }));
    expect((await s.post(`/uploads/${up.body.data.uploadId}/complete`, {})).status).toBe(409);
    const item = await prisma.archiveJobItem.findUniqueOrThrow({ where: { id: itemId } });
    expect(item.status).toBe("FAILED");
    expect(item.failureReason).toMatch(/STANDARD instead of GLACIER_IR/);
  });
});

describe("report and completion", () => {
  db("no report until everything is verified; then JSON and CSV with the totals", async () => {
    const { post, get, jobId, itemId } = await uploadedItem();
    expect((await get(`/archive-jobs/${jobId}/report`)).status).toBe(409);
    await post(`/archive-jobs/${jobId}/items/${itemId}/verify`, { localSizeAfter: MIB, localLastModifiedAfter: ITEM.lastModified });

    const json = await get(`/archive-jobs/${jobId}/report`);
    expect(json.status).toBe(200);
    expect(json.body.data.totals).toEqual({ files: 1, bytes: String(MIB) });
    expect(json.body.data.how_to_check).toMatch(/Compare/);

    const csv = await get(`/archive-jobs/${jobId}/report?format=csv`);
    expect(csv.headers["content-type"]).toContain("text/csv");
    expect(csv.headers["content-disposition"]).toContain("attachment");
    const lines = csv.text.trim().split(/\r?\n/);
    expect(lines[0]).toBe("relative_path,size_bytes,checksum_sha256,verified_at");
    expect(lines[1]).toContain("graphics/poster.png," + MIB);
    expect(lines).toHaveLength(2);
    expect((await prisma.archiveJob.findUniqueOrThrow({ where: { id: jobId } })).reportGeneratedAt).toBeTruthy();
  });

  db("spreadsheet formulas in file names are made harmless in the CSV", async () => {
    const s = await setup();
    await s.post(`/archive-jobs/${s.jobId}/items`, { items: [{ ...ITEM, relativePath: "=cmd(1).png" }] });
    const itemId = (await prisma.archiveJobItem.findFirstOrThrow()).id;
    const up = await s.post(`/archive-jobs/${s.jobId}/items/${itemId}/upload`, { checksumSha256: CHECKSUM });
    mock.on(HeadObjectCommand).resolves(goodHead(MIB));
    await s.post(`/uploads/${up.body.data.uploadId}/complete`, {});
    await s.post(`/archive-jobs/${s.jobId}/items/${itemId}/verify`, { localSizeAfter: MIB, localLastModifiedAfter: ITEM.lastModified });
    const csv = await s.get(`/archive-jobs/${s.jobId}/report?format=csv`);
    expect(csv.text.split(/\r?\n/)[1]).toMatch(/^'=cmd\(1\)\.png,/);
  });

  db("completing needs a verified job and the exact folder name", async () => {
    const { post, jobId, itemId } = await uploadedItem();
    expect((await post(`/archive-jobs/${jobId}/confirm-cleanup`, { typedFolderName: "Annual Summit" })).status).toBe(409); // not verified yet
    await post(`/archive-jobs/${jobId}/items/${itemId}/verify`, { localSizeAfter: MIB, localLastModifiedAfter: ITEM.lastModified });

    expect((await post(`/archive-jobs/${jobId}/confirm-cleanup`, { typedFolderName: "annual summit" })).status).toBe(422);
    const done = await post(`/archive-jobs/${jobId}/confirm-cleanup`, { typedFolderName: "Annual Summit", note: "SharePoint copy removed" });
    expect(done.status).toBe(200);
    expect(done.body.data).toEqual({ status: "COMPLETED" });
    const job = await prisma.archiveJob.findUniqueOrThrow({ where: { id: jobId } });
    expect(job.cleanupConfirmedAt).toBeTruthy();
    expect(await prisma.activityLog.count({ where: { action: "ARCHIVE_COMPLETED" } })).toBe(1);
    // nothing more can be changed
    expect((await post(`/archive-jobs/${jobId}/cancel`)).status).toBe(409);
    expect((await post(`/archive-jobs/${jobId}/items`, { items: [ITEM] })).status).toBe(409);
  });
});

describe("cancel", () => {
  db("cancelling aborts open uploads, and a new job can start for the folder", async () => {
    const s = await setup();
    await s.post(`/archive-jobs/${s.jobId}/items`, { items: [{ ...ITEM, relativePath: "video/big.mp4", sizeBytes: 150 * MIB }] });
    const itemId = (await prisma.archiveJobItem.findFirstOrThrow()).id;
    mock.on(CreateMultipartUploadCommand).resolves({ UploadId: "S3-ARCH-1" });
    mock.on(AbortMultipartUploadCommand).resolves({});
    const up = await s.post(`/archive-jobs/${s.jobId}/items/${itemId}/upload`, {});
    expect(up.body.data.mode).toBe("MULTIPART");

    const res = await s.post(`/archive-jobs/${s.jobId}/cancel`);
    expect(res.body.data).toEqual({ status: "CANCELLED" });
    expect(mock.commandCalls(AbortMultipartUploadCommand)[0]?.args[0].input).toMatchObject({ UploadId: "S3-ARCH-1" });
    expect((await prisma.file.findFirstOrThrow()).status).toBe("FAILED");
    expect((await prisma.archiveJobItem.findUniqueOrThrow({ where: { id: itemId } })).status).toBe("PENDING");
    expect((await s.post("/archive-jobs", { parentFolderId: s.parent.id, localFolderName: "Annual Summit", itemCount: 1, totalBytes: 1 })).status).toBe(201);
  });
});

describe("lists", () => {
  db("lists jobs and items with paging, for every employee", async () => {
    const { post, get, jobId } = await setup();
    await post(`/archive-jobs/${jobId}/items`, { items: [ITEM, { ...ITEM, relativePath: "graphics/two.png" }, { ...ITEM, relativePath: "graphics/three.png" }] });
    const other = await signIn(app);
    const jobs = await get("/archive-jobs", other);
    expect(jobs.body.data.items).toHaveLength(1);
    expect(jobs.body.data.items[0]).toMatchObject({ localFolderName: "Annual Summit", folder: { name: "Annual Summit", path: "Events / Annual Summit" } });

    const page1 = await get(`/archive-jobs/${jobId}/items?limit=2`);
    expect(page1.body.data.items).toHaveLength(2);
    const page2 = await get(`/archive-jobs/${jobId}/items?limit=2&cursor=${page1.body.data.nextCursor}`);
    expect(page2.body.data.items).toHaveLength(1);
    expect(page2.body.data.nextCursor).toBeNull();
  });
});

describe("structure", () => {
  db("the folder structure of the local folder is kept, with any depth and any names", async () => {
    const { post, jobId, get } = await setup();
    await post(`/archive-jobs/${jobId}/items`, { items: [{ ...ITEM, relativePath: "Day 1/Camera A/Clip 1.mp4", sizeBytes: 150 * MIB }] });
    const itemId = (await prisma.archiveJobItem.findFirstOrThrow()).id;
    mock.on(CreateMultipartUploadCommand).resolves({ UploadId: "S3-NAME-1" });
    await post(`/archive-jobs/${jobId}/items/${itemId}/upload`, {});
    const file = await prisma.file.findFirstOrThrow();
    expect(file.fileName).toBe("Clip 1.mp4");
    expect(file.s3Key).toMatch(/^files\/[0-9a-f-]{36}\/Clip-1\.mp4$/);
    const detail = await get(`/files?status=UPLOADING`);
    expect(detail.body.data.items[0].path.map((c: { name: string }) => c.name)).toEqual(["Events", "Annual Summit", "Day 1", "Camera A"]);
  });
});
