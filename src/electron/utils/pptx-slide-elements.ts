/**
 * Reads where each part of each slide sits (titles, text boxes, pictures, tables, charts), so
 * the slide preview can let a person point at one. Positions come from the slide, or for a
 * placeholder that doesn't set its own, from its layout and then its master.
 */
import * as path from "path";
import { DOMParser, type Element as XmlElement } from "@xmldom/xmldom";
import type JSZip from "jszip";
import { openDocumentArchive } from "../security/document-archive";
import {
  MAX_SLIDE_ELEMENT_TEXT,
  MAX_SLIDE_ELEMENTS,
  type SlideElement,
  type SlideElementKind,
} from "../../shared/presentation-elements";

const MAX_SLIDES = 250;
/** PowerPoint's default 16:9 slide, in EMU, when the file doesn't say. */
const DEFAULT_SLIDE_SIZE = { width: 12_192_000, height: 6_858_000 };

interface Placement {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface Placeholder {
  type?: string;
  idx?: string;
}

export interface PptxSlideElements {
  /** Slide number (1-based, as in the file name) → its elements, bottom to top. */
  slides: Map<number, SlideElement[]>;
}

function children(node: XmlElement, localName: string): XmlElement[] {
  const found: XmlElement[] = [];
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (child.nodeType === 1 && (child as XmlElement).localName === localName)
      found.push(child as XmlElement);
  }
  return found;
}

function child(node: XmlElement | undefined, localName: string): XmlElement | undefined {
  return node ? children(node, localName)[0] : undefined;
}

/** Deepest nesting walked; a slide nested deeper than this is cut off there. */
const MAX_XML_DEPTH = 200;
/** XML parts bigger than this are skipped, and parsing stops after this much in all. */
const MAX_PART_CHARS = 2 * 1024 * 1024;
const MAX_TOTAL_CHARS = 24 * 1024 * 1024;

function descendants(node: XmlElement, localName: string): XmlElement[] {
  const found: XmlElement[] = [];
  // Iterative, depth-capped walk: a deeply nested part can't exhaust the stack.
  const stack: Array<{ element: XmlElement; depth: number }> = [{ element: node, depth: 0 }];
  while (stack.length > 0) {
    const { element: current, depth } = stack.pop()!;
    if (depth >= MAX_XML_DEPTH) continue;
    const childrenHere: XmlElement[] = [];
    for (let next = current.firstChild; next; next = next.nextSibling) {
      if (next.nodeType === 1) childrenHere.push(next as XmlElement);
    }
    for (let index = childrenHere.length - 1; index >= 0; index -= 1)
      stack.push({ element: childrenHere[index], depth: depth + 1 });
    for (const element of childrenHere) if (element.localName === localName) found.push(element);
  }
  return found;
}

function parseXml(text: string): XmlElement | undefined {
  try {
    const doc = new DOMParser({ onError: () => undefined }).parseFromString(
      // Some producers write UTF-8 BOMs only on the relationship parts.
      text.replace(/^\uFEFF/, ""),
      "application/xml",
    );
    return doc.documentElement ?? undefined;
  } catch {
    return undefined;
  }
}

function emu(value: string | null | undefined): number | undefined {
  if (!value) return undefined;
  const number = Number(value);
  return Number.isFinite(number) ? number : undefined;
}

function readXfrm(xfrm: XmlElement | undefined): Placement | undefined {
  const off = child(xfrm, "off");
  const ext = child(xfrm, "ext");
  const x = emu(off?.getAttribute("x"));
  const y = emu(off?.getAttribute("y"));
  const width = emu(ext?.getAttribute("cx"));
  const height = emu(ext?.getAttribute("cy"));
  if (x === undefined || y === undefined || width === undefined || height === undefined)
    return undefined;
  return { x, y, width, height };
}

/** The non-visual properties block of a shape (`p:nvSpPr`, `p:nvPicPr`...). */
function nonVisual(shape: XmlElement): XmlElement | undefined {
  for (let next = shape.firstChild; next; next = next.nextSibling) {
    if (next.nodeType === 1 && /^nv.*Pr$/.test((next as XmlElement).localName || ""))
      return next as XmlElement;
  }
  return undefined;
}

