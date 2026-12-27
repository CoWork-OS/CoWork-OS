import { useMemo, useState } from "react";
import {
  MEMORY_EXPORT_PROMPT,
  TEXT_MEMORY_IMPORT_CATEGORIES,
  type TextMemoryImportCategory,
} from "../../shared/memory-import-prompt";
import type { CatalogStringKey } from "../i18n/catalog";
import { useTranslation } from "../i18n/useTranslation";
import { ModalDialog } from "./ModalDialog";

interface TextMemoryImportResult {
  success: boolean;
  entriesDetected: number;
  memoriesCreated: number;
  duplicatesSkipped: number;
  truncated: number;
  errors: string[];
  byCategory?: Partial<Record<string, number>>;
  incomplete?: boolean;
}

interface PromptMemoryImportWizardProps {
  workspaceId: string;
  onClose: () => void;
  onImportComplete?: () => void;
}

const PROVIDER_OPTIONS = [
  "ChatGPT",
  "Claude",
  "Gemini",
  "Meta AI",
  "Perplexity",
  "Copilot",
  "Grok",
  "Other",
] as const;

const CATEGORY_LABEL_KEYS: Record<TextMemoryImportCategory, CatalogStringKey> = {
  instructions: "settings.memory.promptImport.category.instructions",
  identity: "settings.memory.promptImport.category.identity",
  career: "settings.memory.promptImport.category.career",
  projects: "settings.memory.promptImport.category.projects",
  preferences: "settings.memory.promptImport.category.preferences",
};

