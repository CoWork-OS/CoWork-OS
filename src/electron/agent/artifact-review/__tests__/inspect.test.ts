import { describe, expect, it, vi } from "vitest";
import JSZip from "jszip";
import pptxgen from "pptxgenjs";
import { Document, Packer, Paragraph, TextRun } from "docx";
import { PDFDocument, rgb } from "pdf-lib";
import { hasArtifactDefect } from "../../../../shared/artifact-review";
import { inspectArtifact, artifactReviewKind } from "../inspect";
import { readExportFigures } from "../figures";

// Real extraction, but the first PDF took over 15 s on a very busy Mac (under
// 1 s otherwise). Past the app's 5.5 s limit that reads as an empty result.
vi.setConfig({ testTimeout: 90_000 });
vi.mock("../../../utils/bounded-pdf-parser", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../utils/bounded-pdf-parser")>();
  return {
    ...actual,
    extractPdfPageTextBounded: ((bytes, options, limits) =>
      actual.extractPdfPageTextBounded(bytes, options, {
        ...limits,
        deadlineMs: 60_000,
      })) satisfies typeof actual.extractPdfPageTextBounded,
  };
});

const table = 'item,quantity,unit_cost,total\r\n"Blue, large",2,12.50,19.00\r\nTOTAL,,,19.00';
const inspect = (kind: Parameters<typeof inspectArtifact>[0], text: string) =>
  inspectArtifact(kind, Buffer.from(text));
const workbook = async (cells: string) => {
  const zip = new JSZip();
  zip.file("[Content_Types].xml", "<Types/>");
  zip.file(
    "xl/workbook.xml",
    '<workbook><sheets><sheet name="PRIVATE" r:id="rId3"/></sheets></workbook>',
  );
  zip.file(
    "xl/_rels/workbook.xml.rels",
    '<Relationships><Relationship Id="rId3" Target="/xl/worksheets/sheet7.xml"/></Relationships>',
  );
  zip.file(
    "xl/worksheets/sheet7.xml",
    "<worksheet><sheetData><row>" + cells + "</row></sheetData></worksheet>",
  );
  return zip.generateAsync({ type: "nodebuffer" });
};

