import * as fs from "fs/promises";
import * as os from "os";
import * as path from "path";
import JSZip from "jszip";
import { describe, expect, it } from "vitest";

import { extractPptxSlideElements } from "../pptx-slide-elements";
import {
  buildSlidePointerAnnotation,
  describeSlideElement,
  slideElementAtPoint,
} from "../../../shared/presentation-elements";

const NS =
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

const xfrm = (x: number, y: number, cx: number, cy: number) =>
  `<a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>`;

async function buildDeck(): Promise<Buffer> {
  const zip = new JSZip();
  zip.file(
    "ppt/presentation.xml",
    `<p:presentation ${NS}><p:sldSz cx="1000000" cy="500000"/></p:presentation>`,
  );
  zip.file(
    "ppt/slideMasters/slideMaster1.xml",
    `<p:sldMaster ${NS}><p:cSld><p:spTree>
      <p:sp><p:nvSpPr><p:cNvPr id="2" name="Body"/><p:cNvSpPr/><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr>${xfrm(50000, 150000, 900000, 300000)}</p:spPr></p:sp>
    </p:spTree></p:cSld></p:sldMaster>`,
  );
  zip.file(
    "ppt/slideLayouts/slideLayout1.xml",
    `<p:sldLayout ${NS}><p:cSld><p:spTree>
      <p:sp><p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr>${xfrm(100000, 25000, 800000, 100000)}</p:spPr></p:sp>
    </p:spTree></p:cSld></p:sldLayout>`,
  );
  zip.file(
    "ppt/slideLayouts/_rels/slideLayout1.xml.rels",
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/slideMaster" Target="../slideMasters/slideMaster1.xml"/></Relationships>`,
  );
  zip.file(
    "ppt/slides/_rels/slide1.xml.rels",
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/slideLayout" Target="../slideLayouts/slideLayout1.xml"/></Relationships>`,
  );
  zip.file(
    "ppt/slides/slide1.xml",
    `<p:sld ${NS}><p:cSld><p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>
      <p:sp><p:nvSpPr><p:cNvPr id="4" name="Title 1"/><p:cNvSpPr/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:p><a:r><a:t>Q3 results</a:t></a:r></a:p></p:txBody></p:sp>
      <p:sp><p:nvSpPr><p:cNvPr id="5" name="Content 2"/><p:cNvSpPr/><p:nvPr><p:ph idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:p><a:r><a:t>Revenue grew</a:t></a:r></a:p><a:p><a:r><a:t>Costs fell</a:t></a:r></a:p></p:txBody></p:sp>
      <p:pic><p:nvPicPr><p:cNvPr id="6" name="Picture 3" descr="Team photo"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill/><p:spPr>${xfrm(700000, 300000, 200000, 150000)}</p:spPr></p:pic>
      <p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="7" name="Chart 4"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>${xfrm(100000, 300000, 300000, 150000).replace(/a:xfrm/g, "p:xfrm")}<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"/></a:graphic></p:graphicFrame>
      <p:sp><p:nvSpPr><p:cNvPr id="8" name="Off slide"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>${xfrm(2000000, 0, 100000, 100000)}</p:spPr></p:sp>
    </p:spTree></p:cSld></p:sld>`,
  );
  return zip.generateAsync({ type: "nodebuffer" });
}

describe("pptx slide elements", () => {
  it("places each part of the slide, inheriting placeholder positions", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "cowork-pptx-elements-"));
    try {
      const file = path.join(dir, "deck.pptx");
      await fs.writeFile(file, await buildDeck());
      const { slides } = await extractPptxSlideElements(file);
      const elements = slides.get(1)!;
      expect(elements.map((element) => [element.name, element.kind])).toEqual([
        ["Title 1", "title"],
        ["Content 2", "text"],
        ["Picture 3", "picture"],
        ["Chart 4", "chart"],
      ]);
      // From the layout (title) and the master (body by index).
      expect(elements[0]).toMatchObject({
        x: 0.1,
        y: 0.05,
        width: 0.8,
        height: 0.2,
        text: "Q3 results",
      });
      expect(elements[1]).toMatchObject({ x: 0.05, y: 0.3, text: "Revenue grew / Costs fell" });
      expect(elements[2]).toMatchObject({ x: 0.7, y: 0.6, text: "Team photo" });
      expect(elements[3]).toMatchObject({ x: 0.1, y: 0.6, width: 0.3, height: 0.3 });
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it("still reads a slide with very deep nesting", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "cowork-pptx-deep-"));
    try {
      const zip = await JSZip.loadAsync(await buildDeck());
      const deep = `${"<a:p>".repeat(20_000)}${"</a:p>".repeat(20_000)}`;
      const slide = (await zip.file("ppt/slides/slide1.xml")!.async("string")).replace(
        "<a:t>Q3 results</a:t>",
        `<a:t>Q3 results</a:t></a:r></a:p>${deep}<a:p><a:r><a:t>x</a:t>`,
      );
      zip.file("ppt/slides/slide1.xml", slide);
      const file = path.join(dir, "deep.pptx");
      await fs.writeFile(file, await zip.generateAsync({ type: "nodebuffer" }));
      const { slides } = await extractPptxSlideElements(file);
      expect(slides.get(1)?.map((element) => element.name)).toContain("Picture 3");
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it("has no elements for a file it can't read", async () => {
    const { slides } = await extractPptxSlideElements("/nonexistent/deck.pptx");
    expect(slides.size).toBe(0);
  });

  it("finds the element under a point and describes it", () => {
    const elements = [
      { id: "1", name: "Background", kind: "picture" as const, x: 0, y: 0, width: 1, height: 1 },
      {
        id: "2",
        name: "Title 1",
        kind: "title" as const,
        text: "Q3 results",
        x: 0.1,
        y: 0.05,
        width: 0.8,
        height: 0.2,
      },
    ];
    expect(slideElementAtPoint(elements, 0.5, 0.1)?.name).toBe("Title 1");
    expect(slideElementAtPoint(elements, 0.5, 0.8)?.name).toBe("Background");
    expect(slideElementAtPoint(elements, 1.5, 0.5)).toBeUndefined();
    expect(describeSlideElement(elements[1])).toBe("Title “Q3 results”");

    const annotation = buildSlidePointerAnnotation({
      taskId: "task-1",
      filePath: "/w/deck.pptx",
      slideIndex: 3,
      element: elements[1],
      request: "Make this shorter",
    });
    expect(annotation).toMatchObject({
      surfaceType: "artifact",
      body: "Make this shorter",
      intent: "change",
      targetRef: {
        fileType: "presentation",
        slideIndex: 3,
        elementName: "Title 1",
        elementKind: "title",
        textQuote: "Q3 results",
        rect: { x: 0.1, y: 0.05, width: 0.8, height: 0.2 },
      },
      before: { text: "Q3 results" },
    });
  });
});
