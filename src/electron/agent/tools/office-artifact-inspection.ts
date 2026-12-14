import type JSZip from "jszip";
import path from "node:path";
import { createHash } from "node:crypto";
import { evaluateSavedArithmetic } from "../../utils/document-generators/spreadsheet-formulas";
import { openDocumentArchive } from "../../security/document-archive";
import type { ArtifactFinding } from "../../../shared/artifact-review";

function attribute(source: string, name: string) {
  // Only fixed OOXML attribute names are used here.
  return new RegExp("\\s" + name + "\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)')")
    .exec(source)
    ?.slice(1)
    .find((s) => s !== undefined);
}

/** Match worksheet order through relationships. A tab's number need not be its part number. */
async function workbookParts(zip: JSZip) {
  const workbook = (await zip.file("xl/workbook.xml")?.async("string")) || "";
  const rels = (await zip.file("xl/_rels/workbook.xml.rels")?.async("string")) || "";
  const targets = new Map<string, string>();
  for (const [rel] of rels.matchAll(/<(?:\w+:)?Relationship\b[^<>]*>/g)) {
    const target = attribute(rel, "Target");
    const id = attribute(rel, "Id");
    if (!target || !id || attribute(rel, "TargetMode") === "External") continue;
    targets.set(id, path.posix.resolve("/xl", target).slice(1));
  }
  const sheetNames: string[] = [];
  const order = new Map<string, number>();
  let missingSheet = false;
  for (const [sheet] of workbook.matchAll(/<(?:\w+:)?sheet\b[^<>]*>/g)) {
    const name = attribute(sheet, "name") || "";
    sheetNames.push(
      name
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&amp;/g, "&"),
    );
    const id = attribute(sheet, "r:id");
    const part = id && targets.get(id);
    if (id && (!part || !zip.file(part))) missingSheet = true;
    if (part) order.set(part, sheetNames.length);
  }
  return { sheetNames, order, missingSheet };
}

