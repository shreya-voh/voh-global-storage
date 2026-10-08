import { PrismaClient } from "@prisma/client";

export * from "@prisma/client";

/**
 * One shared client per process. In tests the API passes its own client in, so
 * this singleton is only used by the real server.
 */
let client: PrismaClient | undefined;

export function getPrisma(): PrismaClient {
  if (!client) client = new PrismaClient();
  return client;
}
