import * as fs from "fs/promises";
import * as os from "os";
import * as path from "path";
import JSZip from "jszip";
import { describe, expect, it } from "vitest";

import { buildDocumentPreviewFromFile } from "../document-preview";
import type { EditableDocumentBlock } from "../../../shared/document-preview";
import { parseDocxBlocksFromBuffer } from "../../documents/docx-blocks";
import { writeEditableDocumentBlocksToDocxFile } from "../document-writer";

const p = (...texts: string[]) =>
  `<w:p>${texts.map((text) => `<w:r><w:t xml:space="preserve">${text}</w:t></w:r>`).join("")}</w:p>`;
const row = (...cells: string[]) =>
  `<w:tr>${cells.map((cell) => `<w:tc>${cell}</w:tc>`).join("")}</w:tr>`;

/** Save a DOCX with this body the way the document viewer does, and return the saved body. */
async function saveEdited(
  body: string,
  edit: (blocks: EditableDocumentBlock[]) => EditableDocumentBlock[],
): Promise<string> {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "cowork-docx-body-"));
  const outPath = path.join(tmpDir, "body.docx");
  const zip = new JSZip();
  zip.file("word/document.xml", `<w:document><w:body>${body}</w:body></w:document>`);
  await fs.writeFile(outPath, await zip.generateAsync({ type: "nodebuffer" }));

  const blocks = await parseDocxBlocksFromBuffer(await fs.readFile(outPath));
  await writeEditableDocumentBlocksToDocxFile(
    outPath,
    edit(
      blocks.map(({ id, type, level, rows, text }) =>
        type === "table" ? { id, type, rows } : { id, type, level, runs: [{ text }] },
      ),
    ),
  );

  const saved = await JSZip.loadAsync(await fs.readFile(outPath));
  const xml = (await saved.file("word/document.xml")?.async("text")) ?? "";
  return xml.slice(xml.indexOf("<w:body>") + "<w:body>".length, xml.indexOf("</w:body>"));
}

