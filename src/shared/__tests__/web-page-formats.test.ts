import { describe, expect, it } from "vitest";
import {
  canPreviewWebPageInApp,
  getWebPageFileExtension,
  getWebPageFormatLabel,
  isWebPageArtifactFile,
  isWebPageMimeType,
} from "../web-page-formats";

describe("web page formats", () => {
  it.each([
    ["index.html", ".html"],
    ["page.htm", ".htm"],
  ])("reads the extension of %s", (filePath, expected) => {
    expect(getWebPageFileExtension(filePath)).toBe(expected);
  });

  it.each(["archive.zip", "notes.md", "index.html.bak"])(
    "does not treat %s as a web page",
    (filePath) => {
      expect(isWebPageArtifactFile(filePath)).toBe(false);
      expect(canPreviewWebPageInApp(filePath)).toBe(false);
      expect(getWebPageFormatLabel(filePath)).toBe("Web");
    },
  );

  it.each(["README", "folder.html/README", "C:\\work\\README"])(
    "returns an empty extension for %s",
    (filePath) => {
      expect(getWebPageFileExtension(filePath)).toBe("");
      expect(isWebPageArtifactFile(filePath)).toBe(false);
    },
  );

  it.each(["INDEX.HTML", "Index.Html", "PAGE.HTM"])("ignores capital letters in %s", (filePath) => {
    expect(getWebPageFileExtension(filePath)).toBe(
      filePath.slice(filePath.lastIndexOf(".")).toLowerCase(),
    );
    expect(isWebPageArtifactFile(filePath)).toBe(true);
  });

  it("reads the extension from a Windows path", () => {
    expect(getWebPageFileExtension("C:\\work\\index.html")).toBe(".html");
    expect(getWebPageFileExtension("C:\\work\\INDEX.HTML")).toBe(".html");
    expect(isWebPageArtifactFile("C:\\work\\index.html")).toBe(true);
    expect(getWebPageFormatLabel("C:\\work\\index.html")).toBe("HTML");
  });

  it("labels .html and .htm", () => {
    expect(getWebPageFormatLabel("index.html")).toBe("HTML");
    expect(getWebPageFormatLabel("page.htm")).toBe("HTM");
    expect(canPreviewWebPageInApp("index.html")).toBe(true);
    expect(canPreviewWebPageInApp("page.htm")).toBe(true);
  });

  it.each(["text/html", "application/xhtml+xml"])("recognises the MIME type %s", (mimeType) => {
    expect(isWebPageMimeType(mimeType)).toBe(true);
  });

  it("recognises MIME types with capital letters and surrounding spaces", () => {
    expect(isWebPageMimeType("Text/HTML")).toBe(true);
    expect(isWebPageMimeType("  application/xhtml+xml  ")).toBe(true);
    expect(isWebPageMimeType("\tTEXT/HTML\n")).toBe(true);
  });

  it.each(["text/plain", "application/pdf", ""])(
    "does not recognise the MIME type %j",
    (mimeType) => {
      expect(isWebPageMimeType(mimeType)).toBe(false);
    },
  );
});
