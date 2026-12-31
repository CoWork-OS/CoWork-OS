import { useCallback, useEffect, useRef, useState } from "react";
import { isBrowserHost } from "../../host/browser-capabilities";

const EVENT = "cowork:open-phone-screen";

/** Opens the phone screen beside the session with this task, when that session is showing. */
export function openPhoneScreen(taskId: string): void {
  window.dispatchEvent(new CustomEvent(EVENT, { detail: taskId }));
}

let asked: Promise<boolean> | undefined;

/** Whether this computer has the tools for it. Asked again later only after a no. */
export function phoneScreenAvailable(): Promise<boolean> {
  const api = isBrowserHost() ? undefined : window.electronAPI?.phoneScreen;
  if (!api) return Promise.resolve(false);
  asked ??= api
    .available()
    .catch(() => false)
    .then((found) => {
      if (!found) asked = undefined;
      return found;
    });
  return asked;
}

export function usePhoneScreenAvailable(): boolean {
  const [found, setFound] = useState(false);
  useEffect(() => {
    let current = true;
    void phoneScreenAvailable().then((answer) => {
      if (current) setFound(answer);
    });
    return () => {
      current = false;
    };
  }, []);
  return found;
}

/** Whether the phone screen is open beside this session. `onOpen` closes what shares its place. */
export function usePhoneDock(taskId: string | undefined, onOpen: () => void) {
  const [id, setId] = useState<string>();
  const visible = !!taskId && taskId === id;
  const returnFocus = useRef<Element | null>(null);
  const onOpenRef = useRef(onOpen);
  onOpenRef.current = onOpen;

  useEffect(() => {
    if (id !== taskId) setId(undefined);
  }, [id, taskId]);
  useEffect(() => {
    if (!taskId) return;
    const open = (event: Event) => {
      if ((event as CustomEvent<string>).detail !== taskId) return;
      returnFocus.current = document.activeElement;
      onOpenRef.current();
      setId(taskId);
    };
    window.addEventListener(EVENT, open);
    return () => window.removeEventListener(EVENT, open);
  }, [taskId]);

  /** Another panel takes the place, and the focus with it. */
  const close = useCallback(() => setId(undefined), []);
  /** The person closed it, so the focus goes back to where it was. */
  const dismiss = useCallback(() => {
    setId(undefined);
    window.setTimeout(() => {
      const before = returnFocus.current;
      const target =
        before instanceof HTMLElement && before.isConnected && before !== document.body
          ? before
          : document.querySelector<HTMLElement>(".main-header-task-menu-btn");
      target?.focus({ preventScroll: true });
    }, 0);
  }, []);
  return { visible, close, dismiss };
}
