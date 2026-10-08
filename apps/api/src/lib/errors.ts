/**
 * Error classes. Same shape as VOH-Work-Assistant and Navigator so every VOH
 * backend answers errors the same way.
 */

export class AppError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
    public readonly code?: string
  ) {
    super(message);
    this.name = "AppError";
    Object.setPrototypeOf(this, AppError.prototype);
  }
}

export class NotFoundError extends AppError {
  constructor(resource: string) {
    super(404, `${resource} not found`, "NOT_FOUND");
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = "Unauthorized") {
    super(401, message, "UNAUTHORIZED");
  }
}

export class ForbiddenError extends AppError {
  constructor(message = "Access denied") {
    super(403, message, "FORBIDDEN");
  }
}

export class ConflictError extends AppError {
  constructor(message: string) {
    super(409, message, "CONFLICT");
  }
}

export class ValidationError extends AppError {
  constructor(message: string) {
    super(422, message, "VALIDATION_ERROR");
  }
}

export class PayloadTooLargeError extends AppError {
  constructor(message: string) {
    super(413, message, "TOO_LARGE");
  }
}

export class UnsupportedFileTypeError extends AppError {
  constructor(message: string) {
    super(415, message, "UNSUPPORTED_TYPE");
  }
}

/** S3 (or another dependency) answered with something unexpected. */
export class BadGatewayError extends AppError {
  constructor(message: string) {
    super(502, message, "STORAGE_ERROR");
  }
}

/** File storage is not set up on this server yet (no bucket configured). */
export class ServiceUnavailableError extends AppError {
  constructor(message: string) {
    super(503, message, "STORAGE_NOT_CONFIGURED");
  }
}
