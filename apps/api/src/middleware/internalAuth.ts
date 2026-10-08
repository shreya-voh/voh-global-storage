import { timingSafeEqual } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { ForbiddenError, UnauthorizedError } from "../lib/errors";

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * Guard for server-to-server routes (the Next server calls the API after Microsoft sign-in).
 *  - Fails CLOSED: with no configured secret, nothing gets in.
 *  - Accepts any secret in the list (so a secret can be rotated one app at a time).
 *  - Rejects anything with an Origin header: browsers send one, servers do not.
 */
export function internalAuth(secrets: string[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (req.header("origin")) return next(new ForbiddenError("This route is not available from a browser"));
    const given = req.header("x-internal-secret");
    if (!given || secrets.length === 0 || !secrets.some((s) => safeEqual(s, given))) {
      return next(new UnauthorizedError("Invalid internal secret"));
    }
    next();
  };
}
