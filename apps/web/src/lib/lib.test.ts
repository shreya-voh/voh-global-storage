import { describe, expect, it } from "vitest";
import { buildChecklist, chunk, isJunk } from "./archive/checklist";
import { fromInput } from "./upload/collect";
import { formatBytes, formatDuration, slugify } from "./format";
import { backoffMs, isRetryable, partBounds, partsToSend, speedFrom } from "./upload/plan";

describe("upload plan", () => {
  it("cuts parts and the last part is smaller", () => {
    expect(partBounds(1, 100, 250)).toEqual({ start: 0, end: 100 });
    expect(partBounds(3, 100, 250)).toEqual({ start: 200, end: 250 });
  });
  it("sends only the parts S3 does not have", () => {
    expect(partsToSend(5, new Set([1, 2, 4]))).toEqual([3, 5]);
    expect(partsToSend(2, new Set([1, 2]))).toEqual([]);
  });
  it("waits longer after each failure, up to 16 s (+25%)", () => {
    expect(backoffMs(1, () => 0)).toBe(1000);
    expect(backoffMs(3, () => 0)).toBe(4000);
    expect(backoffMs(10, () => 1)).toBe(20000);
  });
  it("retries network and server errors, not bad requests", () => {
    for (const s of [0, 403, 429, 500, 503]) expect(isRetryable(s)).toBe(true);
    for (const s of [400, 404, 409]) expect(isRetryable(s)).toBe(false);
  });
  it("measures speed", () => {
    expect(speedFrom([[0, 0], [2000, 2000]], 2000)).toBe(1000);
    expect(speedFrom([[0, 0]], 1000)).toBe(0);
  });
});

describe("archive checklist", () => {
  it("skips system files", () => {
    expect(isJunk(".DS_Store")).toBe(true);
    expect(isJunk("~$notes.docx")).toBe(true);
    expect(isJunk("clip.mov")).toBe(false);
  });
  it("builds paths without the chosen folder name", () => {
    const f = (p: string) => Object.assign(new File(["x"], p.split("/").pop()!), { webkitRelativePath: p });
    const r = buildChecklist([f("Event/Final/a.mp4"), f("Event/.DS_Store"), f("Event/b.txt")]);
    expect(r.folderName).toBe("Event");
    expect(r.skipped).toBe(1);
    expect(r.entries.map((e) => e.relativePath)).toEqual(["b.txt", "Final/a.mp4"]);
  });
  it("keeps the chosen folder name and sub-folders when uploading a folder", () => {
    const f = (p: string) => Object.assign(new File(["x"], p.split("/").pop()!), { webkitRelativePath: p });
    const r = fromInput([f("Event/Day 1/Camera A/clip.mov"), f("Event/notes.txt"), new File(["x"], "loose.txt")]);
    expect(r.map((x) => x.dirPath)).toEqual(["Event/Day 1/Camera A", "Event", ""]);
  });
  it("chunks", () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
  });
});

describe("format", () => {
  it("formats sizes and times", () => {
    expect(formatBytes("1536")).toBe("1.50 KB");
    expect(formatBytes(null)).toBe("–");
    expect(formatDuration(125)).toBe("2 min 5 s");
    expect(slugify("Annual Meet 2026!")).toBe("annual-meet-2026");
  });
});
