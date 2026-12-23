import type { ArtifactFinding, ArtifactInspection } from "../../../shared/artifact-review";
import { createHash } from "node:crypto";
import { Parser } from "htmlparser2";
import { WrittenCalculations } from "./equations";
import type { ExportFigureCheck } from "./figures";
import {
  checkCsvRecordArithmetic,
  MAX_CSV_ARITHMETIC_CHARS,
  parseTableRecords,
} from "../csv-arithmetic-verifier";
import { extractPdfPageTextBounded } from "../../utils/bounded-pdf-parser";

export function countLabel(count: number, label: string, plural = label + "s"): string {
  return `${count} ${count === 1 ? label : plural}`;
}

export function hasPlaceholder(text: string): boolean {
  return (
    /\b(?:TODO|TBD|FIXME)\b/.test(text) ||
    /\blorem ipsum\b|\[(?:insert|add|replace|enter) (?:your |the )?(?:text|name|title|image|chart|date|source|value|number|data)\b[^\]\n]{0,50}\]|click (?:here )?to (?:add|edit) (?:title|text)/i.test(
      text,
    )
  );
}

export function checkProse(paragraphs: string[], headings: number) {
  const findings: ArtifactFinding[] = [];
  if (!headings && paragraphs.join(" ").length > 4500) findings.push({ code: "noStructure" });
  const placeholder = paragraphs.findIndex(hasPlaceholder);
  if (placeholder !== -1)
    findings.push({ code: "unfinished", at: "Paragraph " + (placeholder + 1) });
  const repeated = paragraphs.findIndex(
    (text, i) => i > 0 && text.length >= 50 && text === paragraphs[i - 1],
  );
  if (repeated !== -1) findings.push({ code: "repeat", at: "Paragraph " + (repeated + 1) });
  const checks = new WrittenCalculations();
  paragraphs.forEach((text, i) => checks.examine(text, "Paragraph " + (i + 1)));
  return { findings, ...checks.finish(findings) };
}

// Kept in memory only. A changed input, missing row or dropped column is not an arithmetic repair.
export type LocalInspection = ArtifactInspection & {
  exportKey?: string;
  comparisonKey?: string;
  arithmeticKey?: string;
  savedKey?: string;
  units?: number;
  rendered?: number;
  textRegions?: number;
};
function table(kind: "csv" | "tsv", text: string): LocalInspection {
  const rows = parseTableRecords(text, kind === "csv" ? "," : "\t");
  if (!rows) return { kind, scope: "Record boundaries", findings: [{ code: "csvQuotes" }] };
  const columns = rows[0]?.length ?? 0;
  const ragged = rows.findIndex((row) => row.length !== columns);
  const errors =
    kind === "csv" && text.length <= MAX_CSV_ARITHMETIC_CHARS
      ? checkCsvRecordArithmetic(rows)
      : null;
  const findings: ArtifactFinding[] = [];
  if (errors?.length) {
    for (const error of errors.slice(0, 4)) {
      // Neither source values nor the validator's free-form text should reach the model.
      findings.push({ code: "csvMath", at: /^Row \d+/.exec(error)?.[0] ?? "Grand total" });
    }
  }
  if (ragged !== -1) findings.push({ code: "csvColumns", at: "Record " + (ragged + 1) });
  const scope = [
    countLabel(rows.length, "record"),
    countLabel(columns, "column"),
    errors !== null ? "Line totals checked" : "Record structure only",
  ].join(" · ");
  if (errors === null) return { kind, scope, findings };
  const total = rows[0].findIndex((name) => name.trim().toLowerCase() === "total");
  const inputs = rows.map((row) =>
    row.filter((_, index) => index !== total).map((value) => value.trim()),
  );
  return {
    kind,
    scope,
    findings,
    comparisonKey: createHash("sha256").update(JSON.stringify(inputs)).digest("hex"),
  };
}

// Tokenize only enough inert markup for an accessibility preflight. Never instantiate
// a browser or resolve a script, image or stylesheet, including local relative resources.
function html(source: string): ArtifactInspection {
  const findings: ArtifactFinding[] = [];
  let page = false,
    title = false,
    viewport = false,
    zoomBlocked = false,
    imageCount = 0,
    missingAlt = 0,
    links = 0;
  const ignored = new Set(["style", "script", "template", "textarea", "svg", "math"]);
  let ignoredDepth = 0,
    inTitle = false,
    inBody = false,
    depth = 0,
    tags = 0;
  // A streaming tokenizer handles quoted '>', inline data URLs and unclosed
  // comments without building a DOM. Bound its stack even for malformed markup.
  const parser = new Parser({
    onopentag(name, attributes) {
      if (++depth > 256 || ++tags > 50_000) throw new RangeError("Markup budget");
      if (ignored.has(name)) ignoredDepth++;
      if (ignoredDepth) return;
      if (name === "html" || name === "head" || name === "body") page = true;
      if (name === "body") inBody = true;
      if (name === "title" && !inBody) inTitle = true;
      if (name === "meta" && attributes.name?.trim().toLowerCase() === "viewport") {
        const content = (attributes.content ?? "").trim().toLowerCase();
        const width = /(?:^|[\s,;])width\s*=\s*([^\s,;]+)/.exec(content)?.[1];
        const initial = /(?:^|[\s,;])initial-scale\s*=\s*([^\s,;]+)/.exec(content)?.[1];
        const maximum = /(?:^|[\s,;])maximum-scale\s*=\s*([^\s,;]+)/.exec(content)?.[1];
        viewport = width ? width === "device-width" : Number(initial) === 1;
        zoomBlocked =
          /(?:^|[\s,;])user-scalable\s*=\s*(?:no|0)(?:$|[\s,;])/.test(content) ||
          (Number(maximum) > 0 && Number(maximum) <= 1);
      }
      if (name === "img") {
        imageCount++;
        if (!missingAlt && !Object.hasOwn(attributes, "alt")) missingAlt = imageCount;
      }
      if (name === "a") {
        links++;
        if (attributes.href?.trim() === "" && !findings.length)
          findings.push({ code: "emptyLink", at: "Link " + links });
      }
    },
    ontext(text) {
      if (!ignoredDepth && inTitle && text.trim()) title = true;
    },
    onclosetag(name) {
      depth--;
      if (ignored.has(name)) ignoredDepth--;
      if (!ignoredDepth && name === "title") inTitle = false;
    },
  });
  parser.end(source);
  if (page && !title) findings.push({ code: "missingTitle" });
  if (page && !viewport) findings.push({ code: "missingViewport" });
  if (page && zoomBlocked) findings.push({ code: "zoomBlocked" });
  if (missingAlt) findings.push({ code: "missingAlt", at: "Image " + missingAlt });
  return {
    kind: "html",
    findings,
    scope: [
      page ? "Page title and viewport" : "Static markup",
      imageCount ? countLabel(imageCount, "image") : undefined,
      links ? countLabel(links, "link") : undefined,
      "No browser test",
    ]
      .filter(Boolean)
      .join(" · "),
  };
}