export function PromptMemoryImportWizard({
  workspaceId,
  onClose,
  onImportComplete,
}: PromptMemoryImportWizardProps) {
  const { t } = useTranslation();
  const [provider, setProvider] = useState<string>("ChatGPT");
  const [customProvider, setCustomProvider] = useState<string>("");
  const [pastedText, setPastedText] = useState<string>("");
  const [forcePrivate, setForcePrivate] = useState(true);
  const [copyState, setCopyState] = useState<"idle" | "copied" | "error">("idle");
  const [promptExpanded, setPromptExpanded] = useState(false);
  const [importing, setImporting] = useState(false);
  const [result, setResult] = useState<TextMemoryImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const resolvedProvider = useMemo(() => {
    const value = provider === "Other" ? customProvider.trim() : provider.trim();
    return value || "";
  }, [provider, customProvider]);

  const handleCopyPrompt = async () => {
    try {
      if (navigator?.clipboard?.writeText) {
        await navigator.clipboard.writeText(MEMORY_EXPORT_PROMPT);
      } else {
        const temp = document.createElement("textarea");
        temp.value = MEMORY_EXPORT_PROMPT;
        temp.style.position = "fixed";
        temp.style.left = "-9999px";
        document.body.appendChild(temp);
        temp.focus();
        temp.select();
        const copied = document.execCommand("copy");
        document.body.removeChild(temp);
        if (!copied) throw new Error("Copy failed");
      }
      setCopyState("copied");
      setTimeout(() => setCopyState("idle"), 1500);
    } catch {
      setCopyState("error");
    }
  };

  const handleImport = async () => {
    if (!resolvedProvider) {
      setError(t("settings.memory.promptImport.enterProvider"));
      return;
    }
    if (!pastedText.trim()) {
      setError(t("settings.memory.promptImport.pasteFirst"));
      return;
    }

    setImporting(true);
    setError(null);
    try {
      const importResult = await window.electronAPI.importMemoryFromText({
        workspaceId,
        provider: resolvedProvider,
        pastedText,
        forcePrivate,
      });
      setResult(importResult);
      if (importResult.memoriesCreated > 0) {
        onImportComplete?.();
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t("settings.memory.promptImport.importFailedUnexpectedly"),
      );
    } finally {
      setImporting(false);
    }
  };

  const hasCreatedMemories = (result?.memoriesCreated || 0) > 0;
  const categoryBreakdown = TEXT_MEMORY_IMPORT_CATEGORIES.map((category) => ({
    category,
    count: result?.byCategory?.[category] ?? 0,
  })).filter((item) => item.count > 0);

  return (
    <div className="mcp-modal-overlay" onClick={onClose}>
      <ModalDialog
        onClose={onClose}
        className="mcp-modal memory-text-import-modal"
        aria-labelledby="memory-text-import-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mcp-modal-header">
          <h3 id="memory-text-import-title">{t("settings.memory.promptImport.title")}</h3>
          <button
            className="mcp-modal-close"
            onClick={onClose}
            aria-label={t("settings.memory.promptImport.closeAria")}
          >
            ✕
          </button>
        </div>
        <div className="mcp-modal-content">
          {!result && (
            <ol className="memory-text-import-steps">
              <li className="memory-text-import-step">
                <span className="chatgpt-import-step-number" aria-hidden="true">
                  1
                </span>
                <div className="memory-text-import-step-body">
                  <div className="memory-text-import-step-title">
                    {t("settings.memory.promptImport.step1Title")}
                  </div>
                  <div
                    className={`memory-text-import-prompt${promptExpanded ? " is-expanded" : ""}`}
                  >
                    <pre tabIndex={0} aria-label={t("settings.memory.promptImport.promptAria")}>
                      {MEMORY_EXPORT_PROMPT}
                    </pre>
                    <div className="memory-text-import-prompt-actions">
                      <button
                        type="button"
                        className="settings-button"
                        onClick={() => setPromptExpanded((value) => !value)}
                      >
                        {promptExpanded
                          ? t("settings.memory.promptImport.collapse")
                          : t("settings.memory.promptImport.showAll")}
                      </button>
                      <button type="button" className="settings-button" onClick={handleCopyPrompt}>
                        {copyState === "copied"
                          ? t("settings.memory.promptImport.copied")
                          : t("settings.memory.promptImport.copy")}
                      </button>
                    </div>
                  </div>
                  {copyState === "error" && (
                    <span className="memory-text-import-note is-error">
                      {t("settings.memory.promptImport.copyManual")}
                    </span>
                  )}
                </div>
              </li>

              <li className="memory-text-import-step">
                <span className="chatgpt-import-step-number" aria-hidden="true">
                  2
                </span>
                <div className="memory-text-import-step-body">
                  <label
                    className="memory-text-import-step-title"
                    htmlFor="memory-text-import-paste"
                  >
                    {t("settings.memory.promptImport.step2Title")}
                  </label>
                  <textarea
                    id="memory-text-import-paste"
                    className="memory-text-import-paste"
                    value={pastedText}
                    onChange={(e) => setPastedText(e.target.value)}
                    placeholder={t("settings.memory.promptImport.pastePlaceholder")}
                  />
                  <div className="memory-text-import-options">
                    <label className="memory-text-import-option">
                      <span>{t("settings.memory.promptImport.exportedFrom")}</span>
                      <select
                        className="settings-select"
                        value={provider}
                        onChange={(e) => setProvider(e.target.value)}
                      >
                        {PROVIDER_OPTIONS.map((option) => (
                          <option key={option} value={option}>
                            {option === "Other"
                              ? t("settings.memory.promptImport.otherOption")
                              : option}
                          </option>
                        ))}
                      </select>
                    </label>
                    {provider === "Other" && (
                      <input
                        className="settings-input"
                        type="text"
                        value={customProvider}
                        onChange={(e) => setCustomProvider(e.target.value)}
                        placeholder={t("settings.memory.promptImport.assistantName")}
                        aria-label={t("settings.memory.promptImport.assistantName")}
                      />
                    )}
                    <label className="memory-text-import-option">
                      <input
                        type="checkbox"
                        checked={forcePrivate}
                        onChange={(e) => setForcePrivate(e.target.checked)}
                      />
                      <span>{t("settings.memory.promptImport.keepPrivate")}</span>
                    </label>
                  </div>
                </div>
              </li>
            </ol>
          )}

          {!result && error && <div className="chatgpt-import-error">{error}</div>}

          {!result && (
            <div className="memory-text-import-footer">
              <button className="chatgpt-import-btn chatgpt-import-btn-secondary" onClick={onClose}>
                {t("settings.memory.common.cancel")}
              </button>
              <button
                className="chatgpt-import-btn chatgpt-import-btn-primary"
                onClick={handleImport}
                disabled={importing || !pastedText.trim()}
              >
                {importing
                  ? t("settings.memory.promptImport.adding")
                  : t("settings.memory.promptImport.addToMemory")}
              </button>
            </div>
          )}

          {result && (
            <div className="chatgpt-import-step">
              <div
                className={`chatgpt-import-result ${hasCreatedMemories ? "chatgpt-import-result-success" : "chatgpt-import-result-error"}`}
              >
                <h4 className="memory-text-import-result-title">
                  {hasCreatedMemories
                    ? t("settings.memory.promptImport.added")
                    : t("settings.memory.promptImport.noMemoriesAdded")}
                </h4>
                <div className="chatgpt-import-result-stats">
                  <div className="chatgpt-import-result-stat">
                    <strong>{result.entriesDetected}</strong>
                    <span>{t("settings.memory.promptImport.entriesDetected")}</span>
                  </div>
                  <div className="chatgpt-import-result-stat">
                    <strong>{result.memoriesCreated}</strong>
                    <span>{t("settings.memory.promptImport.memoriesCreated")}</span>
                  </div>
                  {result.duplicatesSkipped > 0 && (
                    <div className="chatgpt-import-result-stat">
                      <strong>{result.duplicatesSkipped}</strong>
                      <span>{t("settings.memory.promptImport.skipped")}</span>
                    </div>
                  )}
                  {result.truncated > 0 && (
                    <div className="chatgpt-import-result-stat">
                      <strong>{result.truncated}</strong>
                      <span>{t("settings.memory.promptImport.notImportedLimit")}</span>
                    </div>
                  )}
                </div>
                {categoryBreakdown.length > 0 && (
                  <p className="memory-text-import-note">
                    {categoryBreakdown
                      .map(({ category, count }) => `${count} ${t(CATEGORY_LABEL_KEYS[category])}`)
                      .join(" · ")}
                  </p>
                )}
                {result.incomplete && (
                  <p className="memory-text-import-note">
                    {t("settings.memory.promptImport.incomplete", {
                      provider: resolvedProvider,
                    })}
                  </p>
                )}
                {result.errors.length > 0 && (
                  <p className="memory-text-import-note is-error">{result.errors[0]}</p>
                )}
              </div>

              <div className="chatgpt-import-actions">
                <button className="chatgpt-import-btn chatgpt-import-btn-primary" onClick={onClose}>
                  {t("settings.memory.common.done")}
                </button>
                <button
                  className="chatgpt-import-btn chatgpt-import-btn-secondary"
                  onClick={() => {
                    setResult(null);
                    setPastedText("");
                    setError(null);
                  }}
                >
                  {result.incomplete
                    ? t("settings.memory.promptImport.importRest")
                    : t("settings.memory.promptImport.importAnother")}
                </button>
              </div>
            </div>
          )}
        </div>
      </ModalDialog>
    </div>
  );
}
