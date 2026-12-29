import { beforeEach, describe, expect, it, vi } from "vitest";
import { SESSION_WINDOW_CHANNELS as C } from "../../../shared/session-windows";
import { GUEST_IPC_ALLOWLIST } from "../../security/guest-ipc-allowlist";
import { setupSessionWindowHandlers } from "../session-window-handlers";

const { handlers, windows } = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, data?: unknown) => Promise<unknown>>(),
  windows: {
    answerSessionWindowClose: vi.fn(),
    openSessionWindow: vi.fn(),
    returnSessionToMain: vi.fn(),
    sessionOfWindowSender: vi.fn(),
    sessionWindowIds: vi.fn(() => []),
    showInMainWindow: vi.fn(),
    takeMainWindowTarget: vi.fn(),
  },
}));
vi.mock("electron", () => ({
  ipcMain: {
    handle: (name: string, handler: (event: unknown, data?: unknown) => Promise<unknown>) =>
      handlers.set(name, handler),
  },
}));
vi.mock("../../windows/session-windows", () => windows);

const taskId = "3f2b8c1e-7a54-4d1b-9c55-0d8f6f1f2a01";
const send = (name: string, data?: unknown) => handlers.get(name)!({ sender: { id: 5 } }, data);

describe("session window IPC", () => {
  const isOwner = vi.fn();
  const authorizeTask = vi.fn();
  beforeEach(() => {
    vi.clearAllMocks();
    isOwner.mockReturnValue(true);
    authorizeTask.mockResolvedValue(undefined);
    setupSessionWindowHandlers({ isOwner, authorizeTask });
  });

  it("answers only the owner's windows, and no guest", async () => {
    isOwner.mockReturnValue(false);
    for (const name of [C.OPEN, C.LIST, C.RETURN, C.SHOW_IN_MAIN, C.TAKE_TARGET, C.CLOSE_ANSWER]) {
      await expect(send(name, taskId)).rejects.toThrow("owner's own window");
      expect(GUEST_IPC_ALLOWLIST.has(name)).toBe(false);
    }
    expect(windows.openSessionWindow).not.toHaveBeenCalled();
  });

  it("opens a session the caller may view, and refuses anything that is no session", async () => {
    await send(C.OPEN, taskId);
    expect(windows.openSessionWindow).toHaveBeenCalledWith(taskId);
    await expect(send(C.OPEN, "../../etc")).rejects.toThrow();
    authorizeTask.mockRejectedValue(new Error("No access"));
    await expect(send(C.OPEN, taskId)).rejects.toThrow("No access");
    expect(windows.openSessionWindow).toHaveBeenCalledTimes(1);
  });

  it("checks what the main window is asked to show", async () => {
    await send(C.SHOW_IN_MAIN, { view: "settings", settings: '"llm"' });
    expect(windows.showInMainWindow).toHaveBeenCalledWith({ view: "settings", settings: '"llm"' });
    await expect(send(C.SHOW_IN_MAIN, { url: "https://example.com" })).rejects.toThrow();
  });

  it("takes an answer to a close only from the session's own window", async () => {
    windows.sessionOfWindowSender.mockReturnValue(null);
    await send(C.CLOSE_ANSWER, true);
    expect(windows.answerSessionWindowClose).not.toHaveBeenCalled();
    windows.sessionOfWindowSender.mockReturnValue(taskId);
    await send(C.CLOSE_ANSWER, false);
    expect(windows.answerSessionWindowClose).toHaveBeenCalledWith(taskId, false);
  });
});