function placeholderOf(shape: XmlElement): Placeholder | undefined {
  const ph = child(child(nonVisual(shape), "nvPr"), "ph");
  if (!ph) return undefined;
  return {
    type: ph.getAttribute("type") || undefined,
    idx: ph.getAttribute("idx") || undefined,
  };
}

function ownPlacement(shape: XmlElement): Placement | undefined {
  switch (shape.localName) {
    case "sp":
    case "pic":
    case "cxnSp":
      return readXfrm(child(child(shape, "spPr"), "xfrm"));
    case "grpSp":
      return readXfrm(child(child(shape, "grpSpPr"), "xfrm"));
    case "graphicFrame":
      return readXfrm(child(shape, "xfrm"));
    default:
      return undefined;
  }
}

function shapeText(shape: XmlElement): string {
  const paragraphs = descendants(shape, "p")
    .map((paragraph) =>
      descendants(paragraph, "t")
        .map((run) => run.textContent || "")
        .join(""),
    )
    .map((text) =>
      text
        .replace(/\p{Cc}|\p{Cf}/gu, " ")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .filter(Boolean);
  return paragraphs.join(" / ");
}

/** Direct colors and sizes only. A gradient, theme reference, transparency
 * or modifier cannot be treated as an opaque sRGB fill. */
function solidColor(parent: XmlElement | undefined): string | undefined {
  const color = child(child(parent, "solidFill"), "srgbClr");
  if (!color || color.firstChild) return;
  const value = color.getAttribute("val");
  return value && /^[a-f\d]{6}$/i.test(value) ? value : undefined;
}

function textStyle(shape: XmlElement, slideHeight: number) {
  const background = solidColor(child(shape, "spPr"));
  const runs = descendants(shape, "r")
    .slice(0, 512)
    .map((run) => {
      const props = child(run, "rPr");
      const size = Number(props?.getAttribute("sz"));
      return {
        length: child(run, "t")?.textContent?.trim().length ?? 0,
        color: solidColor(props),
        // One point equals 12,700 EMU. Run sizes are in hundredths of a point.
        relativeSize: size > 0 ? (size * 127) / slideHeight : undefined,
      };
    });
  return { background, runs };
}

function kindOf(
  shape: XmlElement,
  placeholder: Placeholder | undefined,
  text: string,
): SlideElementKind {
  switch (shape.localName) {
    case "pic":
      return "picture";
    case "grpSp":
      return "group";
    case "graphicFrame": {
      const uri = descendants(shape, "graphicData")[0]?.getAttribute("uri") || "";
      if (/table/i.test(uri)) return "table";
      if (/chart/i.test(uri)) return "chart";
      return "object";
    }
    default:
      if (placeholder?.type === "title" || placeholder?.type === "ctrTitle") return "title";
      return text ? "text" : "shape";
  }
}

/** Placeholder positions a layout or master sets, by type and by index. */
function placeholderPlacements(root: XmlElement | undefined): {
  byType: Map<string, Placement>;
  byIdx: Map<string, Placement>;
} {
  const byType = new Map<string, Placement>();
  const byIdx = new Map<string, Placement>();
  const tree = root ? descendants(root, "spTree")[0] : undefined;
  if (!tree) return { byType, byIdx };
  for (const shape of descendants(tree, "sp")) {
    const placeholder = placeholderOf(shape);
    const placement = ownPlacement(shape);
    if (!placeholder || !placement) continue;
    const type = placeholder.type || "body";
    if (!byType.has(type)) byType.set(type, placement);
    if (placeholder.idx && !byIdx.has(placeholder.idx)) byIdx.set(placeholder.idx, placement);
  }
  return { byType, byIdx };
}

function inherited(
  placeholder: Placeholder,
  sources: Array<ReturnType<typeof placeholderPlacements>>,
): Placement | undefined {
  const type = placeholder.type || "body";
  for (const source of sources) {
    const found =
      (placeholder.idx ? source.byIdx.get(placeholder.idx) : undefined) ||
      source.byType.get(type) ||
      (type === "ctrTitle" ? source.byType.get("title") : undefined) ||
      (type === "subTitle" ? source.byType.get("body") : undefined);
    if (found) return found;
  }
  return undefined;
}

/** Reads parts within a size budget; an oversized part reads as missing. */
function zipTextReader(zip: JSZip) {
  let total = 0;
  return async (name: string): Promise<string | undefined> => {
    const file = zip.file(name);
    if (!file || total >= MAX_TOTAL_CHARS) return undefined;
    const text = await file.async("string");
    if (text.length > MAX_PART_CHARS) return undefined;
    total += text.length;
    return text;
  };
}

/** The part a slide (or layout) relationship of `relType` points at, as a zip path. */
async function relatedPart(
  readZipText: (name: string) => Promise<string | undefined>,
  partName: string,
  relType: "slideLayout" | "slideMaster",
): Promise<string | undefined> {
  const relsName = path.posix.join(
    path.posix.dirname(partName),
    "_rels",
    `${path.posix.basename(partName)}.rels`,
  );
  const rels = parseXml((await readZipText(relsName)) || "");
  if (!rels) return undefined;
  for (const rel of descendants(rels, "Relationship")) {
    const type = rel.getAttribute("Type") || "";
    const target = rel.getAttribute("Target") || "";
    if (!type.endsWith(`/${relType}`) || !target || rel.getAttribute("TargetMode") === "External")
      continue;
    const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(partName), target));
    return resolved.startsWith("ppt/") ? resolved : undefined;
  }
  return undefined;
}

