import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { GIB, MIB } from "../lib/multipart";
import { dbIsUp, makeAppWith, makeStorageMock, prisma, resetDb, seedFile, seedFolder, signIn, testEnv } from "../test/helpers";

let up = false;
const { storage } = makeStorageMock();
const app = makeAppWith(storage);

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

async function setup(over: Record<string, string> = {}, sizeBytes = 5n * BigInt(MIB)) {
  const me = await signIn(app);
  const folder = await seedFolder(me.userId);
  const file = await seedFile(folder.id, me.userId, { fileName: "clip.mp4", sizeBytes });
  const a = over && Object.keys(over).length ? makeAppWith(storage, testEnv(over)) : app;
  const ask = (who = me, id = file.id, body: object = {}) => request(a).post(`/api/v1/files/${id}/downloads`).set(who.auth).send(body);
  return { me, folder, file, ask, a };
}

describe("request a download", () => {
  db("a small file gets its signed link at once, valid for 60 minutes, with the file name", async () => {
    const { ask, file } = await setup();
    const res = await ask();
    expect(res.status).toBe(200);
    const d = res.body.data;
    expect(d).toMatchObject({ status: "URL_ISSUED", requiresConfirm: false, strongWarning: false, fileName: "clip.mp4" });
    expect(d.url).toMatch(/X-Amz-Signature=[0-9a-f]{64}/);
    expect(d.url).toContain("X-Amz-Expires=3600");
    expect(decodeURIComponent(d.url)).toContain('attachment; filename="clip.mp4"');
    // the link points at the key that only the server knows
    const stored = await prisma.file.findUniqueOrThrow({ where: { id: file.id } });
    expect(decodeURIComponent(d.url)).toContain(stored.s3Key);
  });

  db("the link is NEVER saved: only the fact that it was issued", async () => {
    const { ask } = await setup();
    const res = await ask();
    const row = await prisma.downloadRequest.findFirstOrThrow();
    expect(row.status).toBe("URL_ISSUED");
    expect(row.urlIssuedAt).toBeTruthy();
    expect(row.urlExpiresAt).toBeTruthy();
    const asText = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x));
    expect(asText(row)).not.toMatch(/X-Amz|https?:\/\//);
    expect(await prisma.activityLog.count({ where: { action: "DOWNLOAD_URL_ISSUED" } })).toBe(1);
    expect(asText(await prisma.activityLog.findMany())).not.toContain(res.body.data.url);
  });

  db("a big file shows the cost and waits for the user to confirm (no link yet)", async () => {
    const { ask } = await setup({ DOWNLOAD_CONFIRM_THRESHOLD_GB: "0.001" });
    const res = await ask();
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ status: "AWAITING_CONFIRM", requiresConfirm: true, strongWarning: false });
    expect(res.body.data.url).toBeUndefined();
    expect(res.body.data.estimate.totalUsd).toBeGreaterThan(0);
  });

  db("120 GB from Glacier is about $14.40, with the strong warning and an alert for the owner", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { ask } = await setup({}, BigInt(120 * GIB));
    const res = await ask();
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ status: "AWAITING_CONFIRM", requiresConfirm: true, strongWarning: true });
    expect(res.body.data.estimate).toEqual({ retrievalUsd: 3.6, transferUsd: 10.8, totalUsd: 14.4 });
    expect(res.body.data.sizeBytes).toBe(String(120 * GIB));
    const alerts = warn.mock.calls.map((c) => String(c[0])).filter((m) => m.includes("owner_alert"));
    expect(alerts).toHaveLength(1);
    expect((await prisma.downloadRequest.findFirstOrThrow()).strongWarningShown).toBe(true);
    warn.mockRestore();
  });

  db("small preview files in Standard have no retrieval fee", async () => {
    const { ask, file } = await setup({ DOWNLOAD_CONFIRM_THRESHOLD_GB: "0.001" }, BigInt(10 * GIB));
    await prisma.file.update({ where: { id: file.id }, data: { storageClass: "STANDARD" } });
    const res = await ask();
    expect(res.body.data.estimate).toEqual({ retrievalUsd: 0, transferUsd: 0.9, totalUsd: 0.9 });
  });

  db("404 for an unknown file, 409 for a file that is not ready, 401 without a session", async () => {
    const { ask, file, a } = await setup();
    expect((await ask(undefined, "00000000-0000-0000-0000-000000000000")).status).toBe(404);
    await prisma.file.update({ where: { id: file.id }, data: { status: "UPLOADING" } });
    expect((await ask()).status).toBe(409);
    expect((await request(a).post(`/api/v1/files/${file.id}/downloads`).send({})).status).toBe(401);
  });

  db("answers 503 when no bucket is configured", async () => {
    const noStorage = makeAppWith(undefined);
    const me = await signIn(noStorage);
    const res = await request(noStorage).post("/api/v1/files/00000000-0000-0000-0000-000000000000/downloads").set(me.auth).send({});
    expect(res.status).toBe(503);
  });
});

