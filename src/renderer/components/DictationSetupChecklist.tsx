import { useCallback, useEffect, useState } from "react";
import { Check, CircleAlert } from "lucide-react";
import type { DictationSetupStatus } from "../../shared/types";
import { hasHostMethod } from "../host/browser-capabilities";

interface ChecklistRow {
  id: string;
  ok: boolean;
  label: string;
  detail?: string;
  action?: { label: string; run: () => void | Promise<void> };
}

/** The rows of the dictation checklist, from what the main process reports. */
export function buildDictationChecklist(
  status: DictationSetupStatus,
  actions: {
    allowMicrophone: () => void | Promise<void>;
    openSettings: (target: "microphone" | "accessibility") => void | Promise<void>;
  },
): ChecklistRow[] {
  const rows: ChecklistRow[] = [
    {
      id: "transcription",
      ok: status.transcriptionReady,
      label: "Speech-to-text provider",
      detail: status.transcriptionReady ? undefined : "Set one up in Settings > Voice.",
    },
  ];
  const microphoneOk = status.microphone === "granted";
  rows.push({
    id: "microphone",
    ok: microphoneOk,
    label: "Microphone",
    detail: microphoneOk
      ? undefined
      : status.microphone === "not-determined"
        ? "macOS hasn't asked yet."
        : "Turned off for CoWork in System Settings.",
    action: microphoneOk
      ? undefined
      : status.microphone === "not-determined"
        ? { label: "Allow", run: actions.allowMicrophone }
        : { label: "Open System Settings", run: () => actions.openSettings("microphone") },
  });
  rows.push({
    id: "accessibility",
    ok: status.accessibility,
    label: "Accessibility, to paste for you",
    detail: status.accessibility ? undefined : "Without it, the text is copied for you to paste.",
    action: status.accessibility
      ? undefined
      : { label: "Open System Settings", run: () => actions.openSettings("accessibility") },
  });
  if (status.enabled) {
    rows.push({
      id: "shortcut",
      ok: status.shortcutRegistered,
      label: "⌃⇧Space shortcut",
      detail: status.shortcutRegistered
        ? undefined
        : "Another app is using it. Change that app's shortcut, then turn this off and on.",
    });
  }
  return rows;
}

/** What dictation into other apps needs, checked live, with a way to fix each part. */
export function DictationSetupChecklist({ enabled }: { enabled: boolean }) {
  const [status, setStatus] = useState<DictationSetupStatus | null>(null);
  const available = hasHostMethod("getDictationStatus");

  const refresh = useCallback(async () => {
    if (!available) return;
    try {
      setStatus(await window.electronAPI.getDictationStatus());
    } catch {
      setStatus(null);
    }
  }, [available]);

  // Read again when the setting changes and when the window comes back from System Settings.
  useEffect(() => {
    void refresh();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [enabled, refresh]);

  if (!available || !status?.supported) return null;

  const rows = buildDictationChecklist(status, {
    allowMicrophone: async () => setStatus(await window.electronAPI.requestDictationMicrophone()),
    openSettings: async (target) => {
      await window.electronAPI.openSystemSettings(target);
    },
  });

  return (
    <div className="dictation-checklist" aria-label="Dictation setup">
      <ul>
        {rows.map((row) => (
          <li key={row.id} className={row.ok ? "is-ok" : "is-missing"}>
            {row.ok ? (
              <Check size={14} aria-label="Ready" />
            ) : (
              <CircleAlert size={14} aria-label="Needs attention" />
            )}
            <span className="dictation-checklist-text">
              <span className="dictation-checklist-label">{row.label}</span>
              {row.detail && <span className="dictation-checklist-detail">{row.detail}</span>}
            </span>
            {row.action && (
              <button type="button" className="dictation-checklist-action" onClick={row.action.run}>
                {row.action.label}
              </button>
            )}
          </li>
        ))}
      </ul>
      <button type="button" className="dictation-checklist-recheck" onClick={() => void refresh()}>
        Check again
      </button>
    </div>
  );
}
