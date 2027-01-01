import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  LOCAL_MODELS_IPC_CHANNELS as CHANNELS,
  type LocalModelsState,
} from "../../../shared/local-models";

const { registered } = vi.hoisted(() => ({
  registered: new Map<string, (event: unknown, raw?: unknown) => Promise<Any>>(),
}));
vi.mock("electron", () => ({
  ipcMain: { handle: vi.fn((channel, handler) => registered.set(channel, handler)) },
}));
vi.mock("../../local-models", () => ({ localModels: vi.fn(), setLocalModelSelection: vi.fn() }));
vi.mock("../../local-models/selection", () => ({ localModelSelection: {} }));
vi.mock("../../local-models/catalogue", () => ({
  findLocalModel: (id: string) => (id === "small" ? { id } : undefined),
}));

import { rateLimiter } from "../../utils/rate-limiter";
import { setupLocalModelHandlers } from "../local-model-handlers";

const mainFrame = {};
const webContents = { mainFrame, send: vi.fn() };
const window = { sender: webContents, senderFrame: mainFrame };
const state = { models: [], selectedId: "small" } as unknown as LocalModelsState;
const changes = ["setUp", "pause", "cancel", "remove"] as const;
const channels = {
  setUp: CHANNELS.SET_UP,
  pause: CHANNELS.PAUSE,
  cancel: CHANNELS.CANCEL,
  remove: CHANNELS.REMOVE,
};
let listener: () => void;
const service = {
  state: vi.fn(async () => state),
  setUp: vi.fn(async () => undefined),
  pause: vi.fn(async () => undefined),
  cancel: vi.fn(async () => undefined),
  remove: vi.fn(async () => undefined),
  removeOld: vi.fn(async () => undefined),
  unload: vi.fn(async () => undefined),
  onChange: vi.fn((next: () => void) => {
    listener = next;
    return () => undefined;
  }),
};
const call = (channel: string, raw?: unknown, event: unknown = window) =>
  registered.get(channel)!(event, raw);

describe("the IPC of models on this computer", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(rateLimiter, "check").mockReturnValue(true);
    setupLocalModelHandlers({
      getMainWindow: () => ({ isDestroyed: () => false, webContents }) as Any,
      service,
    });
  });

  it("answers only the main frame of the main window", async () => {
    for (const event of [
      { sender: {}, senderFrame: mainFrame },
      { sender: webContents, senderFrame: {} },
    ]) {
      for (const channel of registered.keys()) {
        await expect(call(channel, { id: "small" }, event)).rejects.toThrow("main window");
      }
    }
    expect(service.state).not.toHaveBeenCalled();
  });

  it("passes on a known id and answers with the state after it", async () => {
    for (const name of changes) {
      await expect(call(channels[name], { id: "small" })).resolves.toBe(state);
      expect(service[name]).toHaveBeenCalledExactlyOnceWith("small");
    }
    await expect(call(CHANNELS.UNLOAD)).resolves.toBe(state);
    expect(service.unload).toHaveBeenCalledOnce();
    await expect(call(CHANNELS.REMOVE_OLD)).resolves.toBe(state);
    expect(service.removeOld).toHaveBeenCalledOnce();
  });

  it("takes no address, path or command, and no unknown id", async () => {
    for (const raw of [
      undefined,
      { id: "unknown" },
      { id: "../small" },
      { id: "small", url: "https://example.com/other.gguf" },
      { id: "small", args: ["--host", "0.0.0.0"] },
    ]) {
      for (const name of changes) {
        await expect(call(channels[name], raw)).rejects.toThrow();
        expect(service[name]).not.toHaveBeenCalled();
      }
    }
  });

  it("sends the states in order when they change quickly", async () => {
    const newer = { ...state, loadedId: "small" };
    let finish: (state: LocalModelsState) => void = () => {};
    service.state.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    listener();
    service.state.mockResolvedValueOnce(newer);
    listener();
    listener();
    finish(state);
    await vi.waitFor(() => expect(webContents.send).toHaveBeenCalledTimes(2));
    expect(webContents.send.mock.calls.map(([, sent]) => sent)).toEqual([state, newer]);
  });

  it("tells the window about progress", async () => {
    listener();
    await vi.waitFor(() =>
      expect(webContents.send).toHaveBeenCalledWith(CHANNELS.STATE_CHANGED, state),
    );
  });
});
