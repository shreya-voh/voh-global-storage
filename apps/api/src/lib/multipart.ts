/**
 * Multipart upload sizing. S3 rules: a part is 5 MiB to 5 GiB (the last one may be smaller),
 * at most 10,000 parts, an object is at most 5 TiB.
 */
export const MIB = 1024 * 1024;
export const GIB = 1024 * MIB;
export const MIN_PART_BYTES = 5 * MIB;
export const MAX_PART_BYTES = 5 * GIB;
export const MAX_PARTS = 10_000;

/** Aim for 9,000 parts at most, so there is always room below the 10,000 limit. */
const TARGET_MAX_PARTS = 9_000;

/**
 * The part size for a file: the configured size (default 64 MiB), or bigger when the file
 * is so large that the configured size would need more than 9,000 parts.
 * 150 GB with 64 MiB parts = about 2,400 parts.
 */
export function partSizeFor(sizeBytes: number, configuredMb = 64): number {
  const configured = Math.max(configuredMb * MIB, MIN_PART_BYTES);
  const needed = Math.ceil(Math.ceil(sizeBytes / TARGET_MAX_PARTS) / MIB) * MIB; // whole MiB
  return Math.min(Math.max(configured, needed), MAX_PART_BYTES);
}

export function totalPartsFor(sizeBytes: number, partSizeBytes: number): number {
  return Math.max(1, Math.ceil(sizeBytes / partSizeBytes));
}

/** The exact size every part must have. All parts are partSize, except the last one. */
export function expectedPartSize(partNumber: number, sizeBytes: number, partSizeBytes: number): number {
  const total = totalPartsFor(sizeBytes, partSizeBytes);
  if (partNumber < total) return partSizeBytes;
  return sizeBytes - partSizeBytes * (total - 1);
}
