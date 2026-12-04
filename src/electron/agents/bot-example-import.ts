/**
 * Turns a file the user picked into an example draft: plain text for text formats, the text
 * layer for PDFs (bounded workers in `extractPdfText`), raw text for .docx (bounded archive
 * read, then mammoth). Only call with paths from the main-process picker.
 */
import * as fs from "node:fs/promises";
import * as path from "node:path";
import {
  BOT_EXAMPLE_IMPORT_EXTENSIONS,
  BOT_EXAMPLE_MAX_IMPORT_BYTES,
  BOT_EXAMPLE_MAX_TEXT_LENGTH,
  suggestBotExampleTitle,
  type BotExampleImportResult,
} from "../../shared/bot-examples";

const TEXT_EXTENSIONS = new Set(["txt", "md", "markdown", "csv", "json", "eml"]);
const HTML_EXTENSIONS = new Set(["html", "htm"]);

export interface BotExampleExtractors {
  pdf: (filePath: string) => Promise<string>;
  docx: (filePath: string) => Promise<string>;
}

/** Visible text of an HTML document, with block breaks kept as line breaks. */
export function htmlToPlainText(html: string): string {
  return html
    .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h[1-6]|tr|section|article|blockquote)>/gi, "\n")
    .replace(/<li[^>]*>/gi, "- ")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export async function importBotExampleFile(
  filePath: string,
  extractors: BotExampleExtractors,
): Promise<BotExampleImportResult> {
  const name = path.basename(filePath);
  const ext = path.extname(filePath).slice(1).toLowerCase();
  if (!(BOT_EXAMPLE_IMPORT_EXTENSIONS as readonly string[]).includes(ext)) {
    return { draft: null, error: `${name} isn't a supported file type.` };
  }
  let stat;
  try {
    stat = await fs.stat(filePath);
  } catch {
    return { draft: null, error: `${name} could not be read.` };
  }
  if (!stat.isFile()) return { draft: null, error: `${name} isn't a file.` };
  if (stat.size > BOT_EXAMPLE_MAX_IMPORT_BYTES) {
    return { draft: null, error: `${name} is larger than 10 MB.` };
  }

  let text: string;
  try {
    if (ext === "pdf") text = await extractors.pdf(filePath);
    else if (ext === "docx") text = await extractors.docx(filePath);
    else {
      const raw = await fs.readFile(filePath, "utf8");
      text = HTML_EXTENSIONS.has(ext) ? htmlToPlainText(raw) : TEXT_EXTENSIONS.has(ext) ? raw : "";
    }
  } catch {
    return { draft: null, error: `The text in ${name} couldn't be read.` };
  }

  const clean = text
    .replace(/\r\n/g, "\n")
    .replace(/\u0000/g, "")
    .trim();
  if (!clean) return { draft: null, error: `${name} has no text to use as an example.` };
  const truncated = clean.length > BOT_EXAMPLE_MAX_TEXT_LENGTH;
  const body = truncated ? clean.slice(0, BOT_EXAMPLE_MAX_TEXT_LENGTH) : clean;
  const fallbackTitle = path.basename(filePath, path.extname(filePath));
  return {
    draft: {
      title: suggestBotExampleTitle(body, fallbackTitle),
      text: body,
      sourceName: name,
    },
    ...(truncated ? { truncated: true } : {}),
  };
}

/** The app's extractors: bounded PDF parsing and bounded .docx reads. */
export const defaultBotExampleExtractors: BotExampleExtractors = {
  pdf: async (filePath) => {
    const { extractPdfText } = await import("../utils/pdf-text");
    return (await extractPdfText(filePath)).text;
  },
  docx: async (filePath) => {
    const { readDocumentArchiveBuffer } = await import("../security/document-archive");
    const buffer = await readDocumentArchiveBuffer(filePath);
    const mammoth = (await import("mammoth")).default;
    return (await mammoth.extractRawText({ buffer })).value || "";
  },
};
