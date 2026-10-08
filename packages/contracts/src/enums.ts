import { z } from "zod";

// These mirror the enums in packages/database/prisma/schema.prisma.
export const FileKind = z.enum(["VIDEO", "AUDIO", "PHOTO", "DESIGN", "DOCUMENT", "OTHER"]);
export const FileStatus = z.enum(["UPLOADING", "VERIFYING", "ACTIVE", "FAILED", "DELETED", "PURGED"]);
export const Sensitivity = z.enum(["NORMAL", "CONTAINS_PERSONAL_DATA"]);

export type FileKind = z.infer<typeof FileKind>;
export type FileStatus = z.infer<typeof FileStatus>;
export type Sensitivity = z.infer<typeof Sensitivity>;
