import { NoticeMessage, TaskNotice } from "./TaskNotice/TaskNotice";
import { useTranslation } from "../i18n/useTranslation";
import { getLanguage } from "../i18n";
import { translate } from "../i18n/catalog";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent } from "react";
import { useArtifactRefresh } from "./useArtifactRefresh";
import { requestArtifactClose } from "./utils/artifact-close";
import {
  ArrowUp,
  ChevronDown,
  Copy,
  Maximize2,
  Mic,
  Minimize2,
  Plus,
  Save,
  Square,
  X,
} from "lucide-react";
import type { FileViewerResult } from "../../electron/preload";
import type {
  ImageAttachment,
  LLMModelInfo,
  LLMProviderInfo,
  LLMProviderType,
  LLMReasoningEffort,
} from "../../shared/types";
import {
  spreadsheetColumnLetter,
  type SpreadsheetPreview,
  type SpreadsheetPreviewCell,
} from "../../shared/spreadsheet-preview";
import type {
  SpreadsheetPatch,
  SpreadsheetWorkbookSession,
} from "../../shared/spreadsheet-workbook";
import { getSpreadsheetFormatLabel } from "../../shared/spreadsheet-formats";
import { ATTACHED_FILES_LIST_HEADER } from "../../shared/attachment-summary";
import { useVoiceInput } from "../hooks/useVoiceInput";
import { ModelDropdown } from "./MainContent";
import { SpreadsheetArtifactCard } from "./SpreadsheetArtifactCard";
import { FileTypeIcon } from "./FileTypeIcon";
import "./artifact-viewers.css";
import { AttachmentTile } from "./AttachmentTile";
import { buildSpreadsheetPointerAnnotation, spreadsheetRangeAddress } from "./spreadsheet-pointer";
import { SpreadsheetFormatBar } from "./SpreadsheetFormatting/SpreadsheetFormatBar";
import {
  allCellsHave,
  applySpreadsheetCellFormat,
  type SpreadsheetCellFormat,
} from "../../shared/spreadsheet-format";

type SpreadsheetArtifactViewerMode = "sidebar" | "fullscreen";
type SpreadsheetSettingsTab =
  | "appearance"
  | "llm"
  | "claudecode"
  | "search"
  | "telegram"
  | "slack"
  | "whatsapp"
  | "teams"
  | "x"
  | "morechannels"
  | "integrations"
  | "updates"
  | "system"
  | "queue"
  | "skills"
  | "voice"
  | "scheduled"
  | "mcp"
  | "agents"
  | "github"
  | "notifications";
type PendingSpreadsheetAttachment = {
  id: string;
  path: string;
  name: string;
  size: number;
  mimeType?: string;
  thumbnailDataUrl?: string;
};

export type SpreadsheetTurnContext = {
  statusLabel: string;
  summary: string;
  secondaryText?: string;
  artifactPath: string;
  artifactName: string;
  events?: Array<{
    id: string;
    kind: "step" | "assistant";
    text: string;
    tone?: "muted" | "active" | "done";
  }>;
};

type SpreadsheetArtifactViewerProps = {
  /** Told whenever the file gains or loses unsaved changes. */
  onUnsavedChange?: (unsaved: boolean, saving?: boolean) => void;
  refreshKey?: string | number | null;
  filePath: string;
  workspacePath: string;
  mode: SpreadsheetArtifactViewerMode;
  onClose: () => void;
  onFullscreen: () => void;
  onExitFullscreen: () => void;
  onSendMessage?: (message: string, images?: ImageAttachment[]) => Promise<void | boolean>;
  selectedModelLabel?: string;
  selectedModel?: string;
  selectedProvider?: LLMProviderType;
  selectedReasoningEffort?: LLMReasoningEffort;
  availableModels?: LLMModelInfo[];
  availableProviders?: LLMProviderInfo[];
  workspaceId?: string;
  /** The task a request about the selected cells goes to. */
  taskId?: string;
  onModelChange?: (selection: {
    providerType?: LLMProviderType;
    modelKey: string;
    reasoningEffort?: LLMReasoningEffort;
  }) => void;
  onOpenSettings?: (tab?: SpreadsheetSettingsTab) => void;
  turnContext?: SpreadsheetTurnContext | null;
};

type ViewerData = NonNullable<FileViewerResult["data"]>;
type CellPosition = { row: number; column: number };
type CellRange = { start: CellPosition; end: CellPosition };
const ZOOM_OPTIONS = [50, 75, 90, 100, 125, 150, 200] as const;
const MAX_EDITABLE_COLUMNS = 200;

function getFileName(filePath: string): string {
  return filePath.split(/[\\/]/).pop() || filePath;
}

function isImageAttachment(attachment: PendingSpreadsheetAttachment): boolean {
  return ["image/jpeg", "image/png", "image/gif", "image/webp"].includes(attachment.mimeType || "");
}

function getWorkbookTitle(fileName: string): string {
  return fileName.replace(/\.(xlsx?|xlsm|csv|tsv)$/i, "");
}

function getCellStyle(cell: SpreadsheetPreviewCell): CSSProperties | undefined {
  const style: CSSProperties = {};
  if (cell.bold) style.fontWeight = 700;
  if (cell.italic) style.fontStyle = "italic";
  if (cell.backgroundColor) style.backgroundColor = cell.backgroundColor;
  if (cell.fontColor) style.color = cell.fontColor;
  if (cell.horizontalAlignment)
    style.textAlign = cell.horizontalAlignment as CSSProperties["textAlign"];
  return Object.keys(style).length > 0 ? style : undefined;
}

function clonePreview(preview: SpreadsheetPreview): SpreadsheetPreview {
  return JSON.parse(JSON.stringify(preview)) as SpreadsheetPreview;
}

function createCell(row: number, column: number): SpreadsheetPreviewCell {
  return {
    address: `${spreadsheetColumnLetter(column - 1)}${row}`,
    row,
    column,
    value: "",
  };
}

function ensureSheetBounds(
  sheet: SpreadsheetPreview["sheets"][number],
  minRows: number,
  minColumns: number,
): void {
  const targetRows = Math.max(sheet.rowCount || 0, minRows);
  const targetColumns = Math.min(
    MAX_EDITABLE_COLUMNS,
    Math.max(sheet.columnCount || 0, minColumns),
  );
  while (sheet.rows.length < targetRows) {
    const rowNumber = sheet.rows.length + 1;
    sheet.rows.push(
      Array.from({ length: targetColumns }, (_, index) => createCell(rowNumber, index + 1)),
    );
  }
  for (let rowIndex = 0; rowIndex < targetRows; rowIndex += 1) {
    const row = sheet.rows[rowIndex] || [];
    while (row.length < targetColumns) {
      row.push(createCell(rowIndex + 1, row.length + 1));
    }
    sheet.rows[rowIndex] = row;
  }
  while (sheet.columnWidths.length < targetColumns) {
    sheet.columnWidths.push(12);
  }
  sheet.rowCount = targetRows;
  sheet.columnCount = targetColumns;
}

function getCellText(cell: SpreadsheetPreviewCell | null): string {
  if (!cell) return "";
  if (cell.formula) return `=${cell.formula}`;
  return cell.value || "";
}

