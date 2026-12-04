/**
 * Cell formatting a person can set from the spreadsheet toolbar: bold, italic, text and fill
 * colour, alignment and number format. The same rules check a change in the window and in the
 * main process, and the saved file gets only what passes them.
 */
import type { SpreadsheetPreviewCell } from "./spreadsheet-preview";
import { formatSpreadsheetValue } from "./spreadsheet-number-format";

export type SpreadsheetHorizontalAlignment = "left" | "center" | "right";

/** A formatting change; `null` clears that part, a missing key leaves it alone. */
export interface SpreadsheetCellFormat {
  bold?: boolean;
  italic?: boolean;
  fontColor?: string | null;
  backgroundColor?: string | null;
  horizontalAlignment?: SpreadsheetHorizontalAlignment | null;
  /** An Excel number format code; null or "General" sets it back to General. */
  numFmt?: string | null;
}

export const GENERAL_NUMBER_FORMAT = "General";

/** Number formats offered in the toolbar. */
export const SPREADSHEET_NUMBER_FORMATS: ReadonlyArray<{ label: string; numFmt: string }> = [
  { label: "General", numFmt: GENERAL_NUMBER_FORMAT },
  { label: "Number", numFmt: "#,##0.00" },
  { label: "Whole number", numFmt: "#,##0" },
  { label: "Currency", numFmt: "$#,##0.00" },
  { label: "Percent", numFmt: "0.00%" },
  { label: "Date", numFmt: "yyyy-mm-dd" },
];

const HORIZONTAL_ALIGNMENTS = new Set<SpreadsheetHorizontalAlignment>(["left", "center", "right"]);
const MAX_NUMBER_FORMAT_CHARS = 64;

/** `#rrggbb` in lower case, or undefined when it isn't one. */
export function cleanCssHexColor(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return /^#[0-9a-f]{6}$/i.test(trimmed) ? trimmed.toLowerCase() : undefined;
}

/** An Excel number format code that is safe to write, or undefined. */
export function cleanNumberFormat(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > MAX_NUMBER_FORMAT_CHARS) return undefined;
  if (/\p{Cc}|\p{Cf}/u.test(trimmed)) return undefined;
  return /^general$/i.test(trimmed) ? GENERAL_NUMBER_FORMAT : trimmed;
}

/** The formatting change in `value`, or null when it holds nothing valid. */
export function normalizeSpreadsheetCellFormat(value: unknown): SpreadsheetCellFormat | null {
  if (!value || typeof value !== "object") return null;
  const input = value as Record<string, unknown>;
  const format: SpreadsheetCellFormat = {};
  if (typeof input.bold === "boolean") format.bold = input.bold;
  if (typeof input.italic === "boolean") format.italic = input.italic;
  for (const key of ["fontColor", "backgroundColor"] as const) {
    if (input[key] === null) format[key] = null;
    else {
      const color = cleanCssHexColor(input[key]);
      if (color) format[key] = color;
    }
  }
  if (input.horizontalAlignment === null) format.horizontalAlignment = null;
  else if (
    typeof input.horizontalAlignment === "string" &&
    HORIZONTAL_ALIGNMENTS.has(input.horizontalAlignment as SpreadsheetHorizontalAlignment)
  ) {
    format.horizontalAlignment = input.horizontalAlignment as SpreadsheetHorizontalAlignment;
  }
  if (input.numFmt === null) format.numFmt = GENERAL_NUMBER_FORMAT;
  else {
    const numFmt = cleanNumberFormat(input.numFmt);
    if (numFmt) format.numFmt = numFmt;
  }
  return Object.keys(format).length > 0 ? format : null;
}

/** Clears every part of the formatting the toolbar sets. */
export const CLEAR_SPREADSHEET_FORMAT: SpreadsheetCellFormat = {
  bold: false,
  italic: false,
  fontColor: null,
  backgroundColor: null,
  horizontalAlignment: null,
  numFmt: GENERAL_NUMBER_FORMAT,
};

/**
 * Applies a formatting change to a preview cell, and updates what it shows for a new number
 * format. A number format of General is kept as "General" so saving sets it back.
 */
export function applySpreadsheetCellFormat(
  cell: SpreadsheetPreviewCell,
  format: SpreadsheetCellFormat,
): void {
  if (format.bold !== undefined) {
    if (format.bold) cell.bold = true;
    else delete cell.bold;
  }
  if (format.italic !== undefined) {
    if (format.italic) cell.italic = true;
    else delete cell.italic;
  }
  if (format.fontColor !== undefined) {
    if (format.fontColor) cell.fontColor = format.fontColor;
    else delete cell.fontColor;
  }
  if (format.backgroundColor !== undefined) {
    if (format.backgroundColor) cell.backgroundColor = format.backgroundColor;
    else delete cell.backgroundColor;
  }
  if (format.horizontalAlignment !== undefined) {
    if (format.horizontalAlignment) cell.horizontalAlignment = format.horizontalAlignment;
    else delete cell.horizontalAlignment;
  }
  if (format.numFmt !== undefined && format.numFmt !== null) {
    cell.numFmt = format.numFmt;
    if (!cell.formula && cell.formulaPending !== true) {
      const number =
        cell.valueType === "number" || cell.valueType === undefined
          ? Number(cell.value)
          : Number.NaN;
      const shown =
        cell.value.trim() !== "" && Number.isFinite(number)
          ? formatSpreadsheetValue(number, format.numFmt)
          : null;
      if (shown !== null && shown !== cell.value) cell.displayValue = shown;
      else delete cell.displayValue;
    }
  }
}

/** Whether every cell given is bold (or italic), for the toolbar's pressed state. */
export function allCellsHave(
  cells: ReadonlyArray<SpreadsheetPreviewCell | null | undefined>,
  key: "bold" | "italic",
): boolean {
  return cells.length > 0 && cells.every((cell) => cell?.[key] === true);
}
