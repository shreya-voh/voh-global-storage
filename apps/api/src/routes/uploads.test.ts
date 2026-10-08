import {
  type HeadObjectCommandOutput,
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  HeadObjectCommand,
  ListPartsCommand,
} from "@aws-sdk/client-s3";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { GIB, MIB } from "../lib/multipart";
import { CHECKSUM, dbIsUp, makeAppWith, makeStorageMock, prisma, resetDb, seedFile, seedFolder, signIn } from "../test/helpers";

let up = false;
const { mock, storage } = makeStorageMock();
const app = makeAppWith(storage);
const KEY = expect.stringMatching(/^files\/[0-9a-f-]{36}\/Opening-Highlight\.mp4$/);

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

const noSuchUpload = () => Object.assign(new Error("The specified upload does not exist"), { name: "NoSuchUpload" });
const parts = (n: number, sizes: (i: number) => number, etag = "e") =>
  Array.from({ length: n }, (_, i) => ({ PartNumber: i + 1, ETag: `"${etag}${i + 1}"`, Size: sizes(i), ChecksumSHA256: CHECKSUM }));

/** A person, a folder, and a function that starts an upload for it. */
async function setup() {
  const me = await signIn(app);
  const folder = await seedFolder(me.userId, "Events");
  const body = (over: Record<string, unknown> = {}) => ({
    folderId: folder.id,
    dirPath: "2026/Day 1",
    fileName: "Opening Highlight.mp4",
    sizeBytes: 120 * GIB,
    contentType: "video/mp4",
    lastModified: 1767225600000,
    ...over,
  });
  const start = (over: Record<string, unknown> = {}, who = me) => request(app).post("/api/v1/uploads").set(who.auth).send(body(over));
  return { me, folder, body, start };
}

/** Start a 4-part upload (3 full parts of 64 MiB + a last part of 10 bytes). */
async function startSmallMultipart() {
  const s = await setup();
  const size = 3 * 64 * MIB + 10;
  mock.on(CreateMultipartUploadCommand).resolves({ UploadId: "S3-UP-1" });
  const res = await s.start({ sizeBytes: size });
  expect(res.status).toBe(201);
  return { ...s, size, uploadId: res.body.data.uploadId as string, fileId: res.body.data.fileId as string };
}

const goodHead = (size: number, over: Record<string, unknown> = {}): Partial<HeadObjectCommandOutput> => ({
  ContentLength: size,
  StorageClass: "GLACIER_IR",
  ServerSideEncryption: "aws:kms",
  VersionId: "ver-1",
  ETag: '"final-etag-4"',
  ChecksumSHA256: "composite=-4",
  ChecksumType: "COMPOSITE",
  ...over,
} as Partial<HeadObjectCommandOutput>);

