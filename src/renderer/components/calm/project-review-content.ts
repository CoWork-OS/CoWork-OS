import type { ProjectPreview, ProjectRevision } from "../../../shared/project-delivery";

export type ReviewContent =
  | { kind: "text" | "markdown"; text: string }
  | { kind: "document"; text: string; note: string }
  | { kind: "image" | "pdf"; data: string }
  | { kind: "binary"; bytes: Uint8Array };

/** Hash the same private copy the renderer decodes. No path read, external resources or scripts. */
export async function verifyReviewBytes(
  revision: ProjectRevision,
  preview: ProjectPreview,
  chosenDigest?: string,
): Promise<Uint8Array<ArrayBuffer>> {
  if (
    !preview.content ||
    preview.issue ||
    preview.reviewedSha256 !== (chosenDigest ?? revision.sha256) ||
    preview.changed !== (preview.reviewedSha256 !== revision.sha256)
  ) {
    throw new Error("This preview does not match the selected revision. Reopen the file.");
  }
  const bytes = new Uint8Array(preview.content.bytes);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  const rendered = Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
  if (rendered !== preview.reviewedSha256) {
    throw new Error("The preview bytes changed in transit. Reopen the file.");
  }
  return bytes;
}

async function dataUrl(bytes: Uint8Array<ArrayBuffer>, type: string) {
  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Cannot display this revision."));
    reader.onload = () => resolve(String(reader.result));
    reader.readAsDataURL(new Blob([bytes], { type }));
  });
}

/** Bound the actual decompressed size of all XML parts used by this preview. */
async function officePart(file: import("jszip").JSZipObject | null, budget: { remaining: number }) {
  if (!file) throw new Error("A required document part is missing.");
  const text = await new Promise<string>((resolve, reject) => {
    // JSZip exposes internalStream at runtime but omits it from JSZipObject's type.
    const streamingFile = file as typeof file & {
      internalStream(type: "uint8array"): import("jszip").JSZipStreamHelper<Uint8Array>;
    };
    const stream = streamingFile.internalStream("uint8array");
    const decoder = new TextDecoder("utf-8");
    let xml = "";
    stream.on("data", (chunk: Uint8Array) => {
      budget.remaining -= chunk.length;
      if (budget.remaining < 0) {
        stream.pause();
        reject(new Error("This document is too large to preview."));
        return;
      }
      xml += decoder.decode(chunk, { stream: true });
    });
    stream.on("error", reject);
    stream.on("end", () => resolve(xml + decoder.decode()));
    stream.resume();
  });
  if (/<!DOCTYPE/i.test(text)) throw new Error("Unsupported document markup.");
  const document = new DOMParser().parseFromString(text, "application/xml");
  if (document.querySelector("parsererror")) throw new Error("Invalid document XML.");
  return document;
}

const elements = (parent: Document | Element, tag: string) => [
  ...parent.getElementsByTagNameNS("*", tag),
];
const runs = (parent: Element) =>
  elements(parent, "t")
    .map((node) => node.textContent)
    .join("");
const paragraphs = (document: Document) => elements(document, "p").map(runs).join("\n");

