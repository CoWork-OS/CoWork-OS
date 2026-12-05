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

import { IPC_CHANNELS } from "../../../shared/types";
import {
  createBotExamplesIpcHandlers,
  setupBotExamplesHandlers,
  type BotExamplesIpcDeps,
} from "../bot-examples-handlers";

const ROLE = "3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e";
const event = {} as never;

function setup(overrides: Partial<BotExamplesIpcDeps> = {}) {
  const deps = {
    store: { list: vi.fn(() => []), replace: vi.fn(() => []) },
    roleExists: vi.fn(async (id: string) => id === ROLE),
    pickFile: vi.fn(async () => "/picked/a.md"),
    importFile: vi.fn(async () => ({ draft: { title: "a", text: "b" } })),
    checkRateLimit: vi.fn(),
    ...overrides,
  };
  return { deps, handlers: createBotExamplesIpcHandlers(deps as unknown as BotExamplesIpcDeps) };
}

afterEach(() => handle.mockReset());

describe("bot examples IPC", () => {
  it("reads examples only for existing bots", async () => {
    const { deps, handlers } = setup();
    await handlers[IPC_CHANNELS.BOT_EXAMPLES_GET]!(event, ROLE);
    expect(deps.store.list).toHaveBeenCalledWith(ROLE);
    await expect(handlers[IPC_CHANNELS.BOT_EXAMPLES_GET]!(event, "not-a-uuid")).rejects.toThrow();
    await expect(
      handlers[IPC_CHANNELS.BOT_EXAMPLES_GET]!(event, "00000000-0000-4000-8000-000000000000"),
    ).rejects.toThrow("Bot not found.");
  });

  it("validates saves strictly", async () => {
    const { deps, handlers } = setup();
    const save = handlers[IPC_CHANNELS.BOT_EXAMPLES_SAVE]!;
    await save(event, { roleId: ROLE, examples: [{ title: "t", text: "x", note: "n" }] });
    expect(deps.store.replace).toHaveBeenCalledWith(ROLE, [{ title: "t", text: "x", note: "n" }]);
    expect(deps.checkRateLimit).toHaveBeenCalledWith(IPC_CHANNELS.BOT_EXAMPLES_SAVE);
    const bad = [
      { roleId: ROLE, examples: [{ title: "t", text: "x", path: "/etc/passwd" }] },
      { roleId: ROLE, examples: [{ title: "t", text: "x".repeat(6001) }] },
      { roleId: ROLE, examples: Array.from({ length: 6 }, () => ({ title: "t", text: "x" })) },
      { roleId: ROLE, examples: [], extra: true },
    ];
    for (const raw of bad) await expect(save(event, raw)).rejects.toThrow();
  });

  it("imports only files picked in the main-process dialog", async () => {
    const { deps, handlers } = setup();
    const importExample = handlers[IPC_CHANNELS.BOT_EXAMPLES_IMPORT]!;
    await expect(importExample(event, "/etc/passwd")).rejects.toThrow();
    await expect(importExample(event, undefined)).resolves.toEqual({
      draft: { title: "a", text: "b" },
    });
    expect(deps.importFile).toHaveBeenCalledWith("/picked/a.md");
    deps.pickFile.mockResolvedValueOnce(null as never);
    await expect(importExample(event, undefined)).resolves.toEqual({ draft: null });
  });

  it("refuses subframes and untrusted windows", async () => {
    const { deps } = setup();
    const assertTrustedSender = vi.fn(() => {
      throw new Error("untrusted");
    });
    setupBotExamplesHandlers({ ...(deps as unknown as BotExamplesIpcDeps), assertTrustedSender });
    const registered = new Map(handle.mock.calls.map(([channel, fn]) => [channel, fn]));
    const get = registered.get(IPC_CHANNELS.BOT_EXAMPLES_GET) as (
      e: unknown,
      r: unknown,
    ) => unknown;
    expect(() => get({ senderFrame: { parent: {} } }, ROLE)).toThrow(/app window/);
    expect(() => get({ senderFrame: { parent: null } }, ROLE)).toThrow("untrusted");
  });
});
