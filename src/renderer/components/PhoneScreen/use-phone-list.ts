import { useCallback, useEffect, useState } from "react";
import type { PhoneList } from "../../../shared/phone-screen";
import { ipcErrorMessage } from "../../utils/ipc-error-message";

/** Phones are plugged in and started elsewhere, so an open list looks again by itself. */
const LOOK_AGAIN_MS = 4_000;

/** The phones of this computer, kept fresh while `watching`. Null until the first answer. */
export function usePhoneList(watching: boolean): PhoneList | null {
  const [list, setList] = useState<PhoneList | null>(null);
  const look = useCallback(
    () =>
      window.electronAPI.phoneScreen
        .list()
        .catch((error: unknown): PhoneList => ({ devices: [], problem: ipcErrorMessage(error) })),
    [],
  );
  useEffect(() => {
    if (!watching) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    const again = async () => {
      const found = await look();
      if (stopped) return;
      setList((before) => (JSON.stringify(before) === JSON.stringify(found) ? before : found));
      timer = setTimeout(() => void again(), LOOK_AGAIN_MS);
    };
    void again();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [watching, look]);
  return list;
}

const lastPhoneKey = (workspaceId: string) => `cowork:phone-screen:${workspaceId}`;

export function lastPhone(workspaceId: string): string | null {
  try {
    return localStorage.getItem(lastPhoneKey(workspaceId));
  } catch {
    return null;
  }
}

export function rememberPhone(workspaceId: string, deviceId: string): void {
  try {
    localStorage.setItem(lastPhoneKey(workspaceId), deviceId);
  } catch {
    // Without storage the list just opens next time.
  }
}