describe("start an upload", () => {
  db("answers 503 when no bucket is configured", async () => {
    const noStorage = makeAppWith(undefined);
    const me = await signIn(noStorage);
    const res = await request(noStorage).post("/api/v1/uploads").set(me.auth).send({});
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe("STORAGE_NOT_CONFIGURED");
  });

  db("starts a multipart upload as GLACIER_IR, with the key built by the server", async () => {
    const { start, me } = await setup();
    mock.on(CreateMultipartUploadCommand).resolves({ UploadId: "S3-UP-1" });
    const res = await start();
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ mode: "MULTIPART", partSizeBytes: 64 * MIB, totalParts: 1920, resumed: false });

    const call = mock.commandCalls(CreateMultipartUploadCommand)[0]!.args[0].input;
    expect(call).toMatchObject({ Bucket: "test-bucket", Key: KEY, StorageClass: "GLACIER_IR", ContentType: "video/mp4", ChecksumAlgorithm: "SHA256" });

    const file = await prisma.file.findFirstOrThrow();
    expect(file).toMatchObject({ status: "UPLOADING", s3Key: KEY, fileName: "Opening Highlight.mp4", s3Bucket: "test-bucket", storageClass: "GLACIER_IR", kind: "VIDEO", uploadedById: me.userId });
    expect(file.sizeBytes).toBe(BigInt(120 * GIB));
    const session = await prisma.uploadSession.findFirstOrThrow();
    expect(session).toMatchObject({ status: "ACTIVE", mode: "MULTIPART", s3UploadId: "S3-UP-1", totalParts: 1920 });
    expect((await prisma.activityLog.findFirst({ where: { action: "UPLOAD_STARTED" } }))?.entityId).toBe(file.id);
  });

  db("never tells the browser where the file is stored in S3", async () => {
    const { start } = await setup();
    mock.on(CreateMultipartUploadCommand).resolves({ UploadId: "S3-UP-SECRET" });
    const res = await start();
    const text = JSON.stringify(res.body);
    expect(text).not.toMatch(/S3-UP-SECRET|test-bucket|files\//);
  });

  db("a 150 GB file needs 2,400 parts of 64 MiB", async () => {
    const { start } = await setup();
    mock.on(CreateMultipartUploadCommand).resolves({ UploadId: "S3-UP-1" });
    const res = await start({ sizeBytes: 150 * GIB });
    expect(res.body.data).toMatchObject({ partSizeBytes: 64 * MIB, totalParts: 2400 });
  });

  db("a small file is a single upload with a signed PUT that fixes the storage class", async () => {
    const { start } = await setup();
    const res = await start({ sizeBytes: 50 * MIB, fileName: "logo.png", checksumSha256: CHECKSUM });
    expect(res.status).toBe(201);
    expect(res.body.data.mode).toBe("SINGLE");
    const { url, headers } = res.body.data.put;
    expect(url).toContain("test-bucket");
    expect(url).toMatch(/X-Amz-Signature=[0-9a-f]{64}/);
    expect(url).toContain("X-Amz-Expires=3600");
    expect(headers).toMatchObject({ "x-amz-storage-class": "GLACIER_IR", "x-amz-checksum-sha256": CHECKSUM });
    // The storage class must be a SIGNED header, so the browser cannot store the file in a dearer class.
    expect(decodeURIComponent(url.match(/X-Amz-SignedHeaders=([^&]+)/)![1]!)).toContain("x-amz-storage-class");
    expect(mock.commandCalls(CreateMultipartUploadCommand)).toHaveLength(0);
  });

  db("a small file must come with its checksum", async () => {
    const { start } = await setup();
    expect((await start({ sizeBytes: 50 * MIB, fileName: "logo.png" })).status).toBe(422);
  });

  db("refuses a file that is too big and a bad body, but accepts any file type", async () => {
    const { start } = await setup();
    expect((await start({ sizeBytes: 600 * GIB })).status).toBe(413);
    expect((await start({ fileName: "a/b.mp4" })).status).toBe(422);
    expect((await start({ fileName: ".." })).status).toBe(422);
    expect((await start({ dirPath: "ok/../x" })).status).toBe(422);
    expect((await start({ folderId: "not-a-uuid" })).status).toBe(422);
    expect(mock.commandCalls(CreateMultipartUploadCommand)).toHaveLength(0);
    // no limit on file types: programs, no extension, other languages
    mock.on(CreateMultipartUploadCommand).resolves({ UploadId: "S3-UP-ANY" });
    for (const fileName of ["setup.exe", "README", "फ़ाइल नाम.docx"]) {
      expect((await start({ fileName, sizeBytes: 1 * GIB })).status).toBe(201);
    }
  });

  db("an empty file can be uploaded (one small upload)", async () => {
    const { start } = await setup();
    const res = await start({ fileName: "empty.txt", sizeBytes: 0, checksumSha256: CHECKSUM });
    expect(res.status).toBe(201);
    expect(res.body.data.mode).toBe("SINGLE");
  });

  db("creates the typed folders below the chosen folder, and reuses them next time", async () => {
    const { start, folder } = await setup();
    mock.on(CreateMultipartUploadCommand).resolves({ UploadId: "S3-UP-1" });
    expect((await start({ fileName: "a.mp4", sizeBytes: 1 * GIB })).status).toBe(201);
    expect((await start({ fileName: "b.mp4", sizeBytes: 1 * GIB, dirPath: "2026\\day 1" })).status).toBe(201); // other case, other slash
    const names = (await prisma.folder.findMany({ orderBy: { createdAt: "asc" } })).map((f) => f.name);
    expect(names).toEqual(["Events", "2026", "Day 1"]); // no duplicates
    const leaf = await prisma.folder.findFirstOrThrow({ where: { name: "Day 1" } });
    expect(await prisma.file.count({ where: { folderId: leaf.id } })).toBe(2);
    void folder;
  });

  db("works at the top level too (no folder chosen)", async () => {
    const { start } = await setup();
    mock.on(CreateMultipartUploadCommand).resolves({ UploadId: "S3-UP-1" });
    const res = await start({ folderId: null, dirPath: "" });
    expect(res.status).toBe(201);
    expect((await prisma.file.findFirstOrThrow()).folderId).toBeNull();
  });

  db("404 for an unknown folder", async () => {
    const { start } = await setup();
    expect((await start({ folderId: "00000000-0000-0000-0000-000000000000" })).status).toBe(404);
  });

  db("needs a signed-in user", async () => {
    expect((await request(app).post("/api/v1/uploads").send({})).status).toBe(401);
  });

  db("refuses a name that already exists in the folder (any upper/lower case), but allows another try after a failure", async () => {
    const { start } = await setup();
    mock.on(CreateMultipartUploadCommand).resolves({ UploadId: "S3-UP-1" });
    expect((await start()).status).toBe(201);

    const other = await signIn(app);
    const clash = await start({ fileName: "OPENING highlight.MP4" }, other);
    expect(clash.status).toBe(409);
    expect(clash.body.error.message).toMatch(/already exists/);

    await prisma.file.updateMany({ data: { status: "FAILED" } });
    await prisma.uploadSession.updateMany({ data: { status: "FAILED" } });
    mock.on(CreateMultipartUploadCommand).resolves({ UploadId: "S3-UP-2" });
    expect((await start({}, other)).status).toBe(201);
    expect(await prisma.file.count()).toBe(2); // the failed row stays, the new one has its own key
  });

  db("the same name can be used again after the file was deleted", async () => {
    const { start, me, folder } = await setup();
    const leaf = await prisma.folder.create({ data: { name: "2026", parentId: folder.id, createdById: me.userId } });
    const day = await prisma.folder.create({ data: { name: "Day 1", parentId: leaf.id, createdById: me.userId } });
    await seedFile(day.id, me.userId, { fileName: "Opening Highlight.mp4", status: "DELETED", deletedAt: new Date() });
    mock.on(CreateMultipartUploadCommand).resolves({ UploadId: "S3-UP-1" });
    expect((await start()).status).toBe(201);
  });
});

