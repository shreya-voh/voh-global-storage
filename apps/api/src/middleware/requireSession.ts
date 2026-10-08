import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import type { PrismaClient } from "@gs/database";
import { ForbiddenError, UnauthorizedError } from "../lib/errors";

interface Claims {
  sub: string;
  email: string;
  name: string;
}

function isClaims(v: unknown): v is Claims {
  const c = v as Partial<Claims> | null;
  return !!c && typeof c.sub === "string" && typeof c.email === "string" && typeof c.name === "string";
}

/**
 * Guard for every browser-facing route.
 *  1. The bearer token must be one we signed and must not be expired.
 *  2. The user is read from the database on EVERY request, so blocking a person takes
 *     effect on their next request, even if their token is still valid.
 * The token holds no role: there is only one role.
 */
export function requireSession(prisma: PrismaClient, jwtSecret: string) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      const header = req.header("authorization");
      if (!header || !header.startsWith("Bearer ")) throw new UnauthorizedError("Missing bearer token");
      const token = header.slice(7).trim();
      if (!token) throw new UnauthorizedError("Missing bearer token");

      let claims: unknown;
      try {
        claims = jwt.verify(token, jwtSecret, { algorithms: ["HS256"] });
      } catch {
        // Expired and malformed both mean "sign in again". Do not echo jsonwebtoken's wording.
        throw new UnauthorizedError("Invalid or expired session");
      }
      if (!isClaims(claims)) throw new UnauthorizedError("Invalid or expired session");

      const user = await prisma.user.findUnique({
        where: { id: claims.sub },
        select: { id: true, email: true, displayName: true, isBlocked: true },
      });
      if (!user) throw new UnauthorizedError("Invalid or expired session");
      if (user.isBlocked) throw new ForbiddenError("Your account is blocked. Please contact the technical owner.");

      req.user = { id: user.id, email: user.email, displayName: user.displayName };
      next();
    } catch (e) {
      next(e);
    }
  };
}
