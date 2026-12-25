import { describe, expect, it } from "vitest";
import {
  describePdfPages,
  MAX_APPROVAL_PICTURE_BASE64_LENGTH,
  normalizeApprovalPicture,
  normalizeVisualConsentSubject,
  visualConsentSubject,
  visualPdfPageRange,
} from "../visual-consent";

describe("visualPdfPageRange", () => {
  it.each([
    [undefined, 1, 2],
    ["", 1, 1],
    ["all", 1, 5],
    ["3", 3, 3],
    ["5-1", 1, 5],
    ["1-20", 1, 5],
    ["7-8", 7, 8],
    ["nonsense", 1, 1],
  ])("reads %j", (spec, firstPage, lastPage) => {
    expect(visualPdfPageRange(spec)).toEqual({ firstPage, lastPage });
  });
});

describe("visualConsentSubject", () => {
  it("names the picture, and the pages of a PDF, that the request would send", () => {
    expect(
      visualConsentSubject({ tool: "analyze_image", params: { path: "shots/home page.png" } }),
    ).toEqual({ kind: "picture", name: "home page.png" });
    const pdf = visualConsentSubject({
      tool: "read_pdf_visual",
      params: { path: "C:\\scans\\bill.pdf", pages: "2-3" },
    });
    expect(pdf).toEqual({ kind: "pdf", name: "bill.pdf", firstPage: 2, lastPage: 3 });
    expect(describePdfPages({ firstPage: 2, lastPage: 3 })).toBe("Pages 2-3");
    expect(describePdfPages({ firstPage: 4, lastPage: 4 })).toBe("Page 4");
  });

  it.each([
    { tool: "http_request", params: { path: "a.png" } },
    { tool: "analyze_image", params: {} },
    { tool: "analyze_image" },
    null,
    [],
  ])("has nothing to show for %j", (details) => {
    expect(visualConsentSubject(details)).toBeUndefined();
  });

  it("re-reads a subject that crossed a process boundary", () => {
    const pdf = { kind: "pdf", name: "bill.pdf", firstPage: 1, lastPage: 2 };
    expect(normalizeVisualConsentSubject({ ...pdf, extra: "x" })).toEqual(pdf);
    expect(normalizeVisualConsentSubject({ ...pdf, lastPage: 0 })).toBeUndefined();
    expect(normalizeVisualConsentSubject({ kind: "script", name: "a" })).toBeUndefined();
    expect(normalizeVisualConsentSubject({ kind: "picture", name: 1 })).toBeUndefined();
  });
});

describe("normalizeApprovalPicture", () => {
  it("keeps a picture type the app shows and drops unknown fields", () => {
    expect(
      normalizeApprovalPicture({ mimeType: "image/png", base64: "aGk=", onload: "x" }),
    ).toEqual({ mimeType: "image/png", base64: "aGk=" });
  });

  it.each([
    { mimeType: "image/svg+xml", base64: "aGk=" },
    { mimeType: "text/html", base64: "aGk=" },
    { mimeType: "image/png", base64: 'aGk="><script>' },
    { mimeType: "image/png", base64: "" },
    { mimeType: "image/png", base64: "a".repeat(MAX_APPROVAL_PICTURE_BASE64_LENGTH + 1) },
    { mimeType: "image/png" },
    "image/png",
  ])("refuses anything else (case %#)", (value) => {
    expect(normalizeApprovalPicture(value)).toBeUndefined();
  });
});
