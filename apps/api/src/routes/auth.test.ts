import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { INTERNAL_SECRET, TENANT, dbIsUp, forgeToken, makeApp, prisma, resetDb, signIn, testEnv } from "../test/helpers";

let up = false;
const app = makeApp();

beforeAll(async () => {
  up = await dbIsUp();
  if (!up) console.warn("TEST DATABASE NOT REACHABLE: database tests are skipped. Run: pnpm db:up");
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

const session = (body: object, headers: Record<string, string> = { "x-internal-secret": INTERNAL_SECRET }) =>
  request(app).post("/internal/v1/auth/session").set(headers).send(body);
const good = { email: "asha@vohnetwork.com", name: "Asha", oid: "oid-asha", tenantId: TENANT };

describe("health", () => {
  db("answers ok when the database is up", async () => {
    const res = await request(app).get("/health");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, db: true });
  });
});

describe("POST /internal/v1/auth/session", () => {
  db("rejects a missing or wrong internal secret", async () => {
    expect((await session(good, {})).status).toBe(401);
    expect((await session(good, { "x-internal-secret": "nope" })).status).toBe(401);
  });

  db("accepts the old secret during rotation", async () => {
    const res = await session(good, { "x-internal-secret": "old-secret-for-rotation-cccccccc" });
    expect(res.status).toBe(200);
  });

  db("refuses a request that comes from a browser (Origin header)", async () => {
    const res = await session(good, { "x-internal-secret": INTERNAL_SECRET, Origin: "https://evil.example" });
    expect(res.status).toBe(403);
  });

  db("refuses another Microsoft tenant, and creates no user", async () => {
    const res = await session({ ...good, tenantId: "99999999-9999-9999-9999-999999999999" });
    expect(res.status).toBe(403);
    expect(await prisma.user.count()).toBe(0);
    const log = await prisma.activityLog.findFirst({ where: { action: "LOGIN_DENIED" } });
    expect(log?.result).toBe("DENIED");
  });

  db("refuses an outside email domain (also stops guest accounts)", async () => {
    const res = await session({ ...good, email: "friend@gmail.com" });
    expect(res.status).toBe(403);
    expect(await prisma.user.count()).toBe(0);
  });

  db("creates the user at first sign-in and returns a token without a role", async () => {
    const res = await session(good);
    expect(res.status).toBe(200);
    expect(res.body.data.user.email).toBe("asha@vohnetwork.com");
    expect(await prisma.user.count()).toBe(1);
    const claims = JSON.parse(Buffer.from(res.body.data.token.split(".")[1], "base64url").toString());
    expect(Object.keys(claims).sort()).toEqual(["email", "exp", "iat", "name", "sub"]);
    expect(claims).not.toHaveProperty("role");
  });

  db("does not create a second user at the next sign-in, and lowercases the email", async () => {
    await session(good);
    const again = await session({ ...good, email: "  ASHA@VohNetwork.com ", name: "Asha K" });
    expect(again.status).toBe(200);
    expect(await prisma.user.count()).toBe(1);
    expect((await prisma.user.findFirst())?.displayName).toBe("Asha K");
  });

  db("refuses a blocked user and writes an audit row", async () => {
    await session(good);
    await prisma.user.updateMany({ data: { isBlocked: true } });
    const res = await session(good);
    expect(res.status).toBe(403);
    const log = await prisma.activityLog.findFirst({ where: { action: "LOGIN_DENIED" } });
    expect(log?.details).toMatchObject({ reason: "blocked" });
  });

  db("rejects a bad body with 422", async () => {
    expect((await session({ email: "not-an-email" })).status).toBe(422);
  });
});

describe("session guard on /api/v1", () => {
  db("GET /me works with a valid token", async () => {
    const me = await signIn(app, { email: "ravi@vohnetwork.com", name: "Ravi" });
    const res = await request(app).get("/api/v1/me").set(me.auth);
    expect(res.status).toBe(200);
    expect(res.body.data.user).toMatchObject({ email: "ravi@vohnetwork.com", name: "Ravi" });
  });

  db("rejects no token, a bad token, a wrong-key token and a malformed header", async () => {
    expect((await request(app).get("/api/v1/me")).status).toBe(401);
    expect((await request(app).get("/api/v1/me").set("Authorization", "Bearer abc.def.ghi")).status).toBe(401);
    expect((await request(app).get("/api/v1/me").set("Authorization", "Token xyz")).status).toBe(401);
    const me = await signIn(app);
    const forged = forgeToken("some-other-secret-dddddddddddddddddddddd", { sub: me.userId, email: me.email, name: "x" });
    expect((await request(app).get("/api/v1/me").set("Authorization", `Bearer ${forged}`)).status).toBe(401);
  });

  db("rejects a token for a user that does not exist", async () => {
    const t = forgeToken(testEnv().JWT_SECRET, { sub: "00000000-0000-0000-0000-000000000000", email: "x@vohnetwork.com", name: "x" });
    expect((await request(app).get("/api/v1/me").set("Authorization", `Bearer ${t}`)).status).toBe(401);
  });

  db("a user blocked AFTER signing in is refused on the next request", async () => {
    const me = await signIn(app);
    expect((await request(app).get("/api/v1/me").set(me.auth)).status).toBe(200);
    await prisma.user.update({ where: { id: me.userId }, data: { isBlocked: true } });
    const res = await request(app).get("/api/v1/me").set(me.auth);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("FORBIDDEN");
  });

  db("unknown routes answer 404 in the standard error shape", async () => {
    const res = await request(app).get("/nothing-here");
    expect(res.status).toBe(404);
    expect(res.body.error).toMatchObject({ code: "NOT_FOUND" });
    expect(res.headers["x-request-id"]).toBeTruthy();
  });
});
