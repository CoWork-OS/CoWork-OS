import { useCallback, useEffect, useState } from "react";
import { History, PauseCircle, PlayCircle, RefreshCw } from "lucide-react";
import { hasHostMethods } from "../host/browser-capabilities";
import { translate, type Translator } from "../i18n/catalog";
import { useTranslation } from "../i18n/useTranslation";
import { DesktopOnlyCard } from "./DesktopOnlyCard";
import { ConfirmDialog } from "./ConfirmDialog";
import { ChronicleExcludedApps, ChronicleTimeline } from "./ChronicleTimeline";
import type {
  ChronicleCaptureScope,
  ChronicleCaptureStatus,
  ChronicleSettings,
} from "../../shared/types";

const INTERVAL_OPTIONS = [10, 15, 30, 60];
const RETENTION_OPTIONS = [5, 10, 15, 30];
const MAX_FRAME_OPTIONS = [30, 60, 90, 120];

const DEFAULT_SETTINGS: ChronicleSettings = {
  enabled: false,
  mode: "hybrid",
  paused: false,
  captureIntervalSeconds: 10,
  retentionMinutes: 5,
  maxFrames: 60,
  captureScope: "frontmost_display",
  backgroundGenerationEnabled: true,
  respectWorkspaceMemory: true,
  consentAcceptedAt: null,
  excludedApps: [],
};