describe("resume", () => {
  db("starting the same file again continues the open upload", async () => {
    const { start } = await setup();
    mock.on(CreateMultipartUploadCommand).resolves({ UploadId: "S3-UP-1" });
    mock.on(ListPartsCommand).resolves({ Parts: parts(2, () => 64 * MIB), IsTruncated: false });
    const first = await start();
    const again = await start();
    expect(again.status).toBe(200);
    expect(again.body.data).toMatchObject({ uploadId: first.body.data.uploadId, resumed: true });
    expect(mock.commandCalls(CreateMultipartUploadCommand)).toHaveLength(1);
    expect(await prisma.uploadSession.count()).toBe(1);
  });

  db("a file with another date or size is a NEW upload", async () => {
    const { start } = await setup();
    mock.on(CreateMultipartUploadCommand).resolves({ UploadId: "S3-UP-1" });
    await start();
    // same name -> key clash, so use a different name to prove the fingerprint logic separately
    const res = await start({ fileName: "other.mp4", lastModified: 1 });
    expect(res.status).toBe(201);
    expect(await prisma.uploadSession.count()).toBe(2);
  });

  db("when S3 lost the upload (7-day cleanup), a fresh upload starts", async () => {
    const { start } = await setup();
    mock.on(CreateMultipartUploadCommand).resolvesOnce({ UploadId: "S3-UP-1" }).resolvesOnce({ UploadId: "S3-UP-2" });
    mock.on(ListPartsCommand).rejects(noSuchUpload());
    const first = await start();
    const again = await start();
    expect(again.status).toBe(201);
    expect(again.body.data.uploadId).not.toBe(first.body.data.uploadId);
    expect((await prisma.uploadSession.findUniqueOrThrow({ where: { id: first.body.data.uploadId } })).status).toBe("EXPIRED");
  });

  db("GET /uploads/:id lists the parts S3 already has", async () => {
    const { me, uploadId } = await startSmallMultipart();
    mock.on(ListPartsCommand).resolves({ Parts: parts(2, () => 64 * MIB), IsTruncated: false });
    const res = await request(app).get(`/api/v1/uploads/${uploadId}`).set(me.auth);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: "ACTIVE", mode: "MULTIPART", totalParts: 4 });
    expect(res.body.data.parts.map((p: { partNumber: number }) => p.partNumber)).toEqual([1, 2]);
    expect(JSON.stringify(res.body)).not.toMatch(/"e1"|ETag/); // ETags stay on the server
  });

  db("somebody else cannot read, sign, complete or cancel my upload", async () => {
    const { uploadId } = await startSmallMultipart();
    const other = await signIn(app);
    expect((await request(app).get(`/api/v1/uploads/${uploadId}`).set(other.auth)).status).toBe(403);
    expect((await request(app).post(`/api/v1/uploads/${uploadId}/parts`).set(other.auth).send({ parts: [{ partNumber: 1, checksumSha256: CHECKSUM }] })).status).toBe(403);
    expect((await request(app).post(`/api/v1/uploads/${uploadId}/complete`).set(other.auth).send({})).status).toBe(403);
    expect((await request(app).delete(`/api/v1/uploads/${uploadId}`).set(other.auth)).status).toBe(403);
    expect((await request(app).get(`/api/v1/uploads/not-a-real-id`).set(other.auth)).status).toBe(404);
  });
});

