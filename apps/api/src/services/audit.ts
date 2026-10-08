import type { Request } from "express";
import type { ActivityResult, Prisma, PrismaClient } from "@gs/database";

export interface ActivityInput {
  action: string;
  entityType?: string;
  entityId?: string;
  result?: ActivityResult;
  userId?: string | null;
  actorEmail?: string | null;
  /** Never put tokens, passwords or presigned URLs in here. */
  details?: Prisma.InputJsonValue;
}

/**
 * Writes one audit row. A failure to write is logged loudly but does not break the
 * user's action: refusing every request because the log is slow would be worse.
 */
export async function writeActivity(prisma: PrismaClient, req: Request | null, a: ActivityInput): Promise<void> {
  try {
    await prisma.activityLog.create({
      data: {
        action: a.action,
        entityType: a.entityType ?? null,
        entityId: a.entityId ?? null,
        result: a.result ?? "SUCCESS",
        userId: a.userId ?? req?.user?.id ?? null,
        actorEmail: a.actorEmail ?? req?.user?.email ?? null,
        ipAddress: req?.ip ?? null,
        userAgent: req?.header("user-agent")?.slice(0, 300) ?? null,
        requestId: req?.requestId ?? null,
        details: a.details,
      },
    });
  } catch (err) {
    console.error(
      JSON.stringify({ level: "error", msg: "audit_write_failed", action: a.action, error: err instanceof Error ? err.message : String(err) })
    );
  }
}
