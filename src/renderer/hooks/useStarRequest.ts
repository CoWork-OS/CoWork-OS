import { useEffect, useRef } from "react";
import type { ToastNotification } from "../../shared/types";

export const COWORK_REPOSITORY_URL = "https://github.com/CoWork-OS/CoWork-OS";

export const STAR_REQUEST_STORAGE_KEY = "cowork.starRequest.shownAt";
export const STAR_REQUEST_MIN_FINISHED_TASKS = 10;
export const STAR_REQUEST_IDLE_MS = 30_000;

const ACTIVITY_EVENTS = ["pointerdown", "keydown", "wheel", "focus"] as const;
// Captured, because a handler inside the app may stop the event from bubbling.
const LISTENER_OPTIONS = { capture: true, passive: true };
const OPEN_DIALOGS = '[role="dialog"], [role="alertdialog"], dialog[open]';

type StarRequestWindow = Pick<
  Window,
  "addEventListener" | "removeEventListener" | "setTimeout" | "clearTimeout" | "localStorage"
> & { document: Document };

interface StarRequestOptions {
  win: StarRequestWindow;
  getFinishedTasks: () => Promise<number>;
  /** Something else wants the person's attention: another toast, an approval or a question. */
  isBusy: () => boolean;
  show: () => void;
}

/** True when it was shown before, and also when storage can't tell: never risk asking twice. */
function wasShown(win: StarRequestWindow): boolean {
  try {
    return win.localStorage.getItem(STAR_REQUEST_STORAGE_KEY) !== null;
  } catch {
    return true;
  }
}

/** False when it can't be saved, so the caller doesn't show a request it would later repeat. */
function rememberShown(win: StarRequestWindow): boolean {
  try {
    win.localStorage.setItem(STAR_REQUEST_STORAGE_KEY, new Date().toISOString());
    return true;
  } catch {
    return false;
  }
}

function isInFront(doc: Document): boolean {
  // Keys and clicks inside an embedded page never reach this window, so it only looks idle.
  const focused = doc.activeElement?.tagName;
  return doc.hasFocus() && focused !== "IFRAME" && focused !== "WEBVIEW";
}

function hasOpenDialog(doc: Document): boolean {
  return Array.from(doc.querySelectorAll(OPEN_DIALOGS)).some((el) => el.checkVisibility());
}

/**
 * Calls `show` at most once per profile: after enough finished tasks, in a pause of
 * STAR_REQUEST_IDLE_MS without a click, key press or scroll. Returns a function that stops it.
 */
export function watchForStarRequest(options: StarRequestOptions): () => void {
  const { win, getFinishedTasks, isBusy, show } = options;
  if (wasShown(win)) return () => undefined;

  let timer: number | undefined;
  // Raised by any activity, so a pause that ended while the count was read doesn't show it.
  let pause = 0;

  const wait = () => {
    pause += 1;
    win.clearTimeout(timer);
    timer = win.setTimeout(() => void ask(pause), STAR_REQUEST_IDLE_MS);
  };

  const stop = () => {
    pause += 1;
    win.clearTimeout(timer);
    for (const name of ACTIVITY_EVENTS) {
      win.removeEventListener(name, wait, LISTENER_OPTIONS);
    }
  };

  const ask = async (askedIn: number) => {
    // Coming back to the window, or out of an embedded page, is activity and starts a new wait.
    if (!isInFront(win.document)) return;
    if (isBusy() || hasOpenDialog(win.document)) return wait();

    const finished = await getFinishedTasks().catch(() => 0);
    if (askedIn !== pause || finished < STAR_REQUEST_MIN_FINISHED_TASKS) return;

    stop();
    // Another window may have asked meanwhile.
    if (wasShown(win) || !rememberShown(win)) return;
    show();
  };

  for (const name of ACTIVITY_EVENTS) win.addEventListener(name, wait, LISTENER_OPTIONS);
  wait();
  return stop;
}

/**
 * The toast asks and nothing more. GitHub's rules forbid automated or rewarded stars, so it
 * offers nothing in return and only opens the page: the person presses Star there.
 */
export function starRequestToast(openRepository: () => void): Omit<ToastNotification, "id"> {
  return {
    type: "info",
    icon: "star",
    title: "Enjoying CoWork OS?",
    message: "A star on GitHub helps other people find it.",
    persistent: true,
    actions: [
      { label: "Star on GitHub", callback: openRepository },
      { label: "Dismiss", callback: () => undefined, variant: "secondary" },
    ],
  };
}

export function useStarRequest({
  enabled,
  isBusy,
  addToast,
}: {
  enabled: boolean;
  isBusy: () => boolean;
  addToast: (toast: Omit<ToastNotification, "id"> & { id?: string }) => void;
}): void {
  const latest = useRef({ isBusy, addToast });
  latest.current = { isBusy, addToast };

  useEffect(() => {
    const api = window.electronAPI;
    if (!enabled || !api?.getRelationshipStats) return;
    return watchForStarRequest({
      win: window,
      getFinishedTasks: async () => (await api.getRelationshipStats()).tasksCompleted,
      isBusy: () => latest.current.isBusy(),
      show: () =>
        latest.current.addToast({
          id: "star-request",
          ...starRequestToast(() => void api.openExternal(COWORK_REPOSITORY_URL)),
        }),
    });
  }, [enabled]);
}
