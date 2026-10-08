import { z } from "zod";

/** Every successful response: { data, generatedAt }. */
export interface ApiResponse<T> {
  data: T;
  generatedAt: string;
}

/** Every error response: { error: { code, message, requestId } }. */
export const ErrorResponse = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    requestId: z.string().nullable(),
  }),
});
export type ErrorResponse = z.infer<typeof ErrorResponse>;

/** Emails are always compared lowercased and trimmed. */
export const Email = z
  .string()
  .trim()
  .toLowerCase()
  .email()
  .max(254);

/** Cursor pagination used by every list endpoint. */
export const PageQuery = z.object({
  cursor: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type PageQuery = z.infer<typeof PageQuery>;
