import { z } from "zod";
import { FileKind, FileStatus, Sensitivity } from "./enums";
import { PageQuery } from "./common";

/**
 * A folder or file name typed by a person. Free text like on a PC: spaces, capitals, any language.
 * Only what the operating systems themselves forbid is refused: slashes, control characters, "." and "..".
 */
export const ItemName = z
  .string()
  .trim()
  .min(1, "Name is required")
  .max(255)
  .refine((v) => !/[\\/]/.test(v), "A name cannot contain / or \\")
  .refine((v) => !/[\u0000-\u001f\u007f]/.test(v), "A name cannot contain control characters")
  .refine((v) => v !== "." && v !== "..", "This name is not allowed");

/** A path of folders typed by a person, for example "Events/2026/Annual Meet". Empty = no extra folders. */
export const DirPath = z
  .string()
  .max(1500)
  .default("")
  .transform((v) => v.split(/[\\/]+/).map((p) => p.trim()).filter((p) => p !== "" && p !== "."))
  .pipe(z.array(ItemName).max(50, "Folders are nested too deeply"));

// ── Folders ──
export const FolderCreate = z.object({
  /** null or missing = top level */
  parentId: z.string().uuid().nullish(),
  name: ItemName,
});
export type FolderCreate = z.infer<typeof FolderCreate>;

export const FolderUpdate = z
  .object({
    name: ItemName.optional(),
    /** Move into another folder. null = top level. */
    parentId: z.string().uuid().nullable().optional(),
  })
  .refine((v) => v.name !== undefined || v.parentId !== undefined, "Nothing to update");
export type FolderUpdate = z.infer<typeof FolderUpdate>;

export const FolderListQuery = PageQuery.extend({
  /** Missing or "root" = the top level. */
  parentId: z.union([z.literal("root"), z.string().uuid()]).optional(),
});

// ── Files (browse and search) ──
/** Delete several files in one go (all or nothing). */
export const FileDeleteMany = z.object({
  ids: z.array(z.string().uuid()).min(1, "Select at least one file").max(500, "Select at most 500 files at a time"),
});
export type FileDeleteMany = z.infer<typeof FileDeleteMany>;

export const FileListQuery = PageQuery.extend({
  q: z.string().trim().max(200).optional(),
  /** Files directly inside this folder. "root" = the top level. Missing = everywhere. */
  folderId: z.union([z.literal("root"), z.string().uuid()]).optional(),
  kind: FileKind.optional(),
  /** Deleted files are shown only to the person who deleted them. */
  status: FileStatus.optional(),
  tag: z.string().trim().max(60).optional(),
  uploader: z.string().uuid().optional(),
  sort: z.enum(["name", "-name", "date", "-date", "size", "-size"]).default("-date"),
});
export type FileListQuery = z.infer<typeof FileListQuery>;

export const FileUpdate = z
  .object({
    fileName: ItemName.optional(),
    /** Move into another folder. null = top level. */
    folderId: z.string().uuid().nullable().optional(),
    tags: z.array(z.string().trim().min(1).max(60)).max(30).optional(),
    description: z.string().trim().max(2000).nullable().optional(),
    sensitivity: Sensitivity.optional(),
  })
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");
export type FileUpdate = z.infer<typeof FileUpdate>;
