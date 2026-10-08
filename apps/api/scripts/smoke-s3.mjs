// End-to-end test of the UPLOAD API against the REAL S3 bucket.
//
//   1. start the database:   pnpm db:up   (once)  and  pnpm db:deploy
//   2. start the API:        cd apps/api && node dist/index.js      (needs AWS_S3_BUCKET + AWS_PROFILE in .env)
//   3. run this test:        pnpm smoke:s3
//
// It plays the part of the dashboard: signs in like the Next server does, then uploads files by sending
// the bytes STRAIGHT to S3 with the signed links the API hands out. Nothing goes through the API but JSON.
// It only writes under  clients/zz-test/  (set S3_KEY_PREFIX=clients/zz-test in .env; a lifecycle rule deletes those objects after 1 day).
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

const here = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(here, "../../../.env") });

const BASE = process.env.SMOKE_API_URL ?? `http://localhost:${process.env.API_PORT ?? 4005}`;
const MIB = 1024 * 1024;
const stamp = Date.now();
let failures = 0;
const pass = (m) => console.log(`PASS  ${m}`);
const fail = (m) => { console.log(`FAIL  ${m}`); failures++; };
const check = (ok, m, detail = "") => (ok ? pass(m) : fail(`${m}${detail ? " -> " + detail : ""}`));
const sha256 = (buf) => crypto.createHash("sha256").update(buf).digest("base64");
const short = (v) => JSON.stringify(v).slice(0, 300);

let token = "";
async function api(method, url, body) {
  const res = await fetch(BASE + url, {
    method,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}), ...(url.startsWith("/internal") ? { "x-internal-secret": process.env.VOH_INTERNAL_SECRETS.split(",")[0].trim() } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, data: json.data, error: json.error };
}

/** Send bytes straight to S3 with a signed link, exactly like the browser will. */
async function putToS3(signed, bytes) {
  const res = await fetch(signed.url, { method: "PUT", headers: signed.headers, body: bytes });
  const text = res.ok ? "" : (await res.text()).replace(/\s+/g, " ").slice(0, 300);
  return { ok: res.ok, status: res.status, etag: res.headers.get("etag"), text };
}

