import type { FileKind } from "@gs/contracts";

/**
 * Every file type is accepted (this is a private archive for the company's own people).
 * The kind (video, audio, ...) is only a label for searching; unknown types are "OTHER".
 * We decide by the FILE EXTENSION, because the content type sent by a browser can be wrong or empty.
 * Downloads are always sent as attachments, so a stored file is never opened as a web page.
 */
const EXTENSIONS: Record<FileKind, string[]> = {
  VIDEO: ["mp4", "mov", "mxf", "avi", "mkv", "m4v", "mts", "m2ts", "webm", "r3d", "braw", "mpg", "mpeg", "wmv"],
  AUDIO: ["wav", "mp3", "aac", "m4a", "flac", "aif", "aiff", "ogg", "wma"],
  PHOTO: ["jpg", "jpeg", "png", "tif", "tiff", "heic", "gif", "webp", "cr2", "cr3", "nef", "arw", "dng", "raf", "orf"],
  DESIGN: ["psd", "psb", "ai", "indd", "eps", "xd", "fig", "sketch", "afdesign", "afphoto"],
  DOCUMENT: ["pdf", "doc", "docx", "ppt", "pptx", "xls", "xlsx", "txt", "csv", "srt", "vtt", "rtf"],
  OTHER: [],
};

const KIND_BY_EXTENSION = new Map<string, FileKind>();
for (const [kind, list] of Object.entries(EXTENSIONS) as [FileKind, string[]][]) {
  for (const ext of list) KIND_BY_EXTENSION.set(ext, kind);
}

/** Returns the lowercase extension without the dot, or "" when there is none. */
export function extensionOf(fileName: string): string {
  const base = fileName.split(/[\\/]+/).pop() ?? "";
  const dot = base.lastIndexOf(".");
  return dot > 0 && dot < base.length - 1 ? base.slice(dot + 1).toLowerCase() : "";
}

/** The kind (video, audio, ...) of a file. Anything unknown is OTHER. */
export function classifyFile(fileName: string): FileKind {
  return KIND_BY_EXTENSION.get(extensionOf(fileName)) ?? "OTHER";
}

/** A content type we are willing to store. Unknown or odd values become application/octet-stream. */
export function safeContentType(value: string): string {
  const v = value.trim().toLowerCase();
  return /^[a-z0-9][a-z0-9.+-]*\/[a-z0-9][a-z0-9.+-]*$/.test(v) ? v : "application/octet-stream";
}

const CONTENT_TYPES: Record<string, string> = {
  mp4: "video/mp4", mov: "video/quicktime", m4v: "video/x-m4v", mkv: "video/x-matroska", webm: "video/webm", avi: "video/x-msvideo", mxf: "application/mxf",
  wav: "audio/wav", mp3: "audio/mpeg", aac: "audio/aac", m4a: "audio/mp4", flac: "audio/flac", aif: "audio/aiff", aiff: "audio/aiff", ogg: "audio/ogg",
  jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp", tif: "image/tiff", tiff: "image/tiff", heic: "image/heic",
  psd: "image/vnd.adobe.photoshop", pdf: "application/pdf", zip: "application/zip", txt: "text/plain", csv: "text/csv",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};

/** A sensible content type for a file name (used when the browser does not tell us, as in the archive flow). */
export function guessContentType(fileName: string): string {
  return CONTENT_TYPES[extensionOf(fileName)] ?? "application/octet-stream";
}
