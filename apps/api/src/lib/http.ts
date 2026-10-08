import type { NextFunction, Request, RequestHandler, Response } from "express";
import type { ZodTypeAny, z } from "zod";
import { ValidationError } from "./errors";

/** { data, generatedAt } */
export function ok<T>(res: Response, data: T, status = 200): void {
  res.status(status).json({ data, generatedAt: new Date().toISOString() });
}

/** Express 4 does not catch rejected promises. This does. */
export function asyncHandler(fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>): RequestHandler {
  return (req, res, next) => {
    fn(req, res, next).catch(next);
  };
}

/** Parse with Zod; the first problem becomes a 422 with a readable message. */
export function parse<S extends ZodTypeAny>(schema: S, value: unknown): z.infer<S> {
  const r = schema.safeParse(value);
  if (!r.success) {
    const first = r.error.issues[0];
    const where = first?.path.length ? `${first.path.join(".")}: ` : "";
    throw new ValidationError(`${where}${first?.message ?? "Invalid input"}`);
  }
  return r.data;
}

/** The signed-in user. requireSession always sets it before a route runs. */
export function currentUser(req: Request): { id: string; email: string; displayName: string } {
  if (!req.user) throw new Error("currentUser() called on a route without requireSession");
  return req.user;
}

export function clientIp(req: Request): string | undefined {
  return req.ip ?? undefined;
}
