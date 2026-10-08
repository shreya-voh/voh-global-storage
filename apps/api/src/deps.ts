import type { PrismaClient } from "@gs/database";
import type { Env } from "./lib/env";
import type { Storage } from "./lib/s3";

/** Everything a route needs. Passed in, so tests can supply a test database and a simulated S3. */
export interface AppDeps {
  prisma: PrismaClient;
  env: Env;
  /** undefined while no bucket is configured: upload routes then answer 503. */
  storage?: Storage;
}

import { ServiceUnavailableError } from "./lib/errors";

/** The same dependencies, but with a bucket guaranteed. A missing bucket is a clear 503, not a cryptic AWS error. */
export function withStorage(deps: AppDeps): { prisma: PrismaClient; env: Env; storage: Storage } {
  if (!deps.storage) throw new ServiceUnavailableError("File storage is not set up on this server yet");
  return { prisma: deps.prisma, env: deps.env, storage: deps.storage };
}
