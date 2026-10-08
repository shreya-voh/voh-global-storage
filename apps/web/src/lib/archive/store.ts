/**
 * Keeps the chosen local files in memory while the person goes from the "new archive" page to the job page.
 * A browser cannot keep file handles after a reload: the job page then asks to choose the folder again.
 */
const byJob = new Map<string, Map<string, File>>();

export function rememberFiles(jobId: string, entries: { relativePath: string; file: File }[]) {
  byJob.set(jobId, new Map(entries.map((e) => [e.relativePath, e.file])));
}

export function recallFiles(jobId: string): Map<string, File> | undefined {
  return byJob.get(jobId);
}
