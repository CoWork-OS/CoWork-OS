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

const ALIGNMENTS: Array<{
  value: SpreadsheetHorizontalAlignment;
  label: string;
  Icon: typeof AlignLeft;
}> = [
  { value: "left", label: "Align left", Icon: AlignLeft },
  { value: "center", label: "Align center", Icon: AlignCenter },
  { value: "right", label: "Align right", Icon: AlignRight },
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
  const knownFormat = SPREADSHEET_NUMBER_FORMATS.some((choice) => choice.numFmt === numFmt);
  return (
    <div className="spreadsheet-format-bar" role="toolbar" aria-label="Cell formatting">
      <button
        type="button"
        className={`spreadsheet-format-btn${bold ? " active" : ""}`}
        aria-pressed={bold}
        aria-label="Bold"
        title="Bold (⌘B)"
        disabled={disabled}
        onClick={() => onApply({ bold: !bold })}
      >
        <Bold size={15} aria-hidden="true" />
      </button>
      <button
        type="button"
        className={`spreadsheet-format-btn${italic ? " active" : ""}`}
        aria-pressed={italic}
        aria-label="Italic"
        title="Italic (⌘I)"
        disabled={disabled}
        onClick={() => onApply({ italic: !italic })}
      >
        <Italic size={15} aria-hidden="true" />
      </button>
      <label
        className="spreadsheet-format-color"
        title="Text colour"
        aria-disabled={disabled || undefined}
      >
        <Type size={15} aria-hidden="true" />
        <input
          type="color"
          aria-label="Text colour"
          disabled={disabled}
          value={fontColor || "#111827"}
          onChange={(event) => onApply({ fontColor: event.target.value })}
        />
      </label>
      <label
        className="spreadsheet-format-color"
        title="Fill colour"
        aria-disabled={disabled || undefined}
      >
        <PaintBucket size={15} aria-hidden="true" />
        <input
          type="color"
          aria-label="Fill colour"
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
          aria-label={label}
          title={label}
          disabled={disabled}
          onClick={() => onApply({ horizontalAlignment: alignment === value ? null : value })}
        >
          <Icon size={15} aria-hidden="true" />
        </button>
      ))}
      <span className="spreadsheet-format-divider" aria-hidden="true" />
      <select
        className="spreadsheet-format-number"
        aria-label="Number format"
        disabled={disabled}
        value={knownFormat ? numFmt : numFmt ? "custom" : GENERAL_NUMBER_FORMAT}
        onChange={(event) => {
          if (event.target.value !== "custom") onApply({ numFmt: event.target.value });
        }}
      >
        {SPREADSHEET_NUMBER_FORMATS.map((choice) => (
          <option key={choice.numFmt} value={choice.numFmt}>
            {choice.label}
          </option>
        ))}
        {!knownFormat && numFmt && <option value="custom">Custom ({numFmt})</option>}
      </select>
      <button
        type="button"
        className="spreadsheet-format-btn"
        aria-label="Clear formatting"
        title="Clear formatting"
        disabled={disabled}
        onClick={() => onApply(CLEAR_SPREADSHEET_FORMAT)}
      >
        <Eraser size={15} aria-hidden="true" />
      </button>
    </div>
  );
}
