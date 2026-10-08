import type { NextFunction, Request, Response } from "express";
import { AppError } from "../lib/errors";

/**
 * The single place an error becomes a response body.
 * Shape: { error: { code, message, requestId } }  (ErrorResponse in @gs/contracts)
 */
export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction): void {
  const requestId = req.requestId ?? null;

  if (err instanceof AppError) {
    // Expected failures are info, not incidents (quiet during tests).
    if (process.env.NODE_ENV !== "test") console.info(
      JSON.stringify({ level: "info", msg: "handled_error", requestId, status: err.statusCode, code: err.code, path: req.path })
    );
    res.status(err.statusCode).json({ error: { code: err.code ?? "ERROR", message: err.message, requestId } });
    return;
  }

  // Bad JSON body from express.json()
  if (typeof err === "object" && err !== null && (err as { type?: string }).type === "entity.parse.failed") {
    res.status(400).json({ error: { code: "BAD_JSON", message: "The request body is not valid JSON", requestId } });
    return;
  }

  // Unknown failure: log the detail, never send it to the client.
  console.error(
    JSON.stringify({
      level: "error",
      msg: "unhandled_error",
      requestId,
      path: req.path,
      error: err instanceof Error ? { name: err.name, message: err.message, stack: err.stack } : String(err),
    })
  );
  res.status(500).json({ error: { code: "INTERNAL", message: "Something went wrong", requestId } });
}