/** Check cached values against literal numbers. Unsupported formulas are never executed. */
export async function inspectWorkbookArchive(zip: JSZip, includeUnmappedParts = false) {
  const { sheetNames, order, missingSheet } = await workbookParts(zip);
  let formulaCount = 0,
    cachedFormulaCount = 0,
    populatedCells = 0,
    sheetParts = 0;
  const formulaErrors: string[] = [];
  const findings: ArtifactFinding[] = [];
  const formulaLocations = createHash("sha256");
  const arithmeticInputs = createHash("sha256");
  const savedLocations = createHash("sha256");
  let compared = 0,
    remaining = 1000;
  let truncated = order.size !== sheetNames.length;
  if (missingSheet) findings.push({ code: "missingPart" });
  let chars = 0;
  for (const entry of Object.values(zip.files)) {
    if (
      !/^xl\/worksheets\/[^/]+\.xml$/.test(entry.name) ||
      (!order.has(entry.name) && !(includeUnmappedParts && !order.size))
    )
      continue;
    sheetParts++;
    const xml = await entry.async("string");
    chars += xml.length;
    if (chars > 12 * 1024 * 1024) {
      truncated = true;
      break;
    }
    const number = order.get(entry.name) ?? sheetParts;
    const numbers = new Map<number, number>();
    const formulas: Array<{ cell: string; expression: string; saved: number }> = [];
    // A self-closing formatted blank must never consume the next cell's value or error.
    const cells = /<(?:\w+:)?c\b([^<>]*)>|<\/(?:\w+:)?c\s*>/g;
    let attrs = "",
      start = -1;
    for (const match of xml.matchAll(cells)) {
      if (match[1] !== undefined) {
        attrs = match[1];
        start = /\/\s*$/.test(attrs) ? -1 : match.index + match[0].length;
        continue;
      }
      if (start < 0) continue;
      const body = xml.slice(start, match.index);
      start = -1;
      const formula = /<(?:\w+:)?f\b[^<>]*>([^<]*)/.exec(body);
      const value = /<(?:\w+:)?v\b[^<>]*>([^<]+)/.exec(body)?.[1];
      const cell = /\sr\s*=\s*['"]([A-Z]{1,3})([1-9]\d{0,6})['"]/.exec(attrs);
      const address = cell && cell[1] + cell[2];
      if (formula || value || /<(?:\w+:)?t\b[^<>]*>[^<]+/.test(body)) populatedCells++;
      if ((value || formula) && !address) truncated = true;
      if (value?.trim()) savedLocations.update(number + ":" + address + ";");
      if (formula) {
        formulaCount++;
        formulaLocations.update(number + ":" + address + ";");
        if (value) cachedFormulaCount++;
      }
      if (
        cell &&
        address &&
        value &&
        value.trim() &&
        Number.isFinite(Number(value)) &&
        !/\st\s*=\s*['"](?!n['"])/.test(attrs)
      ) {
        if (formula) {
          if (formula[1]) {
            if (remaining-- > 0)
              formulas.push({ cell: address, expression: formula[1], saved: Number(value) });
            else truncated = true;
          }
        } else if (numbers.size < 50_000) {
          const col = [...cell[1]].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);
          if (col <= 16384) numbers.set(Number(cell[2]) * 16384 + col, Number(value));
        } else truncated = true;
      }
      const error = /\st\s*=\s*['"]e['"]/.test(attrs);
      const broken =
        formula && /#REF!/i.test(formula[1].replace(/&quot;/g, '"').replace(/"[^"]*"/g, ""));
      if (!error && !broken) continue;
      if (error && formulaErrors.length < 20) {
        const label = value && /^#[A-Z0-9?!/_.]{1,24}$/.test(value) ? value : "cell error";
        formulaErrors.push(entry.name + ": " + label);
      }
      const code = broken ? "brokenReference" : "cachedError";
      if (!findings.some((f) => f.code === code)) {
        const at = "Sheet " + number + (address ? " · " + address : "");
        findings.push({ code, at });
      }
    }
    for (const { cell, expression, saved } of formulas) {
      const sources: number[] = [];
      const expected = evaluateSavedArithmetic(expression, (r, c) => {
        const value = numbers.get(r * 16384 + c);
        if (value !== undefined) sources.push(r, c, value);
        return value;
      });
      if (expected === undefined) continue;
      compared++;
      // A replacement constant, different inputs or a missing formula must not earn
      // credit for refreshing the original saved value. Never persist these facts.
      arithmeticInputs.update(JSON.stringify([number, cell, expression, sources]));
      if (
        Math.abs(saved - expected) > 1e-10 * Math.max(1, Math.abs(expected), Math.abs(saved)) &&
        !findings.some((f) => f.code === "staleFormula")
      ) {
        findings.push({ code: "staleFormula", at: "Sheet " + number + " · " + cell });
      }
    }
  }
  // Some exporters place chart parts relative to the drawing that owns them.
  const chartCount = Object.keys(zip.files).filter((name) =>
    /^xl\/(?:drawings\/)?charts\/chart\d+\.xml$/.test(name),
  ).length;
  return {
    summary: {
      sheetCount: sheetNames.length,
      sheetNames,
      formulaCount,
      cachedFormulaCount,
      chartCount,
      formulaErrors,
    },
    findings,
    populatedCells,
    sheetParts,
    truncated,
    compared,
    formulaKey: formulaLocations.digest("hex"),
    arithmeticKey: arithmeticInputs.digest("hex"),
    savedKey: savedLocations.digest("hex"),
  };
}

/** Local, bounded archive inspection; never executes document code or external programs. */
export async function inspectOfficeArtifact(
  filename: string,
  kind: "xlsx" | "docx",
): Promise<Record<string, unknown>> {
  const zip = await openDocumentArchive(filename);
  if (kind === "xlsx") {
    // Keep reporting part counts for legacy archives with no tab relationships.
    // Automatic checks use only tabs identified in the workbook manifest.
    const { summary, findings, truncated, compared } = await inspectWorkbookArchive(zip, true);
    return {
      kind,
      ...summary,
      findings,
      truncated,
      arithmeticChecks: compared,
      note: "Counts describe the saved workbook. Only simple arithmetic against numeric cells is compared. The workbook is not recalculated.",
    };
  }
  const xml = (await zip.file("word/document.xml")?.async("string")) || "";
  return {
    kind,
    explicitPageBreaks: (
      xml.match(/<w:pageBreakBefore\b(?![^>]*w:val="(?:0|false)")|<w:br\b[^>]*w:type="page"/g) || []
    ).length,
    textColors: [
      ...new Set(
        Array.from(xml.matchAll(/<w:color\b[^>]*w:val="([A-Fa-f0-9]{6})"/g), (match) =>
          match[1].toUpperCase(),
        ),
      ),
    ],
    tableCount: (xml.match(/<w:tbl>/g) || []).length,
    renderedPageCount: null,
    paginationNote:
      "Page breaks describe structure. Actual Word pagination requires a compatible renderer; this inspection does not measure it.",
  };
}
