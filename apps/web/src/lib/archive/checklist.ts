/** One file found in the folder the person chose. */
export interface LocalEntry {
  file: File;
  /** Path inside the chosen folder, with "/" and WITHOUT the chosen folder's own name. */
  relativePath: string;
}

const JUNK_NAMES = new Set([".ds_store", "thumbs.db", "desktop.ini", ".sync"]);

/** Files nobody wants to archive: system leftovers and temporary files. */
export function isJunk(name: string): boolean {
  const n = name.toLowerCase();
  return JUNK_NAMES.has(n) || n.startsWith("~$") || n.startsWith("._") || n.endsWith(".tmp") || n.endsWith(".crdownload");
}

/**
 * Turns the files of a chosen folder (from <input webkitdirectory>) into the checklist.
 * webkitRelativePath looks like "MyFolder/sub/clip.mov"; the first part is the folder itself.
 */
export function buildChecklist(files: File[]): { folderName: string; entries: LocalEntry[]; skipped: number } {
  let folderName = "";
  let skipped = 0;
  const entries: LocalEntry[] = [];
  for (const file of files) {
    const full = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
    const parts = full.split("/");
    if (parts.length > 1 && !folderName) folderName = parts[0]!;
    if (isJunk(file.name)) {
      skipped++;
      continue;
    }
    const relativePath = parts.length > 1 ? parts.slice(1).join("/") : parts[0]!;
    entries.push({ file, relativePath });
  }
  entries.sort((a, b) => a.relativePath.localeCompare(b.relativePath));
  return { folderName: folderName || "Selected files", entries, skipped };
}

export function totalBytes(entries: { file: File }[]): number {
  return entries.reduce((s, e) => s + e.file.size, 0);
}

/** Split into chunks (the API takes at most 500 items per call). */
export function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}
