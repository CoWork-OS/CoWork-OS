import type JSZip from "jszip";
import type { SlidePreviewCheck } from "../../utils/slide-preview-check";
import { WrittenCalculations } from "./equations";
import type { ExportFigureCheck } from "./figures";
import type { ArtifactFinding } from "../../../shared/artifact-review";
import {
  extractSlideElementsFromZip,
  presentationSlideOrder,
} from "../../utils/pptx-slide-elements";
import { inspectWorkbookArchive } from "../tools/office-artifact-inspection";
import { checkProse, countLabel, hasPlaceholder, type LocalInspection } from "./content";

async function workbook(zip: JSZip): Promise<LocalInspection> {
  const {
    summary,
    findings,
    sheetParts,
    populatedCells,
    truncated,
    compared,
    formulaKey,
    arithmeticKey,
    savedKey,
  } = await inspectWorkbookArchive(zip);
  const { sheetCount, formulaCount, cachedFormulaCount, chartCount } = summary;
  if (!sheetCount) findings.unshift({ code: "missingPart" });
  else if (!populatedCells && !chartCount && !truncated && sheetParts)
    findings.push({ code: "emptySheet" });
  const scope = [
    countLabel(sheetCount, "sheet"),
    countLabel(populatedCells, "populated cell"),
    formulaCount === 1
      ? cachedFormulaCount
        ? "1 saved formula result"
        : "1 formula without a saved result"
      : formulaCount
        ? `${cachedFormulaCount} of ${formulaCount} formulas with saved results`
        : "No formulas detected",
    chartCount ? countLabel(chartCount, "chart") : undefined,
    compared
      ? countLabel(compared, "arithmetic check") + " · No full recalculation"
      : formulaCount
        ? "No recalculation"
        : undefined,
  ]
    .filter(Boolean)
    .join(" · ");
  return {
    kind: "xlsx",
    scope,
    findings,
    units: sheetCount,
    comparisonKey: formulaKey,
    arithmeticKey,
    savedKey,
    ...(truncated || sheetParts < sheetCount ? { limit: "sample" as const } : {}),
  };
}

