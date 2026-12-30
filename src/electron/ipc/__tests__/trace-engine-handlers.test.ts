import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { IPC_CHANNELS } from "../../../shared/types";

const mocks = vi.hoisted(() => ({
  handlers: new Map<string, (event: { sender: unknown }) => Promise<unknown>>(),
  begin: vi.fn(),
  waitForApproval: vi.fn(),
  cancel: vi.fn(),
  saveSettings: vi.fn(),
}));

vi.mock("electron", () => ({
  ipcMain: {
    handle: (channel: string, handler: (event: { sender: unknown }) => Promise<unknown>) =>
      mocks.handlers.set(channel, handler),
  },
  shell: { openExternal: vi.fn() },
}));
vi.mock("../../agent/llm/provider-factory", () => ({
  LLMProviderFactory: {
    loadSettings: () => ({ providerType: "openai", modelKey: "gpt-5.4-mini" }),
    saveSettings: mocks.saveSettings,
    clearCache: vi.fn(),
  },
}));
vi.mock("../../agent/llm/trace-engine-auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../agent/llm/trace-engine-auth")>()),
  TraceEngineAuth: class {
    begin = mocks.begin;
    waitForApproval = mocks.waitForApproval;
    cancel = mocks.cancel;
  },
}));

import { setupTraceEngineHandlers } from "../trace-engine-handlers";

const invoke = (channel: string, sender: unknown = new EventEmitter()) =>
  mocks.handlers.get(channel)!({ sender });

describe("Trace Engine handlers", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.cancel.mockReset();
    setupTraceEngineHandlers();
  });

  it("saves the connection in main and never returns the key to the window", async () => {
    mocks.waitForApproval.mockResolvedValue({
      baseUrl: "http://127.0.0.1:47631/v1",
      apiKey: "disposable",
    });
    const result = await invoke(IPC_CHANNELS.LLM_TRACE_ENGINE_CONNECT_FINISH);
    expect(result).toEqual({ success: true, connected: true });
    expect(mocks.saveSettings).toHaveBeenCalledWith(
      expect.objectContaining({
        providerType: "openai",
        customProviders: { "trace-engine": expect.objectContaining({ apiKey: "disposable" }) },
      }),
    );
  });

  it("saves nothing after a cancel", async () => {
    mocks.waitForApproval.mockResolvedValue(null);
    await invoke(IPC_CHANNELS.LLM_TRACE_ENGINE_CONNECT_CANCEL);
    expect(mocks.cancel).toHaveBeenCalledOnce();
    await expect(invoke(IPC_CHANNELS.LLM_TRACE_ENGINE_CONNECT_FINISH)).resolves.toEqual({
      success: true,
      connected: false,
    });
    expect(mocks.saveSettings).not.toHaveBeenCalled();
  });

  it.each([
    ["closes", "destroyed", undefined],
    ["reloads", "did-start-navigation", { isMainFrame: true, isSameDocument: false }],
  ])("cancels when the window that asked %s", async (_, event, details) => {
    const window = new EventEmitter();
    mocks.begin.mockResolvedValue("TULIP-42");
    await invoke(IPC_CHANNELS.LLM_TRACE_ENGINE_CONNECT_START, window);
    window.emit("did-start-navigation", { isMainFrame: true, isSameDocument: true });
    expect(mocks.cancel).not.toHaveBeenCalled();

    let end = (_connection: null) => {};
    mocks.waitForApproval.mockReturnValue(new Promise((resolve) => (end = resolve)));
    mocks.cancel.mockImplementation(() => end(null));
    const finishing = invoke(IPC_CHANNELS.LLM_TRACE_ENGINE_CONNECT_FINISH, window);
    window.emit(event, details);

    await expect(finishing).resolves.toEqual({ success: true, connected: false });
    expect(mocks.saveSettings).not.toHaveBeenCalled();
    expect(window.eventNames()).toEqual([]);
  });

  it("leaves a newer request alone when the earlier window closes", async () => {
    const [earlier, newer] = [new EventEmitter(), new EventEmitter()];
    await invoke(IPC_CHANNELS.LLM_TRACE_ENGINE_CONNECT_START, earlier);
    await invoke(IPC_CHANNELS.LLM_TRACE_ENGINE_CONNECT_START, newer);
    earlier.emit("destroyed");
    expect(mocks.cancel).not.toHaveBeenCalled();
    newer.emit("destroyed");
    expect(mocks.cancel).toHaveBeenCalledOnce();
  });

  it("returns the reason when connecting fails", async () => {
    mocks.begin.mockRejectedValue(new Error("Trace Engine is not running."));
    await expect(invoke(IPC_CHANNELS.LLM_TRACE_ENGINE_CONNECT_START)).resolves.toEqual({
      success: false,
      error: "Trace Engine is not running.",
    });
  });
});
