import { useState, useEffect, useRef } from "react";
import { renderRichTemplate } from "../i18n/renderRichTemplate";
import { useTranslation } from "../i18n/useTranslation";

// Types inlined since preload types aren't directly importable in renderer
interface ChatGPTImportProgress {
  phase: "parsing" | "distilling" | "storing" | "done" | "error";
  current: number;
  total: number;
  conversationTitle?: string;
  memoriesCreated: number;
  error?: string;
}

interface ChatGPTImportResult {
  success: boolean;
  cancelled?: boolean;
  memoriesCreated: number;
  conversationsProcessed: number;
  skipped: number;
  errors: string[];
  sourceFileHash: string;
}

type WizardStep = "tutorial" | "select" | "options" | "importing" | "done";

// Cached model from LLM settings (same shape as CachedModelInfo)
interface CachedModel {
  key: string; // The actual model ID for the provider
  displayName: string;
  description: string;
}

// Map providerType → settings field that holds cached models
const CACHED_MODELS_KEY: Record<string, string> = {
  bedrock: "cachedBedrockModels",
  gemini: "cachedGeminiModels",
  openrouter: "cachedOpenRouterModels",
  ollama: "cachedOllamaModels",
  openai: "cachedOpenAIModels",
  groq: "cachedGroqModels",
  xai: "cachedXaiModels",
  kimi: "cachedKimiModels",
  pi: "cachedPiModels",
};

const PROVIDER_LABELS: Record<string, string> = {
  anthropic: "Anthropic",
  bedrock: "AWS Bedrock",
  openai: "OpenAI",
  gemini: "Google Gemini",
  groq: "Groq",
  openrouter: "OpenRouter",
  xai: "xAI",
  ollama: "Ollama",
  azure: "Azure OpenAI",
  kimi: "Kimi",
  pi: "Pi",
};

interface ChatGPTImportWizardProps {
  workspaceId: string;
  onClose: () => void;
  onImportComplete?: () => void;
}

