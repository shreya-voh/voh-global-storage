/** A file the person picked, and the folders (below the current folder) it must be placed in. */
export interface Picked {
  file: File;
  /** "Day 1/Camera A" or "" - the chosen folder's own name is the first part. */
  dirPath: string;
}

const dirOf = (path: string) => path.split("/").slice(0, -1).join("/");

/** From <input type=file> (also with webkitdirectory, which gives webkitRelativePath). */
export function fromInput(list: FileList | File[]): Picked[] {
  return Array.from(list).map((file) => ({ file, dirPath: dirOf((file as File & { webkitRelativePath?: string }).webkitRelativePath ?? "") }));
}

function readAll(reader: FileSystemDirectoryReader): Promise<FileSystemEntry[]> {
  return new Promise((resolve, reject) => {
    const all: FileSystemEntry[] = [];
    const next = () =>
      reader.readEntries((batch) => {
        if (batch.length === 0) resolve(all);
        else {
          all.push(...batch);
          next();
        }
      }, reject);
    next();
  });
}

async function walk(entry: FileSystemEntry, base: string, out: Picked[]): Promise<void> {
  if (entry.isFile) {
    const file = await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject));
    out.push({ file, dirPath: base });
  } else if (entry.isDirectory) {
    const here = base ? `${base}/${entry.name}` : entry.name;
    for (const child of await readAll((entry as FileSystemDirectoryEntry).createReader())) await walk(child, here, out);
  }
}

/** From files and folders dropped onto the page. */
export async function fromDrop(dt: DataTransfer): Promise<Picked[]> {
  const entries = Array.from(dt.items ?? [])
    .map((i) => (typeof i.webkitGetAsEntry === "function" ? i.webkitGetAsEntry() : null))
    .filter((e): e is FileSystemEntry => e !== null);
  if (entries.length === 0) return fromInput(dt.files);
  const out: Picked[] = [];
  for (const e of entries) await walk(e, "", out);
  return out;
}
