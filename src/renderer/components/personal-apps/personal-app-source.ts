import type { TextContent } from "pdfjs-dist/types/src/display/api";
import {
  PERSONAL_APP_SOURCE_CHARACTER_LIMIT as SOURCE_CHARACTER_LIMIT,
  PERSONAL_APP_PDF_PAGE_LIMIT as PDF_PAGE_LIMIT,
  personalAppSourceByteLimit,
} from "../../../shared/personal-app-source";

async function readPdf(file: File): Promise<string> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  if (typeof window !== "undefined") {
    pdfjs.GlobalWorkerOptions.workerSrc = new URL(
      "pdfjs-dist/legacy/build/pdf.worker.mjs",
      import.meta.url,
    ).toString();
  }
  const task = pdfjs.getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
  });
  try {
    const pdf = await task.promise;
    if (pdf.numPages > PDF_PAGE_LIMIT)
      throw new Error("Choose a PDF of 30 pages or fewer, or paste the relevant text.");
    const pages = [];
    let length = 0;
    for (let index = 1; index <= pdf.numPages; index++) {
      const page = await pdf.getPage(index);
      const reader = (
        page.streamTextContent() as ReadableStream<Pick<TextContent, "items">>
      ).getReader();
      let text = "";
      try {
        for (;;) {
          const chunk = await reader.read();
          if (chunk.done) break;
          for (const item of chunk.value.items) {
            if (!("str" in item)) continue;
            const part = item.str + (item.hasEOL ? "\n" : "");
            length += part.length;
            if (length > SOURCE_CHARACTER_LIMIT)
              throw new Error(
                "The PDF text exceeds 24,000 characters. Paste the relevant section.",
              );
            text += part;
          }
        }
      } finally {
        reader.releaseLock();
        page.cleanup();
      }
      if (text.trim()) pages.push(text.trim());
    }
    const result = pages.join("\n\n");
    if (!result)
      throw new Error("This PDF has no selectable text. Paste the receipt text to continue.");
    if (result.length > SOURCE_CHARACTER_LIMIT)
      throw new Error("The PDF text exceeds 24,000 characters. Paste the relevant section.");
    return result;
  } finally {
    await task.destroy();
  }
}

/** Local decoding only. The separate Extract action submits the reviewed text to the model. */
export async function readPersonalAppSource(file: File): Promise<string> {
  const limit = personalAppSourceByteLimit(file.name);
  if (limit === null) {
    throw new Error("Choose a PDF, plain text, Markdown, or CSV file.");
  }
  const pdf = /\.pdf$/i.test(file.name);
  if (file.size > limit) {
    if (pdf) throw new Error("Choose a PDF of 8 MB or less.");
    throw new Error("Choose a text file with up to 24,000 characters.");
  }
  if (pdf) return readPdf(file);
  const text = await file.text();
  if (text.length > SOURCE_CHARACTER_LIMIT || text.includes("\0")) {
    throw new Error("Choose a text file with up to 24,000 characters.");
  }
  return text;
}
