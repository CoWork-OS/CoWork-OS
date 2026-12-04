import { useCallback, useEffect, useState } from "react";
import type { MeetingRecorderStatus } from "../../shared/types";
import { hasHostMethods } from "../host/browser-capabilities";

/** The meeting recorder's status, kept current; null where the recorder isn't available. */
export function useMeetingRecorder(): {
  available: boolean;
  status: MeetingRecorderStatus | null;
  refresh: () => Promise<void>;
} {
  const available = hasHostMethods("getMeetingRecorderStatus", "onMeetingRecorderChanged");
  const [status, setStatus] = useState<MeetingRecorderStatus | null>(null);

  const refresh = useCallback(async () => {
    if (!available) return;
    try {
      setStatus(await window.electronAPI.getMeetingRecorderStatus());
    } catch {
      setStatus(null);
    }
  }, [available]);

  useEffect(() => {
    if (!available) return;
    void refresh();
    return window.electronAPI.onMeetingRecorderChanged((next) => setStatus(next));
  }, [available, refresh]);

  return { available, status, refresh };
}

/** "12:05" or "1:02:05" since `startedAt`. */
export function recordingClock(startedAt: number, now: number): string {
  const total = Math.max(0, Math.floor((now - startedAt) / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = String(total % 60).padStart(2, "0");
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${seconds}`
    : `${minutes}:${seconds}`;
}
