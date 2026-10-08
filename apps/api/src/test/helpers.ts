import jwt from "jsonwebtoken";
import request from "supertest";
import { PrismaClient } from "@gs/database";
import { createApp } from "../app";
import { loadEnv, type Env } from "../lib/env";

export const TEST_DB_URL =
  process.env.TEST_DATABASE_URL ?? "postgresql://gs:gs@localhost:5434/voh_global_storage_test?schema=public";

export const INTERNAL_SECRET = "test-internal-secret-aaaaaaaaaaaaaaaa";
export const TENANT = "11111111-1111-1111-1111-111111111111";

export function testEnv(over: Record<string, string> = {}): Env {
  return loadEnv({
    NODE_ENV: "test",
    DATABASE_URL: TEST_DB_URL,
    JWT_SECRET: "test-jwt-secret-bbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    VOH_INTERNAL_SECRETS: `${INTERNAL_SECRET},old-secret-for-rotation-cccccccc`,
    AZURE_AD_TENANT_ID: TENANT,
    SSO_ALLOWED_DOMAINS: "vohnetwork.com",
    ...over,
  });
}

export const prisma = new PrismaClient({ datasourceUrl: TEST_DB_URL });

/** True when the test database answers. Tests that need it are skipped otherwise. */
export async function dbIsUp(): Promise<boolean> {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return true;
  } catch {
    return false;
  }
}

export async function resetDb(): Promise<void> {
  await prisma.$executeRawUnsafe(
    'TRUNCATE "activity_logs","download_requests","upload_sessions","archive_job_items","archive_jobs","files","folders","users" RESTART IDENTITY CASCADE'
  );
}

export function makeApp(env: Env = testEnv()) {
  return createApp({ prisma, env });
}

let counter = 0;
/** Sign in through the real internal endpoint, like the Next server does. */
export async function signIn(app: ReturnType<typeof makeApp>, who: { email?: string; name?: string; oid?: string } = {}) {
  counter += 1;
  const email = who.email ?? `person${counter}@vohnetwork.com`;
  const res = await request(app)
    .post("/internal/v1/auth/session")
    .set("x-internal-secret", INTERNAL_SECRET)
    .send({ email, name: who.name ?? `Person ${counter}`, oid: who.oid ?? `oid-${email}`, tenantId: TENANT });
  if (res.status !== 200) throw new Error(`sign-in failed: ${res.status} ${JSON.stringify(res.body)}`);
  const data = res.body.data as { token: string; user: { id: string } };
  return { token: data.token, userId: data.user.id, email, auth: { Authorization: `Bearer ${data.token}` } };
}

export function forgeToken(secret: string, claims: Record<string, unknown>): string {
  return jwt.sign(claims, secret, { algorithm: "HS256", expiresIn: "1h" });
}

/** Seed: one folder (top level unless parentId is given). */
export async function seedFolder(createdById: string, name = "Events", parentId: string | null = null) {
  return prisma.folder.create({ data: { name, parentId, createdById } });
}

export async function seedFile(
  folderId: string | null,
  uploadedById: string,
  over: Partial<{ fileName: string; status: "ACTIVE" | "UPLOADING" | "DELETED"; tags: string[]; sizeBytes: bigint; deletedAt: Date | null }> = {}
) {
  const fileName = over.fileName ?? "clip.mp4";
  return prisma.file.create({
    data: {
      folderId,
      fileName,
      kind: "VIDEO",
      contentType: "video/mp4",
      sizeBytes: over.sizeBytes ?? 1000n,
      s3Bucket: "test-bucket",
      s3Key: `files/${Math.random().toString(36).slice(2)}/${fileName}`,
      storageClass: "GLACIER_IR",
      status: over.status ?? "ACTIVE",
      tags: over.tags ?? [],
      uploadedById,
      uploadedAt: new Date(),
      deletedAt: over.deletedAt ?? null,
    },
  });
}

// ───────────── Simulated S3 for upload tests (no AWS call is ever made) ─────────────
import { S3Client } from "@aws-sdk/client-s3";
import { mockClient } from "aws-sdk-client-mock";
import { Storage } from "../lib/s3";

/**
 * A real S3 client with fake keys whose send() is replaced. Signed links are computed on this
 * computer (no network), so tests can check the real URLs the browser would receive.
 */
export function makeStorageMock() {
  const s3 = new S3Client({
    region: "ap-south-1",
    credentials: { accessKeyId: "AKIATESTTESTTESTTEST", secretAccessKey: "test-secret-key-test-secret-key-1234" },
    requestChecksumCalculation: "WHEN_REQUIRED",
  });
  const mock = mockClient(s3);
  const storage = new Storage(s3, "test-bucket", 3600);
  return { mock, storage };
}

export function makeAppWith(storage?: Storage, env: Env = testEnv()) {
  return createApp({ prisma, env, storage });
}

/** Valid base64 SHA-256 text (43 characters + "="). */
export const CHECKSUM = "A".repeat(43) + "=";

import type { HeadObjectCommandOutput } from "@aws-sdk/client-s3";

/** What S3 says about a correctly stored original: right size, Glacier Instant Retrieval, KMS. */
export function goodHead(size: number, over: Record<string, unknown> = {}): Partial<HeadObjectCommandOutput> {
  return {
    ContentLength: size,
    StorageClass: "GLACIER_IR",
    ServerSideEncryption: "aws:kms",
    VersionId: "ver-1",
    ETag: '"final-etag"',
    ChecksumSHA256: "composite=",
    ChecksumType: "FULL_OBJECT",
    ...over,
  } as Partial<HeadObjectCommandOutput>;
}