export function ChatGPTImportWizard({
  workspaceId,
  onClose,
  onImportComplete,
}: ChatGPTImportWizardProps) {
  const { t } = useTranslation();
  const [step, setStep] = useState<WizardStep>("tutorial");
  const [filePath, setFilePath] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string>("");
  const [fileSize, setFileSize] = useState<number>(0);
  const [forcePrivate, setForcePrivate] = useState(true);
  const [maxConversations, setMaxConversations] = useState(0);
  const [distillPreset, setDistillPreset] = useState("default");
  const [customModel, setCustomModel] = useState("");
  const [currentProvider, setCurrentProvider] = useState<string>("");
  const [currentModelName, setCurrentModelName] = useState<string>("");
  const [availableModels, setAvailableModels] = useState<CachedModel[]>([]);
  const [progress, setProgress] = useState<ChatGPTImportProgress | null>(null);
  const [result, setResult] = useState<ChatGPTImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const activeImport = useRef<symbol | null>(null);
  const unsubscribeRef = useRef<(() => void) | null>(null);

  // Load available models for the current provider on mount
  useEffect(() => {
    (async () => {
      try {
        const settings = await window.electronAPI.getLLMSettings();
        const providerType = settings?.providerType || "";
        setCurrentProvider(providerType);

        // Get human-readable current model name from DB models
        const dbModels = await window.electronAPI.getLLMModels();
        const current = dbModels?.find((m: { key: string }) => m.key === settings?.modelKey);
        if (current) setCurrentModelName(current.displayName);

        // Get cached models for the current provider (fetched via "Refresh Models" in settings)
        const cacheKey = CACHED_MODELS_KEY[providerType];
        const cached: CachedModel[] | undefined = cacheKey ? settings?.[cacheKey] : undefined;
        if (cached && cached.length > 0) {
          setAvailableModels(cached);
        }
      } catch {
        // Non-critical — defaults will work fine
      }
    })();
  }, []);

  useEffect(() => {
    return () => {
      activeImport.current = null;
      unsubscribeRef.current?.();
      unsubscribeRef.current = null;
    };
  }, []);

  const handleSelectFile = async () => {
    try {
      const files = await window.electronAPI.selectFiles();
      if (files && files.length > 0) {
        const file = files[0];
        if (!file.name.endsWith(".json")) {
          setError(t("settings.memory.chatgpt.selectJsonError"));
          return;
        }
        setFilePath(file.path);
        setFileName(file.name);
        setFileSize(file.size);
        setError(null);
        setStep("options");
      }
    } catch {
      setError(t("settings.memory.chatgpt.selectFileFailed"));
    }
  };

  const handleStartImport = async () => {
    if (!filePath || activeImport.current) return;
    const request = Symbol();
    activeImport.current = request;

    setStep("importing");
    setError(null);
    setResult(null);
    setCancelError(null);
    setProgress(null);
    setCancelling(false);

    try {
      unsubscribeRef.current = window.electronAPI.onChatGPTImportProgress((p) => {
        if (activeImport.current === request) setProgress(p);
      });
      // Resolve distillation model from preset or custom field
      const distillOpts: { distillProvider?: string; distillModel?: string } = {};
      if (distillPreset === "custom") {
        if (customModel.trim()) distillOpts.distillModel = customModel.trim();
      } else if (distillPreset !== "default") {
        // Preset value = the actual model ID from the provider's cached model list
        distillOpts.distillModel = distillPreset;
      }

      const importResult = await window.electronAPI.importChatGPT({
        workspaceId,
        filePath,
        maxConversations,
        minMessages: 2,
        forcePrivate,
        ...distillOpts,
      });

      if (activeImport.current !== request) return;
      setResult(importResult);
      setStep("done");
      if (importResult.success) {
        onImportComplete?.();
      }
    } catch (err) {
      if (activeImport.current === request) {
        setError(
          err instanceof Error
            ? err.message
            : t("settings.memory.chatgpt.importFailedUnexpectedly"),
        );
        setStep("done");
      }
    } finally {
      if (activeImport.current === request) {
        activeImport.current = null;
        unsubscribeRef.current?.();
        unsubscribeRef.current = null;
        setCancelling(false);
      }
    }
  };

  const handleCancel = async () => {
    const request = activeImport.current;
    if (!request || cancelling) return;
    setCancelling(true);
    setCancelError(null);
    let accepted = false;
    try {
      accepted = (await window.electronAPI.cancelChatGPTImport()).cancelled;
    } catch {
      // The import remains active if the host does not accept the request.
    }
    if (activeImport.current === request && !accepted) {
      setCancelError(t("settings.memory.chatgpt.cancelNotStarted"));
      setCancelling(false);
    }
  };

  const formatSize = (bytes: number): string => {
    if (bytes === 0) return "0 B";
    const k = 1024;
    const sizes = ["B", "KB", "MB", "GB"];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + " " + sizes[i];
  };

  return (
    <div className="settings-section">
      <h3 className="settings-section-title">{t("settings.memory.chatgpt.title")}</h3>
      <p className="settings-section-description">{t("settings.memory.chatgpt.description")}</p>

      {/* Step 1: Tutorial */}
      {step === "tutorial" && (
        <div className="chatgpt-import-step">
          <div className="chatgpt-import-tutorial">
            <h4 style={{ margin: "0 0 12px 0", color: "var(--color-text-primary)" }}>
              {t("settings.memory.chatgpt.howToExport")}
            </h4>

            <div className="chatgpt-import-steps">
              <div className="chatgpt-import-step-item">
                <span className="chatgpt-import-step-number">1</span>
                <div>
                  <strong>{t("settings.memory.chatgpt.step1Title")}</strong>
                  <p>
                    {renderRichTemplate(t("settings.memory.chatgpt.step1Body"), {
                      site: <span style={{ color: "var(--color-accent)" }}>chatgpt.com</span>,
                      settings: <strong>{t("settings.memory.chatgpt.settingsWord")}</strong>,
                    })}
                  </p>
                </div>
              </div>

              <div className="chatgpt-import-step-item">
                <span className="chatgpt-import-step-number">2</span>
                <div>
                  <strong>{t("settings.memory.chatgpt.step2Title")}</strong>
                  <p>
                    {renderRichTemplate(t("settings.memory.chatgpt.step2Body"), {
                      dataControls: <strong>{t("settings.memory.chatgpt.dataControls")}</strong>,
                      exportData: <strong>{t("settings.memory.chatgpt.exportData")}</strong>,
                      confirmExport: <strong>{t("settings.memory.chatgpt.confirmExport")}</strong>,
                    })}
                  </p>
                </div>
              </div>

              <div className="chatgpt-import-step-item">
                <span className="chatgpt-import-step-number">3</span>
                <div>
                  <strong>{t("settings.memory.chatgpt.step3Title")}</strong>
                  <p>{t("settings.memory.chatgpt.step3Body")}</p>
                </div>
              </div>

              <div className="chatgpt-import-step-item">
                <span className="chatgpt-import-step-number">4</span>
                <div>
                  <strong>{t("settings.memory.chatgpt.step4Title")}</strong>
                  <p>
                    {renderRichTemplate(t("settings.memory.chatgpt.step4Body"), {
                      file: (
                        <code
                          style={{
                            background: "var(--color-bg-tertiary)",
                            padding: "2px 6px",
                            borderRadius: "4px",
                          }}
                        >
                          conversations.json
                        </code>
                      ),
                    })}
                  </p>
                </div>
              </div>
            </div>

            <div className="chatgpt-import-security-note">
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                style={{ flexShrink: 0, marginTop: "2px" }}
              >
                <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
              </svg>
              <div>
                <strong>{t("settings.memory.chatgpt.securityTitle")}</strong>
                <p style={{ margin: "4px 0 0" }}>{t("settings.memory.chatgpt.securityBody")}</p>
              </div>
            </div>
          </div>

          <div className="chatgpt-import-actions">
            <button
              className="chatgpt-import-btn chatgpt-import-btn-primary"
              onClick={() => setStep("select")}
            >
              {t("settings.memory.chatgpt.ready")}
            </button>
            <button className="chatgpt-import-btn chatgpt-import-btn-secondary" onClick={onClose}>
              {t("settings.memory.common.cancel")}
            </button>
          </div>
        </div>
      )}

      {/* Step 2: File selection */}
      {step === "select" && (
        <div className="chatgpt-import-step">
          <button type="button" className="chatgpt-import-dropzone" onClick={handleSelectFile}>
            <svg
              width="40"
              height="40"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              style={{ color: "var(--color-text-tertiary)" }}
            >
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="17 8 12 3 7 8" />
              <line x1="12" y1="3" x2="12" y2="15" />
            </svg>
            <span
              style={{ margin: "12px 0 4px", color: "var(--color-text-primary)", fontWeight: 500 }}
            >
              {t("settings.memory.chatgpt.selectFile")}
            </span>
            <span style={{ margin: 0, fontSize: "13px", color: "var(--color-text-tertiary)" }}>
              {t("settings.memory.chatgpt.fromExport")}
            </span>
          </button>

          {error && <div className="chatgpt-import-error">{error}</div>}

          <div className="chatgpt-import-actions">
            <button
              className="chatgpt-import-btn chatgpt-import-btn-secondary"
              onClick={() => {
                setStep("tutorial");
                setError(null);
              }}
            >
              {t("settings.memory.common.back")}
            </button>
          </div>
        </div>
      )}

      {/* Step 3: Options */}
      {step === "options" && (
        <div className="chatgpt-import-step">
          <div className="chatgpt-import-file-info">
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              style={{ color: "var(--color-accent)", flexShrink: 0 }}
            >
              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
              <polyline points="14 2 14 8 20 8" />
            </svg>
            <div>
              <div style={{ fontWeight: 500, color: "var(--color-text-primary)" }}>{fileName}</div>
              <div style={{ fontSize: "12px", color: "var(--color-text-tertiary)" }}>
                {formatSize(fileSize)}
              </div>
            </div>
          </div>

          <div className="settings-form-group" style={{ marginTop: "16px" }}>
            <label className="settings-label">
              {t("settings.memory.chatgpt.maxConversations")}
            </label>
            <select
              value={maxConversations}
              onChange={(e) => setMaxConversations(parseInt(e.target.value))}
              className="settings-select"
            >
              <option value="0">{t("settings.memory.chatgpt.allConversations")}</option>
              <option value="50">{t("settings.memory.chatgpt.quickTest")}</option>
              <option value="200">200</option>
              <option value="500">500</option>
              <option value="1000">1000</option>
              <option value="2000">2000</option>
            </select>
            <p className="settings-form-hint">
              {t("settings.memory.chatgpt.maxConversationsHint")}
            </p>
          </div>

          <div className="settings-form-group">
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "flex-start",
                gap: "12px",
              }}
            >
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontWeight: 500, color: "var(--color-text-primary)" }}>
                  {t("settings.memory.chatgpt.markPrivate")}
                </div>
                <p className="settings-form-hint" style={{ marginTop: "4px", marginBottom: 0 }}>
                  {t("settings.memory.chatgpt.markPrivateHint")}
                </p>
              </div>
              <label className="settings-toggle" style={{ flexShrink: 0, marginTop: "2px" }}>
                <input
                  type="checkbox"
                  checked={forcePrivate}
                  onChange={(e) => setForcePrivate(e.target.checked)}
                />
                <span className="toggle-slider" />
              </label>
            </div>
          </div>

          <div className="settings-form-group">
            <label className="settings-label">
              {t("settings.memory.chatgpt.distillationModel")}
            </label>
            <select
              value={distillPreset}
              onChange={(e) => setDistillPreset(e.target.value)}
              className="settings-select"
            >
              <option value="default">
                {currentModelName
                  ? t("settings.memory.chatgpt.useCurrentModelWith", { model: currentModelName })
                  : t("settings.memory.chatgpt.useCurrentModel")}
              </option>
              {/* Show cached models from the user's provider (fetched via Refresh Models in settings) */}
              {availableModels.length > 0 && (
                <optgroup
                  label={t("settings.memory.chatgpt.providerModels", {
                    provider: PROVIDER_LABELS[currentProvider] || currentProvider,
                  })}
                >
                  {availableModels.map((m) => (
                    <option key={m.key} value={m.key}>
                      {m.displayName}
                      {m.description ? ` — ${m.description}` : ""}
                    </option>
                  ))}
                </optgroup>
              )}
              <option value="custom">{t("settings.memory.chatgpt.customModelOption")}</option>
            </select>
            {availableModels.length === 0 &&
              currentProvider &&
              CACHED_MODELS_KEY[currentProvider] && (
                <p
                  className="settings-form-hint"
                  style={{ color: "var(--color-warning, #f59e0b)" }}
                >
                  {t("settings.memory.chatgpt.noCachedModels")}
                </p>
              )}
            <p className="settings-form-hint">{t("settings.memory.chatgpt.distillHint")}</p>
          </div>

          {distillPreset === "custom" && (
            <div className="settings-form-group">
              <label className="settings-label">{t("settings.memory.chatgpt.modelId")}</label>
              <input
                type="text"
                value={customModel}
                onChange={(e) => setCustomModel(e.target.value)}
                placeholder={
                  currentProvider === "bedrock"
                    ? t("settings.memory.chatgpt.modelIdPlaceholderBedrock")
                    : t("settings.memory.chatgpt.modelIdPlaceholder")
                }
                className="settings-input"
                style={{
                  width: "100%",
                  padding: "8px 12px",
                  borderRadius: "6px",
                  border: "1px solid var(--color-border)",
                  background: "var(--color-bg-secondary)",
                  color: "var(--color-text-primary)",
                  fontSize: "13px",
                }}
              />
              <p className="settings-form-hint">
                {t("settings.memory.chatgpt.exactModelId", {
                  provider: PROVIDER_LABELS[currentProvider] || "LLM",
                })}
              </p>
            </div>
          )}

          {error && <div className="chatgpt-import-error">{error}</div>}

          <div className="chatgpt-import-actions">
            <button
              className="chatgpt-import-btn chatgpt-import-btn-primary"
              onClick={handleStartImport}
            >
              {t("settings.memory.chatgpt.startImport")}
            </button>
            <button
              className="chatgpt-import-btn chatgpt-import-btn-secondary"
              onClick={() => {
                setStep("select");
                setFilePath(null);
                setError(null);
              }}
            >
              {t("settings.memory.common.back")}
            </button>
          </div>
        </div>
      )}

      {/* Step 4: Importing */}
      {step === "importing" && (
        <div className="chatgpt-import-step">
          <div className="chatgpt-import-progress">
            <div className="chatgpt-import-progress-header">
              <span style={{ fontWeight: 500, color: "var(--color-text-primary)" }}>
                {progress?.phase === "parsing" && t("settings.memory.chatgpt.parsing")}
                {progress?.phase === "distilling" && t("settings.memory.chatgpt.distilling")}
                {progress?.phase === "storing" && t("settings.memory.chatgpt.storing")}
                {!progress && t("settings.memory.chatgpt.starting")}
              </span>
              {progress && progress.total > 0 && (
                <span style={{ color: "var(--color-text-tertiary)", fontSize: "13px" }}>
                  {progress.current} / {progress.total}
                </span>
              )}
            </div>

            {progress && progress.total > 0 && (
              <div className="chatgpt-import-progress-bar-container">
                <div
                  className="chatgpt-import-progress-bar"
                  style={{ width: `${Math.round((progress.current / progress.total) * 100)}%` }}
                />
              </div>
            )}

            {progress?.conversationTitle && (
              <p
                style={{ margin: "8px 0 0", fontSize: "13px", color: "var(--color-text-tertiary)" }}
              >
                {t("settings.memory.chatgpt.processing", {
                  title: progress.conversationTitle,
                })}
              </p>
            )}

            <div className="chatgpt-import-progress-stats">
              <div>
                <div
                  style={{ fontSize: "20px", fontWeight: 600, color: "var(--color-text-primary)" }}
                >
                  {progress?.memoriesCreated ?? 0}
                </div>
                <div style={{ fontSize: "12px", color: "var(--color-text-tertiary)" }}>
                  {t("settings.memory.chatgpt.memoriesCreated")}
                </div>
              </div>
              <div>
                <div
                  style={{ fontSize: "20px", fontWeight: 600, color: "var(--color-text-primary)" }}
                >
                  {progress?.current ?? 0}
                </div>
                <div style={{ fontSize: "12px", color: "var(--color-text-tertiary)" }}>
                  {t("settings.memory.chatgpt.conversationsProcessed")}
                </div>
              </div>
            </div>
          </div>

          <div className="chatgpt-import-actions" style={{ marginTop: "16px" }}>
            <button
              className="chatgpt-import-btn chatgpt-import-btn-secondary"
              onClick={handleCancel}
              disabled={cancelling}
              style={{ opacity: cancelling ? 0.5 : 1 }}
            >
              {cancelling
                ? t("settings.memory.chatgpt.cancelling")
                : t("settings.memory.chatgpt.cancelImport")}
            </button>
          </div>
          {cancelError && (
            <p className="chatgpt-import-error" role="alert">
              {cancelError}
            </p>
          )}

          <p
            style={{
              fontSize: "13px",
              color: "var(--color-text-tertiary)",
              textAlign: "center",
              margin: "12px 0 0",
            }}
          >
            {t("settings.memory.chatgpt.takeWhile")}
          </p>
        </div>
      )}

      {/* Step 5: Done */}
      {step === "done" && (
        <div className="chatgpt-import-step">
          {result?.success ? (
            <div className="chatgpt-import-result chatgpt-import-result-success">
              <svg
                width="32"
                height="32"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                style={{ color: "var(--color-success, #22c55e)" }}
              >
                <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
                <polyline points="22 4 12 14.01 9 11.01" />
              </svg>
              <h4 style={{ margin: "12px 0 8px", color: "var(--color-text-primary)" }}>
                {t("settings.memory.chatgpt.importComplete")}
              </h4>
              <div className="chatgpt-import-result-stats">
                <div className="chatgpt-import-result-stat">
                  <strong>{result.memoriesCreated}</strong>
                  <span>{t("settings.memory.chatgpt.memoriesCreatedLower")}</span>
                </div>
                <div className="chatgpt-import-result-stat">
                  <strong>{result.conversationsProcessed}</strong>
                  <span>{t("settings.memory.chatgpt.conversationsProcessedLower")}</span>
                </div>
                {result.skipped > 0 && (
                  <div className="chatgpt-import-result-stat">
                    <strong>{result.skipped}</strong>
                    <span>{t("settings.memory.chatgpt.skippedTooShort")}</span>
                  </div>
                )}
              </div>

              <div className="chatgpt-import-security-note" style={{ marginTop: "16px" }}>
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  style={{ flexShrink: 0, marginTop: "2px" }}
                >
                  <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                </svg>
                <div>
                  <strong>{t("settings.memory.chatgpt.securityReminder")}</strong>
                  <p style={{ margin: "4px 0 0" }}>
                    {t("settings.memory.chatgpt.deleteExportNow")}
                  </p>
                </div>
              </div>

              {result.errors.length > 0 && (
                <details style={{ marginTop: "12px", fontSize: "13px" }}>
                  <summary style={{ cursor: "pointer", color: "var(--color-text-secondary)" }}>
                    {t("settings.memory.chatgpt.conversationsHadIssues", {
                      count: result.errors.length,
                    })}
                  </summary>
                  <ul
                    style={{
                      margin: "8px 0",
                      paddingLeft: "20px",
                      color: "var(--color-text-tertiary)",
                    }}
                  >
                    {result.errors.slice(0, 10).map((err, i) => (
                      <li key={i}>{err}</li>
                    ))}
                    {result.errors.length > 10 && (
                      <li>
                        {t("settings.memory.chatgpt.andMore", {
                          count: result.errors.length - 10,
                        })}
                      </li>
                    )}
                  </ul>
                </details>
              )}
            </div>
          ) : (
            <div
              className={`chatgpt-import-result${result?.cancelled ? "" : " chatgpt-import-result-error"}`}
            >
              {!result?.cancelled && (
                <svg
                  width="32"
                  height="32"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  style={{ color: "var(--color-error, #ef4444)" }}
                >
                  <circle cx="12" cy="12" r="10" />
                  <line x1="15" y1="9" x2="9" y2="15" />
                  <line x1="9" y1="9" x2="15" y2="15" />
                </svg>
              )}
              <h4 style={{ margin: "12px 0 8px", color: "var(--color-text-primary)" }}>
                {result?.cancelled
                  ? t("settings.memory.chatgpt.importCancelled")
                  : t("settings.memory.chatgpt.importFailed")}
              </h4>
              {!result?.cancelled && (
                <p style={{ color: "var(--color-text-secondary)", margin: 0 }}>
                  {error || result?.errors?.[0] || t("settings.memory.chatgpt.unexpectedError")}
                </p>
              )}
              {result && result.memoriesCreated > 0 && (
                <p
                  style={{
                    color: "var(--color-text-tertiary)",
                    fontSize: "13px",
                    marginTop: "8px",
                  }}
                >
                  {result.cancelled
                    ? t("settings.memory.chatgpt.createdBeforeCancel", {
                        count: result.memoriesCreated,
                      })
                    : t("settings.memory.chatgpt.createdBeforeError", {
                        count: result.memoriesCreated,
                      })}
                </p>
              )}
            </div>
          )}

          <div className="chatgpt-import-actions">
            <button className="chatgpt-import-btn chatgpt-import-btn-primary" onClick={onClose}>
              {t("settings.memory.common.done")}
            </button>
            {!result?.success && (
              <button
                className="chatgpt-import-btn chatgpt-import-btn-secondary"
                onClick={() => {
                  setStep("select");
                  setResult(null);
                  setError(null);
                  setProgress(null);
                }}
              >
                {t("settings.memory.chatgpt.tryAgain")}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