async function word(zip: JSZip, figures?: ExportFigureCheck): Promise<LocalInspection> {
  const xml = (await zip.file("word/document.xml")?.async("string")) ?? "";
  const kind = "docx";
  if (xml.length > 3 * 1024 * 1024)
    return { kind, scope: "Document size", findings: [], limit: "budget" };
  if (!/<w:body\b/.test(xml)) {
    return /<(?:[\w.-]+:)?body\b/.test(xml)
      ? { kind, scope: "Document body", findings: [], limit: "unreadable" }
      : { kind, scope: "Document body", findings: [{ code: "missingPart" }] };
  }
  const paragraphs: string[] = [];
  let headings = 0,
    tables = 0,
    paragraph = "",
    reading = false;
  // Join runs before looking for a repeated paragraph or split placeholder.
  for (const token of xml.matchAll(/<\/?w:(p|pStyle|t|tbl)\b[^<>]*>|[^<]+/g)) {
    const tag = token[0];
    if (!token[1]) {
      if (reading) paragraph += tag;
      continue;
    }
    const closing = tag[1] === "/";
    if (token[1] === "t") reading = !closing && !tag.endsWith("/>");
    if (token[1] === "pStyle" && /w:val=["']heading/i.test(tag)) headings++;
    if (token[1] === "tbl" && !closing) tables++;
    if (token[1] === "p" && closing) {
      if (paragraph.trim()) paragraphs.push(paragraph.trim());
      paragraph = "";
    }
  }
  if (figures) for (const text of paragraphs) figures.examine(text);
  const { findings, detail, arithmeticKey } = checkProse(paragraphs, headings);
  if (!paragraphs.length && !tables && !/<w:(?:drawing|object|pict|altChunk)\b/.test(xml))
    findings.push({ code: "emptyDocument" });
  return {
    kind,
    scope:
      [
        countLabel(paragraphs.length, "paragraph"),
        headings ? countLabel(headings, "heading") : undefined,
        tables ? countLabel(tables, "table") : undefined,
        "Pagination not rendered",
      ]
        .filter(Boolean)
        .join(" · ") + detail,
    arithmeticKey,
    findings,
  };
}

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}
function overlap(a: Box, b: Box): boolean {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return (
    width > 0 &&
    height > 0 &&
    width * height > 0.35 * Math.min(a.width * a.height, b.width * b.height)
  );
}

function luminance(rgb: string): number {
  const [r, g, b] = [0, 2, 4].map((offset) => {
    const channel = parseInt(rgb.slice(offset, offset + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function lowContrast(text: string, background: string) {
  const a = luminance(text),
    b = luminance(background);
  // A conservative cue, never a claim of accessibility conformance.
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) < 2;
}

async function presentation(
  zip: JSZip,
  preview?: SlidePreviewCheck,
  figures?: ExportFigureCheck,
): Promise<LocalInspection> {
  const order = await presentationSlideOrder(zip);
  if (!order)
    return { kind: "pptx", scope: "Presentation order", findings: [], limit: "unreadable" };
  const { index, total, missing } = order;
  const findings: ArtifactFinding[] = [];
  if (missing || !total) findings.push({ code: "missingPart" });
  const boxes = new Map<number, Box[]>();
  const words = new Map<number, number>();
  const checks = new WrittenCalculations();
  const skipped = new Set<number>();
  const { slides } = await extractSlideElementsFromZip(zip, {
    maxSlides: 80,
    onIncomplete(part) {
      if (index.has(part)) skipped.add(part);
    },
    onTextBox(part, box, text, { background, runs }) {
      const number = index.get(part);
      if (!number) return;
      const at = "Slide " + number;
      figures?.examine(text);
      checks.examine(text, at);
      const previous = boxes.get(part) ?? [];
      const warn = (code: ArtifactFinding["code"]) => {
        if (!findings.some((f) => f.code === code && f.at === at)) findings.push({ code, at });
      };
      if (
        box.x < -0.005 ||
        box.y < -0.005 ||
        box.x + box.width > 1.005 ||
        box.y + box.height > 1.005
      )
        warn("slideBounds");
      if (previous.some((item) => overlap(item, box))) warn("slideOverlap");
      if (hasPlaceholder(text)) warn("unfinished");
      if (
        background &&
        runs.some((run) => run.length > 0 && run.color && lowContrast(run.color, background))
      )
        warn("lowContrast");
      const tiny = runs.reduce(
        (n, run) => n + ((run.relativeSize ?? 1) < 0.018 ? run.length : 0),
        0,
      );
      if (tiny > 60) warn("smallText");
      const count = (words.get(part) ?? 0) + text.split(/\s+/).length;
      words.set(part, count);
      if (count > 105) warn("denseSlide");
      previous.push(box);
      boxes.set(part, previous);
    },
  });
  let examined = 0;
  for (const [part, number] of index) {
    const elements = slides.get(part);
    if (!elements) continue;
    examined++;
    if (!elements.length && !boxes.has(part) && !skipped.has(part))
      findings.push({ code: "blankSlide", at: "Slide " + number });
  }
  const boxCount = Array.from(boxes.values()).reduce((sum, onSlide) => sum + onSlide.length, 0);
  const checked = preview && preview.rendered <= total ? preview : undefined;
  if (checked?.invisibleText)
    findings.unshift({ code: "invisibleText", at: "Slide " + checked.invisibleText });
  if (checked?.blankSlide)
    findings.unshift({ code: "blankPreview", at: "Slide " + checked.blankSlide });
  const scope = [
    total === 1 && examined === 1
      ? "Layout on 1 slide"
      : `Layout on ${examined} of ${total} slides`,
    countLabel(boxCount, "text box", "text boxes"),
    checked
      ? countLabel(checked.rendered, "preview") + " checked for blank slides"
      : "Slides not rendered",
    checked?.textRegions
      ? countLabel(checked.textRegions, "text area") + " checked for visibility"
      : undefined,
  ]
    .filter(Boolean)
    .join(" · ");
  const { detail, arithmeticKey } = checks.finish(findings);
  return {
    kind: "pptx",
    units: total,
    scope: scope + detail,
    findings,
    arithmeticKey,
    ...(checked ? { rendered: checked.rendered, textRegions: checked.textRegions } : {}),
    ...(skipped.size || examined < total || (checked && checked.rendered < total)
      ? { limit: "sample" as const }
      : {}),
  };
}

export async function inspectOffice(
  kind: "docx" | "xlsx" | "pptx",
  zip: JSZip,
  preview?: SlidePreviewCheck,
  figures?: ExportFigureCheck,
): Promise<LocalInspection> {
  switch (kind) {
    case "xlsx":
      return workbook(zip);
    case "pptx":
      return presentation(zip, preview, figures);
    case "docx":
      return word(zip, figures);
  }
}
