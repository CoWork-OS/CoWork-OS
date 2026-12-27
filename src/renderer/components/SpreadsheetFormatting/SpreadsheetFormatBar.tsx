import { useTranslation } from "../../i18n/useTranslation";
import type { CatalogStringKey } from "../../i18n/catalog";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  Eraser,
  Italic,
  PaintBucket,
  Type,
} from "lucide-react";
import {
  CLEAR_SPREADSHEET_FORMAT,
  GENERAL_NUMBER_FORMAT,
  SPREADSHEET_NUMBER_FORMATS,
  type SpreadsheetCellFormat,
  type SpreadsheetHorizontalAlignment,
} from "../../../shared/spreadsheet-format";
import "./spreadsheet-format-bar.css";

type SpreadsheetFormatBarProps = {
  disabled: boolean;
  /** Whether every selected cell is bold / italic. */
  bold: boolean;
  italic: boolean;
  /** The first selected cell's alignment, number format and colours. */
  alignment?: string;
  numFmt?: string;
  fontColor?: string;
  backgroundColor?: string;
  onApply: (format: SpreadsheetCellFormat) => void;
};

const NUMBER_FORMAT_LABELS: Partial<Record<string, CatalogStringKey>> = {
  [GENERAL_NUMBER_FORMAT]: "spreadsheetEditor.format.general",
  "#,##0.00": "spreadsheetEditor.format.number",
  "#,##0": "spreadsheetEditor.format.wholeNumber",
  "$#,##0.00": "spreadsheetEditor.format.currency",
  "0.00%": "spreadsheetEditor.format.percent",
  "yyyy-mm-dd": "spreadsheetEditor.format.date",
};

const ALIGNMENTS: Array<{
  value: SpreadsheetHorizontalAlignment;
  label: CatalogStringKey;
  Icon: typeof AlignLeft;
}> = [
  { value: "left", label: "artifactViewer.alignLeft", Icon: AlignLeft },
  { value: "center", label: "spreadsheetEditor.format.alignCenter", Icon: AlignCenter },
  { value: "right", label: "spreadsheetEditor.format.alignRight", Icon: AlignRight },
];

/** Bold, italic, colours, alignment and number format for the selected cells. */
export function SpreadsheetFormatBar({
  disabled,
  bold,
  italic,
  alignment,
  numFmt,
  fontColor,
  backgroundColor,
  onApply,
}: SpreadsheetFormatBarProps) {
  const { t, language } = useTranslation();
  const knownFormat = SPREADSHEET_NUMBER_FORMATS.some((choice) => choice.numFmt === numFmt);
  return (
    <div
      lang={language}
      className="spreadsheet-format-bar"
      role="toolbar"
      aria-label={t("spreadsheetEditor.format.toolbar")}
    >
      <button
        type="button"
        className={`spreadsheet-format-btn${bold ? " active" : ""}`}
        aria-pressed={bold}
        aria-label={t("artifactViewer.bold")}
        title={t("spreadsheetEditor.format.boldShortcut")}
        disabled={disabled}
        onClick={() => onApply({ bold: !bold })}
      >
        <Bold size={15} aria-hidden="true" />
      </button>
      <button
        type="button"
        className={`spreadsheet-format-btn${italic ? " active" : ""}`}
        aria-pressed={italic}
        aria-label={t("artifactViewer.italic")}
        title={t("spreadsheetEditor.format.italicShortcut")}
        disabled={disabled}
        onClick={() => onApply({ italic: !italic })}
      >
        <Italic size={15} aria-hidden="true" />
      </button>
      <label
        className="spreadsheet-format-color"
        title={t("spreadsheetEditor.format.textColor")}
        aria-disabled={disabled || undefined}
      >
        <Type size={15} aria-hidden="true" />
        <input
          type="color"
          aria-label={t("spreadsheetEditor.format.textColor")}
          disabled={disabled}
          value={fontColor || "#111827"}
          onChange={(event) => onApply({ fontColor: event.target.value })}
        />
      </label>
      <label
        className="spreadsheet-format-color"
        title={t("spreadsheetEditor.format.fillColor")}
        aria-disabled={disabled || undefined}
      >
        <PaintBucket size={15} aria-hidden="true" />
        <input
          type="color"
          aria-label={t("spreadsheetEditor.format.fillColor")}
          disabled={disabled}
          value={backgroundColor || "#ffffff"}
          onChange={(event) => onApply({ backgroundColor: event.target.value })}
        />
      </label>
      <span className="spreadsheet-format-divider" aria-hidden="true" />
      {ALIGNMENTS.map(({ value, label, Icon }) => (
        <button
          key={value}
          type="button"
          className={`spreadsheet-format-btn${alignment === value ? " active" : ""}`}
          aria-pressed={alignment === value}
          aria-label={t(label)}
          title={t(label)}
          disabled={disabled}
          onClick={() => onApply({ horizontalAlignment: alignment === value ? null : value })}
        >
          <Icon size={15} aria-hidden="true" />
        </button>
      ))}
      <span className="spreadsheet-format-divider" aria-hidden="true" />
      <select
        className="spreadsheet-format-number"
        aria-label={t("spreadsheetEditor.format.numberFormat")}
        disabled={disabled}
        value={knownFormat ? numFmt : numFmt ? "custom" : GENERAL_NUMBER_FORMAT}
        onChange={(event) => {
          if (event.target.value !== "custom") onApply({ numFmt: event.target.value });
        }}
      >
        {SPREADSHEET_NUMBER_FORMATS.map((choice) => {
          const label = NUMBER_FORMAT_LABELS[choice.numFmt];
          return (
            <option key={choice.numFmt} value={choice.numFmt}>
              {label ? t(label) : choice.label}
            </option>
          );
        })}
        {!knownFormat && numFmt && (
          <option value="custom">{t("spreadsheetEditor.format.custom", { code: numFmt })}</option>
        )}
      </select>
      <button
        type="button"
        className="spreadsheet-format-btn"
        aria-label={t("spreadsheetEditor.format.clear")}
        title={t("spreadsheetEditor.format.clear")}
        disabled={disabled}
        onClick={() => onApply(CLEAR_SPREADSHEET_FORMAT)}
      >
        <Eraser size={15} aria-hidden="true" />
      </button>
    </div>
  );
}
