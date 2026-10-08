import { z } from "zod";
import { Email } from "./common";

/**
 * Sent by the Next server (never the browser) after Microsoft has verified the
 * person. Guarded by the internal secret on the API side.
 */
export const SessionRequest = z.object({
  email: Email,
  name: z.string().trim().min(1).max(200),
  /** Microsoft user object id (the `oid` claim). */
  oid: z.string().trim().min(1).max(100),
  /** Microsoft tenant id (the `tid` claim). Must equal our tenant. */
  tenantId: z.string().trim().min(1).max(100),
});
export type SessionRequest = z.infer<typeof SessionRequest>;

export const SessionResponse = z.object({
  token: z.string(),
  expiresAt: z.string(),
  user: z.object({ id: z.string().uuid(), name: z.string(), email: z.string() }),
});
export type SessionResponse = z.infer<typeof SessionResponse>;
