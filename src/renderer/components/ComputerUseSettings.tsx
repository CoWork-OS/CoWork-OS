import { useCallback, useEffect, useState } from "react";
import { MousePointer2, RefreshCw } from "lucide-react";
import { hasHostMethods } from "../host/browser-capabilities";
import { DesktopOnlyCard } from "./DesktopOnlyCard";
import { AndroidPhoneSettings } from "./AndroidPhoneSettings";
import { CuaSpaceSettings } from "./CuaSpaceSettings";
import type { LinuxDesktopState } from "../../shared/linux-computer-use";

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
  linux: LinuxDesktopState | null;
}

function statusLabel(ok: boolean): string {
  return ok ? "Granted" : "Not granted";
}

function screenStatusLabel(s: ScreenStatus): string {
  switch (s) {
    case "granted":
      return "Granted";
    case "denied":
      return "Denied";
    case "not-determined":
      return "Not determined — open System Settings to allow";
    default:
      return "Unknown";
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

const SESSION_NAMES: Record<LinuxDesktopState["session"], string> = {
  x11: "X11",
  wayland: "Wayland",
  none: "None",
};

/** What computer use can do on this Linux desktop, and what to do when it can't. */
export function LinuxDesktopCards({ state }: { state: LinuxDesktopState }) {
  return (
    <div className="computer-use-status-grid computer-use-linux-desktop">
      <div className="computer-use-status-card computer-use-status-card-wide" role="status">
        <div className="computer-use-status-title">Apps on this computer</div>
        <div className={`computer-use-status-value ${state.kind === "ready" ? "ok" : "bad"}`}>
          {state.title}
        </div>
        <p className="computer-use-status-text">{state.detail}</p>
        {state.fix ? (
          <p className="computer-use-status-text">
            <strong>What to do:</strong> {state.fix}
          </p>
        ) : null}
      </div>
      <div className="computer-use-status-card">
        <div className="computer-use-status-title">Desktop session</div>
        <div className="computer-use-status-value">{SESSION_NAMES[state.session]}</div>
      </div>
    </div>
  );
}

/** Computer use controls this machine, so a browser session shows a note instead. */
export function ComputerUseSettings() {
  if (!hasHostMethods(...COMPUTER_USE_METHODS)) {
    return (
      <DesktopOnlyCard
        icon={<MousePointer2 size={18} strokeWidth={1.5} />}
        title="Computer use"
        description="Computer use controls the desktop running CoWork OS. Grant its permissions and manage sessions in the desktop app."
      />
    );
  }
  return <ComputerUseSettingsPanel />;
}

function ComputerUseSettingsPanel() {
  const [platform, setPlatform] = useState<string>("");
  const [status, setStatus] = useState<ComputerUseStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [ending, setEnding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cuaSpaceEnabled, setCuaSpaceEnabled] = useState(false);

  const isMac = platform === "darwin";
  const isWindows = platform === "win32";
  const linux = platform === "linux" ? (status?.linux ?? null) : null;
  const hasHelper = isMac || isWindows;
  const hasLocalControl = hasHelper || linux?.kind === "ready" || linux?.kind === "limited";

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
      setError(e instanceof Error ? e.message : "Failed to load computer use status");
    } finally {
      setLoading(false);
    }
  }, []);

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
      setError(e instanceof Error ? e.message : "Could not open settings");
    }
  };

  const openScreen = async () => {
    try {
      await window.electronAPI.openComputerUseScreenRecordingSettings();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not open settings");
    }
  };

  const endSession = async () => {
    try {
      setEnding(true);
      await window.electronAPI.endComputerUseSession();
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not end session");
    } finally {
      setEnding(false);
    }
  };

  if (loading) {
    return <div className="settings-loading">Loading computer use…</div>;
  }

  return (
    <div className="computer-use-settings">
      <AndroidPhoneSettings />
      <div className="settings-section computer-use-settings-heading">
        <h3>
          <span className="computer-use-settings-heading-icon" aria-hidden="true">
            <MousePointer2 size={18} strokeWidth={1.5} />
          </span>
          Computer use
        </h3>
        <p className="settings-description">
          Native desktop control for the computer running CoWork OS. The agent targets one
          controlled window at a time through `screenshot()`, then uses screenshot-relative mouse,
          keyboard, scroll, and typing actions.
        </p>
      </div>

      <div className="computer-use-platform-note">
        {cuaSpaceEnabled
          ? "Computer use runs in the Cua Space below. The permissions on this computer are not used while it is on."
          : hasLocalControl
            ? linux
              ? "Computer use runs on this computer unless you turn on a Cua Space below."
              : "Computer use runs on this computer with its local permissions unless you turn on a Cua Space below."
            : "Computer use is off on this computer unless you turn on a Cua Space below."}
      </div>

      <CuaSpaceSettings onEnabledChange={setCuaSpaceEnabled} />

      {error ? <div className="settings-error">{error}</div> : null}

      {linux ? <LinuxDesktopCards state={linux} /> : null}

      {!hasLocalControl ? (
        <div className="computer-use-platform-note">
          {linux
            ? "Browser tasks still work, and a Cua Space gives the agent a separate desktop to control."
            : "CoWork OS can control apps on this computer only on macOS, Windows and Linux. Browser tasks work here, and a Cua Space gives the agent a separate desktop to control."}
        </div>
      ) : null}

      {isWindows ? (
        <div className="computer-use-platform-note">
          Windows computer use supports visible, non-minimized native windows in v1. It may fall
          back to foreground input for apps that block background capture or control.
        </div>
      ) : null}

      {hasHelper ? (
        <div className="computer-use-status-grid">
          <div className="computer-use-status-card">
            <div className="computer-use-status-title">Helper</div>
            <div className={`computer-use-status-value ${status?.installed ? "ok" : "bad"}`}>
              {status?.installed ? "Installed" : "Not installed yet"}
            </div>
            <div className="computer-use-session-id">
              <code>{status?.helperPath}</code>
            </div>
          </div>

          <div className="computer-use-status-card">
            <div className="computer-use-status-title">
              {isWindows ? "Input control" : "Accessibility"}
            </div>
            <div
              className={`computer-use-status-value ${status?.accessibilityTrusted ? "ok" : "bad"}`}
            >
              {statusLabel(Boolean(status?.accessibilityTrusted))}
            </div>
            {isMac ? (
              <button
                type="button"
                className="button-secondary"
                onClick={() => void openAccessibility()}
              >
                Open Accessibility settings
              </button>
            ) : null}
          </div>

          <div className="computer-use-status-card">
            <div className="computer-use-status-title">
              {isWindows ? "Window capture" : "Screen Recording"}
            </div>
            <div
              className={`computer-use-status-value ${
                status?.screenCaptureStatus === "granted" ? "ok" : "bad"
              }`}
            >
              {screenStatusLabel(status?.screenCaptureStatus ?? "unknown")}
            </div>
            {isMac ? (
              <button type="button" className="button-secondary" onClick={() => void openScreen()}>
                Open Screen Recording settings
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {isMac ? (
        <p className="computer-use-restart-hint">
          Inline bootstrap will prompt for missing helper permissions at first use. After changing
          Screen Recording, macOS may still require <strong>restarting CoWork OS</strong> before
          capture works reliably.
        </p>
      ) : null}

      {status?.sourcePath ? (
        <div className="computer-use-platform-note">
          Helper source bundle: <code>{status.sourcePath}</code>
        </div>
      ) : null}

      {status?.error ? <div className="settings-error">{status.error}</div> : null}

      <div className="computer-use-active-row">
        <div>
          <div className="computer-use-status-title">Active session</div>
          <div className="computer-use-session-id">
            {status?.activeTaskId ? (
              <>
                Task <code>{status.activeTaskId}</code>
              </>
            ) : (
              "None"
            )}
          </div>
        </div>
        <div className="computer-use-active-actions">
          <button
            type="button"
            className="button-secondary"
            onClick={() => void refresh()}
            title="Refresh status"
          >
            <RefreshCw size={16} strokeWidth={2} />
          </button>
          <button
            type="button"
            className="button-secondary"
            disabled={!status?.activeTaskId || ending}
            onClick={() => void endSession()}
          >
            {ending ? "Ending…" : "End session"}
          </button>
        </div>
      </div>
    </div>
  );
}
