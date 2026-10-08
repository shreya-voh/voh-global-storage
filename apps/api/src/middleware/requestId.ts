import { randomUUID } from "node:crypto";
import type { NextFunction, Request, Response } from "express";

/** Every request gets an id. It is returned in the X-Request-Id header and appears in logs and errors. */
export function requestId(req: Request, res: Response, next: NextFunction): void {
  const incoming = req.header("x-request-id");
  const id = incoming && /^[A-Za-z0-9._-]{8,64}$/.test(incoming) ? incoming : randomUUID();
  req.requestId = id;
  res.setHeader("X-Request-Id", id);
  next();
}
