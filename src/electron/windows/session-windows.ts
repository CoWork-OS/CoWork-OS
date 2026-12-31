import type { BrowserWindow, IpcMainInvokeEvent } from "electron";
import { SESSION_WINDOW_CHANNELS as C, type MainWindowTarget } from "../../shared/session-windows";

type Sender = Pick<IpcMainInvokeEvent, "sender" | "senderFrame">;

/** How long a window may take to save its draft before a request to close it is given up. */
const CLOSE_ANSWER_MS = 10_000;

interface SessionWindow {
  window: BrowserWindow;
  /** The page has loaded, so it can save its draft before it closes. */
  loaded: boolean;
  /** It may close without asking its page. */
  released: boolean;
  /** Told once whether a requested close went ahead. */
  waiting: Set<(closed: boolean) => void>;
}

export interface SessionWindowsDeps {
  /** Creates and loads the window; it is the app's own page, opened on this session. */
  create: (taskId: string) => BrowserWindow;
  reveal: (window: BrowserWindow) => void;
  getMainWindow: () => BrowserWindow | null;
  /** Opens the main window when it was closed. */
  openMain: () => void;
}

const windows = new Map<string, SessionWindow>();
let deps: SessionWindowsDeps | null = null;
/** Kept for a main window that is still opening; its page asks once it listens. */
let pendingTarget: MainWindowTarget | null = null;

export function configureSessionWindows(next: SessionWindowsDeps): void {
  deps = next;
}

const configured = (): SessionWindowsDeps => {
  if (!deps) throw new Error("Session windows are not available.");
  return deps;
};

export const sessionWindowIds = (): string[] => [...windows.keys()];

/** The session whose own window sent this, from the window's page and not a frame inside it. */
export function sessionOfWindowSender(event: Sender): string | null {
  for (const [taskId, { window }] of windows) {
    if (
      !window.isDestroyed() &&
      window.webContents === event.sender &&
      event.senderFrame === window.webContents.mainFrame
    )
      return taskId;
  }
  return null;
}

/** That session's window, for a dialog on top of it. */
export function sessionWindowOfSender(event: Sender): BrowserWindow | null {
  const taskId = sessionOfWindowSender(event);
  return taskId ? (windows.get(taskId)?.window ?? null) : null;
}

/** Sends an event to every window of the app that shows sessions. */
export function sendToSessionViews(
  mainWindow: BrowserWindow | null,
  channel: string,
  ...payload: unknown[]
): void {
  for (const window of [mainWindow, ...[...windows.values()].map((entry) => entry.window)]) {
    if (window && !window.isDestroyed()) window.webContents.send(channel, ...payload);
  }
}

const announce = () =>
  sendToSessionViews(configured().getMainWindow(), C.CHANGED, sessionWindowIds());

const settle = (entry: SessionWindow, closed: boolean) => {
  const waiting = [...entry.waiting];
  entry.waiting.clear();
  for (const tell of waiting) tell(closed);
};

export function openSessionWindow(taskId: string): void {
  const { create, reveal } = configured();
  const open = windows.get(taskId);
  if (open && !open.window.isDestroyed()) {
    reveal(open.window);
    return;
  }
  const window = create(taskId);
  const entry: SessionWindow = { window, loaded: false, released: false, waiting: new Set() };
  windows.set(taskId, entry);
  window.webContents.on("did-finish-load", () => {
    entry.loaded = true;
  });
  window.webContents.on("render-process-gone", () => {
    entry.loaded = false;
  });
  window.on("close", (event) => {
    // The page first saves its draft, and asks about unsaved edits in an open file.
    if (entry.released || !entry.loaded) return;
    event.preventDefault();
    window.webContents.send(C.CLOSE_REQUESTED);
  });
  window.on("closed", () => {
    if (windows.get(taskId) === entry) windows.delete(taskId);
    announce();
    settle(entry, true);
  });
  announce();
}

/** The page's answer to a close: it is ready, or the person keeps their unsaved edits. */
export function answerSessionWindowClose(taskId: string, close: boolean): void {
  const entry = windows.get(taskId);
  if (!entry) return;
  if (!close) {
    settle(entry, false);
    return;
  }
  entry.released = true;
  entry.window.close();
}

/** Closes the window of a session that was archived or deleted. Its page asks about unsaved files. */
export function closeEndedSessionWindow(taskId: string): void {
  windows.get(taskId)?.window.close();
}

/** Closes a session's window, so the main one can show it. False when it stayed open. */
export async function returnSessionToMain(taskId: string): Promise<boolean> {
  const entry = windows.get(taskId);
  if (!entry) return true;
  return new Promise<boolean>((resolve) => {
    const answer = (closed: boolean) => {
      clearTimeout(timer);
      entry.waiting.delete(answer);
      resolve(closed);
    };
    const timer = setTimeout(() => answer(false), CLOSE_ANSWER_MS);
    entry.waiting.add(answer);
    entry.window.close();
  });
}

/** Shows something in the main window. A session leaves its own window for it first. */
export async function showInMainWindow(target: MainWindowTarget): Promise<void> {
  if (target.taskId && !(await returnSessionToMain(target.taskId))) return;
  const { getMainWindow, openMain, reveal } = configured();
  const main = getMainWindow();
  if (main && !main.isDestroyed()) {
    reveal(main);
    main.webContents.send(C.MAIN_TARGET, target);
    return;
  }
  pendingTarget = target;
  openMain();
}

export function takeMainWindowTarget(): MainWindowTarget | null {
  const target = pendingTarget;
  pendingTarget = null;
  return target;
}

/** From here on the windows close without asking: the app quits. */
export function releaseSessionWindows(): void {
  for (const entry of windows.values()) entry.released = true;
}