describe("sign parts", () => {
  db("returns a signed link for each part, valid for 60 minutes, for the right upload and part", async () => {
    const { me, uploadId } = await startSmallMultipart();
    const res = await request(app)
      .post(`/api/v1/uploads/${uploadId}/parts`)
      .set(me.auth)
      .send({ parts: [{ partNumber: 1, checksumSha256: CHECKSUM }, { partNumber: 4, checksumSha256: CHECKSUM }] });
    expect(res.status).toBe(200);
    const [p1, p4] = res.body.data.urls;
    expect(p1.partNumber).toBe(1);
    expect(p1.url).toContain("partNumber=1");
    expect(p4.url).toContain("partNumber=4");
    for (const u of [p1, p4]) {
      expect(u.url).toContain("uploadId=S3-UP-1");
      expect(u.url).toContain("X-Amz-Expires=3600");
      expect(u.url).toMatch(/X-Amz-Signature=[0-9a-f]{64}/);
      expect(u.headers).toEqual({ "x-amz-checksum-sha256": CHECKSUM });
      expect(decodeURIComponent(u.url.match(/X-Amz-SignedHeaders=([^&]+)/)![1]!)).toContain("x-amz-checksum-sha256");
    }
  });

  db("refuses bad requests: no checksum, a part past the end, a repeated part, too many parts", async () => {
    const { me, uploadId } = await startSmallMultipart();
    const send = (parts: unknown[]) => request(app).post(`/api/v1/uploads/${uploadId}/parts`).set(me.auth).send({ parts });
    expect((await send([{ partNumber: 1 }])).status).toBe(422);
    expect((await send([{ partNumber: 5, checksumSha256: CHECKSUM }])).status).toBe(422);
    expect((await send([{ partNumber: 1, checksumSha256: CHECKSUM }, { partNumber: 1, checksumSha256: CHECKSUM }])).status).toBe(422);
    expect((await send(Array.from({ length: 51 }, (_, i) => ({ partNumber: i + 1, checksumSha256: CHECKSUM })))).status).toBe(422);
    expect((await send([])).status).toBe(422);
  });

  db("is refused for a single upload and for a cancelled upload", async () => {
    const { start, me } = await setup();
    const single = await start({ sizeBytes: 10 * MIB, fileName: "a.png", checksumSha256: CHECKSUM });
    const r1 = await request(app).post(`/api/v1/uploads/${single.body.data.uploadId}/parts`).set(me.auth).send({ parts: [{ partNumber: 1, checksumSha256: CHECKSUM }] });
    expect(r1.status).toBe(409);

    mock.on(CreateMultipartUploadCommand).resolves({ UploadId: "S3-UP-1" });
    mock.on(AbortMultipartUploadCommand).resolves({});
    const big = await start({ fileName: "b.mp4" });
    await request(app).delete(`/api/v1/uploads/${big.body.data.uploadId}`).set(me.auth);
    const r2 = await request(app).post(`/api/v1/uploads/${big.body.data.uploadId}/parts`).set(me.auth).send({ parts: [{ partNumber: 1, checksumSha256: CHECKSUM }] });
    expect(r2.status).toBe(409);
  });
});

