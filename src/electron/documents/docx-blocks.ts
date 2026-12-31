import { loadDocumentArchive } from "../security/document-archive";

export type DocxBlockKind = "heading" | "paragraph" | "table";

export interface ParsedDocxBlock {
  id: string;
  type: DocxBlockKind;
  text: string;
  level?: number;
  rows?: string[][];
  order: number;
  startIndex: number;
  endIndex: number;
  xml: string;
}

/** A text node: its attributes and its text. An empty `<w:t/>` is not one. */
export const DOCX_TEXT_NODE = /<w:t((?:\s[^>]*)?)(?<!\/)>([\s\S]*?)<\/w:t>/g;

function decodeXmlText(text: string): string {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function extractTextRuns(xml: string): string {
  const parts: string[] = [];
  for (const match of xml.matchAll(DOCX_TEXT_NODE)) {
    parts.push(decodeXmlText(match[2]));
  }
  return parts.join("").replace(/\s+/g, " ").trim();
}

const BLOCK_TAGS = /<(\/?)w:(p|tbl)(?=[\s/>])[^>]*>/g;
export const DOCX_ROW_TAGS = /<(\/?)w:(tr)(?=[\s/>])[^>]*>/g;
export const DOCX_CELL_TAGS = /<(\/?)w:(tc)(?=[\s/>])[^>]*>/g;

interface DocxElement {
  name: string;
  xml: string;
  start: number;
  end: number;
}

/**
 * The elements with these tags that are not inside another of them.
 * Depth is tracked so that a table keeps the paragraphs and tables inside it, and an empty
 * `<w:p/>` (which Word writes for blank lines) does not run on into the element after it.
 */
export function findTopLevelElements(xml: string, tags: RegExp): DocxElement[] {
  const elements: DocxElement[] = [];
  let depth = 0;
  let start = 0;
  for (const match of xml.matchAll(tags)) {
    if (match[0].endsWith("/>")) continue;
    if (!match[1]) {
      if (depth === 0) start = match.index;
      depth += 1;
      continue;
    }
    depth -= 1;
    if (depth > 0) continue;
    depth = 0;
    const end = match.index + match[0].length;
    elements.push({ name: match[2], xml: xml.slice(start, end), start, end });
  }
  return elements;
}

/** A table inside a cell counts as text of that cell. */
function parseTableRows(tableXml: string): string[][] {
  return findTopLevelElements(tableXml, DOCX_ROW_TAGS).map((row) =>
    findTopLevelElements(row.xml, DOCX_CELL_TAGS).map((cell) => extractTextRuns(cell.xml)),
  );
}

export function parseDocxBlocksFromXml(xmlContent: string): ParsedDocxBlock[] {
  const bodyMatch = xmlContent.match(/<w:body\b[^>]*>([\s\S]*?)<\/w:body>/);
  if (!bodyMatch || bodyMatch.index === undefined) {
    throw new Error("Invalid DOCX file: missing w:body");
  }

  const bodyXml = bodyMatch[1];
  const bodyOffset = bodyMatch.index + bodyMatch[0].indexOf(bodyXml);
  const elements = findTopLevelElements(bodyXml, BLOCK_TAGS);

  return elements
    .map((element, index): ParsedDocxBlock | null => {
      if (element.name === "tbl") {
        const rows = parseTableRows(element.xml);
        const text = rows
          .map((row) => row.join(" | "))
          .join("\n")
          .trim();
        return {
          id: `tbl-${index + 1}`,
          type: "table",
          text,
          rows,
          order: index,
          startIndex: bodyOffset + element.start,
          endIndex: bodyOffset + element.end,
          xml: element.xml,
        };
      }

      const text = extractTextRuns(element.xml);
      if (!text) return null;
      const headingMatch = element.xml.match(/<w:pStyle\s+w:val="Heading([1-6])"\s*\/>/);
      const level = headingMatch ? parseInt(headingMatch[1], 10) : undefined;
      return {
        id: `p-${index + 1}`,
        type: level ? "heading" : "paragraph",
        text,
        level,
        order: index,
        startIndex: bodyOffset + element.start,
        endIndex: bodyOffset + element.end,
        xml: element.xml,
      };
    })
    .filter((block): block is ParsedDocxBlock => block !== null);
}

export async function parseDocxBlocksFromBuffer(buffer: Buffer): Promise<ParsedDocxBlock[]> {
  const zip = await loadDocumentArchive(buffer);
  const documentXml = zip.file("word/document.xml");
  if (!documentXml) {
    throw new Error("Invalid DOCX file: missing word/document.xml");
  }
  const xmlContent = await documentXml.async("text");
  return parseDocxBlocksFromXml(xmlContent);
}
