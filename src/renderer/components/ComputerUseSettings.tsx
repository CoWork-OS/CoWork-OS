import { useCallback, useEffect, useState } from "react";
import { MousePointer2, RefreshCw } from "lucide-react";
import { hasHostMethods } from "../host/browser-capabilities";
import { translate, type Translator } from "../i18n/catalog";
import { useTranslation } from "../i18n/useTranslation";
import { DesktopOnlyCard } from "./DesktopOnlyCard";
import { AndroidPhoneSettings } from "./AndroidPhoneSettings";
import { CuaSpaceSettings } from "./CuaSpaceSettings";

type ScreenStatus = "granted" | "denied" | "not-determined" | "unknown";

interface ComputerUseStatus {
  activeTaskId: string | null;
  platform: string;
  helperPath: string;
  sourcePath: string | null;
  installed: boolean;
  accessibilityTrusted: boolean;
  screenCaptureStatus: ScreenStatus;
  error: string | null;
}

function statusLabel(ok: boolean, t: Translator): string {
  return ok ? t("settings.computerUse.granted") : t("settings.computerUse.notGranted");
}

function screenStatusLabel(s: ScreenStatus, t: Translator): string {
  switch (s) {
    case "granted":
      return t("settings.computerUse.granted");
    case "denied":
      return t("settings.computerUse.denied");
    case "not-determined":
      return t("settings.computerUse.notDetermined");
    default:
      return t("settings.computerUse.unknown");
  }
}

const COMPUTER_USE_METHODS = [
  "getPlatform",
  "getComputerUseStatus",
  "onComputerUseEvent",
  "openComputerUseAccessibilitySettings",
  "openComputerUseScreenRecordingSettings",
  "endComputerUseSession",
] as const;

/** Computer use controls this machine, so a browser session shows a note instead. */
export function ComputerUseSettings() {
  const { t, language } = useTranslation();
  if (!hasHostMethods(...COMPUTER_USE_METHODS)) {
    return (
      <DesktopOnlyCard
        icon={<MousePointer2 size={18} strokeWidth={1.5} />}
        title={t("settings.computerUse.desktopTitle")}
        description={t("settings.computerUse.desktopDescription")}
        lang={language}
      />
    );
  }
  return <ComputerUseSettingsPanel />;
}