describe("monthly limit", () => {
  db("a person cannot pass their monthly limit", async () => {
    const { ask, folder, me } = await setup({ DOWNLOAD_MONTHLY_LIMIT_GB_PER_USER: "0.1" }, BigInt(60 * MIB));
    const second = await seedFile(folder.id, me.userId, { fileName: "clip2.mp4", sizeBytes: BigInt(60 * MIB) });
    expect((await ask()).status).toBe(200); // 60 MiB of 102 MiB
    const res = await ask(me, second.id); // would be 120 MiB
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe("MONTHLY_LIMIT");
  });

  db("the limit is per person", async () => {
    const { ask } = await setup({ DOWNLOAD_MONTHLY_LIMIT_GB_PER_USER: "0.07" }, BigInt(60 * MIB));
    const other = await signIn(makeAppWith(storage));
    expect((await ask()).status).toBe(200);
    expect((await ask(other)).status).toBe(200);
  });
});

describe("confirm and cancel", () => {
  const big = { DOWNLOAD_CONFIRM_THRESHOLD_GB: "0.001" };

  db("confirming with the accepted cost gives the link; it works only once", async () => {
    const { ask, a, me } = await setup(big);
    const id = (await ask()).body.data.requestId as string;

    const refused = await request(a).post(`/api/v1/downloads/${id}/confirm`).set(me.auth).send({});
    expect(refused.status).toBe(422); // the user must accept the estimate
    const ok = await request(a).post(`/api/v1/downloads/${id}/confirm`).set(me.auth).send({ acceptEstimate: true });
    expect(ok.status).toBe(200);
    expect(ok.body.data).toMatchObject({ status: "URL_ISSUED" });
    expect(ok.body.data.url).toMatch(/X-Amz-Signature=/);
    expect((await prisma.downloadRequest.findUniqueOrThrow({ where: { id } })).confirmedAt).toBeTruthy();

    const again = await request(a).post(`/api/v1/downloads/${id}/confirm`).set(me.auth).send({ acceptEstimate: true });
    expect(again.status).toBe(409);
  });

  db("somebody else cannot confirm or cancel my request", async () => {
    const { ask, a } = await setup(big);
    const id = (await ask()).body.data.requestId as string;
    const other = await signIn(a);
    expect((await request(a).post(`/api/v1/downloads/${id}/confirm`).set(other.auth).send({ acceptEstimate: true })).status).toBe(403);
    expect((await request(a).post(`/api/v1/downloads/${id}/cancel`).set(other.auth).send({})).status).toBe(403);
  });

  db("a request can be cancelled before use, not after", async () => {
    const { ask, a, me } = await setup(big);
    const id = (await ask()).body.data.requestId as string;
    expect((await request(a).post(`/api/v1/downloads/${id}/cancel`).set(me.auth).send({})).body.data.status).toBe("CANCELLED");
    expect((await request(a).post(`/api/v1/downloads/${id}/confirm`).set(me.auth).send({ acceptEstimate: true })).status).toBe(409);

    const id2 = (await ask()).body.data.requestId as string;
    await request(a).post(`/api/v1/downloads/${id2}/confirm`).set(me.auth).send({ acceptEstimate: true });
    expect((await request(a).post(`/api/v1/downloads/${id2}/cancel`).set(me.auth).send({})).status).toBe(409);
  });

  db("a request that waited more than 30 minutes has expired", async () => {
    const { ask, a, me } = await setup(big);
    const id = (await ask()).body.data.requestId as string;
    await prisma.downloadRequest.update({ where: { id }, data: { createdAt: new Date(Date.now() - 31 * 60_000) } });
    const res = await request(a).post(`/api/v1/downloads/${id}/confirm`).set(me.auth).send({ acceptEstimate: true });
    expect(res.status).toBe(410);
    expect((await prisma.downloadRequest.findUniqueOrThrow({ where: { id } })).status).toBe("EXPIRED");
  });

  db("a file deleted while the request waited cannot be downloaded", async () => {
    const { ask, a, me, file } = await setup(big);
    const id = (await ask()).body.data.requestId as string;
    await prisma.file.update({ where: { id: file.id }, data: { status: "DELETED", deletedAt: new Date() } });
    expect((await request(a).post(`/api/v1/downloads/${id}/confirm`).set(me.auth).send({ acceptEstimate: true })).status).toBe(409);
  });

  db("GET /downloads lists only my own requests", async () => {
    const { ask, a, me, file } = await setup();
    await ask();
    const other = await signIn(a);
    await request(a).post(`/api/v1/files/${file.id}/downloads`).set(other.auth).send({});
    const mine = await request(a).get("/api/v1/downloads").set(me.auth);
    expect(mine.body.data.items).toHaveLength(1);
    expect(mine.body.data.items[0]).toMatchObject({ fileName: "clip.mp4", status: "URL_ISSUED" });
    expect(JSON.stringify(mine.body)).not.toMatch(/X-Amz/);
  });
});

describe("summary", () => {
  db("shows storage per top-level folder and this month's downloads", async () => {
    const { ask, a, me, folder } = await setup();
    await seedFile(folder.id, me.userId, { fileName: "b.mp4", sizeBytes: 1000n });
    await ask();
    const res = await request(a).get("/api/v1/summary").set(me.auth);
    expect(res.status).toBe(200);
    expect(res.body.data.totals).toEqual({ files: 2, bytes: String(5 * MIB + 1000) });
    expect(res.body.data.perFolder).toHaveLength(1);
    expect(res.body.data.perFolder[0]).toMatchObject({ name: "Events", files: 2 });
    expect(res.body.data.downloadsThisMonth.me.count).toBe(1);
    expect(res.body.data.downloadsThisMonth.everyone.count).toBe(1);
  });
});