/**
 * Grid text for a cell: what Excel shows (number format applied, or the formula when the file has
 * no saved result), falling back to the raw value. A draft edit makes all cached formula results
 * stale, including cross-sheet dependencies; show the formula until Save recalculates them.
 * Editing always works on the raw value.
 */
export function getCellDisplayText(
  cell: SpreadsheetPreviewCell | undefined,
  formulaResultsStale = false,
): string {
  if (!cell) return "";
  if (cell.formula && formulaResultsStale) return `=${cell.formula}`;
  if (cell.formula && cell.value.startsWith("=")) return cell.value;
  return cell.displayValue ?? cell.value ?? "";
}

export function hasPendingFormulaResults(
  preview: SpreadsheetPreview | null,
  dirty: boolean,
): boolean {
  return Boolean(
    dirty &&
    preview?.sheets.some((sheet) => sheet.rows.some((row) => row.some((cell) => cell.formula))),
  );
}

/** Formatting and pending-result flags describe the saved value, so an edit drops them. */
function clearDerivedCellDisplay(cell: SpreadsheetPreviewCell): void {
  delete cell.displayValue;
  delete cell.valueType;
  delete cell.formulaPending;
}

function withCellValue(
  preview: SpreadsheetPreview,
  sheetIndex: number,
  { row, column }: CellPosition,
  value: string,
): SpreadsheetPreview {
  const next = clonePreview(preview);
  const sheet = next.sheets[sheetIndex] || next.sheets[0];
  if (!sheet) return preview;
  ensureSheetBounds(sheet, row, column);
  const cell = sheet.rows[row - 1][column - 1] || createCell(row, column);
  clearDerivedCellDisplay(cell);
  cell.value = value;
  if (value.startsWith("=")) cell.formula = value.slice(1);
  else delete cell.formula;
  sheet.rows[row - 1][column - 1] = cell;
  next.activeSheetName = sheet.name;
  return next;
}

/** Most cells one formatting change may cover (the main process allows the same). */
const MAX_FORMAT_CELLS = 50_000;

function appendPatch(patches: SpreadsheetPatch[], patch: SpreadsheetPatch): SpreadsheetPatch[] {
  if (patch.type === "setFormat") {
    // Dragging through a colour picker sends a change per step: keep one per range.
    const last = patches[patches.length - 1];
    if (
      last?.type === "setFormat" &&
      last.sheetId === patch.sheetId &&
      last.startRow === patch.startRow &&
      last.startColumn === patch.startColumn &&
      last.endRow === patch.endRow &&
      last.endColumn === patch.endColumn
    ) {
      return [...patches.slice(0, -1), { ...patch, format: { ...last.format, ...patch.format } }];
    }
    return [...patches, patch];
  }
  if (patch.type !== "setCell") return [...patches, patch];
  const next = patches.filter(
    (entry) =>
      !(
        entry.type === "setCell" &&
        entry.sheetId === patch.sheetId &&
        entry.row === patch.row &&
        entry.column === patch.column
      ),
  );
  return [...next, patch];
}

function normalizeRange(range: CellRange | null): CellRange | null {
  if (!range) return null;
  return {
    start: {
      row: Math.min(range.start.row, range.end.row),
      column: Math.min(range.start.column, range.end.column),
    },
    end: {
      row: Math.max(range.start.row, range.end.row),
      column: Math.max(range.start.column, range.end.column),
    },
  };
}

function cellIsInRange(range: CellRange | null, row: number, column: number): boolean {
  const normalized = normalizeRange(range);
  if (!normalized) return false;
  return (
    row >= normalized.start.row &&
    row <= normalized.end.row &&
    column >= normalized.start.column &&
    column <= normalized.end.column
  );
}

function buildFallbackPreview(data: ViewerData): SpreadsheetPreview | null {
  if (!data.content) return null;
  const sheets = data.content.split("\n\n").map((block) => {
    const lines = block.split("\n");
    const hasSheetHeader = lines[0]?.startsWith("## Sheet: ");
    const name = hasSheetHeader ? lines[0].replace("## Sheet: ", "") : "Sheet";
    const rowLines = hasSheetHeader ? lines.slice(1) : lines;
    const rawRows = rowLines.filter((line) => line.length > 0).map((line) => line.split("\t"));
    const columnCount = Math.max(...rawRows.map((row) => row.length), 0);
    return {
      name,
      rowCount: rawRows.length,
      columnCount,
      columnWidths: Array.from({ length: columnCount }, () => 12),
      rows: rawRows.map((row, rowIndex) =>
        Array.from({ length: columnCount }, (_, columnIndex) => ({
          address: `${spreadsheetColumnLetter(columnIndex)}${rowIndex + 1}`,
          row: rowIndex + 1,
          column: columnIndex + 1,
          value: row[columnIndex] || "",
        })),
      ),
    };
  });
  return {
    activeSheetName: sheets[0]?.name,
    sheetCount: sheets.length,
    sheets,
  };
}

