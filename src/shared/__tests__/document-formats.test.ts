import { describe, expect, it } from "vitest";
import {
  canEditDocumentInApp,
  canPreviewDocumentInApp,
  getDocumentFileExtension,
  getDocumentFormatLabel,
  isWordDocumentArtifactFile,
  isWordDocumentMimeType,
} from "../document-formats";

describe("document formats", () => {
  it.each([
    ["report.docx", ".docx"],
    ["notes.md", ".md"],
    ["legacy.doc", ".doc"],
  ])("reads the extension of %s", (filePath, expected) => {
    expect(getDocumentFileExtension(filePath)).toBe(expected);
  });

  it.each(["archive.zip", "photo.png", "report.docx.bak"])(
    "returns an unknown extension for %s as it is",
    (filePath) => {
      expect(isWordDocumentArtifactFile(filePath)).toBe(false);
      expect(canPreviewDocumentInApp(filePath)).toBe(false);
      expect(getDocumentFormatLabel(filePath)).toBe("Document");
    },
  );

  it.each(["README", "folder.docs/README", "C:\\work\\README"])(
    "returns an empty extension for %s",
    (filePath) => {
      expect(getDocumentFileExtension(filePath)).toBe("");
      expect(isWordDocumentArtifactFile(filePath)).toBe(false);
    },
  );

  it.each(["REPORT.DOCX", "Report.DocX", "NOTES.MD"])(
    "ignores capital letters in %s",
    (filePath) => {
      expect(getDocumentFileExtension(filePath)).toBe(
        filePath.slice(filePath.lastIndexOf(".")).toLowerCase(),
      );
      expect(isWordDocumentArtifactFile(filePath)).toBe(true);
    },
  );

  it("reads the extension from a Windows path", () => {
    expect(getDocumentFileExtension("C:\\work\\report.docx")).toBe(".docx");
    expect(getDocumentFileExtension("C:\\work\\REPORT.DOCX")).toBe(".docx");
    expect(isWordDocumentArtifactFile("C:\\work\\report.docx")).toBe(true);
    expect(getDocumentFormatLabel("C:\\work\\report.docx")).toBe("DOCX");
  });

  it("does not treat a dot in a folder name as an extension", () => {
    expect(getDocumentFileExtension("/home/me/my.docs/README")).toBe("");
  });

  it.each([
    [".md", "MD"],
    [".markdown", "Markdown"],
    [".docx", "DOCX"],
    [".docm", "DOCM"],
    [".dotx", "DOTX"],
    [".dotm", "DOTM"],
    [".doc", "DOC"],
    [".rtf", "RTF"],
    [".odt", "ODT"],
    [".ott", "OTT"],
    [".pages", "Pages"],
  ])("labels %s as %s", (extension, label) => {
    expect(getDocumentFormatLabel(`file${extension}`)).toBe(label);
  });

  it("recognises .pages but cannot preview or edit it in the app", () => {
    expect(isWordDocumentArtifactFile("letter.pages")).toBe(true);
    expect(canPreviewDocumentInApp("letter.pages")).toBe(false);
    expect(canEditDocumentInApp("letter.pages")).toBe(false);
  });

  it("can preview Word documents in the app but only edits .docx", () => {
    expect(canPreviewDocumentInApp("report.docx")).toBe(true);
    expect(canPreviewDocumentInApp("legacy.doc")).toBe(true);
    expect(canEditDocumentInApp("report.docx")).toBe(true);
    expect(canEditDocumentInApp("legacy.doc")).toBe(false);
    expect(canEditDocumentInApp("REPORT.DOCX")).toBe(true);
  });

  it.each([
    "application/msword",
    "application/rtf",
    "text/markdown",
    "application/vnd.apple.pages",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ])("recognises the MIME type %s", (mimeType) => {
    expect(isWordDocumentMimeType(mimeType)).toBe(true);
  });

  it("recognises MIME types with capital letters and surrounding spaces", () => {
    expect(isWordDocumentMimeType("Application/MSWord")).toBe(true);
    expect(isWordDocumentMimeType("  text/markdown  ")).toBe(true);
    expect(isWordDocumentMimeType("\tTEXT/RTF\n")).toBe(true);
  });

  it.each(["application/pdf", "image/png", ""])(
    "does not recognise the MIME type %j",
    (mimeType) => {
      expect(isWordDocumentMimeType(mimeType)).toBe(false);
    },
  );
});
