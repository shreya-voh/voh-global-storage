import { z } from "zod";

const list = (s: string) =>
  s
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  API_PORT: z.coerce.number().int().default(4005),
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  /** No default on purpose: a signing key with a fallback reaches production as the fallback. */
  JWT_SECRET: z.string().min(32, "JWT_SECRET must be at least 32 characters"),
  JWT_EXPIRES_IN: z.string().default("8h"),
  /** Comma-separated so the secret can be rotated one app at a time. */
  VOH_INTERNAL_SECRETS: z
    .string()
    .min(1, "VOH_INTERNAL_SECRETS is required")
    .transform(list)
    .refine((a) => a.length > 0, "VOH_INTERNAL_SECRETS is required"),
  AZURE_AD_TENANT_ID: z.string().min(1, "AZURE_AD_TENANT_ID is required"),
  SSO_ALLOWED_DOMAINS: z
    .string()
    .default("vohnetwork.com")
    .transform((s) => list(s).map((d) => d.toLowerCase())),
  CORS_ALLOWED_ORIGINS: z.string().default("http://localhost:3005").transform(list),
  /**
   * The company founder(s). Not a role: these people may also delete (and restore) ANY file or folder,
   * so nothing stays stuck when the person who added it has left the company. Comma-separated.
   */
  FOUNDER_EMAILS: z
    .string()
    .default("nishchal@vohnetwork.com")
    .transform((s) => list(s).map((e) => e.toLowerCase())),
  /** How long a soft-deleted file can be restored. */
  RETENTION_DAYS: z.coerce.number().int().min(1).default(30),
  AWS_REGION: z.string().default("ap-south-1"),
  AWS_S3_BUCKET: z.string().optional(),
  AWS_KMS_KEY_ID: z.string().optional(),
  /** Start of every S3 key. Production keeps "files". A laptop test uses "clients/zz-test" so the limited test user and the 1-day cleanup rule apply. */
  S3_KEY_PREFIX: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9/_-]*[A-Za-z0-9]$/).default("files"),
  /** Largest file the dashboard accepts (S3 itself allows 5 TB). */
  UPLOAD_MAX_FILE_SIZE_GB: z.coerce.number().positive().default(500),
  /** Files up to this size use one signed PUT; bigger files use multipart upload. */
  S3_MULTIPART_THRESHOLD_MB: z.coerce.number().int().min(5).default(100),
  /** Smallest part size. The real size grows for very big files so we stay under 10,000 parts. */
  S3_PART_SIZE_MB: z.coerce.number().int().min(5).max(5000).default(64),
  /** How long a signed upload link works. */
  S3_PART_URL_TTL_SECONDS: z.coerce.number().int().min(60).max(43200).default(3600),
  /** Every part carries a SHA-256 checksum that S3 verifies (proven in the Phase 4 test). */
  UPLOAD_PART_CHECKSUM: z.enum(["true", "false"]).default("true").transform((v) => v === "true"),
  /** How long a signed download link works. */
  S3_DOWNLOAD_URL_TTL_SECONDS: z.coerce.number().int().min(60).max(43200).default(3600),
  /** Preview links are shorter: previews are small and requested often. */
  S3_PREVIEW_URL_TTL_SECONDS: z.coerce.number().int().min(60).max(43200).default(900),
  /** Above this size the user must confirm the estimated cost. */
  DOWNLOAD_CONFIRM_THRESHOLD_GB: z.coerce.number().min(0).default(10),
  /** Above this size a red warning is shown and the technical owner is alerted. */
  DOWNLOAD_STRONG_WARNING_THRESHOLD_GB: z.coerce.number().min(0).default(100),
  /** Each person may get links for at most this many GB per calendar month. */
  DOWNLOAD_MONTHLY_LIMIT_GB_PER_USER: z.coerce.number().positive().default(1000),
  /** Estimate only; the real bill comes from AWS. */
  COST_RETRIEVAL_USD_PER_GB: z.coerce.number().min(0).default(0.03),
  COST_TRANSFER_USD_PER_GB: z.coerce.number().min(0).default(0.09),
});

export type Env = z.infer<typeof schema>;

/** Fails with a message that names every missing or wrong key. */
export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `  - ${i.path.join(".") || "env"}: ${i.message}`).join("\n");
    throw new Error(`Invalid environment:\n${problems}`);
  }
  return parsed.data;
}