describe("saved artifact inspection", () => {
  it("only opts into known formats", () => {
    expect(artifactReviewKind("Reports/Plan.XLSX")).toBe("xlsx");
    expect(artifactReviewKind("photo.jpg")).toBe("jpeg");
    expect(artifactReviewKind("build.ts")).toBeUndefined();
  });

  it("checks arithmetic without copying values or column text into a finding", async () => {
    const bad = await inspect("csv", table);
    expect(bad.findings).toEqual([{ code: "csvMath", at: "Row 2" }]);
    expect(hasArtifactDefect(bad)).toBe(true);
    expect(JSON.stringify(bad)).not.toMatch(/Blue|12\.50|19\.00/);
    const good = await inspect("csv", table.replaceAll("19.00", "25.00"));
    expect(good.findings).toEqual([]);
    expect(good.scope).toContain("Line totals checked");
  });

  it("keeps the arithmetic size limit when checking previously parsed records", async () => {
    const csv = "item,quantity,unit_cost,total\n" + "x".repeat(100_000) + ",1,2,99";
    const result = await inspect("csv", csv);
    expect(result.scope).toContain("structure only");
    expect(result.findings).toEqual([]);
  });

  it("does not generalize arithmetic to unknown tables or miscount quoted lines", async () => {
    expect((await inspect("csv", 'a,b,c\r\n"one,\ntwo",2,3')).findings).toEqual([]);
    expect((await inspect("tsv", "a\tb\nc\td\te")).findings).toEqual([
      { code: "csvColumns", at: "Record 2" },
    ]);
    expect((await inspect("csv", 'a,b\n"one,two')).findings).toEqual([{ code: "csvQuotes" }]);
    expect((await inspect("csv", "tax,total\n4,8")).scope).toContain("structure only");
  });

  it.each([
    "4 × €36 = €128",
    "Linen: 4 x 36 = 128.",
    "(2 * £10.50 = £19)",
    "$16 + $2 = $21",
    "€20,50 − €5,10 = €15",
  ])("checks a self-contained written equation in %s", async (text) => {
    const result = await inspect("text", text);
    expect(result.findings).toEqual([{ code: "equation", at: "Paragraph 1" }]);
    expect(result.scope).toContain("1 written calculation checked");
    expect(hasArtifactDefect(result)).toBe(false);
  });
  it.each([
    "4 × €36 = €144",
    "1,240 + 120 = 1,360",
    "1.2 × 1.21 = 1.45",
    "10% × 24 = 3",
    "10 × €10 = $130",
    "2027-01-21 = 1",
    "2 + 3 = 55%",
    "A1 + 4 = 8",
    "5 + 2 = 9 − 2",
    "4 × 3 = 12.50 each",
    "4 × 3\n= 14",
    "4 ×\r\n3 = 14",
  ])("leaves correct or ambiguous prose alone in %s", async (text) => {
    expect((await inspect("markdown", text)).findings).toEqual([]);
  });
  it("checks calculations on the actual PDF page, DOCX paragraph and slide", async () => {
    const line = "4 × 36 = 128";
    const pdf = await PDFDocument.create();
    pdf.addPage().drawText(line);
    expect((await inspectArtifact("pdf", Buffer.from(await pdf.save()))).findings).toContainEqual({
      code: "equation",
      at: "Page 1",
    });
    const doc = await Packer.toBuffer(
      new Document({ sections: [{ children: [new Paragraph({ text: line })] }] }),
    );
    expect((await inspectArtifact("docx", doc)).findings).toContainEqual({
      code: "equation",
      at: "Paragraph 1",
    });
    const deck = new pptxgen();
    deck.addSlide().addText(line, { x: 1, y: 1, w: 6, h: 1 });
    expect(
      (await inspectArtifact("pptx", (await deck.write({ outputType: "nodebuffer" })) as Buffer))
        .findings,
    ).toContainEqual({ code: "equation", at: "Slide 1" });
  });

  it("checks each output independently against its source figures without persisting values", async () => {
    const source = readExportFigures("create_document", {
      content: [
        { type: "heading", text: "PRIVATE order" },
        { type: "paragraph", text: "Budget €400.50." },
        { type: "list", items: ["Discount 8.5%", "Budget €400,50"] },
      ],
    });
    expect(source?.values.size).toBe(2);
    const doc = await Packer.toBuffer(
      new Document({
        sections: [
          {
            children: [
              new Paragraph({
                children: [
                  new TextRun("Discount 8.50%"),
                  new TextRun(" on €400"),
                  new TextRun(",50."),
                ],
              }),
            ],
          },
        ],
      }),
    );
    const good = await inspectArtifact("docx", doc, undefined, source);
    expect(good.findings).toEqual([]);
    expect(good.scope).toContain("2 source figures found in export");
    const pdf = await PDFDocument.create();
    pdf.addPage().drawText("Budget €400.50. Discount 18.5%", { x: 60, y: 540 });
    const bad = await inspectArtifact("pdf", Buffer.from(await pdf.save()), undefined, source);
    expect(bad.findings).toContainEqual({ code: "missingFigure", at: "Source block 3" });
    expect(bad.scope).toContain("1 of 2 source figures found in export");
    expect(hasArtifactDefect(bad)).toBe(false);
    expect(JSON.stringify([good, bad])).not.toMatch(/PRIVATE|€400|8\.5%|18\.5%/);
  });
  it("skips bare numbers, ambiguous figures, notes, metadata and unsupported or oversized inputs", () => {
    expect(
      readExportFigures("create_presentation", {
        slides: [
          { title: "Quarter 4", content: ["€1,200.40", "$12.4M", "45 weeks"], notes: "€27" },
        ],
        subject: "£23",
      }),
    ).toBeUndefined();
    expect(readExportFigures("write_file", { content: [{ text: "€10" }] })).toBeUndefined();
    expect(
      readExportFigures("create_document", { content: [{ type: "code", text: "$15" }] }),
    ).toBeUndefined();
    expect(
      readExportFigures("create_document", { content: [{ text: "€15" + " ".repeat(128_000) }] }),
    ).toBeUndefined();
    expect(
      readExportFigures("create_document", {
        content: Array.from({ length: 129 }, (_, i) => ({ text: "€" + i })),
      }),
    ).toBeUndefined();
  });

  it("reports syntax errors and unfinished copy without returning raw text", async () => {
    expect((await inspect("json", "{private:not_valid}")).findings).toEqual([{ code: "badJson" }]);
    expect((await inspect("json", '{"amount":3}')).findings).toEqual([]);
    const passage = "A repeated paragraph that is more than fifty characters in length.";
    const review = await inspect(
      "markdown",
      "# Proposal\n\n[Insert title]\n\n" + passage + "\n\n" + passage + "\n\n[Apply]()",
    );
    expect(review.findings.map((f) => f.code)).toEqual(["unfinished", "repeat", "emptyLink"]);
    expect((await inspect("markdown", "~~~js\n// TODO\n~~~")).findings).toEqual([]);
    expect((await inspect("text", "   ")).findings).toEqual([{ code: "empty" }]);
  });

  it("inspects HTML without acting on embedded source or treating script markup as content", async () => {
    const markup =
      '<html><head><script>window.x="<title>not real</title><img>";</script></head><body><img src="https://invalid.invalid/private"></body></html>';
    const result = await inspect("html", markup);
    expect(result.findings.map((f) => f.code)).toEqual([
      "missingTitle",
      "missingViewport",
      "missingAlt",
    ]);
    expect(JSON.stringify(result)).not.toContain("private");
    const improved = markup
      .replace(
        "<head>",
        '<head><title>Quarterly stock</title><meta name="viewport" content="width=device-width">',
      )
      .replace("<img src", '<img alt="" src');
    expect((await inspect("html", improved)).findings).toEqual([]);
  });

  it.each([
    ["", ["missingViewport"]],
    ["WIDTH=1040, initial-scale=1", ["missingViewport"]],
    ["initial-scale=1.0", []],
    ["width = device-width, maximum-scale=1.00", ["zoomBlocked"]],
    ["width=device-width; user-scalable=no", ["zoomBlocked"]],
    ["width=device-width, initial-scale=1, maximum-scale=5", []],
  ])("checks the effective mobile viewport in %s", async (content, codes) => {
    const result = await inspect(
      "html",
      `<head><title>Order</title><meta name="viewport" content="${content}"></head><body>Linen</body>`,
    );
    expect(result.findings.map(({ code }) => code)).toEqual(codes);
  });

  it("keeps SVG and inert titles out of the page title and recognizes embedded images", async () => {
    const source =
      '<html><head><title> &nbsp; </title><meta name="viewport" content="width=device-width"></head><body><svg><title>logo</title></svg><template><img></template><img data-note=" alt=wrong >" src="data:image/png;base64,' +
      "a".repeat(9000) +
      '"></body></html>';
    expect((await inspect("html", source)).findings).toEqual([
      { code: "missingTitle" },
      { code: "missingAlt", at: "Image 1" },
    ]);
    expect(
      (
        await inspect(
          "html",
          source.replace("&nbsp;", "Stock").replace("data-note", 'alt="" data-note'),
        )
      ).findings,
    ).toEqual([]);
    const unclosed = await inspect(
      "html",
      "<html>" + "<!--".repeat(8000) + "<title>invisible</title>",
    );
    expect(unclosed.findings.map((item) => item.code)).toContain("missingTitle");
  });

  it("respects common Portuguese words and nonstandard Word namespaces", async () => {
    expect((await inspect("text", "A coleção está disponível todo o ano.")).findings).toEqual([]);
    const bytes = await new JSZip()
      .file("[Content_Types].xml", "<Types/>")
      .file(
        "word/document.xml",
        '<document xmlns="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><body><p><r><t>Spring</t></r></p></body></document>',
      )
      .generateAsync({ type: "nodebuffer" });
    expect(await inspectArtifact("docx", bytes)).toMatchObject({
      limit: "unreadable",
      findings: [],
    });
  });

  it("checks narrow saved arithmetic and leaves unsupported formulas alone", async () => {
    const result = await inspectArtifact(
      "xlsx",
      await workbook(
        '<c r="A1"><v>4</v></c><c r="A2"><v>6</v></c><c r="B2"><f>SUM(A1:A2)</f><v>9</v></c><c r="C2"><f>A1*1.5</f><v>6</v></c><c r="D2"><f>SUM(A1:A10000)</f><v>0</v></c><c r="E2"><f>Other!A1+1</f><v>2</v></c>',
      ),
    );
    expect(result.scope).toContain("2 arithmetic checks");
    expect(result.findings).toEqual([{ code: "staleFormula", at: "Sheet 1 · B2" }]);
  });

  it("reports the sheet order and error coordinate after a styled empty cell", async () => {
    const result = await inspectArtifact(
      "xlsx",
      await workbook(
        '<c r="A2" s="1"/><c r="B2" t="e"><f>1/0</f><v>#DIV/0!</v></c><c r="C2"><f>SUM(#REF!)</f></c>',
      ),
    );
    expect(result.findings).toEqual([
      { code: "cachedError", at: "Sheet 1 · B2" },
      { code: "brokenReference", at: "Sheet 1 · C2" },
    ]);
    expect(JSON.stringify(result)).not.toContain("PRIVATE");
    expect(result.scope).toContain("1 of 2 formulas with saved results");
    expect(result.scope).toContain("No recalculation");
    const ok = await inspectArtifact(
      "xlsx",
      await workbook('<c r="C2"><f>IF(A2,&quot;#REF!&quot;,&quot;&quot;)</f></c>'),
    );
    expect(ok.findings).toEqual([]);
  });

  it("looks at the document's saved runs, without inventing pagination", async () => {
    const bytes = await Packer.toBuffer(
      new Document({
        sections: [
          {
            children: [
              new Paragraph({
                children: [
                  new TextRun("Board decision"),
                  new TextRun(" [Insert "),
                  new TextRun("date]"),
                ],
              }),
            ],
          },
        ],
      }),
    );
    const result = await inspectArtifact("docx", bytes);
    expect(result.findings).toEqual([{ code: "unfinished", at: "Paragraph 1" }]);
    expect(result.scope).toContain("Pagination not rendered");
  });

  it("checks original slide boxes, including off-slide ones that the preview hides", async () => {
    const deck = new pptxgen();
    deck.layout = "LAYOUT_WIDE";
    deck.addSlide().addText("Decision", { x: 1, y: 1, w: 4, h: 1 });
    const slide = deck.addSlide();
    slide.addText("Off the page", { x: 14, y: 2, w: 4, h: 1 });
    slide.addText("Revenue", { x: 1, y: 3, w: 5, h: 1 });
    slide.addText("Growth", { x: 1.5, y: 3.1, w: 5, h: 1 });
    const bytes = (await deck.write({ outputType: "nodebuffer" })) as Buffer;
    const result = await inspectArtifact("pptx", bytes);
    expect(result.scope).toContain("2 of 2 slides");
    expect(result.findings).toEqual([
      { code: "slideBounds", at: "Slide 2" },
      { code: "slideOverlap", at: "Slide 2" },
    ]);
    expect(hasArtifactDefect(result)).toBe(false);
    const reordered = await JSZip.loadAsync(bytes);
    const xml = await reordered.file("ppt/presentation.xml")!.async("string");
    const rels = "ppt/_rels/presentation.xml.rels";
    reordered.file(rels, "\uFEFF" + (await reordered.file(rels)!.async("string")));
    reordered.file(
      "ppt/presentation.xml",
      xml.replace(/(<p:sldId [^>]+>)(<p:sldId [^>]+>)/, "$2$1"),
    );
    const revised = await inspectArtifact(
      "pptx",
      await reordered.generateAsync({ type: "nodebuffer" }),
    );
    expect(revised.findings[0].at).toBe("Slide 1");
    reordered.file(
      "ppt/presentation.xml",
      xml.replace(
        "</p:presentation>",
        '<p:extLst xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main"><p14:sldIdLst><p14:sldId id="256"/></p14:sldIdLst></p:extLst></p:presentation>',
      ),
    );
    const withSection = await inspectArtifact(
      "pptx",
      await reordered.generateAsync({ type: "nodebuffer" }),
    );
    expect(withSection.units).toBe(2);
    expect(withSection.limit).toBeUndefined();
    const slideXml = await reordered.file("ppt/slides/slide1.xml")!.async("string");
    reordered.file(
      "ppt/slides/slide1.xml",
      slideXml.replace("</p:spTree>", "<p:grpSp/></p:spTree>"),
    );
    expect(
      (await inspectArtifact("pptx", await reordered.generateAsync({ type: "nodebuffer" }))).limit,
    ).toBe("sample");
  });

  it("identifies extremely low contrast and tiny body text without judging theme colors", async () => {
    const deck = new pptxgen();
    deck.layout = "LAYOUT_WIDE";
    const slide = deck.addSlide();
    slide.addText("Reserve enough stock for the April collection by placing the order on Friday.", {
      x: 1,
      y: 1,
      w: 7,
      h: 1,
      fontSize: 7,
      fill: { color: "FFFFFF" },
      color: "FAFAFA",
    });
    slide.addText("Source", {
      x: 1,
      y: 3,
      w: 7,
      h: 1,
      fontSize: 7,
      fill: { color: "FFFFFF" },
      color: "111111",
    });
    const report = await inspectArtifact(
      "pptx",
      (await deck.write({ outputType: "nodebuffer" })) as Buffer,
    );
    expect(report.findings).toEqual([
      { code: "lowContrast", at: "Slide 1" },
      { code: "smallText", at: "Slide 1" },
    ]);
  });

  it("finds pages that contain text but render as blank", async () => {
    const doc = await PDFDocument.create();
    for (const ink of [1, 0])
      doc
        .addPage([300, 400])
        .drawText("April order", { x: 25, y: 250, size: 18, color: rgb(ink, ink, ink) });
    const result = await inspectArtifact("pdf", Buffer.from(await doc.save()));
    expect(result.scope).toContain("2 previews");
    expect(result.findings).toEqual([{ code: "blankPreview", at: "Page 1" }]);
  });

  it("checks PDF text positions and identifies a page without extractable text", async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([300, 400]);
    const noText = await inspectArtifact("pdf", Buffer.from(await doc.save()));
    expect(noText.limit).toBe("imageOnly");
    page.drawText("A line crossing the boundary", { x: 255, y: 220, size: 24 });
    const result = await inspectArtifact("pdf", Buffer.from(await doc.save()));
    expect(result.findings).toContainEqual({ code: "pdfBounds", at: "Page 1" });
  });

  it("recognizes incomplete packages, bad headers and inspector limits", async () => {
    const bytes = await new JSZip()
      .file("word/document.xml", "unrelated")
      .generateAsync({ type: "nodebuffer" });
    expect((await inspectArtifact("docx", bytes)).findings).toEqual([{ code: "missingPart" }]);
    for (const kind of ["pdf", "jpeg", "png", "xlsx", "docx", "pptx"] as const)
      expect((await inspect(kind, "plain text")).findings).toEqual([{ code: "format" }]);
    expect((await inspect("text", "a".repeat(1024 * 1024 + 1))).limit).toBe("budget");
    expect((await inspectArtifact("text", Buffer.from([255, 254, 32]))).limit).toBe("unreadable");
  });
});
