import { useCallback, useEffect, useId, useState } from "react";
import { listMicrophoneLabels, normalizeMicrophoneLabel } from "../../../shared/microphone-choice";
import { hasHostMethod } from "../../host/browser-capabilities";

/** What the picker offers: the system default, the connected microphones, and the saved one. */
export function microphonePickerOptions(
  connected: readonly string[],
  saved: string | undefined,
): { value: string; label: string }[] {
  const options = [{ value: "", label: "System default" }];
  for (const label of connected) options.push({ value: label, label });
  const chosen = normalizeMicrophoneLabel(saved);
  if (chosen && !connected.includes(chosen)) {
    options.push({ value: chosen, label: `${chosen} (not connected)` });
  }
  return options;
}

async function listConnected(): Promise<{ labels: string[]; namesHidden: boolean }> {
  if (!navigator.mediaDevices?.enumerateDevices) return { labels: [], namesHidden: false };
  return listMicrophoneLabels(await navigator.mediaDevices.enumerateDevices());
}

/**
 * The microphone CoWork records from: the message box, dictation, voice tasks and the meeting
 * recorder. Saved in the voice settings by name; the same setting wherever this is shown.
 */
export function MicrophonePicker({ compact = false }: { compact?: boolean }) {
  const selectId = useId();
  const available = hasHostMethod("getVoiceSettings") && hasHostMethod("saveVoiceSettings");
  const [saved, setSaved] = useState<string | undefined>(undefined);
  const [connected, setConnected] = useState<string[]>([]);
  const [namesHidden, setNamesHidden] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refreshDevices = useCallback(async () => {
    try {
      const result = await listConnected();
      setConnected(result.labels);
      setNamesHidden(result.namesHidden);
    } catch {
      setConnected([]);
    }
  }, []);

  useEffect(() => {
    if (!available) return;
    let cancelled = false;
    void (async () => {
      try {
        const settings = await window.electronAPI.getVoiceSettings();
        if (!cancelled) setSaved(normalizeMicrophoneLabel(settings.microphoneLabel));
      } catch {
        // Leave it on the system default.
      }
      await refreshDevices();
      if (!cancelled) setLoaded(true);
    })();
    const devices = navigator.mediaDevices;
    devices?.addEventListener?.("devicechange", refreshDevices);
    return () => {
      cancelled = true;
      devices?.removeEventListener?.("devicechange", refreshDevices);
    };
  }, [available, refreshDevices]);

  // Names are hidden until this window has used the microphone once: open it for a moment.
  const showNames = async () => {
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      for (const track of stream.getTracks()) track.stop();
      await refreshDevices();
    } catch {
      setError("CoWork OS can't use the microphone. Allow it in System Settings, then try again.");
    }
  };

  const choose = async (value: string) => {
    const previous = saved;
    const next = normalizeMicrophoneLabel(value);
    setSaved(next);
    setError(null);
    try {
      const updated = await window.electronAPI.saveVoiceSettings({ microphoneLabel: next ?? "" });
      setSaved(normalizeMicrophoneLabel(updated?.microphoneLabel));
    } catch {
      setSaved(previous);
      setError("Couldn't save the microphone. Try again.");
    }
  };

  if (!available || !loaded) return null;

  const options = microphonePickerOptions(connected, saved);
  const missing = Boolean(saved) && !connected.includes(saved as string) && !namesHidden;

  return (
    <div className={`microphone-picker${compact ? " is-compact" : ""}`}>
      <label className="microphone-picker-label" htmlFor={selectId}>
        Microphone
      </label>
      <div className="microphone-picker-row">
        <select
          id={selectId}
          className="settings-select microphone-picker-select"
          value={saved ?? ""}
          onChange={(event) => void choose(event.target.value)}
        >
          {options.map((option) => (
            <option key={option.value || "default"} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        {namesHidden && (
          <button
            type="button"
            className="microphone-picker-names"
            onClick={() => void showNames()}
          >
            Show microphones
          </button>
        )}
      </div>
      {missing && (
        <p className="settings-hint microphone-picker-hint">
          It isn't connected now, so the system default is used until it is.
        </p>
      )}
      {!compact && !missing && (
        <p className="settings-hint microphone-picker-hint">
          Used by the message box, dictation, voice tasks and the meeting recorder. When the message
          box uses System speech recognition, it listens on the system default.
        </p>
      )}
      {error && <p className="settings-hint microphone-picker-error">{error}</p>}
    </div>
  );
}
