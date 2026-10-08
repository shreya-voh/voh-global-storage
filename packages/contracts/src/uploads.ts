import { z } from "zod";
import { DirPath, ItemName } from "./catalog";

/** SHA-256 digest as base64 (44 characters, ends with "="). This is the format S3 expects. */
export const Sha256Base64 = z.string().regex(/^[A-Za-z0-9+/]{43}=$/, "Not a base64 SHA-256 checksum");

/** POST /uploads */
export const UploadStart = z.object({
  /** The folder to put the file in. null or missing = top level. */
  folderId: z.string().uuid().nullish(),
  /** Extra folders below it that are created when missing, for example "Day 1/Camera A". */
  dirPath: DirPath,
  fileName: ItemName,
  sizeBytes: z.number().int().min(0),
  contentType: z.string().trim().max(120).default("application/octet-stream"),
  /** File.lastModified from the browser (milliseconds). Used to recognise the same file when resuming. */
  lastModified: z.number().int().nonnegative(),
  tags: z.array(z.string().trim().min(1).max(60)).max(30).default([]),
  /** SHA-256 of the whole file (base64). Needed only for small single uploads; big files send one per part. */
  checksumSha256: Sha256Base64.optional(),
});
export type UploadStart = z.infer<typeof UploadStart>;

/** POST /uploads/:id/parts  - ask for signed links for up to 50 parts at once. */
export const PartsRequest = z.object({
  parts: z
    .array(
      z.object({
        partNumber: z.number().int().min(1).max(10000),
        /** Required when the server runs with part checksums on (the default). */
        checksumSha256: Sha256Base64.optional(),
      })
    )
    .min(1)
    .max(50),
});
export type PartsRequest = z.infer<typeof PartsRequest>;

/** POST /uploads/:id/complete - the list is optional; the server trusts S3's own list of parts. */
export const CompleteRequest = z.object({
  parts: z.array(z.object({ partNumber: z.number().int().min(1).max(10000), etag: z.string().min(1).max(200) })).max(10000).optional(),
});
export type CompleteRequest = z.infer<typeof CompleteRequest>;
