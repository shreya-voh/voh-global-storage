import { describe, expect, it } from "vitest";
import { buildKey, safeKeyName } from "./keys";

describe("S3 keys", () => {
  it("are files/{id}/{safe name}, never containing folder names", () => {
    expect(buildKey("files", "11111111-1111-1111-1111-111111111111", "Opening Highlight v3.MP4")).toBe("files/11111111-1111-1111-1111-111111111111/Opening-Highlight-v3.MP4");
  });

  it("make any name safe, also other languages and strange characters", () => {
    expect(safeKeyName("फ़ाइल नाम.docx")).toBe("file.docx");
    expect(safeKeyName("../../etc/passwd")).toBe("passwd");
    expect(safeKeyName("a b  c.tar.gz")).toBe("a-b-c-tar.gz");
    expect(safeKeyName("???")).toBe("file");
    expect(safeKeyName("README")).toBe("README");
    expect(safeKeyName("résumé final.pdf")).toBe("resume-final.pdf");
  });

  it("stay short even for very long names", () => {
    expect(buildKey("files", "11111111-1111-1111-1111-111111111111", "x".repeat(300) + ".mp4").length).toBeLessThan(200);
  });
});
