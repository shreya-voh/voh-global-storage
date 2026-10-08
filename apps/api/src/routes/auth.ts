import { Router } from "express";
import jwt from "jsonwebtoken";
import { SessionRequest } from "@gs/contracts";
import type { AppDeps } from "../deps";
import { ForbiddenError } from "../lib/errors";
import { asyncHandler, ok, parse } from "../lib/http";
import { writeActivity } from "../services/audit";

/**
 * POST /internal/v1/auth/session
 *
 * Server-to-server: the Next server calls this AFTER Microsoft has verified the person.
 * The browser is never part of this call. Rules (technical document, Section 16):
 *  - only OUR Microsoft tenant, and only our email domains (also refuses outside guests);
 *  - every employee may use the system, so a first sign-in CREATES the user;
 *  - a blocked user is refused;
 *  - the token holds no role (there is only one role).
 */
export function authRouter({ prisma, env }: AppDeps): Router {
  const r = Router();

  r.post(
    "/auth/session",
    asyncHandler(async (req, res) => {
      const body = parse(SessionRequest, req.body);
      const domain = body.email.split("@")[1] ?? "";

      if (body.tenantId.toLowerCase() !== env.AZURE_AD_TENANT_ID.toLowerCase()) {
        await writeActivity(prisma, req, {
          action: "LOGIN_DENIED",
          result: "DENIED",
          actorEmail: body.email,
          details: { reason: "wrong_tenant" },
        });
        throw new ForbiddenError("This Microsoft account does not belong to the company");
      }
      if (!env.SSO_ALLOWED_DOMAINS.includes(domain)) {
        await writeActivity(prisma, req, {
          action: "LOGIN_DENIED",
          result: "DENIED",
          actorEmail: body.email,
          details: { reason: "domain_not_allowed" },
        });
        throw new ForbiddenError("This email address is not allowed");
      }

      const existing =
        (await prisma.user.findUnique({ where: { entraObjectId: body.oid } })) ??
        (await prisma.user.findUnique({ where: { email: body.email } }));

      const user = existing
        ? await prisma.user.update({
            where: { id: existing.id },
            data: { displayName: body.name, entraObjectId: body.oid, lastLoginAt: new Date() },
          })
        : await prisma.user.create({
            data: { email: body.email, displayName: body.name, entraObjectId: body.oid },
          });

      if (user.isBlocked) {
        await writeActivity(prisma, req, {
          action: "LOGIN_DENIED",
          result: "DENIED",
          userId: user.id,
          actorEmail: user.email,
          details: { reason: "blocked" },
        });
        throw new ForbiddenError("Your account is blocked. Please contact the technical owner.");
      }

      const token = jwt.sign({ sub: user.id, email: user.email, name: user.displayName }, env.JWT_SECRET, {
        algorithm: "HS256",
        expiresIn: env.JWT_EXPIRES_IN as jwt.SignOptions["expiresIn"],
      });
      const exp = (jwt.decode(token) as { exp: number }).exp;

      await writeActivity(prisma, req, {
        action: existing ? "LOGIN_SUCCESS" : "USER_CREATED_AND_LOGIN",
        userId: user.id,
        actorEmail: user.email,
        entityType: "user",
        entityId: user.id,
      });

      ok(res, {
        token,
        expiresAt: new Date(exp * 1000).toISOString(),
        user: { id: user.id, name: user.displayName, email: user.email },
      });
    })
  );

  return r;
}