function slideSize(presentation: XmlElement | undefined): { width: number; height: number } {
  const size = presentation ? descendants(presentation, "sldSz")[0] : undefined;
  const width = emu(size?.getAttribute("cx"));
  const height = emu(size?.getAttribute("cy"));
  return width && height && width > 0 && height > 0 ? { width, height } : DEFAULT_SLIDE_SIZE;
}

/** Map physical parts to presentation order. Section extensions also contain
 * sldId nodes, so only direct children of the primary slide list count. */
export async function presentationSlideOrder(zip: JSZip) {
  const read = zipTextReader(zip);
  const presentation = parseXml((await read("ppt/presentation.xml")) || "");
  const rels = parseXml((await read("ppt/_rels/presentation.xml.rels")) || "");
  if (!presentation || presentation.localName !== "presentation" || !rels) return;
  const targets = new Map<string, string>();
  for (const rel of children(rels, "Relationship")) {
    const target = rel.getAttribute("Target");
    const id = rel.getAttribute("Id");
    if (id && target && rel.getAttribute("TargetMode") !== "External")
      targets.set(id, path.posix.resolve("/ppt", target).slice(1));
  }
  const list = child(presentation, "sldIdLst");
  const slides = list
    ? children(list, "sldId").filter((slide) => slide.namespaceURI === list.namespaceURI)
    : [];
  const index = new Map<number, number>();
  let missing = false;
  for (const [position, slide] of slides.entries()) {
    const id =
      slide.getAttribute("r:id") ||
      slide.getAttributeNS(
        "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
        "id",
      );
    if (!id) continue;
    const target = targets.get(id);
    if (!target || !zip.file(target)) {
      missing = true;
      continue;
    }
    const number = /^ppt\/slides\/slide(\d+)\.xml$/.exec(target)?.[1];
    if (number) index.set(Number(number), position + 1);
  }
  return { index, total: slides.length, missing };
}

