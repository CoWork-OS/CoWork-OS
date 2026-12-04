import { PDFDocument } from "pdf-lib";
import { describe, expect, it, vi } from "vitest";
import { readPersonalAppSource } from "../personal-app-source";

// The app loads pdf.js's standard build in Electron's Chromium. Node lacks some
// built-ins it uses (Uint8Array.prototype.toHex), so this Node test loads the
// legacy build, which polyfills them.
vi.mock("pdfjs-dist", () => import("pdfjs-dist/legacy/build/pdf.mjs"));

async function receiptPdf(lines: string[]) {
  const document = await PDFDocument.create();
  const page = document.addPage();
  for (const [index, line] of lines.entries())
    page.drawText(line, { x: 25, y: 700 - index * 25, size: 12 });
  const bytes = await document.save();
  return new File([new Uint8Array(bytes)], "Receipt.PDF", { type: "application/pdf" });
}

describe("personal app source import", () => {
  it("extracts a local PDF receipt's exact reviewable text", async () => {
    const lines = ["Receipt #1842", "Item: lunch box", "Paid: EUR 12.30"];
    expect(await readPersonalAppSource(await receiptPdf(lines))).toBe(lines.join("\n"));
  });
  it("gives a recovery path when a PDF has no text", async () => {
    await expect(readPersonalAppSource(await receiptPdf([]))).rejects.toThrow("no selectable text");
  });
  it("preserves text file contents and rejects overlong text", async () => {
    expect(await readPersonalAppSource(new File(["a,b\n1,2\n"], "orders.csv"))).toBe("a,b\n1,2\n");
    await expect(
      readPersonalAppSource(new File(["x".repeat(24001)], "receipt.md")),
    ).rejects.toThrow("24,000");
  });
});
