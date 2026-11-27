// What the API sends back (see the API section of the technical document). Sizes are TEXT because files can be bigger
// than a JavaScript number can hold exactly.

export type FileKind = "VIDEO" | "AUDIO" | "PHOTO" | "DESIGN" | "DOCUMENT" | "OTHER";

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

/** One step of a folder path, from the top level down. */
export interface Crumb {
  id: string;
  name: string;
}

export interface Folder {
  id: string;
  name: string;
  parentId: string | null;
  createdAt: string;
  createdById: string;
  createdBy: { id: string; displayName: string };
  fileCount?: number;
  folderCount?: number;
}

export interface FolderDetail extends Folder {
  path: Crumb[];
}

export interface FileRow {
  id: string;
  fileName: string;
  folderId: string | null;
  path: Crumb[];
  kind: FileKind;
  contentType: string;
  sizeBytes: string;
  status: "UPLOADING" | "VERIFYING" | "ACTIVE" | "FAILED" | "DELETED" | "PURGED";
  tags: string[];
  description: string | null;
  sensitivity: "NORMAL" | "CONTAINS_PERSONAL_DATA";
  uploadedAt: string | null;
  uploadedById: string;
  deletedAt: string | null;
  uploadedBy: { id: string; displayName: string };
}

export interface Me {
  user: { id: string; name: string; email: string };
  /** The founder may delete any file or folder. Not a role (see FOUNDER_EMAILS on the API). */
  isFounder: boolean;
}

/** What deleting a folder would remove (GET /folders/:id/delete-check). */
export interface FolderDeleteCheck {
  folderCount: number;
  fileCount: number;
  othersCount: number;
  canDelete: boolean;
  reason: string | null;
}

export interface Estimate {
  retrievalUsd: number;
  transferUsd: number;
  totalUsd: number;
}

export interface DownloadDto {
  requestId: string;
  fileId: string;
  fileName: string;
  status: "ESTIMATED" | "AWAITING_CONFIRM" | "URL_ISSUED" | "CANCELLED" | "EXPIRED" | "DENIED";
  sizeBytes: string;
  estimate: Estimate;
  requiresConfirm: boolean;
  strongWarning: boolean;
  createdAt: string;
  url?: string;
  expiresAt?: string;
}

export interface ActivityRow {
  id: string;
  occurredAt: string;
  action: string;
  entityType: string | null;
  entityId: string | null;
  result: "SUCCESS" | "DENIED" | "FAILED";
}

export interface Summary {
  month: string;
  totals: { files: number; bytes: string };
  perFolder: { id: string; name: string; files: number; bytes: string }[];
  downloadsThisMonth: { everyone: { count: number; bytes: string; estimatedUsd: number }; me: { count: number; bytes: string; estimatedUsd: number } };
  note: string;
}

export type ArchiveItemStatus = "PENDING" | "UPLOADING" | "UPLOADED" | "VERIFIED" | "FAILED" | "SKIPPED";
export type ArchiveJobStatus = "PREPARING" | "IN_PROGRESS" | "VERIFIED" | "COMPLETED" | "FAILED" | "CANCELLED";

export interface ArchiveJob {
  id: string;
  status: ArchiveJobStatus;
  localFolderName: string;
  totalItems: number;
  totalBytes: string;
  verifiedItems: number;
  failedItems: number;
  folder: { id: string; name: string; path: string };
  startedBy: { id: string; displayName: string };
  createdAt: string;
  cleanupConfirmedAt: string | null;
  counts?: Record<string, number>;
}

export interface ArchiveItem {
  id: string;
  relativePath: string;
  sizeBytes: string;
  status: ArchiveItemStatus;
  attempts: number;
  failureReason: string | null;
  verifiedAt: string | null;
}

export interface UploadStartResult {
  uploadId: string;
  fileId: string;
  mode: "SINGLE" | "MULTIPART";
  partSizeBytes: number | null;
  totalParts: number | null;
  resumed: boolean;
  put?: { url: string; headers: Record<string, string>; expiresAt: string };
}

export interface UploadStatusResult {
  uploadId: string;
  status: string;
  mode: "SINGLE" | "MULTIPART";
  partSizeBytes: number | null;
  totalParts: number | null;
  parts: { partNumber: number; size: number; checksumSha256?: string }[];
}
