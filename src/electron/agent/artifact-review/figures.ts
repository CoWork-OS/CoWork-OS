import { createHash } from "node:crypto";
import type { ArtifactInspection } from "../../../shared/artifact-review";

// A presence check, never a factual verdict. Ignore bare numbers, ambiguous
// thousands separators, abbreviations, speaker notes and export metadata.
const printed =
  /(?<![\p{L}\d.,+−$€£-])([+−-]?)(?:([$€£])[ \t\u00a0]{0,2}(\d{1,12}(?:[.,]\d{1,2})?)|(\d{1,9}(?:[.,]\d{1,2})?)[ \t\u00a0]{0,2}%)(?![\p{L}\d%]|[.,]\d)/gu;
function* figures(text: string) {
  for (const [, sign, currency, amount, percent] of text.matchAll(printed)) {
    const [whole, fraction = ""] = (amount ?? percent).split(/[.,]/);
    yield sign.replace("−", "-") + (currency ?? "%") + whole + "." + fraction.padEnd(2, "0");
  }
}

export interface ExportFigures {
  /** Local to one tool call. Neither this map nor its digest goes into history. */
  values: ReadonlyMap<string, string>;
  key: string;
}

export function readExportFigures(tool: string, input: unknown): ExportFigures | undefined {
  const slides = tool === "create_presentation";
  if ((!slides && tool !== "create_document") || !input || typeof input !== "object") return;
  const args = input as Record<string, unknown>;
  const blocks = slides ? args.slides : args.content;
  if (!Array.isArray(blocks) || blocks.length > 512) return;
  const values = new Map<string, string>();
  let remaining = 128_000;
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    if (!block || typeof block !== "object") continue;
    if (slides && (block.layout === "blank" || block.slideType === "blank")) continue;
    if (!slides && (block.type === "code" || block.type === "page_break")) continue;
    const items = slides ? block.content : block.items;
    const fields = slides ? [block.title, block.subtitle] : [block.text];
    if (Array.isArray(items)) {
      if (items.length > 512) return;
      fields.push(...items);
    }
    for (const field of fields) {
      if (typeof field !== "string") continue;
      remaining -= field.length;
      if (remaining < 0) return;
      for (const figure of figures(field)) {
        if (!values.has(figure))
          values.set(figure, (slides ? "Source slide " : "Source block ") + (i + 1));
        if (values.size > 128) return;
      }
    }
  }
  if (!values.size) return;
  const key = createHash("sha256")
    .update(JSON.stringify([...values.keys()].sort()))
    .digest("hex");
  return { values, key };
}

export class ExportFigureCheck {
  private found = new Set<string>();
  constructor(private readonly source: ExportFigures) {}
  examine(text: string) {
    if (this.found.size === this.source.values.size) return;
    for (const figure of figures(text)) if (this.source.values.has(figure)) this.found.add(figure);
  }
  finish(report: ArtifactInspection): string | undefined {
    if (
      report.limit ||
      report.findings.some(({ code }) => ["missingPart", "format", "empty"].includes(code))
    )
      return;
    const total = this.source.values.size;
    const missing = [...this.source.values].find(([figure]) => !this.found.has(figure));
    if (missing) report.findings.unshift({ code: "missingFigure", at: missing[1] });
    report.scope +=
      " · " +
      (missing ? this.found.size + " of " : "") +
      total +
      (total === 1 ? " source figure" : " source figures") +
      " found in export";
    return this.source.key;
  }
}
