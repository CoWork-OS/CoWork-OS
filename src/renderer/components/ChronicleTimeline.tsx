import { useCallback, useEffect, useState } from "react";
import { EyeOff, RefreshCw, Trash2 } from "lucide-react";
import type {
  ChronicleExcludedApp,
  ChronicleSettings,
  ChronicleTimelineFrame,
} from "../../shared/types";
import { translate } from "../i18n/catalog";
import { useTranslation } from "../i18n/useTranslation";
import { ConfirmDialog } from "./ConfirmDialog";

function formatFrameTime(timestamp: number): string {
  return new Date(timestamp).toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function isExcluded(apps: readonly ChronicleExcludedApp[], bundleId: string | undefined): boolean {
  if (!bundleId) return false;
  const key = bundleId.toLowerCase();
  return apps.some((app) => app.bundleId.toLowerCase() === key);
}

/** Apps Chronicle never captures; removing one lets Chronicle capture it again. */
export function ChronicleExcludedApps({
  apps,
  disabled,
  onRemove,
}: {
  apps: readonly ChronicleExcludedApp[];
  disabled: boolean;
  onRemove: (bundleId: string) => void;
}) {
  const { t, language } = useTranslation();
  return (
    <div
      className="settings-section chronicle-excluded"
      aria-label={t("settings.chronicle.excludedAria")}
      lang={language}
    >
      <div className="computer-use-status-title">{t("settings.chronicle.neverCapture")}</div>
      <p className="settings-description">{t("settings.chronicle.excludedDescription")}</p>
      {apps.length === 0 ? (
        <div className="chronicle-excluded-empty">{t("settings.chronicle.noAppsExcluded")}</div>
      ) : (
        <ul className="chronicle-excluded-list">
          {apps.map((app) => (
            <li key={app.bundleId} className="chronicle-excluded-app">
              <span className="chronicle-excluded-app-text">
                <span className="chronicle-excluded-app-name">{app.name}</span>
                <span className="chronicle-excluded-app-id">{app.bundleId}</span>
              </span>
              <button
                type="button"
                className="button-secondary chronicle-small-button"
                onClick={() => onRemove(app.bundleId)}
                disabled={disabled}
                aria-label={t("settings.chronicle.captureAgainAria", { name: app.name })}
              >
                {t("settings.chronicle.remove")}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * The recent-screen buffer as a timeline, newest first: what Chronicle has seen in the last
 * few minutes, with Delete for one frame and "Don't capture" for the app it shows.
 */
export function ChronicleTimeline({
  settings,
  onSettingsChange,
}: {
  settings: ChronicleSettings;
  onSettingsChange: (next: ChronicleSettings) => void;
}) {
  const { t, language } = useTranslation();
  const [frames, setFrames] = useState<ChronicleTimelineFrame[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);

  const load = useCallback(async () => {
    try {
      setError(null);
      setFrames(await window.electronAPI.listChronicleTimeline({ limit: 60 }));
    } catch {
      setFrames([]);
      setError(translate(language, "settings.chronicle.timelineLoadError"));
    }
  }, [language]);

  useEffect(() => {
    void load();
  }, [load, settings.enabled, settings.paused]);

  const run = async (key: string, action: () => Promise<void>) => {
    setBusy(key);
    setError(null);
    try {
      await action();
    } catch {
      setError(translate(language, "settings.chronicle.timelineActionError"));
    } finally {
      setBusy(null);
      void load();
    }
  };

  const exclude = (frame: ChronicleTimelineFrame) =>
    run(`exclude:${frame.bundleId}`, async () => {
      if (!frame.bundleId) return;
      const result = await window.electronAPI.excludeChronicleApp({
        bundleId: frame.bundleId,
        name: frame.appName,
      });
      onSettingsChange(result.settings);
    });

  return (
    <div
      className="settings-section chronicle-timeline"
      aria-label={t("settings.chronicle.timelineAria")}
      lang={language}
    >
      <div className="computer-use-active-row">
        <div>
          <div className="computer-use-status-title">{t("settings.chronicle.recentTimeline")}</div>
          <div className="computer-use-session-id">
            {t(
              settings.retentionMinutes === 1
                ? "settings.chronicle.timelineWindow.one"
                : "settings.chronicle.timelineWindow.many",
              { count: settings.retentionMinutes },
            )}{" "}
            {t("settings.chronicle.timelineRetention")}
          </div>
        </div>
        <div className="computer-use-active-actions">
          <button
            type="button"
            className="button-secondary"
            onClick={() => void load()}
            aria-label={t("settings.chronicle.refreshTimelineAria")}
            title={t("settings.chronicle.refresh")}
          >
            <RefreshCw size={16} strokeWidth={2} />
          </button>
          <button
            type="button"
            className="button-secondary"
            onClick={() => setConfirmClear(true)}
            disabled={!frames || frames.length === 0 || busy !== null}
          >
            {t("settings.chronicle.clearTimeline")}
          </button>
        </div>
      </div>

      {error ? <p className="chronicle-timeline-error">{error}</p> : null}

      {frames === null ? null : frames.length === 0 ? (
        <div className="chronicle-timeline-empty">
          {settings.enabled && !settings.paused
            ? t("settings.chronicle.nothingCaptured")
            : t("settings.chronicle.chronicleOff")}
        </div>
      ) : (
        <ol className="chronicle-timeline-list">
          {frames.map((frame) => {
            const excluded = isExcluded(settings.excludedApps, frame.bundleId);
            return (
              <li key={frame.id} className="chronicle-timeline-frame">
                {frame.thumbnailDataUrl ? (
                  <img
                    className="chronicle-timeline-thumb"
                    src={frame.thumbnailDataUrl}
                    alt={t("settings.chronicle.screenWithAppAria", { name: frame.appName })}
                  />
                ) : (
                  <div className="chronicle-timeline-thumb chronicle-timeline-thumb-missing" />
                )}
                <div className="chronicle-timeline-text">
                  <div className="chronicle-timeline-app">{frame.appName}</div>
                  <div className="chronicle-timeline-title" title={frame.windowTitle}>
                    {frame.windowTitle}
                  </div>
                  <time
                    className="chronicle-timeline-time"
                    dateTime={new Date(frame.capturedAt).toISOString()}
                  >
                    {formatFrameTime(frame.capturedAt)}
                  </time>
                </div>
                <div className="chronicle-timeline-actions">
                  {frame.bundleId && !excluded ? (
                    <button
                      type="button"
                      className="button-secondary chronicle-small-button"
                      onClick={() => void exclude(frame)}
                      disabled={busy !== null}
                      title={t("settings.chronicle.neverCaptureTitle", { name: frame.appName })}
                    >
                      <EyeOff size={14} strokeWidth={2} aria-hidden="true" />
                      {t("settings.chronicle.dontCapture", { name: frame.appName })}
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="button-secondary chronicle-small-button"
                    onClick={() =>
                      void run(`delete:${frame.id}`, async () => {
                        await window.electronAPI.deleteChronicleFrame(frame.id);
                      })
                    }
                    disabled={busy !== null}
                    aria-label={t("settings.chronicle.deleteFrameAria", {
                      time: formatFrameTime(frame.capturedAt),
                    })}
                  >
                    <Trash2 size={14} strokeWidth={2} aria-hidden="true" />
                  </button>
                </div>
              </li>
            );
          })}
        </ol>
      )}

      {confirmClear ? (
        <ConfirmDialog
          title={t("settings.chronicle.clearTimelineTitle")}
          message={t("settings.chronicle.clearTimelineMessage")}
          confirmLabel={t("settings.chronicle.clearTimeline")}
          cancelLabel={t("settings.chronicle.cancel")}
          lang={language}
          onConfirm={() => {
            setConfirmClear(false);
            void run("clear", async () => {
              await window.electronAPI.clearChronicleTimeline();
            });
          }}
          onCancel={() => setConfirmClear(false)}
        />
      ) : null}
    </div>
  );
}