describe("complete", () => {
  const completeCall = (uploadId: string, auth: Record<string, string>, body: object = {}) =>
    request(app).post(`/api/v1/uploads/${uploadId}/complete`).set(auth).send(body);

  db("finishes a multipart upload, reading S3's parts in two pages, and verifies the stored file", async () => {
    const { me, uploadId, fileId, size } = await startSmallMultipart();
    const all = parts(4, (i) => (i < 3 ? 64 * MIB : 10));
    mock
      .on(ListPartsCommand)
      .resolvesOnce({ Parts: all.slice(0, 2), IsTruncated: true, NextPartNumberMarker: "2" })
      .resolvesOnce({ Parts: all.slice(2), IsTruncated: false });
    mock.on(CompleteMultipartUploadCommand).resolves({});
    mock.on(HeadObjectCommand).resolves(goodHead(size));

    const res = await completeCall(uploadId, me.auth);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ fileId, status: "ACTIVE" });

    const sent = mock.commandCalls(CompleteMultipartUploadCommand)[0]!.args[0].input;
    expect(sent.UploadId).toBe("S3-UP-1");
    expect(sent.MultipartUpload?.Parts?.map((p) => p.PartNumber)).toEqual([1, 2, 3, 4]);
    expect(sent.MultipartUpload?.Parts?.[0]).toMatchObject({ ETag: '"e1"', ChecksumSHA256: CHECKSUM });

    const file = await prisma.file.findUniqueOrThrow({ where: { id: fileId } });
    expect(file).toMatchObject({ status: "ACTIVE", s3VersionId: "ver-1", etag: "final-etag-4", checksumSha256: "composite=-4", checksumType: "COMPOSITE" });
    expect(file.uploadedAt).toBeTruthy();
    expect(file.verifiedAt).toBeTruthy();
    expect((await prisma.uploadSession.findUniqueOrThrow({ where: { id: uploadId } })).status).toBe("COMPLETED");
    expect(await prisma.activityLog.count({ where: { action: "UPLOAD_COMPLETED" } })).toBe(1);

    // now every employee can see it
    const other = await signIn(app);
    const list = await request(app).get("/api/v1/files").set(other.auth);
    expect(list.body.data.items.map((f: { id: string }) => f.id)).toContain(fileId);
  });

  db("calling complete twice is safe and does not touch S3 again", async () => {
    const { me, uploadId, size } = await startSmallMultipart();
    mock.on(ListPartsCommand).resolves({ Parts: parts(4, (i) => (i < 3 ? 64 * MIB : 10)), IsTruncated: false });
    mock.on(CompleteMultipartUploadCommand).resolves({});
    mock.on(HeadObjectCommand).resolves(goodHead(size));
    expect((await completeCall(uploadId, me.auth)).status).toBe(200);
    expect((await completeCall(uploadId, me.auth)).status).toBe(200);
    expect(mock.commandCalls(CompleteMultipartUploadCommand)).toHaveLength(1);
  });

  db("two complete calls at the same moment finish the upload only once", async () => {
    const { me, uploadId, size } = await startSmallMultipart();
    mock.on(ListPartsCommand).resolves({ Parts: parts(4, (i) => (i < 3 ? 64 * MIB : 10)), IsTruncated: false });
    mock.on(CompleteMultipartUploadCommand).resolves({});
    mock.on(HeadObjectCommand).resolves(goodHead(size));
    const [a, b] = await Promise.all([completeCall(uploadId, me.auth), completeCall(uploadId, me.auth)]);
    expect([a.status, b.status].sort()).toSatisfy((s: number[]) => s[0] === 200 && (s[1] === 200 || s[1] === 409));
    expect(mock.commandCalls(CompleteMultipartUploadCommand)).toHaveLength(1);
  });

  db("lists the missing parts and lets the user send them and try again", async () => {
    const { me, uploadId, size } = await startSmallMultipart();
    mock.on(ListPartsCommand).resolves({ Parts: [parts(4, (i) => (i < 3 ? 64 * MIB : 10))[0]!, parts(4, (i) => (i < 3 ? 64 * MIB : 10))[3]!], IsTruncated: false });
    const res = await completeCall(uploadId, me.auth);
    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/Parts are missing: 2, 3/);
    expect(mock.commandCalls(CompleteMultipartUploadCommand)).toHaveLength(0);
    expect((await prisma.uploadSession.findUniqueOrThrow({ where: { id: uploadId } })).status).toBe("ACTIVE");

    // the user sends the missing parts; the second try works
    mock.on(ListPartsCommand).resolves({ Parts: parts(4, (i) => (i < 3 ? 64 * MIB : 10)), IsTruncated: false });
    mock.on(CompleteMultipartUploadCommand).resolves({});
    mock.on(HeadObjectCommand).resolves(goodHead(size));
    expect((await completeCall(uploadId, me.auth)).status).toBe(200);
  });

  db("refuses a part with the wrong size", async () => {
    const { me, uploadId } = await startSmallMultipart();
    mock.on(ListPartsCommand).resolves({ Parts: parts(4, (i) => (i === 1 ? 5 * MIB : i < 3 ? 64 * MIB : 10)), IsTruncated: false });
    const res = await completeCall(uploadId, me.auth);
    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/Part 2 has the wrong size/);
  });

  db("refuses a part list from the browser that disagrees with S3", async () => {
    const { me, uploadId } = await startSmallMultipart();
    mock.on(ListPartsCommand).resolves({ Parts: parts(4, (i) => (i < 3 ? 64 * MIB : 10)), IsTruncated: false });
    const res = await completeCall(uploadId, me.auth, { parts: [{ partNumber: 1, etag: "not-the-real-etag" }] });
    expect(res.status).toBe(422);
    expect(mock.commandCalls(CompleteMultipartUploadCommand)).toHaveLength(0);
  });

  const failingVerification: [string, Record<string, unknown>, RegExp][] = [
    ["a different size", { ContentLength: 5 }, /size/],
    ["the wrong storage class", { StorageClass: undefined }, /STANDARD instead of GLACIER_IR/],
    ["no KMS encryption", { ServerSideEncryption: "AES256" }, /not encrypted with the KMS/],
  ];
  for (const [label, over, message] of failingVerification) {
    db(`marks the file FAILED when S3 stored ${label}`, async () => {
      const { me, uploadId, fileId, size } = await startSmallMultipart();
      mock.on(ListPartsCommand).resolves({ Parts: parts(4, (i) => (i < 3 ? 64 * MIB : 10)), IsTruncated: false });
      mock.on(CompleteMultipartUploadCommand).resolves({});
      mock.on(HeadObjectCommand).resolves(goodHead(size, over));
      const res = await completeCall(uploadId, me.auth);
      expect(res.status).toBe(409);
      expect(res.body.error.message).toMatch(message);
      expect((await prisma.file.findUniqueOrThrow({ where: { id: fileId } })).status).toBe("FAILED");
      expect((await prisma.uploadSession.findUniqueOrThrow({ where: { id: uploadId } })).status).toBe("FAILED");
      expect(await prisma.activityLog.count({ where: { action: "UPLOAD_FAILED" } })).toBe(1);
      // a failed file is never visible to others
      const other = await signIn(app);
      expect((await request(app).get("/api/v1/files").set(other.auth)).body.data.items).toHaveLength(0);
    });
  }

  db("recovers when an earlier complete worked in S3 but the database step was lost", async () => {
    const { me, uploadId, fileId, size } = await startSmallMultipart();
    mock.on(ListPartsCommand).rejects(noSuchUpload()); // S3 forgets the upload once it is assembled
    mock.on(HeadObjectCommand).resolves(goodHead(size));
    const res = await completeCall(uploadId, me.auth);
    expect(res.status).toBe(200);
    expect((await prisma.file.findUniqueOrThrow({ where: { id: fileId } })).status).toBe("ACTIVE");
    expect(mock.commandCalls(CompleteMultipartUploadCommand)).toHaveLength(0);
  });

  db("reports an upload that S3 really lost", async () => {
    const { me, uploadId, fileId } = await startSmallMultipart();
    mock.on(ListPartsCommand).rejects(noSuchUpload());
    mock.on(HeadObjectCommand).rejects(Object.assign(new Error("Not Found"), { name: "NotFound", $metadata: { httpStatusCode: 404 } }));
    const res = await completeCall(uploadId, me.auth);
    expect(res.status).toBe(409);
    expect((await prisma.uploadSession.findUniqueOrThrow({ where: { id: uploadId } })).status).toBe("EXPIRED");
    expect((await prisma.file.findUniqueOrThrow({ where: { id: fileId } })).status).toBe("FAILED");
  });

  db("an S3 outage during complete leaves the upload open for another try", async () => {
    const { me, uploadId } = await startSmallMultipart();
    mock.on(ListPartsCommand).resolves({ Parts: parts(4, (i) => (i < 3 ? 64 * MIB : 10)), IsTruncated: false });
    mock.on(CompleteMultipartUploadCommand).rejects(Object.assign(new Error("boom"), { name: "InternalError" }));
    const res = await completeCall(uploadId, me.auth);
    expect(res.status).toBe(502);
    expect(res.body.error.code).toBe("STORAGE_ERROR");
    expect((await prisma.uploadSession.findUniqueOrThrow({ where: { id: uploadId } })).status).toBe("ACTIVE");
  });

  db("a single upload is checked with one look at S3 (no parts)", async () => {
    const { start, me } = await setup();
    const started = await start({ sizeBytes: 10 * MIB, fileName: "logo.png", checksumSha256: CHECKSUM });
    mock.on(HeadObjectCommand).resolves(goodHead(10 * MIB));
    const res = await completeCall(started.body.data.uploadId, me.auth);
    expect(res.status).toBe(200);
    expect(mock.commandCalls(ListPartsCommand)).toHaveLength(0);
    expect((await prisma.file.findUniqueOrThrow({ where: { id: started.body.data.fileId } })).status).toBe("ACTIVE");
  });

  db("a single upload whose file never arrived is refused", async () => {
    const { start, me } = await setup();
    const started = await start({ sizeBytes: 10 * MIB, fileName: "logo.png", checksumSha256: CHECKSUM });
    mock.on(HeadObjectCommand).rejects(Object.assign(new Error("Not Found"), { name: "NotFound", $metadata: { httpStatusCode: 404 } }));
    const res = await completeCall(started.body.data.uploadId, me.auth);
    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/not in storage/);
  });
});