function ComputerUseSettingsPanel() {
  const { t, language } = useTranslation();
  const [platform, setPlatform] = useState<string>("");
  const [status, setStatus] = useState<ComputerUseStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [ending, setEnding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cuaSpaceEnabled, setCuaSpaceEnabled] = useState(false);

  const isMac = platform === "darwin";
  const isWindows = platform === "win32";

  const refresh = useCallback(async () => {
    try {
      setError(null);
      const plat = await window.electronAPI.getPlatform();
      setPlatform(plat);
      const s = await window.electronAPI.getComputerUseStatus();
      setStatus({
        ...s,
        screenCaptureStatus: s.screenCaptureStatus as ScreenStatus,
      });
    } catch (e) {
      setError(
        e instanceof Error ? e.message : translate(language, "settings.computerUse.loadError"),
      );
    } finally {
      setLoading(false);
    }
  }, [language]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const off = window.electronAPI.onComputerUseEvent(() => {
      void refresh();
    });
    return off;
  }, [refresh]);

  const openAccessibility = async () => {
    try {
      await window.electronAPI.openComputerUseAccessibilitySettings();
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : translate(language, "settings.computerUse.openSettingsError"),
      );
    }
  };

  const openScreen = async () => {
    try {
      await window.electronAPI.openComputerUseScreenRecordingSettings();
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : translate(language, "settings.computerUse.openSettingsError"),
      );
    }
  };

  const endSession = async () => {
    try {
      setEnding(true);
      await window.electronAPI.endComputerUseSession();
      await refresh();
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : translate(language, "settings.computerUse.endSessionError"),
      );
    } finally {
      setEnding(false);
    }
  };

  if (loading) {
    return (
      <div className="settings-loading" lang={language}>
        {t("settings.computerUse.loading")}
      </div>
    );
  }

  return (
    <div className="computer-use-settings" lang={language}>
      <AndroidPhoneSettings />
      <div className="settings-section computer-use-settings-heading">
        <h3>
          <span className="computer-use-settings-heading-icon" aria-hidden="true">
            <MousePointer2 size={18} strokeWidth={1.5} />
          </span>
          {t("settings.computerUse.desktopTitle")}
        </h3>
        <p className="settings-description">{t("settings.computerUse.headingDescription")}</p>
      </div>

      <div className="computer-use-platform-note">
        {cuaSpaceEnabled
          ? t("settings.computerUse.cuaEnabledNote")
          : t("settings.computerUse.cuaDisabledNote")}
      </div>

      <CuaSpaceSettings onEnabledChange={setCuaSpaceEnabled} />

      {error ? <div className="settings-error">{error}</div> : null}

      {!isMac && !isWindows ? (
        <div className="computer-use-platform-note">
          {t("settings.computerUse.unsupportedLead")} <strong>macOS</strong>{" "}
          {t("settings.computerUse.unsupportedAnd")} <strong>Windows</strong>
          {t("settings.computerUse.unsupportedTail")}
        </div>
      ) : null}

      {isWindows ? (
        <div className="computer-use-platform-note">{t("settings.computerUse.windowsNote")}</div>
      ) : null}

      <div className="computer-use-status-grid">
        <div className="computer-use-status-card">
          <div className="computer-use-status-title">{t("settings.computerUse.helper")}</div>
          <div className={`computer-use-status-value ${status?.installed ? "ok" : "bad"}`}>
            {status?.installed
              ? t("settings.computerUse.installed")
              : t("settings.computerUse.notInstalledYet")}
          </div>
          <div className="computer-use-session-id">
            <code>{status?.helperPath}</code>
          </div>
        </div>

        <div className="computer-use-status-card">
          <div className="computer-use-status-title">
            {isWindows
              ? t("settings.computerUse.inputControl")
              : t("settings.computerUse.accessibility")}
          </div>
          <div
            className={`computer-use-status-value ${status?.accessibilityTrusted ? "ok" : "bad"}`}
          >
            {statusLabel(Boolean(status?.accessibilityTrusted), t)}
          </div>
          {isMac ? (
            <button
              type="button"
              className="button-secondary"
              onClick={() => void openAccessibility()}
            >
              {t("settings.computerUse.openAccessibilitySettings")}
            </button>
          ) : null}
        </div>

        <div className="computer-use-status-card">
          <div className="computer-use-status-title">
            {isWindows
              ? t("settings.computerUse.windowCapture")
              : t("settings.computerUse.screenRecording")}
          </div>
          <div
            className={`computer-use-status-value ${
              status?.screenCaptureStatus === "granted" ? "ok" : "bad"
            }`}
          >
            {screenStatusLabel(status?.screenCaptureStatus ?? "unknown", t)}
          </div>
          {isMac ? (
            <button type="button" className="button-secondary" onClick={() => void openScreen()}>
              {t("settings.computerUse.openScreenRecordingSettings")}
            </button>
          ) : null}
        </div>
      </div>

      {isMac ? (
        <p className="computer-use-restart-hint">
          {t("settings.computerUse.macRestartLead")}{" "}
          <strong>{t("settings.computerUse.macRestartCoWork")}</strong>{" "}
          {t("settings.computerUse.macRestartTail")}
        </p>
      ) : null}

      {status?.sourcePath ? (
        <div className="computer-use-platform-note">
          {t("settings.computerUse.helperSourceBundle")} <code>{status.sourcePath}</code>
        </div>
      ) : null}

      {status?.error ? <div className="settings-error">{status.error}</div> : null}

      <div className="computer-use-active-row">
        <div>
          <div className="computer-use-status-title">{t("settings.computerUse.activeSession")}</div>
          <div className="computer-use-session-id">
            {status?.activeTaskId ? (
              <>
                {t("settings.computerUse.task")} <code>{status.activeTaskId}</code>
              </>
            ) : (
              t("settings.computerUse.none")
            )}
          </div>
        </div>
        <div className="computer-use-active-actions">
          <button
            type="button"
            className="button-secondary"
            onClick={() => void refresh()}
            title={t("settings.computerUse.refreshStatus")}
          >
            <RefreshCw size={16} strokeWidth={2} />
          </button>
          <button
            type="button"
            className="button-secondary"
            disabled={!status?.activeTaskId || ending}
            onClick={() => void endSession()}
          >
            {ending ? t("settings.computerUse.ending") : t("settings.computerUse.endSession")}
          </button>
        </div>
      </div>
    </div>
  );
}
