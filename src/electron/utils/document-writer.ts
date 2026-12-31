import { loadDocumentArchive, readDocumentArchiveBuffer } from "../security/document-archive";
import * as fs from "fs/promises";
import type { Paragraph, Table, TextRun } from "docx";
import type { EditableDocumentBlock, EditableDocumentRun } from "../../shared/document-preview";
import {
  DOCX_CELL_TAGS,
  DOCX_ROW_TAGS,
  DOCX_TEXT_NODE,
  findTopLevelElements,
  parseDocxBlocksFromXml,
} from "../documents/docx-blocks";

function textFromRuns(runs: EditableDocumentRun[] | undefined, fallback = ""): string {
  const text = runs?.map((run) => run.text).join("") ?? "";
  return text || fallback;
}

function escapeXmlText(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function decodeXmlText(text: string): string {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function blockPlainText(block: EditableDocumentBlock): string {
  if (block.type === "table") {
    return (block.rows || []).map((row) => row.join("\t")).join("\n");
  }
  return textFromRuns(block.runs, block.text || "");
}

// docx is a large module; it loads when a document is written, not at app start.
type Docx = typeof import("docx");

function buildTextRuns(
  { TextRun }: Docx,
  runs: EditableDocumentRun[] | undefined,
  fallback = "",
): TextRun[] {
  const source = runs && runs.length > 0 ? runs : [{ text: fallback }];
  const textRuns = source
    .filter((run) => run.text.length > 0)
    .map(
      (run) =>
        new TextRun({
          text: run.text,
          bold: run.bold,
          italics: run.italic,
          underline: run.underline ? {} : undefined,
        }),
    );
  return textRuns.length > 0 ? textRuns : [new TextRun("")];
}

function headingLevel(
  { HeadingLevel }: Docx,
  level: number | undefined,
): (typeof HeadingLevel)[keyof typeof HeadingLevel] {
  if (level === 1) return HeadingLevel.HEADING_1;
  if (level === 2) return HeadingLevel.HEADING_2;
  if (level === 3) return HeadingLevel.HEADING_3;
  if (level === 4) return HeadingLevel.HEADING_4;
  if (level === 5) return HeadingLevel.HEADING_5;
  return HeadingLevel.HEADING_6;
}

function blockToParagraphs(docx: Docx, block: EditableDocumentBlock): Array<Paragraph | Table> {
  const { AlignmentType, Paragraph, Table, TableCell, TableRow } = docx;
  if (block.type === "table") {
    const rows = block.rows || [];
    if (rows.length === 0) return [];
    return [
      new Table({
        rows: rows.map(
          (row) =>
            new TableRow({
              children: row.map(
                (cell) =>
                  new TableCell({
                    children: [new Paragraph(cell || "")],
                  }),
              ),
            }),
        ),
      }),
    ];
  }

  const children = buildTextRuns(docx, block.runs, block.text);
  if (block.type === "heading") {
    return [
      new Paragraph({
        heading: headingLevel(docx, block.level),
        children,
      }),
    ];
  }

  if (block.type === "bullet") {
    return [
      new Paragraph({
        children,
        bullet: { level: 0 },
      }),
    ];
  }

  if (block.type === "numbered") {
    return [
      new Paragraph({
        children,
        numbering: { reference: "default-numbering", level: 0 },
      }),
    ];
  }

  const text = textFromRuns(block.runs, block.text);
  return [
    new Paragraph({
      alignment: text.trim().length === 0 ? AlignmentType.LEFT : undefined,
      children,
    }),
  ];
}

/** Put text into a paragraph or cell that holds no text node yet. */
function insertTextRunInXml(xml: string, text: string): string {
  const run = `<w:r><w:t xml:space="preserve">${escapeXmlText(text)}</w:t></w:r>`;
  return xml.replace(/<w:p(\s[^>]*?)?\/>|<\/w:p>/, (tag, attrs: string | undefined) =>
    tag === "</w:p>" ? `${run}</w:p>` : `<w:p${attrs ?? ""}>${run}</w:p>`,
  );
}

/**
 * Change the text of a paragraph or cell. The editor shows it trimmed and with single spaces, so
 * only the part that differs from what was shown is rewritten; every other text node, with its
 * formatting and spacing, stays as it is.
 */
function replaceTextRunsInXml(xml: string, text: string): string {
  const nodes = Array.from(xml.matchAll(DOCX_TEXT_NODE), (match) => decodeXmlText(match[2]));
  const raw = nodes.join("");

  // Whole characters, so that an emoji is never cut in half.
  const shown: string[] = [];
  const wanted = Array.from(text);
  const rawOffsets: number[] = [];
  for (const match of raw.trim().matchAll(/\s+|\S/gu)) {
    shown.push(/\s/.test(match[0]) ? " " : match[0]);
    rawOffsets.push(raw.length - raw.trimStart().length + match.index);
  }
  rawOffsets.push(raw.trimEnd().length);
  if (text === shown.join("")) return xml;
  if (nodes.length === 0) return insertTextRunInXml(xml, text);

  let prefix = 0;
  while (prefix < Math.min(shown.length, wanted.length) && shown[prefix] === wanted[prefix]) {
    prefix += 1;
  }
  let suffix = 0;
  while (
    suffix < Math.min(shown.length, wanted.length) - prefix &&
    shown[shown.length - 1 - suffix] === wanted[wanted.length - 1 - suffix]
  ) {
    suffix += 1;
  }
  const from = rawOffsets[prefix];
  const to = rawOffsets[shown.length - suffix];
  const inserted = wanted.slice(prefix, wanted.length - suffix).join("");

  let start = 0;
  let placed = false;
  let index = 0;
  return xml.replace(DOCX_TEXT_NODE, (nodeXml, attrs: string) => {
    const node = nodes[index++];
    const end = start + node.length;
    // Replaced text goes where the old text began, added text after the character before it.
    const takesInserted =
      !placed && (from < to ? from < end : from <= end || index === nodes.length);
    const next =
      node.slice(0, Math.max(0, from - start)) +
      (takesInserted ? inserted : "") +
      node.slice(Math.max(0, to - start));
    placed ||= takesInserted;
    start = end;
    if (next === node) return nodeXml;
    const nextAttrs =
      /^\s|\s$/.test(next) && !/\bxml:space=/.test(attrs) ? `${attrs} xml:space="preserve"` : attrs;
    return `<w:t${nextAttrs}>${escapeXmlText(next)}</w:t>`;
  });
}

function replaceTopLevelElements(
  xml: string,
  tags: RegExp,
  replace: (elementXml: string, index: number) => string,
): string {
  let next = "";
  let cursor = 0;
  findTopLevelElements(xml, tags).forEach((element, index) => {
    next += xml.slice(cursor, element.start) + replace(element.xml, index);
    cursor = element.end;
  });
  return next + xml.slice(cursor);
}

function replaceTableCellsInXml(xml: string, rows: string[][]): string {
  return replaceTopLevelElements(xml, DOCX_ROW_TAGS, (rowXml, rowIndex) =>
    replaceTopLevelElements(rowXml, DOCX_CELL_TAGS, (cellXml, cellIndex) =>
      replaceTextRunsInXml(cellXml, rows[rowIndex]?.[cellIndex] || ""),
    ),
  );
}

function createParagraphXml(block: EditableDocumentBlock): string {
  const text = escapeXmlText(blockPlainText(block));
  const heading =
    block.type === "heading" && block.level
      ? `<w:pPr><w:pStyle w:val="Heading${Math.min(Math.max(block.level, 1), 6)}"/></w:pPr>`
      : "";
  return `<w:p>${heading}<w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
}

function createTableXml(block: EditableDocumentBlock): string {
  const rows = block.rows || [];
  return `<w:tbl>${rows
    .map(
      (row) =>
        `<w:tr>${row
          .map((cell) => `<w:tc><w:p><w:r><w:t>${escapeXmlText(cell)}</w:t></w:r></w:p></w:tc>`)
          .join("")}</w:tr>`,
    )
    .join("")}</w:tbl>`;
}

function createBlockXml(block: EditableDocumentBlock): string {
  if (block.type === "table") return createTableXml(block);
  return createParagraphXml(block);
}

function updateExistingBlockXml(originalXml: string, block: EditableDocumentBlock): string {
  if (block.type === "table") {
    return replaceTableCellsInXml(originalXml, block.rows || []);
  }
  return replaceTextRunsInXml(originalXml, blockPlainText(block));
}

async function patchExistingDocxBlocks(
  filePath: string,
  blocks: EditableDocumentBlock[],
): Promise<boolean> {
  if (!blocks.some((block) => block.id)) return false;

  let buffer: Buffer;
  try {
    buffer = await readDocumentArchiveBuffer(filePath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return false;
  }

  const zip = await loadDocumentArchive(buffer);
  const documentFile = zip.file("word/document.xml");
  if (!documentFile) {
    throw new Error("Invalid DOCX file: missing word/document.xml");
  }
  const documentXml = await documentFile.async("text");
  const originalBlocks = parseDocxBlocksFromXml(documentXml);
  const originalIds = new Set(originalBlocks.map((block) => block.id));
  const blocksById = new Map<string, EditableDocumentBlock>();
  // New blocks by the id of the block they follow; "" is the start of the document.
  const newBlocksAfter = new Map<string, EditableDocumentBlock[]>();
  let previousId = "";
  for (const block of blocks) {
    // Pressing Enter copies the id of the paragraph to the new one, so only the first block with
    // an id is the original.
    if (block.id && originalIds.has(block.id) && !blocksById.has(block.id)) {
      blocksById.set(block.id, block);
      previousId = block.id;
      continue;
    }
    newBlocksAfter.set(previousId, [...(newBlocksAfter.get(previousId) ?? []), block]);
  }
  const newBlocksXml = (id: string): string =>
    (newBlocksAfter.get(id) ?? [])
      .filter((block) => block.type === "table" || blockPlainText(block).trim().length > 0)
      .map(createBlockXml)
      .join("");

  const bodyStart = /<w:body\b[^>]*>/.exec(documentXml);
  let cursor =
    originalBlocks[0]?.startIndex ?? (bodyStart ? bodyStart.index + bodyStart[0].length : 0);
  let nextXml = documentXml.slice(0, cursor) + newBlocksXml("");
  for (const original of originalBlocks) {
    nextXml += documentXml.slice(cursor, original.startIndex);
    const edited = blocksById.get(original.id);
    if (edited) {
      nextXml += updateExistingBlockXml(original.xml, edited) + newBlocksXml(original.id);
    }
    cursor = original.endIndex;
  }
  nextXml += documentXml.slice(cursor);

  zip.file("word/document.xml", nextXml);
  const output = await zip.generateAsync({ type: "nodebuffer" });
  await fs.writeFile(filePath, output);
  return true;
}

export async function writeEditableDocumentBlocksToDocxFile(
  filePath: string,
  blocks: EditableDocumentBlock[],
): Promise<void> {
  if (await patchExistingDocxBlocks(filePath, blocks)) {
    return;
  }

  const docx = await import("docx");
  const { AlignmentType, Document, LevelFormat, Packer, Paragraph } = docx;
  const children = blocks.flatMap((block) => blockToParagraphs(docx, block));
  const document = new Document({
    numbering: {
      config: [
        {
          reference: "default-numbering",
          levels: [
            {
              level: 0,
              format: LevelFormat.DECIMAL,
              text: "%1.",
              alignment: AlignmentType.LEFT,
            },
          ],
        },
      ],
    },
    sections: [
      {
        children: children.length > 0 ? children : [new Paragraph("")],
      },
    ],
  });
  const buffer = await Packer.toBuffer(document);
  await fs.writeFile(filePath, buffer);
}
