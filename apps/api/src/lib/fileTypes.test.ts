import { describe, expect, it } from "vitest";
import { classifyFile, extensionOf, safeContentType } from "./fileTypes";

describe("classifyFile", () => {
  it("recognises the media types the team uses", () => {
    expect(classifyFile("C0001.MP4")).toBe("VIDEO");
    expect(classifyFile("podcast.wav")).toBe("AUDIO");
    expect(classifyFile("IMG_0001.CR3")).toBe("PHOTO");
    expect(classifyFile("poster.psd")).toBe("DESIGN");
    expect(classifyFile("brief.pdf")).toBe("DOCUMENT");
    expect(classifyFile("edit.prproj")).toBe("OTHER");
  });

  it("accepts every type; unknown ones are OTHER", () => {
    for (const any of ["setup.exe", "page.html", "README", "video.mp4.exe"]) expect(classifyFile(any)).toBe("OTHER");
    expect(classifyFile("archive.exe.mp4")).toBe("VIDEO");
  });
});

describe("extensionOf", () => {
  it("handles paths and dots", () => {
    expect(extensionOf("C:\\a\\b\\clip.MOV")).toBe("mov");
    expect(extensionOf(".hidden")).toBe("");
    expect(extensionOf("name.")).toBe("");
  });
});

describe("safeContentType", () => {
  it("keeps normal types and replaces odd ones", () => {
    expect(safeContentType("Video/MP4")).toBe("video/mp4");
    expect(safeContentType("")).toBe("application/octet-stream");
    expect(safeContentType("text/html; <script>")).toBe("application/octet-stream");
  });
});
