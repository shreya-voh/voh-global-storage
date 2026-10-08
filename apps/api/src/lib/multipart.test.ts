import { describe, expect, it } from "vitest";
import { GIB, MAX_PARTS, MIB, expectedPartSize, partSizeFor, totalPartsFor } from "./multipart";

describe("part size", () => {
  it("uses 64 MiB parts for normal big files", () => {
    expect(partSizeFor(120 * GIB)).toBe(64 * MIB);
    expect(totalPartsFor(150 * GIB, partSizeFor(150 * GIB))).toBe(2400);
  });

  it("grows the part size for huge files so we stay under 10,000 parts", () => {
    for (const gb of [500, 1000, 2000, 5000]) {
      const size = gb * GIB;
      const part = partSizeFor(size);
      expect(totalPartsFor(size, part)).toBeLessThanOrEqual(MAX_PARTS);
      expect(part % MIB).toBe(0);
    }
  });

  it("honours a configured size and never goes below the S3 minimum of 5 MiB", () => {
    expect(partSizeFor(10 * GIB, 128)).toBe(128 * MIB);
    expect(partSizeFor(10 * GIB, 1)).toBe(5 * MIB);
  });
});

describe("expected part size", () => {
  it("is the part size for every part except the last", () => {
    const size = 200 * MIB + 123;
    const part = 64 * MIB;
    expect(totalPartsFor(size, part)).toBe(4);
    expect(expectedPartSize(1, size, part)).toBe(part);
    expect(expectedPartSize(3, size, part)).toBe(part);
    expect(expectedPartSize(4, size, part)).toBe(size - 3 * part);
  });

  it("the sizes of all parts add up to the file size", () => {
    const size = 150 * GIB + 7;
    const part = partSizeFor(size);
    const total = totalPartsFor(size, part);
    let sum = 0;
    for (let n = 1; n <= total; n++) sum += expectedPartSize(n, size, part);
    expect(sum).toBe(size);
  });
});