async function main() {
  console.log(`API: ${BASE}\n`);

  // ── 0. is the API up and is a bucket configured? ──
  const health = await fetch(BASE + "/health").then((r) => r.json()).catch(() => null);
  if (!health?.ok) { fail("API is not running or the database is down (start: pnpm db:up, then the API)"); return; }
  pass("API and database are up");

  // ── 1. sign in the way the Next server does (internal endpoint) ──
  const login = await api("POST", "/internal/v1/auth/session", {
    email: "smoke-test@vohnetwork.com", name: "Smoke Test", oid: "smoke-test-oid", tenantId: process.env.AZURE_AD_TENANT_ID,
  });
  if (login.status !== 200) { fail(`sign-in failed: ${login.status} ${short(login.error)}`); return; }
  token = login.data.token;
  pass("sign-in works and returns a token");

  // ── 2. a test folder (the API must run with S3_KEY_PREFIX=clients/zz-test: only that prefix is allowed for the test IAM user) ──
  const folder = (await api("POST", "/api/v1/folders", { name: `Smoke Test ${stamp}` })).data;
  check(Boolean(folder), "test folder is ready", folder?.name);
  const base = { folderId: folder.id, dirPath: "smoke" };

  // ── 3. a small file: one signed PUT ──
  {
    const bytes = crypto.randomBytes(1 * MIB);
    const started = await api("POST", "/api/v1/uploads", { ...base, fileName: `small-${stamp}.pdf`, sizeBytes: bytes.length, contentType: "application/pdf", lastModified: stamp, checksumSha256: sha256(bytes) });
    if (started.status === 503) { fail("API says storage is not configured: set AWS_S3_BUCKET (and AWS_PROFILE) in .env and restart the API"); return; }
    check(started.status === 201 && started.data.mode === "SINGLE", "small file: upload started as SINGLE", short(started.error ?? started.data));
    if (started.status === 201) {
      const put = await putToS3(started.data.put, bytes);
      check(put.ok, "small file: S3 accepted the signed PUT (checksum and storage class headers are valid)", `${put.status} ${put.text}`);
      const done = await api("POST", `/api/v1/uploads/${started.data.uploadId}/complete`, {});
      check(done.status === 200 && done.data.status === "ACTIVE", "small file: complete verified it in S3 (size, GLACIER_IR, KMS) and made it ACTIVE", short(done.error ?? done.data));
    }
  }

  // ── 4. a big file: multipart, interrupted after part 1, then RESUMED ──
  {
    const bytes = crypto.randomBytes(150 * MIB);
    const body = { ...base, dirPath: "smoke/video", fileName: `big-${stamp}.mp4`, sizeBytes: bytes.length, contentType: "video/mp4", lastModified: stamp };
    const started = await api("POST", "/api/v1/uploads", body);
    check(started.status === 201 && started.data.mode === "MULTIPART", `big file: multipart started (${started.data?.totalParts} parts of ${(started.data?.partSizeBytes ?? 0) / MIB} MiB)`, short(started.error ?? started.data));
    if (started.status === 201) {
      const id = started.data.uploadId;
      const partSize = started.data.partSizeBytes;
      const part = (n) => bytes.subarray((n - 1) * partSize, Math.min(n * partSize, bytes.length));
      const sendParts = async (numbers) => {
        const signed = await api("POST", `/api/v1/uploads/${id}/parts`, { parts: numbers.map((n) => ({ partNumber: n, checksumSha256: sha256(part(n)) })) });
        if (signed.status !== 200) return { ok: false, why: short(signed.error) };
        for (const u of signed.data.urls) {
          const r = await putToS3(u, part(u.partNumber));
          if (!r.ok) return { ok: false, why: `part ${u.partNumber}: ${r.status} ${r.text}` };
        }
        return { ok: true };
      };

      const first = await sendParts([1]);
      check(first.ok, "big file: part 1 accepted by S3 with its SHA-256 checksum", first.why);

      // pretend the browser was closed here; the user selects the same file again
      const again = await api("POST", "/api/v1/uploads", body);
      check(again.status === 200 && again.data.resumed === true && again.data.uploadId === id, "resume: starting the same file again continues the open upload", short(again.error ?? again.data));
      const status = await api("GET", `/api/v1/uploads/${id}`);
      const have = (status.data?.parts ?? []).map((p) => p.partNumber);
      check(have.length === 1 && have[0] === 1, "resume: S3 reports that only part 1 is there", short(have));

      const rest = await sendParts(Array.from({ length: started.data.totalParts - 1 }, (_, i) => i + 2));
      check(rest.ok, "big file: remaining parts accepted by S3", rest.why);
      const done = await api("POST", `/api/v1/uploads/${id}/complete`, {});
      check(done.status === 200 && done.data.status === "ACTIVE", "big file: complete assembled it and S3 confirmed size, GLACIER_IR and KMS", short(done.error ?? done.data));
    }
  }

  // ── 5. cancel ──
  {
    const bytes = 120 * MIB;
    const started = await api("POST", "/api/v1/uploads", { ...base, fileName: `cancel-${stamp}.mp4`, sizeBytes: bytes, contentType: "video/mp4", lastModified: stamp });
    if (started.status === 201) {
      const cancelled = await api("DELETE", `/api/v1/uploads/${started.data.uploadId}`);
      check(cancelled.status === 200 && cancelled.data.status === "ABORTED", "cancel: the S3 upload was aborted", short(cancelled.error ?? cancelled.data));
    } else fail(`cancel: could not start the upload: ${short(started.error)}`);
  }

  // ── 6. what the dashboard would show ──
  {
    const list = await api("GET", `/api/v1/files?q=${stamp}&limit=10`);
    const names = (list.data?.items ?? []).map((f) => f.fileName);
    check(names.includes(`small-${stamp}.pdf`) && names.includes(`big-${stamp}.mp4`), "search shows the two finished files", short(names));
    check(!JSON.stringify(list.data).match(/zz-test\/|voh-global-storage/), "the browser never sees the bucket name or the S3 path");
  }
}

main()
  .catch((e) => fail(`unexpected error: ${e instanceof Error ? e.message : e}`))
  .finally(() => {
    console.log(failures === 0 ? "\nALL CHECKS PASSED" : `\n${failures} CHECK(S) FAILED`);
    process.exit(failures === 0 ? 0 : 1);
  });