describe("document writer", () => {
  it("writes editable document blocks back to DOCX", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "cowork-docx-write-"));
    const outPath = path.join(tmpDir, "edited.docx");

    await writeEditableDocumentBlocksToDocxFile(outPath, [
      { type: "heading", level: 1, runs: [{ text: "Edited Document", bold: true }] },
      {
        type: "paragraph",
        runs: [
          { text: "This paragraph was " },
          { text: "saved", bold: true },
          { text: " from the in-app editor." },
        ],
      },
      { type: "bullet", runs: [{ text: "First item" }] },
      { type: "numbered", runs: [{ text: "Numbered item" }] },
    ]);

    const preview = await buildDocumentPreviewFromFile(outPath);

    expect(preview.text).toContain("Edited Document");
    expect(preview.text).toContain("saved");
    expect(preview.text).toContain("First item");
    expect(preview.text).toContain("Numbered item");
    expect(preview.canEdit).toBe(true);
  });

  it("preserves existing DOCX package parts when editing parsed blocks", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "cowork-docx-preserve-"));
    const outPath = path.join(tmpDir, "existing.docx");

    await writeEditableDocumentBlocksToDocxFile(outPath, [
      { type: "heading", level: 1, runs: [{ text: "Original Title" }] },
      { type: "paragraph", runs: [{ text: "Original paragraph" }] },
    ]);

    const beforeZip = await JSZip.loadAsync(await fs.readFile(outPath));
    beforeZip.file("word/header1.xml", "<w:hdr>Keep this header part</w:hdr>");
    await fs.writeFile(outPath, await beforeZip.generateAsync({ type: "nodebuffer" }));

    const preview = await buildDocumentPreviewFromFile(outPath);
    const blocks = preview.blocks || [];
    await writeEditableDocumentBlocksToDocxFile(
      outPath,
      blocks.map((block) => ({
        ...block,
        runs: [{ text: block.type === "paragraph" ? "Updated paragraph" : block.text }],
      })),
    );

    const afterZip = await JSZip.loadAsync(await fs.readFile(outPath));
    const afterPreview = await buildDocumentPreviewFromFile(outPath);
    expect(await afterZip.file("word/header1.xml")?.async("text")).toContain(
      "Keep this header part",
    );
    expect(afterPreview.text).toContain("Original Title");
    expect(afterPreview.text).toContain("Updated paragraph");
  });

  it("preserves existing DOCX text runs when saving unchanged formatted text", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "cowork-docx-runs-"));
    const outPath = path.join(tmpDir, "formatted.docx");

    await writeEditableDocumentBlocksToDocxFile(outPath, [
      {
        type: "paragraph",
        runs: [{ text: "Plain " }, { text: "bold", bold: true }, { text: " tail" }],
      },
    ]);

    const preview = await buildDocumentPreviewFromFile(outPath);
    await writeEditableDocumentBlocksToDocxFile(
      outPath,
      (preview.blocks || []).map((block) => ({ ...block, runs: [{ text: block.text }] })),
    );

    const afterZip = await JSZip.loadAsync(await fs.readFile(outPath));
    const documentXml = await afterZip.file("word/document.xml")?.async("text");
    const textNodes = Array.from(documentXml?.matchAll(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g) || []).map(
      (match) => match[1],
    );
    expect(textNodes).toEqual(expect.arrayContaining(["Plain ", "bold", " tail"]));
  });

  it("inserts new DOCX blocks at their edited position", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "cowork-docx-insert-"));
    const outPath = path.join(tmpDir, "insert.docx");

    await writeEditableDocumentBlocksToDocxFile(outPath, [
      { type: "paragraph", runs: [{ text: "First paragraph" }] },
      { type: "paragraph", runs: [{ text: "Second paragraph" }] },
    ]);

    const preview = await buildDocumentPreviewFromFile(outPath);
    const blocks = preview.blocks || [];
    await writeEditableDocumentBlocksToDocxFile(outPath, [
      { ...blocks[0], runs: [{ text: blocks[0].text }] },
      { type: "paragraph", runs: [{ text: "Inserted paragraph" }] },
      { ...blocks[1], runs: [{ text: blocks[1].text }] },
    ]);

    const afterPreview = await buildDocumentPreviewFromFile(outPath);
    expect(afterPreview.text.indexOf("Inserted paragraph")).toBeLessThan(
      afterPreview.text.indexOf("Second paragraph"),
    );
  });

  it("keeps a paragraph when Enter gave the new one the same block id", async () => {
    const saved = await saveEdited(p("First clause") + p("Second clause"), ([first, second]) => [
      first,
      { ...first, runs: [{ text: "New clause" }] },
      second,
    ]);
    expect(saved).toBe(p("First clause") + p("New clause") + p("Second clause"));
  });

  it("changes nothing in blocks that were not edited", async () => {
    const body =
      p("Dear  ", "Ms. Lee", ",") +
      `<w:tbl>${row(p(" Rent") + p("500"), "<w:p/>")}</w:tbl>` +
      p("Total");
    const saved = await saveEdited(body, (blocks) => [
      ...blocks.slice(0, 2),
      { ...blocks[2], runs: [{ text: "Sum" }] },
    ]);
    expect(saved).toBe(body.replace("Total", "Sum"));
  });

  it("changes only the edited part of a paragraph with several runs", async () => {
    const edit = (text: string) =>
      saveEdited(p("Pay ", "500", " EUR &amp; tax"), ([block]) => [{ ...block, runs: [{ text }] }]);
    expect(await edit("Please pay 500 EUR & tax")).toBe(p("Please pay ", "500", " EUR &amp; tax"));
    expect(await edit("Pay 720 EUR & tax")).toBe(p("Pay ", "720", " EUR &amp; tax"));
    expect(await edit("Pay 5000 EUR & tax")).toBe(p("Pay ", "5000", " EUR &amp; tax"));
    expect(await edit("Pay 😀 EUR & tax")).toBe(p("Pay ", "😀", " EUR &amp; tax"));
    expect(await edit("Pay tax")).toBe(p("Pay ", "", "tax"));
  });

  it("writes text typed into an empty table cell", async () => {
    const saved = await saveEdited(
      `<w:tbl>${row(p("Rent"), "<w:p></w:p>", '<w:p w:rsidR="1"/>')}</w:tbl>`,
      ([table]) => [{ ...table, rows: [["Rent", "500", "EUR"]] }],
    );
    expect(saved).toBe(
      `<w:tbl>${row(p("Rent"), p("500"), p("EUR").replace("<w:p>", '<w:p w:rsidR="1">'))}</w:tbl>`,
    );
  });

  it("keeps a table whole when it follows an empty paragraph", async () => {
    const table = `<w:tbl>${row(p("A"), p("B"))}</w:tbl>`;
    const saved = await saveEdited(p("Intro") + "<w:p/>" + table + p("End"), (blocks) => {
      expect(blocks.map((block) => block.type)).toEqual(["paragraph", "table", "paragraph"]);
      return blocks.slice(1);
    });
    expect(saved).toBe("<w:p/>" + table + p("End"));
  });

  it("shows and saves the cells after a table inside a cell", async () => {
    const inner = `<w:tbl>${row(p("In 1"), p("In 2"))}${row(p("In 3"))}</w:tbl>`;
    const body = `<w:tbl>${row(p("Out ") + inner + "<w:p/>", p("Right"))}${row(p("Below"), p("Last"))}</w:tbl>`;
    const rows = [
      ["Out In 1In 2In 3", "Right"],
      ["Below", "Last"],
    ];
    const saved = await saveEdited(body, ([table]) => {
      expect(table.rows).toEqual(rows);
      return [{ ...table, rows: [[rows[0][0], "Changed"], rows[1]] }];
    });
    expect(saved).toBe(body.replace("Right", "Changed"));
  });

  it("adds a last paragraph outside the section settings of an earlier one", async () => {
    const section =
      "<w:p><w:pPr><w:sectPr/></w:pPr><w:r><w:t>Section one</w:t></w:r></w:p>" + p("Section two");
    const saved = await saveEdited(section + "<w:sectPr/>", (blocks) => [
      ...blocks,
      { type: "paragraph", runs: [{ text: "Added" }] },
    ]);
    expect(saved).toBe(section + p("Added") + "<w:sectPr/>");
  });

  it("keeps pictures and section settings when every paragraph gets a new style", async () => {
    // Choosing a text style replaces the paragraph in the editor, and the new one has no id.
    const picture = "<w:p><w:r><w:drawing/></w:r></w:p>";
    const withPicture = "<w:p><w:r><w:drawing/><w:t>Offer</w:t></w:r></w:p>";
    const saved = await saveEdited(picture + withPicture + "<w:sectPr/>", () => [
      { type: "heading", level: 1, runs: [{ text: "Offer" }] },
    ]);
    expect(saved).toBe(
      picture +
        '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr>' +
        '<w:r><w:t xml:space="preserve">Offer</w:t></w:r></w:p>' +
        "<w:p><w:r><w:drawing/><w:t></w:t></w:r></w:p><w:sectPr/>",
    );
  });

  it("adds the first text of a letterhead after its picture", async () => {
    const picture = "<w:p><w:r><w:drawing/></w:r></w:p>";
    for (const section of ["", "<w:sectPr/>", "<w:sectPr><w:pgSz/></w:sectPr>"]) {
      const saved = await saveEdited(picture + section, () => [
        { type: "paragraph", runs: [{ text: "Dear" }, { text: " Ann", bold: true }] },
      ]);
      expect(saved).toBe(
        `${picture}<w:p><w:r><w:t xml:space="preserve">Dear</w:t></w:r>` +
          `<w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve"> Ann</w:t></w:r></w:p>${section}`,
      );
    }
  });

  it("keeps the header and the lists of a document when its text becomes a list", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "cowork-docx-list-"));
    const outPath = path.join(tmpDir, "list.docx");
    await writeEditableDocumentBlocksToDocxFile(outPath, [
      { type: "paragraph", runs: [{ text: "Milk" }] },
    ]);
    const before = await JSZip.loadAsync(await fs.readFile(outPath));
    before.file("word/header1.xml", "<w:hdr>Letterhead</w:hdr>");
    await fs.writeFile(outPath, await before.generateAsync({ type: "nodebuffer" }));

    await writeEditableDocumentBlocksToDocxFile(outPath, [
      { type: "bullet", runs: [{ text: "Milk" }] },
      { type: "numbered", runs: [{ text: "Pay" }] },
    ]);

    const after = await JSZip.loadAsync(await fs.readFile(outPath));
    const read = async (name: string) => (await after.file(name)?.async("text")) ?? "";
    expect(await read("word/header1.xml")).toBe("<w:hdr>Letterhead</w:hdr>");
    const numbering = await read("word/numbering.xml");
    const formats = Array.from(
      (await read("word/document.xml")).matchAll(/<w:numId w:val="(\d+)"\/>/g),
      ([, numId]) => {
        const num = new RegExp(`<w:num w:numId="${numId}"[^>]*><w:abstractNumId w:val="(\\d+)"/>`);
        const abstractId = numbering.match(num)?.[1];
        return numbering
          .split("<w:abstractNum ")
          .find((part) => part.includes(`w:abstractNumId="${abstractId}"`))
          ?.match(/<w:numFmt w:val="(\w+)"/)?.[1];
      },
    );
    expect(formats).toEqual(["bullet", "decimal"]);
    expect(numbering.lastIndexOf("<w:abstractNum ")).toBeLessThan(numbering.indexOf("<w:num "));
  });
});