export function SpreadsheetArtifactViewer({
  filePath,
  workspacePath,
  mode,
  onClose,
  onFullscreen,
  onExitFullscreen,
  onSendMessage,
  selectedModelLabel,
  selectedModel,
  selectedProvider,
  selectedReasoningEffort,
  availableModels = [],
  availableProviders = [],
  workspaceId,
  taskId,
  onModelChange,
  onOpenSettings,
  turnContext,
  refreshKey,
  onUnsavedChange,
}: SpreadsheetArtifactViewerProps) {
  const { t, language } = useTranslation();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [fileData, setFileData] = useState<ViewerData | null>(null);
  const [workbookSession, setWorkbookSession] = useState<SpreadsheetWorkbookSession | null>(null);
  const [editablePreview, setEditablePreview] = useState<SpreadsheetPreview | null>(null);
  const [pendingPatches, setPendingPatches] = useState<SpreadsheetPatch[]>([]);
  const [activeSheetIndex, setActiveSheetIndex] = useState(0);
  const [selectedCell, setSelectedCell] = useState<CellPosition | null>({
    row: 1,
    column: 1,
  });
  const [selectedRange, setSelectedRange] = useState<CellRange | null>({
    start: { row: 1, column: 1 },
    end: { row: 1, column: 1 },
  });
  // True once the user clicks or moves to a cell: the next request points at that selection.
  const [selectionPointed, setSelectionPointed] = useState(false);
  const [editingCell, setEditingCell] = useState<CellPosition | null>(null);
  const [editingValue, setEditingValue] = useState("");
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const refresh = useArtifactRefresh(
    filePath,
    refreshKey,
    dirty || editingCell !== null,
    saving,
    onUnsavedChange,
  );
  const [saveMessage, setSaveMessage] = useState<
    string | { key: "artifactViewer.copied" | "artifactViewer.saved" }
  >("");
  const [zoom, setZoom] = useState<(typeof ZOOM_OPTIONS)[number]>(100);
  const [fullscreenMessage, setFullscreenMessage] = useState("");
  const [fullscreenSending, setFullscreenSending] = useState(false);
  const [fullscreenAttachments, setFullscreenAttachments] = useState<
    PendingSpreadsheetAttachment[]
  >([]);
  const [attachmentError, setAttachmentError] = useState("");
  const [voiceNotice, setVoiceNotice] = useState("");
  const [turnContextExpanded, setTurnContextExpanded] = useState(false);
  const gridRef = useRef<HTMLDivElement | null>(null);
  const editingDraftRef = useRef<{ position: CellPosition; value: string } | null>(null);
  const fileName = fileData?.fileName || getFileName(filePath);
  const voiceInput = useVoiceInput({
    onTranscript: (text) => {
      setVoiceNotice("");
      setFullscreenMessage((current) => (current ? `${current} ${text}` : text));
    },
    onError: (message) => {
      setVoiceNotice(message);
    },
    onNotConfigured: () => {
      setVoiceNotice(translate(getLanguage(), "conversation.composer.voiceNotConfigured"));
      onOpenSettings?.("voice");
    },
  });

  useEffect(() => {
    let cancelled = false;
    let openedSessionId: string | null = null;
    setLoading(true);
    setError(null);
    setFileData(null);
    setWorkbookSession(null);
    setEditablePreview(null);
    setPendingPatches([]);
    setActiveSheetIndex(0);
    setSelectedCell({ row: 1, column: 1 });
    setSelectedRange({ start: { row: 1, column: 1 }, end: { row: 1, column: 1 } });
    setSelectionPointed(false);
    setEditingCell(null);
    editingDraftRef.current = null;
    setDirty(false);
    setSaveMessage("");

    const loadLegacyPreview = async () => {
      const result = await window.electronAPI.readFileForViewer(filePath, workspacePath);
      if (cancelled) return;
      if (!result.success || !result.data) {
        setError(result.error || translate(getLanguage(), "spreadsheetEditor.loadFailed"));
        return;
      }
      if (result.data.fileType !== "xlsx" && result.data.fileType !== "csv") {
        setError(translate(getLanguage(), "spreadsheetEditor.notSpreadsheet"));
        return;
      }
      setFileData(result.data);
    };

    const loadWorkbook = async () => {
      if (!window.electronAPI.openSpreadsheetWorkbook) {
        await loadLegacyPreview();
        return;
      }
      const result = await window.electronAPI.openSpreadsheetWorkbook({
        filePath,
        workspacePath,
        workspaceId,
      });
      if (cancelled) {
        if (result.session?.sessionId) {
          void window.electronAPI.closeSpreadsheetWorkbook({
            sessionId: result.session.sessionId,
          });
        }
        return;
      }
      if (!result.success || !result.session || !result.preview) {
        await loadLegacyPreview();
        return;
      }
      openedSessionId = result.session.sessionId;
      setWorkbookSession(result.session);
      setFileData({
        path: result.session.filePath,
        fileName: result.session.fileName,
        fileType: result.session.format === "xlsx" ? "xlsx" : "csv",
        content: null,
        size: 0,
        spreadsheetPreview: result.preview,
      });
    };

    loadWorkbook()
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(
          err instanceof Error
            ? err.message
            : translate(getLanguage(), "spreadsheetEditor.loadFailed"),
        );
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
      if (openedSessionId && window.electronAPI.closeSpreadsheetWorkbook) {
        void window.electronAPI.closeSpreadsheetWorkbook({ sessionId: openedSessionId });
      }
    };
  }, [filePath, workspaceId, workspacePath, refresh.loaded]);

  const preview = useMemo(() => {
    if (!fileData) return null;
    return fileData.spreadsheetPreview || buildFallbackPreview(fileData);
  }, [fileData]);

  useEffect(() => {
    setEditablePreview(preview ? clonePreview(preview) : null);
  }, [preview]);

  useEffect(() => {
    if (typeof saveMessage === "string") return;
    const timeout = window.setTimeout(() => {
      setSaveMessage((current) => (current === saveMessage ? "" : current));
    }, 2200);
    return () => window.clearTimeout(timeout);
  }, [saveMessage]);

  const activeSheet =
    editablePreview?.sheets[activeSheetIndex] || editablePreview?.sheets[0] || null;
  const selected =
    activeSheet && selectedCell
      ? activeSheet.rows[selectedCell.row - 1]?.[selectedCell.column - 1] || null
      : null;
  const selectedAddress = selectedCell
    ? `${spreadsheetColumnLetter(selectedCell.column - 1)}${selectedCell.row}`
    : "A1";
  const formulaText = getCellText(selected);
  const zoomScale = zoom / 100;
  const visibleColumnCount = Math.max(
    activeSheet?.columnCount || 0,
    mode === "fullscreen" ? 10 : 4,
  );
  const visibleRowCount = Math.max(activeSheet?.rowCount || 0, mode === "fullscreen" ? 26 : 18);
  const normalizedSelectedRange = normalizeRange(selectedRange);
  const fullscreenLabel =
    mode === "fullscreen" ? t("artifactViewer.exitFullscreen") : t("spreadsheetEditor.fullscreen");
  const formatLabel = getSpreadsheetFormatLabel(fileName);
  const activeSheetId =
    workbookSession?.sheets[activeSheetIndex]?.id || workbookSession?.activeSheetId;
  const isSpreadsheetReadOnly =
    Boolean(editablePreview?.readOnlyReason) ||
    workbookSession?.capabilities.canEditCells === false;
  const isSpreadsheetStructureReadOnly =
    isSpreadsheetReadOnly || workbookSession?.capabilities.canEditStructure === false;
  const pendingFormulaResults = useMemo(
    () => hasPendingFormulaResults(editablePreview, dirty),
    [editablePreview, dirty],
  );

  const queuePatch = (patch: SpreadsheetPatch) => {
    setPendingPatches((current) => appendPatch(current, patch));
  };

  const canFormat =
    !isSpreadsheetReadOnly && workbookSession?.capabilities.canEditFormatting === true;
  const formatAnchorCell = selectedCell
    ? activeSheet?.rows[selectedCell.row - 1]?.[selectedCell.column - 1] || null
    : null;
  const selectedCellsForFormat = useMemo(() => {
    if (!activeSheet || !normalizedSelectedRange) return [];
    const cells: Array<SpreadsheetPreviewCell | null> = [];
    const { start, end } = normalizedSelectedRange;
    for (let row = start.row; row <= end.row && cells.length < 2000; row += 1) {
      for (let column = start.column; column <= end.column && cells.length < 2000; column += 1) {
        cells.push(activeSheet.rows[row - 1]?.[column - 1] || null);
      }
    }
    return cells;
  }, [activeSheet, normalizedSelectedRange]);

  // Formatting from the toolbar: shown at once, saved with the workbook.
  const applyFormat = (format: SpreadsheetCellFormat) => {
    if (saving || !canFormat || !activeSheetId || !normalizedSelectedRange) return;
    const { start, end } = normalizedSelectedRange;
    if ((end.row - start.row + 1) * (end.column - start.column + 1) > MAX_FORMAT_CELLS) {
      setSaveMessage(translate(getLanguage(), "spreadsheetEditor.limitFormat"));
      return;
    }
    queuePatch({
      type: "setFormat",
      sheetId: activeSheetId,
      startRow: start.row,
      startColumn: start.column,
      endRow: end.row,
      endColumn: end.column,
      format,
    });
    setEditablePreview((current) => {
      if (!current) return current;
      const next = clonePreview(current);
      const sheet = next.sheets[activeSheetIndex] || next.sheets[0];
      if (!sheet) return current;
      ensureSheetBounds(sheet, end.row, end.column);
      for (let row = start.row; row <= end.row; row += 1) {
        for (let column = start.column; column <= end.column; column += 1) {
          const cell = sheet.rows[row - 1][column - 1] || createCell(row, column);
          applySpreadsheetCellFormat(cell, format);
          sheet.rows[row - 1][column - 1] = cell;
        }
      }
      return next;
    });
    setDirty(true);
  };

  const cellPatch = (position: CellPosition, value: string): SpreadsheetPatch | null =>
    activeSheetId
      ? {
          type: "setCell",
          sheetId: activeSheetId,
          ...position,
          input: { value, ...(value.startsWith("=") ? { formula: value.slice(1) } : {}) },
        }
      : null;

  const selectCell = (position: CellPosition, extend = false) => {
    commitEditing(false);
    setSelectionPointed(true);
    setSelectedCell(position);
    setSelectedRange((current) => {
      if (!extend) return { start: position, end: position };
      const start = current?.start || selectedCell || position;
      return { start, end: position };
    });
    setEditingCell(null);
    // Cell mouse-down prevents native focus to protect pending edits. Restore
    // focus explicitly so arrows, typing and clipboard shortcuts reach the grid.
    gridRef.current?.focus();
  };

  const selectRange = (range: CellRange, active: CellPosition = range.start) => {
    commitEditing(false);
    setSelectedCell(active);
    setSelectedRange(range);
    setEditingCell(null);
    gridRef.current?.focus();
  };

  const selectColumn = (column: number) => {
    selectRange(
      {
        start: { row: 1, column },
        end: { row: Math.max(activeSheet?.rowCount || visibleRowCount, 1), column },
      },
      { row: 1, column },
    );
  };

  const selectRow = (row: number) => {
    selectRange(
      {
        start: { row, column: 1 },
        end: { row, column: Math.max(activeSheet?.columnCount || visibleColumnCount, 1) },
      },
      { row, column: 1 },
    );
  };

  const selectAllVisibleSheet = () => {
    selectRange({
      start: { row: 1, column: 1 },
      end: {
        row: Math.max(activeSheet?.rowCount || visibleRowCount, 1),
        column: Math.max(activeSheet?.columnCount || visibleColumnCount, 1),
      },
    });
  };

  const getSelectedRangeText = () => {
    if (!activeSheet || !normalizedSelectedRange) return "";
    const lines: string[] = [];
    for (
      let row = normalizedSelectedRange.start.row;
      row <= normalizedSelectedRange.end.row;
      row += 1
    ) {
      const values: string[] = [];
      for (
        let column = normalizedSelectedRange.start.column;
        column <= normalizedSelectedRange.end.column;
        column += 1
      ) {
        values.push(getCellText(activeSheet.rows[row - 1]?.[column - 1] || null));
      }
      lines.push(values.join("\t"));
    }
    return lines.join("\n");
  };

  const copySelectionToClipboard = async () => {
    const text = getSelectedRangeText();
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setSaveMessage({ key: "artifactViewer.copied" });
    } catch {
      setSaveMessage(translate(getLanguage(), "artifactViewer.copyFailed"));
    }
  };

  const updateCellValue = (row: number, column: number, value: string) => {
    if (saving) return;
    if (isSpreadsheetReadOnly) {
      setSaveMessage(translate(getLanguage(), "spreadsheetEditor.readOnly"));
      return;
    }
    const position = { row, column };
    const patch = cellPatch(position, value);
    if (patch) queuePatch(patch);
    setEditablePreview(
      (current) => current && withCellValue(current, activeSheetIndex, position, value),
    );
    setDirty(true);
    setSaveMessage("");
  };

  const startEditing = (position: CellPosition, initialValue?: string) => {
    if (saving) return;
    if (isSpreadsheetReadOnly) {
      setSaveMessage(translate(getLanguage(), "spreadsheetEditor.readOnly"));
      return;
    }
    const cell = activeSheet?.rows[position.row - 1]?.[position.column - 1] || null;
    setSelectedCell(position);
    setSelectedRange({ start: position, end: position });
    editingDraftRef.current = { position, value: initialValue ?? getCellText(cell) };
    setEditingCell(position);
    setEditingValue(initialValue ?? getCellText(cell));
  };

  const commitEditing = (focusGrid = true) => {
    const draft = editingDraftRef.current;
    if (!draft) return;
    // Clear before moving focus: blur can run before React removes the input.
    editingDraftRef.current = null;
    updateCellValue(draft.position.row, draft.position.column, draft.value);
    setEditingCell(null);
    setEditingValue("");
    if (focusGrid) gridRef.current?.focus();
  };

  const cancelEditing = () => {
    editingDraftRef.current = null;
    setEditingCell(null);
    setEditingValue("");
    gridRef.current?.focus();
  };

  const moveSelection = (deltaRow: number, deltaColumn: number) => {
    const current = selectedCell || { row: 1, column: 1 };
    const position = {
      row: Math.max(1, current.row + deltaRow),
      column: Math.max(1, current.column + deltaColumn),
    };
    selectCell(position);
  };

  const addRows = (count = 1) => {
    if (saving) return;
    if (isSpreadsheetStructureReadOnly) {
      setSaveMessage(translate(getLanguage(), "spreadsheetEditor.structureUnavailable"));
      return;
    }
    if (activeSheetId && activeSheet) {
      queuePatch({
        type: "insertRows",
        sheetId: activeSheetId,
        beforeRow: (activeSheet.rowCount || 0) + 1,
        count,
      });
    }
    setEditablePreview((current) => {
      if (!current) return current;
      const next = clonePreview(current);
      const sheet = next.sheets[activeSheetIndex] || next.sheets[0];
      if (!sheet) return current;
      ensureSheetBounds(sheet, (sheet.rowCount || 0) + count, Math.max(sheet.columnCount || 1, 1));
      return next;
    });
    setDirty(true);
  };

  const addColumns = (count = 1) => {
    if (saving) return;
    if (isSpreadsheetStructureReadOnly) {
      setSaveMessage(translate(getLanguage(), "spreadsheetEditor.structureUnavailable"));
      return;
    }
    if ((activeSheet?.columnCount || 0) >= MAX_EDITABLE_COLUMNS) return;
    if (activeSheetId && activeSheet) {
      queuePatch({
        type: "insertColumns",
        sheetId: activeSheetId,
        beforeColumn: (activeSheet.columnCount || 0) + 1,
        count,
      });
    }
    setEditablePreview((current) => {
      if (!current) return current;
      const next = clonePreview(current);
      const sheet = next.sheets[activeSheetIndex] || next.sheets[0];
      if (!sheet) return current;
      if ((sheet.columnCount || 0) >= MAX_EDITABLE_COLUMNS) return current;
      ensureSheetBounds(sheet, Math.max(sheet.rowCount || 1, 1), (sheet.columnCount || 0) + count);
      return next;
    });
    setDirty(true);
  };

  const pasteTabularData = (text: string) => {
    if (saving) return;
    if (isSpreadsheetReadOnly) {
      setSaveMessage(translate(getLanguage(), "spreadsheetEditor.readOnly"));
      return;
    }
    if (!selectedCell || !text.trim()) return;
    const rows = text
      .replace(/\r/g, "")
      .split("\n")
      .filter((line) => line.length > 0);
    const values = rows.map((line) => line.split("\t"));
    if (activeSheetId) {
      queuePatch({
        type: "setRange",
        sheetId: activeSheetId,
        startRow: selectedCell.row,
        startColumn: selectedCell.column,
        values: values.map((row) =>
          row.map((value) => ({
            value,
            ...(value.startsWith("=") ? { formula: value.slice(1) } : {}),
          })),
        ),
      });
    }
    setEditablePreview((current) => {
      if (!current) return current;
      const next = clonePreview(current);
      const sheet = next.sheets[activeSheetIndex] || next.sheets[0];
      if (!sheet) return current;
      ensureSheetBounds(
        sheet,
        selectedCell.row + values.length - 1,
        selectedCell.column + Math.max(...values.map((row) => row.length), 1) - 1,
      );
      values.forEach((rowValues, rowOffset) => {
        rowValues.forEach((value, columnOffset) => {
          const row = selectedCell.row + rowOffset;
          const column = selectedCell.column + columnOffset;
          const cell = sheet.rows[row - 1][column - 1] || createCell(row, column);
          clearDerivedCellDisplay(cell);
          if (value.startsWith("=")) {
            cell.formula = value.slice(1);
            cell.value = value;
          } else {
            delete cell.formula;
            cell.value = value;
          }
          sheet.rows[row - 1][column - 1] = cell;
        });
      });
      return next;
    });
    setDirty(true);
    setSaveMessage("");
  };

  const handleGridKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (editingCell) return;
    if (
      (event.metaKey || event.ctrlKey) &&
      !event.shiftKey &&
      !event.altKey &&
      (event.key.toLowerCase() === "b" || event.key.toLowerCase() === "i") &&
      canFormat
    ) {
      event.preventDefault();
      const key = event.key.toLowerCase() === "b" ? "bold" : "italic";
      applyFormat({ [key]: !allCellsHave(selectedCellsForFormat, key) });
    } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "c") {
      event.preventDefault();
      void copySelectionToClipboard();
    } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "a") {
      event.preventDefault();
      selectAllVisibleSheet();
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      if (event.shiftKey && selectedCell) {
        selectCell({ row: Math.max(1, selectedCell.row - 1), column: selectedCell.column }, true);
      } else {
        moveSelection(-1, 0);
      }
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      if (event.shiftKey && selectedCell) {
        selectCell({ row: selectedCell.row + 1, column: selectedCell.column }, true);
      } else {
        moveSelection(1, 0);
      }
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      if (event.shiftKey && selectedCell) {
        selectCell({ row: selectedCell.row, column: Math.max(1, selectedCell.column - 1) }, true);
      } else {
        moveSelection(0, -1);
      }
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      if (event.shiftKey && selectedCell) {
        selectCell({ row: selectedCell.row, column: selectedCell.column + 1 }, true);
      } else {
        moveSelection(0, 1);
      }
    } else if (event.key === "Enter") {
      event.preventDefault();
      startEditing(selectedCell || { row: 1, column: 1 });
    } else if (event.key === "Backspace" || event.key === "Delete") {
      event.preventDefault();
      const position = selectedCell || { row: 1, column: 1 };
      updateCellValue(position.row, position.column, "");
    } else if (event.key.length === 1 && !event.metaKey && !event.ctrlKey && !event.altKey) {
      event.preventDefault();
      startEditing(selectedCell || { row: 1, column: 1 }, event.key);
    }
  };

  const handleSave = async () => {
    if (!editablePreview || saving) return;
    if (isSpreadsheetReadOnly) {
      setSaveMessage(translate(getLanguage(), "spreadsheetEditor.readOnly"));
      return;
    }
    if (!refresh.confirmSave()) return;
    let previewToSave = editablePreview;
    let patchesToSave = pendingPatches;
    const draft = editingDraftRef.current;
    if (draft) {
      previewToSave = withCellValue(editablePreview, activeSheetIndex, draft.position, draft.value);
      const patch = cellPatch(draft.position, draft.value);
      if (patch) patchesToSave = appendPatch(pendingPatches, patch);
      editingDraftRef.current = null;
      setEditingCell(null);
      setEditingValue("");
      setEditablePreview(previewToSave);
      setPendingPatches(patchesToSave);
      setDirty(true);
    }
    setSaving(true);
    setSaveMessage("");
    try {
      let currentSession = workbookSession;
      if (currentSession && window.electronAPI.saveSpreadsheetWorkbook) {
        if (patchesToSave.length > 0) {
          const applyResult = await window.electronAPI.applySpreadsheetPatches({
            sessionId: currentSession.sessionId,
            patches: patchesToSave,
          });
          if (!applyResult.success) {
            if (applyResult.error === "Spreadsheet session not found") {
              setWorkbookSession(null);
              currentSession = null;
            } else {
              setSaveMessage(
                applyResult.error || translate(getLanguage(), "artifactViewer.saveFailed"),
              );
              return;
            }
          } else {
            // Applied edits already belong to this session, even if writing the file fails.
            setPendingPatches([]);
            if (applyResult.session) {
              setWorkbookSession(applyResult.session);
              currentSession = applyResult.session;
            }
          }
        }
        if (currentSession) {
          const saveResult = await window.electronAPI.saveSpreadsheetWorkbook({
            sessionId: currentSession.sessionId,
          });
          if (!saveResult.success) {
            if (saveResult.error === "Spreadsheet session not found") {
              setWorkbookSession(null);
            } else {
              setSaveMessage(
                saveResult.error || translate(getLanguage(), "artifactViewer.saveFailed"),
              );
              return;
            }
          } else {
            if (saveResult.session) setWorkbookSession(saveResult.session);
            if (saveResult.preview) {
              setFileData((current) => ({
                path: current?.path || filePath,
                fileName: current?.fileName || getFileName(filePath),
                fileType: current?.fileType === "csv" ? "csv" : "xlsx",
                content: null,
                size: saveResult.size || current?.size || 0,
                spreadsheetPreview: saveResult.preview,
              }));
              setEditablePreview(saveResult.preview);
            }
            setPendingPatches([]);
            setDirty(false);
            setSaveMessage({ key: "artifactViewer.saved" });
            return;
          }
        }
      }
      const result = await window.electronAPI.updateSpreadsheetFile({
        filePath: fileData?.path || filePath,
        workspacePath,
        preview: previewToSave,
      });
      if (!result.success || !result.data) {
        setSaveMessage(result.error || translate(getLanguage(), "artifactViewer.saveFailed"));
        return;
      }
      setFileData(result.data);
      setEditablePreview(result.data.spreadsheetPreview || previewToSave);
      setPendingPatches([]);
      setDirty(false);
      setSaveMessage({ key: "artifactViewer.saved" });
    } catch (err: unknown) {
      setSaveMessage(
        err instanceof Error ? err.message : translate(getLanguage(), "artifactViewer.saveFailed"),
      );
    } finally {
      setSaving(false);
    }
  };

  const handleAttachFiles = useCallback(async () => {
    try {
      setAttachmentError("");
      const files = await window.electronAPI.selectFiles(workspacePath);
      if (!files || files.length === 0) return;
      setFullscreenAttachments((current) => [
        ...current,
        ...files.map((file) => ({
          ...file,
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        })),
      ]);
    } catch {
      setAttachmentError(translate(getLanguage(), "conversation.attachments.failedToAdd"));
    }
  }, [workspacePath]);

  const removeAttachment = useCallback((id: string) => {
    setFullscreenAttachments((current) => current.filter((attachment) => attachment.id !== id));
  }, []);

  const buildMessageWithAttachments = useCallback(
    async (message: string) => {
      if (fullscreenAttachments.length === 0) {
        return { message, images: undefined as ImageAttachment[] | undefined };
      }

      const importedAttachments = workspaceId
        ? await window.electronAPI.importFilesToWorkspace({
            workspaceId,
            files: fullscreenAttachments.map((attachment) => attachment.path),
          })
        : [];

      const attachmentLines =
        importedAttachments.length > 0
          ? importedAttachments.map(
              (attachment) => `- ${attachment.fileName} (${attachment.relativePath})`,
            )
          : fullscreenAttachments.map((attachment) => `- ${attachment.name} (${attachment.path})`);

      const base = message || "Please review the attached files.";
      const attachedMessage = `${base}\n\n${ATTACHED_FILES_LIST_HEADER}\n${attachmentLines.join("\n")}`;
      const images = fullscreenAttachments.filter(isImageAttachment).map((attachment) => ({
        filePath: attachment.path,
        mimeType: attachment.mimeType as ImageAttachment["mimeType"],
        filename: attachment.name,
        sizeBytes: attachment.size,
      }));

      return {
        message: attachedMessage,
        images: images.length > 0 ? images : undefined,
      };
    },
    [fullscreenAttachments, workspaceId],
  );

  // The cells a request points at: the selection, once the user has chosen one.
  const pointedRange =
    mode === "fullscreen" &&
    selectionPointed &&
    taskId &&
    activeSheet &&
    normalizedSelectedRange &&
    typeof window.electronAPI?.createAnnotation === "function"
      ? normalizedSelectedRange
      : null;

  const handleFullscreenSend = async () => {
    const message = fullscreenMessage.trim();
    if ((!message && fullscreenAttachments.length === 0) || !onSendMessage || fullscreenSending)
      return;
    const submittedDraft = fullscreenMessage;
    const submittedAttachments = fullscreenAttachments;
    setFullscreenSending(true);
    try {
      setAttachmentError("");
      if (pointedRange && taskId && activeSheet && message) {
        // Point at the result: the agent gets the cells, their values, and the revision of the
        // file, and the change it makes can be undone from the task.
        try {
          await window.electronAPI.createAnnotation(
            buildSpreadsheetPointerAnnotation({
              taskId,
              workspaceId,
              filePath: fileData?.path || filePath,
              sheetName: activeSheet.name,
              range: pointedRange,
              cellText: (row, column) =>
                getCellText(activeSheet.rows[row - 1]?.[column - 1] || null),
              request: message,
            }),
          );
          setSelectionPointed(false);
        } catch {
          // The request still goes out, without the pointed cells.
        }
      }
      const payload = await buildMessageWithAttachments(message);
      const accepted = await onSendMessage(payload.message, payload.images);
      if (accepted === false) throw new Error("Artifact follow-up was rejected");
      setFullscreenMessage((current) => (current === submittedDraft ? "" : current));
      setFullscreenAttachments((current) =>
        current.filter((attachment) => !submittedAttachments.includes(attachment)),
      );
    } catch {
      setAttachmentError(translate(getLanguage(), "artifactViewer.sendFailed"));
    } finally {
      setFullscreenSending(false);
    }
  };

  return (
    <section lang={language} className={`spreadsheet-viewer spreadsheet-viewer-${mode}`}>
      <div className="spreadsheet-viewer-tabbar">
        <div className="spreadsheet-viewer-tab">
          <span className="spreadsheet-viewer-file-icon" aria-hidden="true">
            <FileTypeIcon kind="spreadsheet" />
          </span>
          <span className="spreadsheet-viewer-tab-title">{fileName}</span>
        </div>
        <button
          type="button"
          className="spreadsheet-viewer-header-fullscreen"
          onClick={mode === "fullscreen" ? onExitFullscreen : onFullscreen}
          title={fullscreenLabel}
          aria-label={fullscreenLabel}
        >
          {mode === "fullscreen" ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
        </button>
        <button
          type="button"
          className="spreadsheet-viewer-close"
          disabled={saving}
          onClick={() =>
            requestArtifactClose({
              fileName,
              hasUnsavedChanges: dirty || editingDraftRef.current !== null,
              saving,
              onClose,
            })
          }
          title={t("spreadsheetEditor.close")}
        >
          <X size={17} />
        </button>
      </div>

      <div className="spreadsheet-viewer-titlebar">
        <div className="spreadsheet-viewer-format">{formatLabel}</div>
        <label className="spreadsheet-viewer-zoom" title={t("spreadsheetEditor.zoom")}>
          <select
            value={zoom}
            onChange={(event) => {
              const nextZoom = Number(event.target.value) as (typeof ZOOM_OPTIONS)[number];
              setZoom(ZOOM_OPTIONS.includes(nextZoom) ? nextZoom : 100);
            }}
          >
            {ZOOM_OPTIONS.map((option) => (
              <option key={option} value={option}>
                {option}%
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="spreadsheet-viewer-tool-btn"
          onClick={() => addRows(1)}
          disabled={saving || isSpreadsheetStructureReadOnly}
          title={
            isSpreadsheetStructureReadOnly
              ? t("spreadsheetEditor.structureUnavailable")
              : t("spreadsheetEditor.addRow")
          }
        >
          {t("spreadsheetEditor.rowShort")}
        </button>
        <button
          type="button"
          className="spreadsheet-viewer-tool-btn"
          onClick={() => addColumns(1)}
          disabled={
            saving ||
            isSpreadsheetStructureReadOnly ||
            (activeSheet?.columnCount || 0) >= MAX_EDITABLE_COLUMNS
          }
          title={
            isSpreadsheetStructureReadOnly
              ? t("spreadsheetEditor.structureUnavailable")
              : t("spreadsheetEditor.addColumn")
          }
        >
          {t("spreadsheetEditor.columnShort")}
        </button>
        <button
          type="button"
          className="spreadsheet-viewer-tool-btn"
          onClick={() => void copySelectionToClipboard()}
          disabled={!normalizedSelectedRange}
          title={t("spreadsheetEditor.copyCells")}
        >
          <Copy size={14} />
          {t("artifactViewer.copy")}
        </button>
        <button
          type="button"
          className="spreadsheet-viewer-save-btn"
          onMouseDown={(event) => {
            if (editingDraftRef.current) event.preventDefault();
          }}
          onClick={handleSave}
          disabled={isSpreadsheetReadOnly || (!dirty && !editingCell) || saving || !editablePreview}
          title={
            isSpreadsheetReadOnly
              ? t("spreadsheetEditor.readOnlyWorkbook")
              : t("spreadsheetEditor.saveWorkbook")
          }
        >
          <Save size={15} />
          {saving ? t("spreadsheetEditor.saving") : t("artifactViewer.save")}
        </button>
        {saveMessage && (
          <div className="spreadsheet-viewer-save-message">
            {typeof saveMessage === "string" ? saveMessage : t(saveMessage.key)}
          </div>
        )}
      </div>

      {canFormat && (
        <SpreadsheetFormatBar
          disabled={saving || !normalizedSelectedRange}
          bold={allCellsHave(selectedCellsForFormat, "bold")}
          italic={allCellsHave(selectedCellsForFormat, "italic")}
          alignment={formatAnchorCell?.horizontalAlignment}
          numFmt={formatAnchorCell?.numFmt}
          fontColor={formatAnchorCell?.fontColor}
          backgroundColor={formatAnchorCell?.backgroundColor}
          onApply={applyFormat}
        />
      )}

      {refresh.notice}
      {editablePreview?.readOnlyReason && (
        <div className="spreadsheet-viewer-calculation-notice" role="status">
          {editablePreview.readOnlyReason}
        </div>
      )}

      {pendingFormulaResults && (
        <div className="spreadsheet-viewer-calculation-notice" role="status">
          {t("spreadsheetEditor.recalculate")}
        </div>
      )}

      <div className="spreadsheet-viewer-formula">
        <span className="spreadsheet-viewer-cell-address">
          {selected?.address || selectedAddress}
        </span>
        <span className="spreadsheet-viewer-fx">{"{ƒ}"}</span>
        <input
          className="spreadsheet-viewer-formula-input"
          value={formulaText}
          placeholder={getWorkbookTitle(fileName)}
          disabled={saving || isSpreadsheetReadOnly}
          onChange={(event) => {
            const position = selectedCell || { row: 1, column: 1 };
            updateCellValue(position.row, position.column, event.target.value);
          }}
        />
      </div>

      <div
        ref={gridRef}
        className="spreadsheet-viewer-grid-wrap"
        tabIndex={0}
        onKeyDown={handleGridKeyDown}
        onPaste={(event) => {
          if (editingCell || saving) return;
          const text = event.clipboardData.getData("text/plain");
          if (!text) return;
          event.preventDefault();
          pasteTabularData(text);
        }}
        onCopy={(event) => {
          const text = getSelectedRangeText();
          if (!text) return;
          event.preventDefault();
          event.clipboardData.setData("text/plain", text);
          setSaveMessage({ key: "artifactViewer.copied" });
        }}
      >
        {loading ? (
          <div className="spreadsheet-viewer-state">{t("spreadsheetEditor.loading")}</div>
        ) : error ? (
          <div className="spreadsheet-viewer-state spreadsheet-viewer-error">{error}</div>
        ) : !activeSheet ? (
          <div className="spreadsheet-viewer-state">{t("spreadsheetEditor.noData")}</div>
        ) : (
          <table
            className="spreadsheet-viewer-grid"
            style={{ "--spreadsheet-zoom": zoomScale } as CSSProperties}
          >
            <thead>
              <tr>
                <th
                  className="spreadsheet-viewer-corner"
                  onClick={selectAllVisibleSheet}
                  title={t("spreadsheetEditor.selectAll")}
                />
                {Array.from({ length: visibleColumnCount }, (_, columnIndex) => (
                  <th
                    key={columnIndex}
                    className={
                      normalizedSelectedRange?.start.column === columnIndex + 1 &&
                      normalizedSelectedRange?.end.column === columnIndex + 1 &&
                      normalizedSelectedRange?.start.row === 1 &&
                      normalizedSelectedRange?.end.row >=
                        Math.max(activeSheet.rowCount || visibleRowCount, 1)
                        ? "spreadsheet-viewer-col-header selected"
                        : "spreadsheet-viewer-col-header"
                    }
                    style={{
                      minWidth: `${Math.max(64, (activeSheet.columnWidths[columnIndex] || 10) * 8) * zoomScale}px`,
                    }}
                    onClick={() => selectColumn(columnIndex + 1)}
                    title={t("spreadsheetEditor.selectColumn", {
                      column: spreadsheetColumnLetter(columnIndex),
                    })}
                  >
                    {spreadsheetColumnLetter(columnIndex)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {Array.from({ length: visibleRowCount }, (_, rowIndex) => {
                const row = activeSheet.rows[rowIndex] || [];
                return (
                  <tr key={rowIndex}>
                    <th
                      className={
                        normalizedSelectedRange?.start.row === rowIndex + 1 &&
                        normalizedSelectedRange?.end.row === rowIndex + 1 &&
                        normalizedSelectedRange?.start.column === 1 &&
                        normalizedSelectedRange?.end.column >=
                          Math.max(activeSheet.columnCount || visibleColumnCount, 1)
                          ? "spreadsheet-viewer-row-header selected"
                          : "spreadsheet-viewer-row-header"
                      }
                      onClick={() => selectRow(rowIndex + 1)}
                      title={t("spreadsheetEditor.selectRow", { row: rowIndex + 1 })}
                    >
                      {rowIndex + 1}
                    </th>
                    {Array.from({ length: visibleColumnCount }, (_, columnIndex) => {
                      const cell = row[columnIndex];
                      const selectedCellActive =
                        selectedCell?.row === rowIndex + 1 &&
                        selectedCell?.column === columnIndex + 1;
                      const rangeSelected = cellIsInRange(
                        normalizedSelectedRange,
                        rowIndex + 1,
                        columnIndex + 1,
                      );
                      return (
                        <td
                          key={columnIndex}
                          className={
                            [
                              rangeSelected ? "range-selected" : "",
                              selectedCellActive ? "selected" : "",
                              cell?.formulaPending || (dirty && cell?.formula)
                                ? "formula-pending"
                                : "",
                            ]
                              .filter(Boolean)
                              .join(" ") || undefined
                          }
                          style={cell ? getCellStyle(cell) : undefined}
                          onMouseDown={(event) => {
                            event.preventDefault();
                            selectCell(
                              { row: rowIndex + 1, column: columnIndex + 1 },
                              event.shiftKey,
                            );
                          }}
                          onMouseEnter={(event) => {
                            if (event.buttons !== 1 || !selectedRange?.start) return;
                            setSelectedCell({ row: rowIndex + 1, column: columnIndex + 1 });
                            setSelectedRange({
                              start: selectedRange.start,
                              end: { row: rowIndex + 1, column: columnIndex + 1 },
                            });
                          }}
                          onDoubleClick={() =>
                            startEditing({ row: rowIndex + 1, column: columnIndex + 1 })
                          }
                          title={
                            dirty && cell?.formula
                              ? t("spreadsheetEditor.resultPending", { formula: cell.formula })
                              : cell?.formulaPending
                                ? t("spreadsheetEditor.noSavedResult", {
                                    formula: String(cell.formula),
                                  })
                                : cell?.formula
                                  ? `=${cell.formula}`
                                  : cell?.value
                          }
                        >
                          {editingCell?.row === rowIndex + 1 &&
                          editingCell?.column === columnIndex + 1 ? (
                            <input
                              className="spreadsheet-viewer-cell-input"
                              value={editingValue}
                              autoFocus
                              onMouseDown={(event) => event.stopPropagation()}
                              onDoubleClick={(event) => event.stopPropagation()}
                              onChange={(event) => {
                                const value = event.target.value;
                                if (editingDraftRef.current) editingDraftRef.current.value = value;
                                setEditingValue(value);
                              }}
                              onBlur={() => commitEditing(false)}
                              onKeyDown={(event) => {
                                if (event.key === "Enter" || event.key === "Tab") {
                                  event.preventDefault();
                                  commitEditing();
                                  if (event.key === "Tab")
                                    moveSelection(0, event.shiftKey ? -1 : 1);
                                } else if (event.key === "Escape") {
                                  event.preventDefault();
                                  cancelEditing();
                                }
                              }}
                            />
                          ) : (
                            getCellDisplayText(cell, dirty)
                          )}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {editablePreview && editablePreview.sheets.length > 1 && (
        <div className="spreadsheet-viewer-sheets">
          {editablePreview.sheets.map((sheet, index) => (
            <button
              key={sheet.name}
              type="button"
              className={index === activeSheetIndex ? "active" : undefined}
              onClick={() => {
                commitEditing(false);
                setActiveSheetIndex(index);
                setSelectedCell({ row: 1, column: 1 });
              }}
            >
              {sheet.name}
            </button>
          ))}
        </div>
      )}
      {mode === "fullscreen" && onSendMessage && (
        <div className="spreadsheet-viewer-fullscreen-controls">
          {turnContext && (
            <div
              className={`spreadsheet-viewer-turn-frame ${
                turnContextExpanded ? "expanded" : "collapsed"
              }`}
            >
              <button
                type="button"
                className="spreadsheet-viewer-turn-header"
                onClick={() => setTurnContextExpanded((current) => !current)}
                aria-expanded={turnContextExpanded}
              >
                <span>{turnContext.statusLabel}</span>
                <ChevronDown size={18} aria-hidden="true" />
              </button>
              {turnContextExpanded && (
                <div className="spreadsheet-viewer-turn-body">
                  <p>{turnContext.summary}</p>
                  {turnContext.secondaryText && (
                    <p className="spreadsheet-viewer-turn-secondary">{turnContext.secondaryText}</p>
                  )}
                  {turnContext.events && turnContext.events.length > 0 && (
                    <div className="spreadsheet-viewer-turn-events">
                      {turnContext.events.map((event) => (
                        <div
                          key={event.id}
                          className={`spreadsheet-viewer-turn-event kind-${event.kind} ${
                            event.tone ? `tone-${event.tone}` : ""
                          }`}
                        >
                          <span className="spreadsheet-viewer-turn-event-text">{event.text}</span>
                        </div>
                      ))}
                    </div>
                  )}
                  <SpreadsheetArtifactCard
                    filePath={turnContext.artifactPath}
                    workspacePath={workspacePath}
                    onOpenViewer={onExitFullscreen}
                  />
                </div>
              )}
            </div>
          )}
          <div className="spreadsheet-viewer-composer">
            {pointedRange && activeSheet && (
              <div className="spreadsheet-viewer-pointer">
                <span>
                  {t("spreadsheetEditor.askingAbout", {
                    range: `${activeSheet.name}!${spreadsheetRangeAddress(pointedRange)}`,
                  })}
                </span>
                <button
                  type="button"
                  className="spreadsheet-viewer-pointer-clear"
                  onClick={() => setSelectionPointed(false)}
                  aria-label={t("spreadsheetEditor.clearReference")}
                  title={t("spreadsheetEditor.clearReference")}
                >
                  <X size={12} aria-hidden="true" />
                </button>
              </div>
            )}
            {(fullscreenAttachments.length > 0 || attachmentError || voiceNotice) && (
              <div className="attachment-panel spreadsheet-viewer-attachment-panel">
                {attachmentError && (
                  <TaskNotice tone="danger">
                    <NoticeMessage title={attachmentError} role="alert" />
                  </TaskNotice>
                )}
                {voiceNotice && (
                  <TaskNotice tone="warning">
                    <NoticeMessage title={voiceNotice} role="status" />
                  </TaskNotice>
                )}
                {fullscreenAttachments.length > 0 && (
                  <div className="attachment-list">
                    {fullscreenAttachments.map((attachment) => (
                      <AttachmentTile
                        key={attachment.id}
                        attachment={attachment}
                        onRemove={() => removeAttachment(attachment.id)}
                        disabled={fullscreenSending}
                      />
                    ))}
                  </div>
                )}
              </div>
            )}
            <div className="input-container spreadsheet-viewer-composer-input">
              <div className="input-row">
                <button
                  type="button"
                  className="attachment-btn attachment-btn-left"
                  title={t("conversation.attachments.attachFiles")}
                  aria-label={t("conversation.attachments.attachFiles")}
                  onClick={() => void handleAttachFiles()}
                  disabled={fullscreenSending}
                >
                  <Plus size={22} aria-hidden="true" />
                </button>
                <div className="mention-autocomplete-wrapper">
                  <textarea
                    className="input-field input-textarea"
                    placeholder={t("artifactViewer.followUp")}
                    value={fullscreenMessage}
                    readOnly={fullscreenSending}
                    rows={1}
                    onChange={(event) => setFullscreenMessage(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" && !event.shiftKey) {
                        event.preventDefault();
                        void handleFullscreenSend();
                      }
                    }}
                  />
                </div>
                <div className="input-actions">
                  {selectedModel &&
                  selectedProvider &&
                  onModelChange &&
                  availableModels.length > 0 ? (
                    <ModelDropdown
                      models={availableModels}
                      selectedModel={selectedModel}
                      selectedProvider={selectedProvider}
                      selectedReasoningEffort={selectedReasoningEffort}
                      providers={availableProviders}
                      onModelChange={onModelChange}
                      onOpenSettings={onOpenSettings}
                      variant="label"
                      align="right"
                    />
                  ) : selectedModelLabel ? (
                    <span className="spreadsheet-viewer-composer-model">{selectedModelLabel}</span>
                  ) : null}
                  <button
                    type="button"
                    className={`voice-input-btn ${voiceInput.state}`}
                    title={
                      voiceInput.state === "idle"
                        ? t("conversation.composer.startVoiceInput")
                        : voiceInput.state === "recording"
                          ? t("conversation.composer.stopRecording")
                          : t("conversation.composer.processing")
                    }
                    onClick={() => void voiceInput.toggleRecording()}
                    disabled={voiceInput.state === "processing" || fullscreenSending}
                  >
                    {voiceInput.state === "processing" ? (
                      <svg
                        width="16"
                        height="16"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        className="voice-processing-spin"
                      >
                        <circle cx="12" cy="12" r="10" />
                        <path d="M12 6v6l4 2" />
                      </svg>
                    ) : voiceInput.state === "recording" ? (
                      <Square size={12} fill="currentColor" strokeWidth={0} aria-hidden="true" />
                    ) : (
                      <Mic size={16} aria-hidden="true" />
                    )}
                    {voiceInput.state === "recording" && (
                      <span
                        className="voice-recording-indicator"
                        style={{ width: `${voiceInput.audioLevel}%` }}
                      />
                    )}
                  </button>
                  <button
                    type="button"
                    className="lets-go-btn lets-go-btn-sm"
                    onClick={() => void handleFullscreenSend()}
                    disabled={
                      (!fullscreenMessage.trim() && fullscreenAttachments.length === 0) ||
                      fullscreenSending
                    }
                    title={t("keyboardShortcut.send.title")}
                  >
                    <ArrowUp size={16} aria-hidden="true" />
                  </button>
                </div>
              </div>
            </div>
            <div className="input-below-actions spreadsheet-viewer-composer-actions">
              <span className="input-status-workspace">
                {t("conversation.composer.workInFolder")}
              </span>
              <span className="input-status-mode">{t("artifactViewer.execute")}</span>
              <span className="input-status-mode">{t("conversation.domains.labels.auto")}</span>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
