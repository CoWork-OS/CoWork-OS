import { afterEach, describe, expect, it, vi } from "vitest";

const handle = vi.fn();
vi.mock("electron", () => ({
  ipcMain: { handle: (...args: unknown[]) => handle(...args) },
  BrowserWindow: { fromWebContents: () => null },
  dialog: { showOpenDialog: vi.fn() },
}));
vi.mock("../../database/SecureSettingsRepository", () => ({
  SecureSettingsRepository: { isInitialized: () => false },
}));

import { createEmptyTasteProfile } from "../../../shared/taste";
import { IPC_CHANNELS } from "../../../shared/types";
import { createTasteIpcHandlers, setupTasteHandlers, type TasteIpcDeps } from "../taste-handlers";

function setup(overrides: Partial<TasteIpcDeps> = {}) {
  const view = { profile: createEmptyTasteProfile(1), thumbnails: {} };
  const deps = {
    taste: {
      getView: vi.fn(() => view),
      update: vi.fn(() => view),
      addImageFiles: vi.fn(() => ({ view, added: 1, skipped: [] })),
    },
    pickImages: vi.fn(async () => ["/picked/a.png"]),
    describe: vi.fn(async () => ({ success: true, summary: "s" })),
    notifyChanged: vi.fn(),
    checkRateLimit: vi.fn(),
    ...overrides,
  };
  return { deps, handlers: createTasteIpcHandlers(deps as unknown as TasteIpcDeps) };
}

const event = {} as never;

afterEach(() => handle.mockReset());

describe("taste IPC", () => {
  it("validates saves and rejects unknown fields", async () => {
    const { deps, handlers } = setup();
    await handlers[IPC_CHANNELS.TASTE_SAVE]!(event, { vibes: ["minimal"] });
    expect(deps.taste.update).toHaveBeenCalledWith({ vibes: ["minimal"] });
    expect(deps.notifyChanged).toHaveBeenCalled();
    await expect(handlers[IPC_CHANNELS.TASTE_SAVE]!(event, { vibes: ["neon"] })).rejects.toThrow();
    await expect(
      handlers[IPC_CHANNELS.TASTE_SAVE]!(event, {
        references: [{ kind: "image", fileName: "/etc/passwd" }],
      }),
    ).rejects.toThrow();
  });

  it("adds only images picked in the main-process dialog", async () => {
    const { deps, handlers } = setup();
    await expect(
      handlers[IPC_CHANNELS.TASTE_ADD_IMAGES]!(event, ["/etc/passwd"]),
    ).rejects.toThrow();
    await handlers[IPC_CHANNELS.TASTE_ADD_IMAGES]!(event, undefined);
    expect(deps.taste.addImageFiles).toHaveBeenCalledWith(["/picked/a.png"]);
  });

  it("rate limits describing", async () => {
    const checkRateLimit = vi.fn(() => {
      throw new Error("Rate limit exceeded");
    });
    const { deps, handlers } = setup({ checkRateLimit });
    await expect(handlers[IPC_CHANNELS.TASTE_DESCRIBE]!(event, undefined)).rejects.toThrow(
      "Rate limit",
    );
    expect(deps.describe).not.toHaveBeenCalled();
  });

  it("refuses calls from subframes", async () => {
    const { deps } = setup();
    setupTasteHandlers(deps as unknown as TasteIpcDeps);
    const registered = handle.mock.calls.find(([channel]) => channel === IPC_CHANNELS.TASTE_GET);
    const handler = registered![1] as (e: unknown, raw: unknown) => unknown;
    expect(() => handler({ senderFrame: { parent: {} } }, undefined)).toThrow("app window");
  });
});
