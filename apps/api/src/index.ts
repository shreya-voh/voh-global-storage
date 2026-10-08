import path from "node:path";
import dotenv from "dotenv";
import { getPrisma } from "@gs/database";
import { createApp } from "./app";
import { loadEnv } from "./lib/env";
import { Storage, createS3Client } from "./lib/s3";

// The single .env lives at the repository root.
dotenv.config({ path: path.resolve(__dirname, "../../../.env") });

const env = loadEnv(); // fails at start with a message naming every missing key
// Without a bucket the server still starts; the upload routes then answer 503.
const storage = env.AWS_S3_BUCKET ? new Storage(createS3Client(env), env.AWS_S3_BUCKET, env.S3_PART_URL_TTL_SECONDS) : undefined;
if (!storage) console.warn(JSON.stringify({ level: "warn", msg: "storage_not_configured", hint: "set AWS_S3_BUCKET" }));
const app = createApp({ prisma: getPrisma(), env, storage });

app.listen(env.API_PORT, () => {
  console.info(JSON.stringify({ level: "info", msg: "api_listening", port: env.API_PORT, nodeEnv: env.NODE_ENV }));
});
