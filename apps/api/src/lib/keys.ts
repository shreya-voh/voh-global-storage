import { ValidationError } from "./errors";

/**
 * S3 keys do not follow the folder tree on purpose. A file's key is fixed for its whole life:
 *
 *   {prefix}/{file id}/{safe file name}      (prefix is "files"; a laptop test uses "clients/zz-test")
 *
 * so renaming or moving a file or a folder is a database change only (no copy in S3, no cost).
 * The folder tree and the real names live in the database. Keys appear in logs, so they never
 * contain folder names (which may contain client names).
 */

const MAX_KEY_BYTES = 512;

function strip(s: string): string {
  return s.normalize("NFKD").replace(/[̀-ͯ]/g, "");
}

/** Letters, digits and . _ - only. Used for the readable last part of the key. */
function cleanSegment(seg: string): string {
  return strip(seg)
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "")
    .slice(0, 80);
}

/** "Opening Highlight v3.MP4" -> "Opening-Highlight-v3.MP4". Falls back to "file" when nothing is left. */
export function safeKeyName(name: string): string {
  const base = name.split(/[\\/]+/).pop() ?? "";
  const dot = base.lastIndexOf(".");
  const hasExt = dot > 0 && dot < base.length - 1;
  const stem = cleanSegment(hasExt ? base.slice(0, dot) : base).replace(/\./g, "-") || "file";
  const ext = hasExt ? strip(base.slice(dot + 1)).replace(/[^A-Za-z0-9]/g, "").slice(0, 12) : "";
  return ext ? `${stem}.${ext}` : stem;
}

export function buildKey(prefix: string, fileId: string, fileName: string): string {
  const key = `${prefix}/${fileId}/${safeKeyName(fileName)}`;
  if (Buffer.byteLength(key, "utf8") > MAX_KEY_BYTES) throw new ValidationError("The file name is too long");
  return key;
}
