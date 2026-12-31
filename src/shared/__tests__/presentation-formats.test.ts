import { describe, expect, it } from "vitest";
import {
  canPreviewPresentationInApp,
  getPresentationFileExtension,
  getPresentationFormatLabel,
  isPresentationArtifactFile,
  isPresentationMimeType,
} from "../presentation-formats";

describe("presentation formats", () => {
  it.each([
    ["deck.pptx", ".pptx"],
    ["legacy.ppt", ".ppt"],
    ["show.ppsx", ".ppsx"],
  ])("reads the extension of %s", (filePath, expected) => {
    expect(getPresentationFileExtension(filePath)).toBe(expected);
  });

  it.each(["archive.zip", "report.docx", "deck.pptx.bak"])(
    "does not treat %s as a presentation",
    (filePath) => {
      expect(isPresentationArtifactFile(filePath)).toBe(false);
      expect(canPreviewPresentationInApp(filePath)).toBe(false);
      expect(getPresentationFormatLabel(filePath)).toBe("Presentation");
    },
  );

  it.each(["README", "folder.pptx/README", "C:\\work\\README"])(
    "returns an empty extension for %s",
    (filePath) => {
      expect(getPresentationFileExtension(filePath)).toBe("");
      expect(isPresentationArtifactFile(filePath)).toBe(false);
    },
  );

  it.each(["DECK.PPTX", "Deck.PptX", "LEGACY.PPT"])("ignores capital letters in %s", (filePath) => {
    expect(getPresentationFileExtension(filePath)).toBe(
      filePath.slice(filePath.lastIndexOf(".")).toLowerCase(),
    );
    expect(isPresentationArtifactFile(filePath)).toBe(true);
  });

  it("reads the extension from a Windows path", () => {
    expect(getPresentationFileExtension("C:\\work\\deck.pptx")).toBe(".pptx");
    expect(getPresentationFileExtension("C:\\work\\DECK.PPTX")).toBe(".pptx");
    expect(isPresentationArtifactFile("C:\\work\\deck.pptx")).toBe(true);
    expect(getPresentationFormatLabel("C:\\work\\deck.pptx")).toBe("PPTX");
  });

  it.each([
    [".pptx", "PPTX"],
    [".ppt", "PPT"],
    [".pptm", "PPTM"],
    [".potx", "POTX"],
    [".potm", "POTM"],
    [".ppsx", "PPSX"],
    [".ppsm", "PPSM"],
  ])("labels %s as %s", (extension, label) => {
    expect(getPresentationFormatLabel(`file${extension}`)).toBe(label);
    expect(canPreviewPresentationInApp(`file${extension}`)).toBe(true);
  });

  it.each([
    "application/vnd.ms-powerpoint",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    "application/vnd.openxmlformats-officedocument.presentationml.slideshow",
  ])("recognises the MIME type %s", (mimeType) => {
    expect(isPresentationMimeType(mimeType)).toBe(true);
  });

  it("recognises MIME types with capital letters and surrounding spaces", () => {
    expect(isPresentationMimeType("Application/VND.MS-PowerPoint")).toBe(true);
    expect(
      isPresentationMimeType(
        "  application/vnd.openxmlformats-officedocument.presentationml.presentation  ",
      ),
    ).toBe(true);
    expect(isPresentationMimeType("\tAPPLICATION/VND.MS-POWERPOINT\n")).toBe(true);
  });

  it.each(["application/pdf", "text/plain", ""])(
    "does not recognise the MIME type %j",
    (mimeType) => {
      expect(isPresentationMimeType(mimeType)).toBe(false);
    },
  );
});