describe("cancel", () => {
  db("cancelling aborts the S3 upload, marks the file failed, and is safe to repeat", async () => {
    const { me, uploadId, fileId } = await startSmallMultipart();
    mock.on(AbortMultipartUploadCommand).resolves({});
    const res = await request(app).delete(`/api/v1/uploads/${uploadId}`).set(me.auth);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ status: "ABORTED" });
    expect(mock.commandCalls(AbortMultipartUploadCommand)[0]?.args[0].input).toMatchObject({ Key: KEY, UploadId: "S3-UP-1" });
    expect((await prisma.file.findUniqueOrThrow({ where: { id: fileId } })).status).toBe("FAILED");
    expect((await request(app).delete(`/api/v1/uploads/${uploadId}`).set(me.auth)).status).toBe(200);
    expect(mock.commandCalls(AbortMultipartUploadCommand)).toHaveLength(1);
    // the name can be used again
    mock.on(CreateMultipartUploadCommand).resolves({ UploadId: "S3-UP-2" });
    expect((await request(app).post("/api/v1/uploads").set(me.auth).send({
      folderId: (await prisma.folder.findFirstOrThrow({ where: { name: "Events" } })).id, dirPath: "2026/Day 1", fileName: "Opening Highlight.mp4",
      sizeBytes: 3 * 64 * MIB + 10, contentType: "video/mp4", lastModified: 1767225600000,
    })).status).toBe(201);
  });

  db("cannot cancel a finished upload", async () => {
    const { me, uploadId, size } = await startSmallMultipart();
    mock.on(ListPartsCommand).resolves({ Parts: parts(4, (i) => (i < 3 ? 64 * MIB : 10)), IsTruncated: false });
    mock.on(CompleteMultipartUploadCommand).resolves({});
    mock.on(HeadObjectCommand).resolves(goodHead(size));
    await request(app).post(`/api/v1/uploads/${uploadId}/complete`).set(me.auth).send({});
    expect((await request(app).delete(`/api/v1/uploads/${uploadId}`).set(me.auth)).status).toBe(409);
  });
});

describe("visibility while uploading", () => {
  db("an unfinished upload is visible only to the person who started it", async () => {
    const { me } = await startSmallMultipart();
    const other = await signIn(app);
    expect((await request(app).get("/api/v1/files").set(other.auth)).body.data.items).toHaveLength(0);
    expect((await request(app).get("/api/v1/files?status=UPLOADING").set(me.auth)).body.data.items).toHaveLength(1);
  });
});
