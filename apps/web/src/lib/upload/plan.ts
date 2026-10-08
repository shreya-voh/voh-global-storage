// Small pure helpers for the upload engine, kept apart so they can be tested without a browser.

export const MIB = 1024 * 1024;

/** Parts sent at the same time for ONE file. */
export const PART_CONCURRENCY = 4;
/** Tries per part (or per small file) before giving up. */
export const MAX_ATTEMPTS = 5;
/** Files up to this size are one single signed PUT (the server default is 100 MB). We then also send a checksum of the whole file. */
export const SINGLE_UPLOAD_MAX = 100 * MIB;

/** Byte range of a part (part numbers start at 1). `end` is exclusive, like File.slice. */
export function partBounds(partNumber: number, partSize: number, fileSize: number): { start: number; end: number } {
  const start = (partNumber - 1) * partSize;
  return { start, end: Math.min(start + partSize, fileSize) };
}

export function partSizeOf(partNumber: number, partSize: number, fileSize: number): number {
  const b = partBounds(partNumber, partSize, fileSize);
  return b.end - b.start;
}

/** The part numbers still to send: all parts 1..total, except the ones S3 already has. */
export function partsToSend(total: number, have: Set<number>): number[] {
  const todo: number[] = [];
  for (let n = 1; n <= total; n++) if (!have.has(n)) todo.push(n);
  return todo;
}

/** Waiting time before try number `attempt` (1, 2, 3 ...): 1 s, 2 s, 4 s, 8 s, 16 s, plus up to 25% random extra. */
export function backoffMs(attempt: number, random: () => number = Math.random): number {
  const base = Math.min(1000 * 2 ** (attempt - 1), 16000);
  return Math.round(base * (1 + random() * 0.25));
}

/**
 * Which failures are worth another try. 0 = no network. 403 = the signed link may have expired (we ask for a new one).
 * Other 4xx errors (for example a checksum that does not match) will not get better by trying again.
 */
export function isRetryable(status: number): boolean {
  return status === 0 || status === 403 || status === 408 || status === 429 || status >= 500;
}

/** Bytes per second from samples [time ms, bytes done], over the last `windowMs`. */
export function speedFrom(samples: [number, number][], now: number, windowMs = 5000): number {
  const recent = samples.filter(([t]) => now - t <= windowMs);
  if (recent.length < 2) return 0;
  const first = recent[0]!;
  const last = recent[recent.length - 1]!;
  const seconds = (last[0] - first[0]) / 1000;
  return seconds > 0 ? Math.max(0, (last[1] - first[1]) / seconds) : 0;
}