function formatScreenStatus(
  status: ChronicleCaptureStatus["screenCaptureStatus"],
  t: Translator,
): string {
  switch (status) {
    case "granted":
      return t("settings.chronicle.granted");
    case "denied":
      return t("settings.chronicle.denied");
    case "not-determined":
      return t("settings.chronicle.notDetermined");
    default:
      return t("settings.chronicle.unknown");
  }
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatTimestamp(timestamp: number | null | undefined, never: string): string {
  if (!timestamp) return never;
  return new Date(timestamp).toLocaleString();
}

function captureScopeLabel(scope: ChronicleCaptureScope, t: Translator): string {
  return scope === "all_displays"
    ? t("settings.chronicle.allDisplays")
    : t("settings.chronicle.frontmostDisplay");
}

/** Turning Chronicle on for the first time waits for the user's consent. */
export function chronicleEnableNeedsConsent(
  current: ChronicleSettings,
  patch: Partial<ChronicleSettings>,
): boolean {
  return Boolean(patch.enabled && !current.enabled && !current.consentAcceptedAt);
}

const CHRONICLE_METHODS = [
  "getChronicleSettings",
  "getChronicleStatus",
  "saveChronicleSettings",
  "openComputerUseScreenRecordingSettings",
  "openComputerUseAccessibilitySettings",
] as const;

/** Chronicle captures this machine's screen, so a browser session shows a note instead. */
export function ChronicleSettingsCard() {
  const { t, language } = useTranslation();
  if (!hasHostMethods(...CHRONICLE_METHODS)) {
    return (
      <DesktopOnlyCard
        icon={<History size={18} strokeWidth={1.5} />}
        title={t("settings.chronicle.title")}
        description={t("settings.chronicle.desktopDescription")}
        lang={language}
      />
    );
  }
  return <ChronicleSettingsPanel />;
}

function ChronicleSettingsPanel() {
  const { t, language } = useTranslation();
  const [settings, setSettings] = useState<ChronicleSettings>(DEFAULT_SETTINGS);
  const [status, setStatus] = useState<ChronicleCaptureStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The change waiting on the consent dialog (turning Chronicle on for the first time). */
  const [consentPatch, setConsentPatch] = useState<Partial<ChronicleSettings> | null>(null);

  const refresh = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const [loadedSettings, loadedStatus] = await Promise.all([
        window.electronAPI.getChronicleSettings(),
        window.electronAPI.getChronicleStatus(),
      ]);
      setSettings(loadedSettings);
      setStatus(loadedStatus);
    } catch (e) {
      setError(
        e instanceof Error ? e.message : translate(language, "settings.chronicle.loadError"),
      );
    } finally {
      setLoading(false);
    }
  }, [language]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const save = async (next: ChronicleSettings) => {
    setSettings(next);
    try {
      setSaving(true);
      setError(null);
      const result = await window.electronAPI.saveChronicleSettings(next);
      setSettings(result.settings);
      setStatus(await window.electronAPI.getChronicleStatus());
    } catch (e) {
      setError(
        e instanceof Error ? e.message : translate(language, "settings.chronicle.saveError"),
      );
    } finally {
      setSaving(false);
    }
  };

  const persist = async (patch: Partial<ChronicleSettings>) => {
    if (chronicleEnableNeedsConsent(settings, patch)) {
      setConsentPatch(patch);
      return;
    }
    await save({ ...settings, ...patch });
  };

  const acceptConsent = () => {
    const patch = consentPatch;
    setConsentPatch(null);
    if (!patch) return;
    void save({
      ...settings,
      ...patch,
      enabled: true,
      paused: false,
      consentAcceptedAt: Date.now(),
    });
  };

  if (loading) {
    return (
      <div className="settings-loading" lang={language}>
        {t("settings.chronicle.loading")}
      </div>
    );
  }

  return (
    <div className="computer-use-settings" lang={language}>
      <div className="settings-section computer-use-settings-heading">
        <h3>
          <span className="computer-use-settings-heading-icon" aria-hidden="true">
            <History size={18} strokeWidth={1.5} />
          </span>
          {t("settings.chronicle.title")}
        </h3>
        <p className="settings-description">{t("settings.chronicle.description")}</p>
      </div>

      {error ? <div className="settings-error">{error}</div> : null}

      <div className="computer-use-status-grid">
        <div className="computer-use-status-card">
          <div className="computer-use-status-title">{t("settings.chronicle.previewStatus")}</div>
          <div
            className={`computer-use-status-value ${
              settings.enabled && !settings.paused ? "ok" : "bad"
            }`}
          >
            {!settings.enabled
              ? t("settings.chronicle.disabled")
              : settings.paused
                ? t("settings.chronicle.paused")
                : t("settings.chronicle.enabled")}
          </div>
          <label className="settings-checkbox">
            <input
              type="checkbox"
              checked={settings.enabled}
              disabled={saving}
              onChange={(event) => void persist({ enabled: event.target.checked })}
            />
            <span>{t("settings.chronicle.turnOn")}</span>
          </label>
          {settings.enabled ? (
            <button
              type="button"
              className="button-secondary"
              disabled={saving}
              onClick={() => void persist({ paused: !settings.paused })}
            >
              {settings.paused ? (
                <>
                  <PlayCircle size={16} strokeWidth={2} /> {t("settings.chronicle.resume")}
                </>
              ) : (
                <>
                  <PauseCircle size={16} strokeWidth={2} /> {t("settings.chronicle.pause")}
                </>
              )}
            </button>
          ) : null}
        </div>

        <div className="computer-use-status-card">
          <div className="computer-use-status-title">{t("settings.chronicle.screenRecording")}</div>
          <div
            className={`computer-use-status-value ${
              status?.screenCaptureStatus === "granted" ? "ok" : "bad"
            }`}
          >
            {formatScreenStatus(status?.screenCaptureStatus || "unknown", t)}
          </div>
          <button
            type="button"
            className="button-secondary"
            onClick={() => void window.electronAPI.openComputerUseScreenRecordingSettings()}
          >
            {t("settings.chronicle.openScreenRecordingSettings")}
          </button>
        </div>

        <div className="computer-use-status-card">
          <div className="computer-use-status-title">{t("settings.chronicle.accessibility")}</div>
          <div
            className={`computer-use-status-value ${status?.accessibilityTrusted ? "ok" : "bad"}`}
          >
            {status?.accessibilityTrusted
              ? t("settings.chronicle.trusted")
              : t("settings.chronicle.notGranted")}
          </div>
          <button
            type="button"
            className="button-secondary"
            onClick={() => void window.electronAPI.openComputerUseAccessibilitySettings()}
          >
            {t("settings.chronicle.openAccessibilitySettings")}
          </button>
        </div>

        <div className="computer-use-status-card">
          <div className="computer-use-status-title">OCR</div>
          <div className={`computer-use-status-value ${status?.ocrAvailable ? "ok" : "bad"}`}>
            {status?.ocrAvailable
              ? t("settings.chronicle.ocrAvailable")
              : t("settings.chronicle.ocrUnavailable")}
          </div>
          <div className="computer-use-session-id">
            {status?.ocrAvailable
              ? t("settings.chronicle.ocrLocal")
              : t("settings.chronicle.ocrInstall")}
          </div>
        </div>
      </div>

      {status?.reason ? <p className="computer-use-restart-hint">{status.reason}</p> : null}

      <div className="settings-section">
        <div className="computer-use-active-row">
          <div>
            <div className="computer-use-status-title">{t("settings.chronicle.recentBuffer")}</div>
            <div className="computer-use-session-id">
              {t(
                (status?.frameCount ?? 0) === 1
                  ? "settings.chronicle.frames.one"
                  : "settings.chronicle.frames.many",
                { count: status?.frameCount ?? 0 },
              )}{" "}
              • {formatBytes(status?.bufferBytes || 0)} •{" "}
              {captureScopeLabel(status?.captureScope || settings.captureScope, t)}
            </div>
            <div className="computer-use-session-id">
              {t("settings.chronicle.lastCapture")}{" "}
              {formatTimestamp(status?.lastCaptureAt, t("settings.chronicle.never"))} •{" "}
              {t("settings.chronicle.lastMemoryGeneration")}{" "}
              {formatTimestamp(status?.lastGeneratedAt, t("settings.chronicle.never"))}
            </div>
            {status?.lastExclusionSkipAt ? (
              <div className="computer-use-session-id">
                {t("settings.chronicle.lastExclusionSkip")}{" "}
                {formatTimestamp(status.lastExclusionSkipAt, t("settings.chronicle.never"))}
              </div>
            ) : null}
          </div>
          <div className="computer-use-active-actions">
            <button
              type="button"
              className="button-secondary"
              onClick={() => void refresh()}
              title={t("settings.chronicle.refreshStatus")}
              aria-label={t("settings.chronicle.refreshChronicleStatus")}
            >
              <RefreshCw size={16} strokeWidth={2} />
            </button>
          </div>
        </div>

        <div className="settings-grid">
          <label className="settings-field">
            <span>{t("settings.chronicle.captureInterval")}</span>
            <select
              value={settings.captureIntervalSeconds}
              disabled={saving}
              onChange={(event) =>
                void persist({ captureIntervalSeconds: Number(event.target.value) })
              }
            >
              {INTERVAL_OPTIONS.map((option) => (
                <option key={option} value={option}>
                  {t(
                    option === 1
                      ? "settings.chronicle.seconds.one"
                      : "settings.chronicle.seconds.many",
                    { count: option },
                  )}
                </option>
              ))}
            </select>
          </label>

          <label className="settings-field">
            <span>{t("settings.chronicle.retentionWindow")}</span>
            <select
              value={settings.retentionMinutes}
              disabled={saving}
              onChange={(event) => void persist({ retentionMinutes: Number(event.target.value) })}
            >
              {RETENTION_OPTIONS.map((option) => (
                <option key={option} value={option}>
                  {t(
                    option === 1
                      ? "settings.chronicle.minutes.one"
                      : "settings.chronicle.minutes.many",
                    { count: option },
                  )}
                </option>
              ))}
            </select>
          </label>

          <label className="settings-field">
            <span>{t("settings.chronicle.frameCap")}</span>
            <select
              value={settings.maxFrames}
              disabled={saving}
              onChange={(event) => void persist({ maxFrames: Number(event.target.value) })}
            >
              {MAX_FRAME_OPTIONS.map((option) => (
                <option key={option} value={option}>
                  {t(
                    option === 1
                      ? "settings.chronicle.frames.one"
                      : "settings.chronicle.frames.many",
                    { count: option },
                  )}
                </option>
              ))}
            </select>
          </label>

          <label className="settings-field">
            <span>{t("settings.chronicle.captureScope")}</span>
            <select
              value={settings.captureScope}
              disabled={saving}
              onChange={(event) =>
                void persist({ captureScope: event.target.value as ChronicleCaptureScope })
              }
            >
              <option value="frontmost_display">{t("settings.chronicle.frontmostDisplay")}</option>
              <option value="all_displays">{t("settings.chronicle.allDisplays")}</option>
            </select>
          </label>
        </div>

        <div className="settings-grid" style={{ marginTop: "12px" }}>
          <label className="settings-checkbox">
            <input
              type="checkbox"
              checked={settings.backgroundGenerationEnabled}
              disabled={saving}
              onChange={(event) =>
                void persist({ backgroundGenerationEnabled: event.target.checked })
              }
            />
            <span>{t("settings.chronicle.backgroundMemories")}</span>
          </label>

          <label className="settings-checkbox">
            <input
              type="checkbox"
              checked={settings.respectWorkspaceMemory}
              disabled={saving}
              onChange={(event) => void persist({ respectWorkspaceMemory: event.target.checked })}
            />
            <span>{t("settings.chronicle.respectMemory")}</span>
          </label>
        </div>

        <p className="settings-description">{t("settings.chronicle.privacyNote")}</p>
      </div>

      <ChronicleExcludedApps
        apps={settings.excludedApps ?? []}
        disabled={saving}
        onRemove={(bundleId) =>
          void save({
            ...settings,
            excludedApps: (settings.excludedApps ?? []).filter((app) => app.bundleId !== bundleId),
          })
        }
      />

      <ChronicleTimeline
        settings={settings}
        onSettingsChange={(next) => {
          setSettings(next);
          void window.electronAPI.getChronicleStatus().then(setStatus, () => undefined);
        }}
      />

      {consentPatch ? (
        <ConfirmDialog
          title={t("settings.chronicle.consentTitle")}
          message={t("settings.chronicle.consentMessage")}
          confirmLabel={t("settings.chronicle.consentConfirm")}
          cancelLabel={t("settings.chronicle.cancel")}
          onConfirm={acceptConsent}
          onCancel={() => setConsentPatch(null)}
          lang={language}
        />
      ) : null}
    </div>
  );
}
