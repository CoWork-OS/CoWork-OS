import { useTranslation } from "../i18n/useTranslation";
import { usePositionUpdates } from "../hooks/usePositionUpdates";
import { getFloatingPosition, type FloatingPosition } from "../utils/floating-position";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FileTypeIcon } from "./FileTypeIcon";
import { ArrowUpRight, FolderOpen } from "lucide-react";
import {
  canOpenSpreadsheetInApp,
  getSpreadsheetFormatLabel,
} from "../../shared/spreadsheet-formats";

type SpreadsheetArtifactCardProps = {
  filePath: string;
  workspacePath?: string;
  onOpenViewer?: (path: string) => void;
};

function getFileName(filePath: string): string {
  return filePath.split(/[\\/]/).pop() || filePath;
}

export function SpreadsheetArtifactCard({
  filePath,
  workspacePath,
  onOpenViewer,
}: SpreadsheetArtifactCardProps) {
  const { t, language } = useTranslation();
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuPosition, setMenuPosition] = useState<FloatingPosition | null>(null);
  const actionsRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const fileName = getFileName(filePath);
  const formatLabel = getSpreadsheetFormatLabel(filePath);
  const canOpenInViewer = canOpenSpreadsheetInApp(filePath);

  useEffect(() => {
    if (!menuOpen) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (actionsRef.current?.contains(event.target as Node)) return;
      if (menuRef.current?.contains(event.target as Node)) return;
      setMenuOpen(false);
    };
    window.addEventListener("pointerdown", handlePointerDown);
    return () => window.removeEventListener("pointerdown", handlePointerDown);
  }, [menuOpen]);

  usePositionUpdates(
    menuOpen,
    () => {
      const rect = actionsRef.current?.getBoundingClientRect();
      if (!rect) return;
      const next = getFloatingPosition(
        rect,
        { width: 230, height: menuRef.current?.getBoundingClientRect().height || 200 },
        { width: window.innerWidth, height: window.innerHeight },
      );
      setMenuPosition((current) =>
        current &&
        current.top === next.top &&
        current.left === next.left &&
        current.width === next.width &&
        current.maxHeight === next.maxHeight
          ? current
          : next,
      );
    },
    actionsRef,
    menuRef,
  );

  useEffect(() => {
    if (!menuOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [menuOpen]);

  const handleOpenViewer = () => {
    setMenuOpen(false);
    if (canOpenInViewer && onOpenViewer) {
      onOpenViewer(filePath);
      return;
    }
    void window.electronAPI.openFile(filePath, workspacePath);
  };

  const handleOpenWithApp = (appName: string) => {
    setMenuOpen(false);
    void window.electronAPI
      .openFileWithApp(filePath, workspacePath, appName)
      .catch(() => window.electronAPI.openFile(filePath, workspacePath));
  };

  const handleShowInFinder = () => {
    setMenuOpen(false);
    void window.electronAPI.showInFinder(filePath, workspacePath);
  };

  return (
    <div lang={language} className="spreadsheet-artifact-card">
      <div className="spreadsheet-artifact-icon" aria-hidden="true">
        <FileTypeIcon kind="spreadsheet" />
      </div>
      <button
        type="button"
        className="spreadsheet-artifact-file"
        onClick={handleOpenViewer}
        title={fileName}
      >
        <span className="spreadsheet-artifact-name">{fileName}</span>
        <span className="spreadsheet-artifact-meta">
          {t("artifactViewer.spreadsheetMetadata", { format: formatLabel })}
        </span>
      </button>
      <div className="spreadsheet-artifact-actions" ref={actionsRef}>
        <button
          type="button"
          className="spreadsheet-artifact-open"
          onClick={handleOpenViewer}
          title={t("artifactViewer.openSpreadsheetPreview")}
        >
          <ArrowUpRight size={18} strokeWidth={2} />
          <span>{t("artifactViewer.open")}</span>
        </button>
        <button
          type="button"
          className="spreadsheet-artifact-menu-btn"
          onClick={() => setMenuOpen((current) => !current)}
          title={t("artifactViewer.openOptions")}
          aria-label={t("artifactViewer.openOptions")}
          aria-expanded={menuOpen}
          aria-haspopup="menu"
        >
          <svg
            className="spreadsheet-artifact-chevron-down"
            width="14"
            height="14"
            viewBox="0 0 14 14"
            fill="none"
            aria-hidden="true"
          >
            <path
              d="M3.5 5.25L7 8.75L10.5 5.25"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>
      </div>
      {menuOpen &&
        menuPosition &&
        createPortal(
          <div
            lang={language}
            className="spreadsheet-artifact-menu"
            ref={menuRef}
            role="menu"
            style={{
              position: "fixed",
              top: menuPosition.top,
              left: menuPosition.left,
              right: "auto",
              width: menuPosition.width,
              maxHeight: menuPosition.maxHeight,
              overflowY: "auto",
            }}
          >
            <button
              type="button"
              role="menuitem"
              onClick={() => handleOpenWithApp("Microsoft Excel")}
            >
              <span className="spreadsheet-artifact-app-icon excel">X</span>
              Microsoft Excel
            </button>
            <button type="button" role="menuitem" onClick={() => handleOpenWithApp("Numbers")}>
              <span className="spreadsheet-artifact-app-icon numbers">N</span>
              Numbers
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => handleOpenWithApp("Microsoft Outlook")}
            >
              <span className="spreadsheet-artifact-app-icon outlook">O</span>
              Microsoft Outlook
            </button>
            <div className="spreadsheet-artifact-menu-separator" />
            <button type="button" role="menuitem" onClick={handleShowInFinder}>
              <span className="spreadsheet-artifact-app-icon finder">
                <FolderOpen size={14} />
              </span>
              {t("artifactViewer.openFolder")}
            </button>
          </div>,
          document.body,
        )}
    </div>
  );
}