export function inspectText(
  kind: "json" | "markdown" | "text" | "html" | "csv" | "tsv",
  bytes: Buffer,
): LocalInspection {
  if (
    bytes.length > 1024 * 1024 ||
    ((kind === "csv" || kind === "tsv") && bytes.length > 512 * 1024)
  ) {
    return { kind, scope: "Text size", findings: [], limit: "budget" };
  }
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  if (!text.trim()) return { kind, scope: "File contents", findings: [{ code: "empty" }] };
  if (kind === "csv" || kind === "tsv") return table(kind, text);
  if (kind === "html") return html(text);
  if (kind === "json") {
    const findings: ArtifactFinding[] = [];
    try {
      JSON.parse(text);
    } catch {
      findings.push({ code: "badJson" });
    }
    return { kind, scope: "JSON syntax", findings };
  }
  const prose =
    kind === "markdown"
      ? text.replace(/^\x20{0,3}(\x60{3}|~~~)[^\n]*\n[\s\S]*?^\x20{0,3}\1[^\n]*$/gm, "")
      : text;
  const headings = (prose.match(/^#{1,6}\s+\S/gm) ?? []).length;
  const paragraphs = prose
    .split(/\r?\n[ \t]*\r?\n/)
    .map((text) => text.trim())
    .filter(Boolean);
  const { findings, detail, arithmeticKey } = checkProse(paragraphs, headings);
  if (kind === "markdown" && /\[[^\]\n]{1,200}\]\(\s*\)/.test(prose))
    findings.push({ code: "emptyLink" });
  return {
    kind,
    scope:
      (kind === "markdown"
        ? countLabel(headings, "heading") +
          " · " +
          countLabel(paragraphs.length, "block") +
          " · Copy checks"
        : countLabel(paragraphs.length, "paragraph") + " · Copy checks") + detail,
    findings,
    arithmeticKey,
  };
}

export async function inspectPdf(
  bytes: Buffer,
  figures?: ExportFigureCheck,
): Promise<LocalInspection> {
  const result = await extractPdfPageTextBounded(
    bytes,
    { maxPages: 40, inspectPreviews: true },
    {
      deadlineMs: 5500,
      maxHeapMb: 256,
      maxTextChars: 200_000,
    },
  );
  const findings: ArtifactFinding[] = [];
  const checks = new WrittenCalculations();
  let withText = 0,
    rendered = 0;
  for (const page of result.pages) {
    const at = "Page " + (page.pageIndex + 1);
    if (page.flatPreview !== undefined) rendered++;
    if (page.flatPreview) findings.push({ code: "blankPreview", at });
    if (!page.items.length) continue;
    withText++;
    // PDF.js drops glyphs wholly outside the viewport. The last visible glyph can
    // exceed the edge by just a point even when most of the sentence is clipped.
    if (
      page.items.some(
        (item) =>
          item.x < -1 ||
          item.y - item.height * 0.7 < -1 ||
          item.x + item.width > page.width + 1 ||
          item.y > page.height + 1,
      )
    ) {
      findings.push({ code: "pdfBounds", at });
    }
    for (const item of page.items) {
      figures?.examine(item.str);
      checks.examine(item.str, at);
    }
    if (page.items.some((item) => hasPlaceholder(item.str)))
      findings.push({ code: "unfinished", at });
  }
  const { detail, arithmeticKey } = checks.finish(findings);
  return {
    kind: "pdf",
    units: result.numPages,
    rendered,
    arithmeticKey,
    scope:
      [
        result.numPages === 1 && withText === 1
          ? "Text positions on 1 page"
          : `Text positions on ${withText} of ${result.numPages} pages`,
        rendered
          ? `${countLabel(rendered, "preview")} checked for blank pages`
          : "Preview unavailable",
      ].join(" · ") + detail,
    findings,
    ...(!withText
      ? { limit: "imageOnly" as const }
      : result.textTruncated || withText < result.numPages || rendered < result.numPages
        ? { limit: "sample" as const }
        : {}),
  };
}