/** Reads every slide's elements from an opened .pptx archive. */
export async function extractSlideElementsFromZip(
  zip: JSZip,
  options?: {
    /** A layout check needs original text boxes, before the preview clips them. */
    onTextBox?: (
      slide: number,
      box: Placement,
      text: string,
      style: ReturnType<typeof textStyle>,
    ) => void;
    onIncomplete?: (slide: number) => void;
    maxSlides?: number;
  },
): Promise<PptxSlideElements> {
  const readZipText = zipTextReader(zip);
  const size = slideSize(parseXml((await readZipText("ppt/presentation.xml")) || ""));
  const slideNames = Object.keys(zip.files)
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
    .map((name) => ({ name, index: Number(name.match(/slide(\d+)\.xml$/i)?.[1] || 0) }))
    .sort((a, b) => a.index - b.index)
    .slice(0, Math.min(MAX_SLIDES, options?.maxSlides ?? MAX_SLIDES));
  const placementCache = new Map<string, ReturnType<typeof placeholderPlacements>>();
  const placementsOf = async (partName: string | undefined) => {
    if (!partName) return undefined;
    let cached = placementCache.get(partName);
    if (!cached) {
      cached = placeholderPlacements(parseXml((await readZipText(partName)) || ""));
      placementCache.set(partName, cached);
    }
    return cached;
  };

  const slides = new Map<number, SlideElement[]>();
  for (const { name, index } of slideNames) {
    const root = parseXml((await readZipText(name)) || "");
    const tree = root ? descendants(root, "spTree")[0] : undefined;
    if (!tree) continue;
    const layoutName = await relatedPart(readZipText, name, "slideLayout");
    const masterName = layoutName
      ? await relatedPart(readZipText, layoutName, "slideMaster")
      : undefined;
    const sources = [await placementsOf(layoutName), await placementsOf(masterName)].filter(
      (source): source is ReturnType<typeof placeholderPlacements> => Boolean(source),
    );

    const elements: SlideElement[] = [];
    let inspected = 0;
    for (let next = tree.firstChild; next; next = next.nextSibling) {
      if (next.nodeType !== 1) continue;
      const shape = next as XmlElement;
      if (!["sp", "pic", "graphicFrame", "grpSp"].includes(shape.localName || "")) {
        if (shape.localName === "AlternateContent") options?.onIncomplete?.(index);
        continue;
      }
      if (
        elements.length >= MAX_SLIDE_ELEMENTS ||
        (options?.onTextBox && ++inspected > MAX_SLIDE_ELEMENTS)
      ) {
        options?.onIncomplete?.(index);
        break;
      }
      if (shape.localName === "grpSp") options?.onIncomplete?.(index);
      const placeholder = placeholderOf(shape);
      const placement =
        ownPlacement(shape) || (placeholder ? inherited(placeholder, sources) : undefined);
      if (!placement) {
        options?.onIncomplete?.(index);
        continue;
      }
      const properties = child(nonVisual(shape), "cNvPr");
      const description = (properties?.getAttribute("descr") || "").trim();
      const fullText =
        shape.localName === "pic" ? description.slice(0, MAX_SLIDE_ELEMENT_TEXT) : shapeText(shape);
      if (fullText && shape.localName === "sp" && options?.onTextBox) {
        if (fullText.length > 4096) options.onIncomplete?.(index);
        options.onTextBox(
          index,
          {
            x: placement.x / size.width,
            y: placement.y / size.height,
            width: placement.width / size.width,
            height: placement.height / size.height,
          },
          fullText.slice(0, 4096),
          textStyle(shape, size.height),
        );
      }
      const text =
        fullText.length > MAX_SLIDE_ELEMENT_TEXT
          ? `${fullText.slice(0, MAX_SLIDE_ELEMENT_TEXT - 1)}…`
          : fullText;
      const x = Math.max(0, placement.x / size.width);
      const y = Math.max(0, placement.y / size.height);
      const width = Math.min(1 - x, placement.width / size.width);
      const height = Math.min(1 - y, placement.height / size.height);
      if (!(width > 0.002 && height > 0.002) || x >= 1 || y >= 1) continue;
      elements.push({
        id: (properties?.getAttribute("id") || String(elements.length + 1)).slice(0, 20),
        name: (properties?.getAttribute("name") || "")
          .replace(/\p{Cc}|\p{Cf}/gu, " ")
          .trim()
          .slice(0, 80),
        kind: kindOf(shape, placeholder, text),
        ...(text ? { text } : {}),
        x,
        y,
        width,
        height,
      });
    }
    slides.set(index, elements);
  }
  return { slides };
}

/** Reads every slide's elements from a .pptx file; an unreadable file has none. */
export async function extractPptxSlideElements(filePath: string): Promise<PptxSlideElements> {
  try {
    const zip = await openDocumentArchive(filePath);
    return await extractSlideElementsFromZip(zip);
  } catch {
    return { slides: new Map() };
  }
}
