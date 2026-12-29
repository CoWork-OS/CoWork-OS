import { EventEmitter } from "node:events";
import type { BrowserWindow } from "electron";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SESSION_WINDOW_CHANNELS as C } from "../../../shared/session-windows";
import { isMainWindowSender } from "../../ipc/claude-code-handlers";
import {
  answerSessionWindowClose,
  closeEndedSessionWindow,
  configureSessionWindows,
  openSessionWindow,
  releaseSessionWindows,
  returnSessionToMain,
  sendToSessionViews,
  sessionWindowIds,
  showInMainWindow,
  takeMainWindowTarget,
} from "../session-windows";

vi.mock("electron", () => ({ ipcMain: { handle: vi.fn() } }));

class FakeWindow extends EventEmitter {
  destroyed = false;
  webContents = Object.assign(new EventEmitter(), { mainFrame: {}, send: vi.fn() });
  isDestroyed = () => this.destroyed;
  destroy() {
    this.destroyed = true;
    this.emit("closed");
  }
  close() {
    let stopped = false;
    this.emit("close", { preventDefault: () => (stopped = true) });
    if (!stopped) this.destroy();
  }
}
const real = (window: FakeWindow) => window as unknown as BrowserWindow;
const senderOf = (window: FakeWindow, frame: unknown = window.webContents.mainFrame) =>
  ({ sender: window.webContents, senderFrame: frame }) as never;

describe("session windows", () => {
  let main: FakeWindow;
  let created: FakeWindow[];
  const reveal = vi.fn();
  const openMain = vi.fn();
  const open = (taskId: string, loaded = true) => {
    openSessionWindow(taskId);
    const window = created[created.length - 1];
    if (loaded) window.webContents.emit("did-finish-load");
    return window;
  };

  beforeEach(() => {
    main = new FakeWindow();
    created = [];
    configureSessionWindows({
      create: () => {
        created.push(new FakeWindow());
        return real(created[created.length - 1]);
      },
      reveal,
      getMainWindow: () => real(main),
      openMain,
    });
  });
  afterEach(() => {
    releaseSessionWindows();
    for (const window of created) if (!window.destroyed) window.close();
    vi.clearAllMocks();
    vi.useRealTimers();
  });

  it("opens one window for a session and brings it forward the next time", () => {
    const window = open("a");
    openSessionWindow("a");
    expect(created).toHaveLength(1);
    expect(reveal).toHaveBeenCalledWith(window);
    expect(main.webContents.send).toHaveBeenLastCalledWith(C.CHANGED, ["a"]);
  });

  it("counts a session window's own page as the app's window, and no frame inside it", () => {
    const window = open("a");
    expect(isMainWindowSender(senderOf(window), real(main))).toBe(true);
    expect(isMainWindowSender(senderOf(window, {}), real(main))).toBe(false);
    expect(isMainWindowSender(senderOf(new FakeWindow()), real(main))).toBe(false);
    releaseSessionWindows();
    window.close();
    expect(isMainWindowSender(senderOf(window), real(main))).toBe(false);
  });

  it("closes only after the page saved its draft", () => {
    const window = open("a");
    window.close();
    expect(window.destroyed).toBe(false);
    expect(window.webContents.send).toHaveBeenCalledWith(C.CLOSE_REQUESTED);
    answerSessionWindowClose("a", true);
    expect(window.destroyed).toBe(true);
    expect(main.webContents.send).toHaveBeenLastCalledWith(C.CHANGED, []);
  });

  it("closes at once when its page has not loaded, has crashed, or the app quits", () => {
    open("a", false).close();
    const crashed = open("b");
    crashed.webContents.emit("render-process-gone");
    crashed.close();
    open("c");
    releaseSessionWindows();
    created[2].close();
    expect(sessionWindowIds()).toEqual([]);
  });

  it("asks about unsaved files before it closes for an archived or deleted session", () => {
    const window = open("a");
    closeEndedSessionWindow("other");
    closeEndedSessionWindow("a");
    expect(window.destroyed).toBe(false);
    expect(window.webContents.send).toHaveBeenCalledWith(C.CLOSE_REQUESTED);
    answerSessionWindowClose("a", true);
    expect(window.destroyed).toBe(true);
    expect(main.webContents.send).toHaveBeenLastCalledWith(C.CHANGED, []);
  });

  it("shows a session in the main window once its own is closed", async () => {
    open("a");
    const shown = showInMainWindow({ taskId: "a" });
    expect(main.webContents.send).not.toHaveBeenCalledWith(C.MAIN_TARGET, { taskId: "a" });
    answerSessionWindowClose("a", true);
    await shown;
    expect(main.webContents.send).toHaveBeenLastCalledWith(C.MAIN_TARGET, { taskId: "a" });
    expect(openMain).not.toHaveBeenCalled();
  });

  it("opens a main window that was closed and keeps the target until its page asks", async () => {
    main.destroy();
    await showInMainWindow({ view: "settings" });
    expect(openMain).toHaveBeenCalledOnce();
    expect(takeMainWindowTarget()).toEqual({ view: "settings" });
    expect(takeMainWindowTarget()).toBeNull();
  });

  it("leaves the session where it is when the person keeps their unsaved edits", async () => {
    open("a");
    const shown = showInMainWindow({ taskId: "a" });
    answerSessionWindowClose("a", false);
    await shown;
    expect(main.webContents.send).not.toHaveBeenCalledWith(C.MAIN_TARGET, { taskId: "a" });
    expect(sessionWindowIds()).toEqual(["a"]);
  });

  it("gives up on a page that never answers", async () => {
    vi.useFakeTimers();
    open("a");
    const returned = returnSessionToMain("a");
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(returned).resolves.toBe(false);
  });

  it("sends session events to the main window and every session window", () => {
    const window = open("a");
    sendToSessionViews(real(main), "event", 1);
    expect(main.webContents.send).toHaveBeenLastCalledWith("event", 1);
    expect(window.webContents.send).toHaveBeenLastCalledWith("event", 1);
    expect(() => sendToSessionViews(null, "event")).not.toThrow();
  });
});
