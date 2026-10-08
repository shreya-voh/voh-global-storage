import { z } from "zod";
import { ItemName } from "./catalog";
import { Sha256Base64 } from "./uploads";

// ───────────── Downloads ─────────────
/** POST /files/:id/downloads */
export const DownloadStart = z.object({
  purpose: z.string().trim().max(300).optional(),
});
export type DownloadStart = z.infer<typeof DownloadStart>;

/** POST /downloads/:id/confirm - the user agrees to the shown cost. */
export const DownloadConfirm = z.object({
  acceptEstimate: z.literal(true, { errorMap: () => ({ message: "You must accept the estimated cost" }) }),
});
export type DownloadConfirm = z.infer<typeof DownloadConfirm>;

// ───────────── Archive (manual upload from the synced SharePoint folder) ─────────────
export const ArchiveJobCreate = z.object({
  /** Where the archived folder goes. null or missing = top level. */
  parentFolderId: z.string().uuid().nullish(),
  /** Name of the local folder. It becomes a folder here with the same name. */
  localFolderName: ItemName,
  itemCount: z.number().int().min(1).max(500000),
  totalBytes: z.number().int().min(0),
});
export type ArchiveJobCreate = z.infer<typeof ArchiveJobCreate>;

export const ArchiveItemInput = z.object({
  /** Path inside the selected folder, with "/" separators. */
  relativePath: z.string().trim().min(1).max(1024),
  sizeBytes: z.number().int().min(0),
  lastModified: z.number().int().min(0),
});
export const ArchiveItemsAdd = z.object({
  items: z.array(ArchiveItemInput).min(1).max(500),
});
export type ArchiveItemsAdd = z.infer<typeof ArchiveItemsAdd>;

/** POST /archive-jobs/:id/items/:itemId/upload (only small single uploads need the checksum). */
export const ArchiveItemUpload = z.object({
  checksumSha256: Sha256Base64.optional(),
});

/** POST /archive-jobs/:id/items/:itemId/verify - what the browser sees on the local file AFTER the upload. */
export const ArchiveItemVerify = z.object({
  localSizeAfter: z.number().int().min(0),
  localLastModifiedAfter: z.number().int().min(0),
});
export type ArchiveItemVerify = z.infer<typeof ArchiveItemVerify>;

export const ArchiveConfirm = z.object({
  typedFolderName: z.string().trim().min(1).max(200),
  note: z.string().trim().max(1000).optional(),
});
export type ArchiveConfirm = z.infer<typeof ArchiveConfirm>;