/** Present inert text in workbook or slide order. Do not fetch links, run macros or calculate formulas. */
async function officeText(
  bytes: Uint8Array,
  extension: "docx" | "xlsx" | "pptx",
): Promise<ReviewContent> {
  const { default: JSZip } = await import("jszip");
  const zip = await JSZip.loadAsync(bytes);
  const budget = { remaining: 16 * 1024 * 1024 };
  const read = (part: string) => officePart(zip.file(part), budget);
  if (extension === "docx") {
    const text = paragraphs(await read("word/document.xml"));
    if (!text.trim()) throw new Error("This document has no readable text.");
    return {
      kind: "document",
      text,
      note: "Extracted document text · images and formatting omitted",
    };
  }
  const workbook = extension === "xlsx";
  const directory = workbook ? "xl" : "ppt";
  const main = workbook ? "workbook.xml" : "presentation.xml";
  const index = await read(directory + "/" + main);
  const links = await read(directory + "/_rels/" + main + ".rels");
  const targets = new Map(
    elements(links, "Relationship")
      .filter(
        (link) =>
          !link.hasAttribute("TargetMode") || link.getAttribute("TargetMode") === "Internal",
      )
      .map((link) => [link.getAttribute("Id"), link.getAttribute("Target")]),
  );
  const strings =
    workbook && zip.file("xl/sharedStrings.xml")
      ? elements(await read("xl/sharedStrings.xml"), "si").map(runs)
      : [];
  const text: string[] = [];
  let visible = false;
  // A small workbook can repeat the same large shared string many times.
  let remaining = 16 * 1024 * 1024;
  const append = (line: string) => {
    remaining -= line.length + 1;
    if (remaining < 0) throw new Error("This document is too large to preview.");
    text.push(line);
  };
  for (const [position, item] of elements(index, workbook ? "sheet" : "sldId").entries()) {
    const id = [...item.attributes].find(
      (attribute) => attribute.localName === "id" && attribute.prefix,
    )?.value;
    const target = id && targets.get(id);
    if (!target || target.includes("..") || target.includes(":"))
      throw new Error("Unsupported document reference.");
    const path = target.startsWith("/") ? target.slice(1) : directory + "/" + target;
    if (!path.startsWith(workbook ? "xl/worksheets/" : "ppt/slides/"))
      throw new Error("Unsupported document part.");
    const section = await read(path);
    if (!workbook) {
      const body = paragraphs(section);
      visible ||= Boolean(body.trim());
      append(`Slide ${position + 1}\n${body || "(No text)"}\n`);
      continue;
    }
    append(`Sheet ${position + 1} · ${item.getAttribute("name") ?? ""}`);
    for (const cell of elements(section, "c")) {
      const type = cell.getAttribute("t");
      const raw = elements(cell, "v")[0]?.textContent ?? "";
      const formula = elements(cell, "f")[0]?.textContent;
      const value = type === "s" ? strings[Number(raw)] : type === "inlineStr" ? runs(cell) : raw;
      if (value === undefined) throw new Error("A spreadsheet value is missing.");
      if (!value && !formula) continue;
      visible = true;
      append(`${cell.getAttribute("r") ?? "Cell"}\t${value}${formula ? "    =" + formula : ""}`);
    }
    append("");
  }
  if (!visible) throw new Error("This document has no readable text.");
  return {
    kind: "document",
    text: text.join("\n"),
    note: workbook
      ? "Saved cell values and formulas · no recalculation or formatting"
      : "Extracted slide text · images and formatting omitted",
  };
}

export async function renderReviewBytes(
  path: string,
  bytes: Uint8Array<ArrayBuffer>,
): Promise<ReviewContent> {
  const extension = path.split(".").at(-1)?.toLowerCase();
  if (extension === "pdf") {
    const encoded = await dataUrl(bytes, "application/pdf");
    return { kind: "pdf", data: encoded.slice(encoded.indexOf(",") + 1) };
  }
  if (extension === "docx" || extension === "xlsx" || extension === "pptx")
    return await officeText(bytes, extension);
  if (extension && ["png", "jpg", "jpeg", "gif", "webp", "bmp", "avif"].includes(extension)) {
    return {
      kind: "image",
      data: await dataUrl(bytes, `image/${extension === "jpg" ? "jpeg" : extension}`),
    };
  }
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    if (!text.includes("\0")) {
      return {
        kind: /\.(md|markdown)$/i.test(path) && text.length <= 250_000 ? "markdown" : "text",
        text,
      };
    }
  } catch {
    // Offer the exact bytes for other file types. A filename or partial excerpt is not a review.
  }
  return { kind: "binary", bytes };
}

export const BYTE_PAGE = 1024;
export function bytePage(bytes: Uint8Array, page: number): string {
  const rows = [];
  for (let i = page * BYTE_PAGE; i < Math.min(bytes.length, (page + 1) * BYTE_PAGE); i += 16) {
    const chunk = bytes.slice(i, i + 16);
    const hex = Array.from(chunk, (byte) => byte.toString(16).padStart(2, "0")).join(" ");
    const text = Array.from(chunk, (byte) =>
      byte >= 32 && byte < 127 ? String.fromCharCode(byte) : ".",
    ).join("");
    rows.push(`${i.toString(16).padStart(8, "0")}  ${hex.padEnd(47, " ")}  ${text}`);
  }
  return rows.join("\n");
}
