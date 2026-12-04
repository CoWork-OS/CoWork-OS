import { afterEach, describe, expect, it, vi } from "vitest";

const handle = vi.fn();
vi.mock("electron", () => ({ ipcMain: { handle: (...args: unknown[]) => handle(...args) } }));

import { IPC_CHANNELS } from "../../../shared/types";
import {
  createTodayPrepIpcHandlers,
  setupTodayPrepHandlers,
  type TodayPrepIpcDeps,
} from "../today-prep-handlers";

function setup(overrides: Partial<TodayPrepIpcDeps> = {}) {
  const deps = {
    prep: {
      getSettings: vi.fn(() => ({ enabled: false, time: "07:00" })),
      setSettings: vi.fn((patch: { enabled?: boolean; time?: string }) => ({
        enabled: patch.enabled ?? false,
        time: patch.time ?? "07:00",
      })),
    },
    checkRateLimit: vi.fn(),
    ...overrides,
  };
  return { deps, handlers: createTodayPrepIpcHandlers(deps as TodayPrepIpcDeps) };
}

afterEach(() => handle.mockReset());

describe("morning prep IPC", () => {
  it("reads the settings and takes no arguments for it", async () => {
    const { deps, handlers } = setup();
    const get = handlers[IPC_CHANNELS.TODAY_PREP_GET_SETTINGS];
    await expect(get(undefined)).resolves.toEqual({ enabled: false, time: "07:00" });
    expect(deps.checkRateLimit).toHaveBeenCalledWith(IPC_CHANNELS.TODAY_PREP_GET_SETTINGS);
    await expect(get({})).rejects.toThrow();
  });

  it("saves only an on/off flag and a valid 24-hour time", async () => {
    const { deps, handlers } = setup();
    const set = handlers[IPC_CHANNELS.TODAY_PREP_SET_SETTINGS];
    await expect(set({ enabled: true, time: "06:30" })).resolves.toEqual({
      ok: true,
      settings: { enabled: true, time: "06:30" },
    });
    for (const bad of [
      { enabled: "yes" },
      { time: "6:30" },
      { time: "24:00" },
      { time: "07:00", extra: 1 },
      "07:00",
      null,
    ]) {
      await expect(set(bad)).rejects.toThrow();
    }
    expect(deps.prep.setSettings).toHaveBeenCalledOnce();
  });

  it("says when the settings couldn't be saved", async () => {
    const { deps, handlers } = setup();
    deps.prep.setSettings.mockReturnValueOnce(null as never);
    await expect(
      handlers[IPC_CHANNELS.TODAY_PREP_SET_SETTINGS]({ enabled: true }),
    ).resolves.toEqual({
      ok: false,
    });
  });

  it("only answers the main app window's top frame", async () => {
    const assertTrustedSender = vi.fn((event: { trusted?: boolean }) => {
      if (!event.trusted) throw new Error("restricted to the main app window");
    });
    const { deps } = setup({ assertTrustedSender: assertTrustedSender as never });
    setupTodayPrepHandlers(deps as TodayPrepIpcDeps);
    const registered = new Map(
      handle.mock.calls.map(([channel, fn]) => [channel as string, fn as Function]),
    );
    const set = registered.get(IPC_CHANNELS.TODAY_PREP_SET_SETTINGS)!;
    expect(() => set({ senderFrame: { parent: {} }, trusted: true }, { enabled: true })).toThrow(
      "app window",
    );
    expect(() => set({ senderFrame: { parent: null } }, { enabled: true })).toThrow(
      "main app window",
    );
    await expect(
      set({ senderFrame: { parent: null }, trusted: true }, { enabled: true }),
    ).resolves.toMatchObject({ ok: true });
    expect(deps.prep.setSettings).toHaveBeenCalledOnce();
  });
});
