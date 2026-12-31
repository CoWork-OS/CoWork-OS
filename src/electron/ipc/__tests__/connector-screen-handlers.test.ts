import { beforeEach, describe, expect, it, vi } from "vitest";
import type { IpcMainInvokeEvent } from "electron";

const { registered } = vi.hoisted(() => ({
  registered: new Map<string, (event: IpcMainInvokeEvent, raw: unknown) => Promise<unknown>>(),
}));
vi.mock("electron", () => ({
  ipcMain: { handle: vi.fn((channel, handler) => registered.set(channel, handler)) },
}));

import {
  CONNECTOR_SCREEN_IPC_CHANNELS as CHANNELS,
  CONNECTOR_SCREEN_LIMITS,
} from "../../../shared/connector-screens";
import { GUEST_IPC_ALLOWLIST } from "../../security/guest-ipc-allowlist";
import { rateLimiter } from "../../utils/rate-limiter";
import { setupConnectorScreenHandlers } from "../connector-screen-handlers";

const event = { senderFrame: { parent: null } } as IpcMainInvokeEvent;
const screen = {
  taskId: "11111111-1111-4111-8111-111111111111",
  screenId: "22222222-2222-4222-8222-222222222222",
};
const valid: Record<string, Record<string, unknown>> = {
  [CHANNELS.LOAD]: screen,
  [CHANNELS.LIST_TOOLS]: screen,
  [CHANNELS.CALL_TOOL]: { ...screen, name: "close", arguments: { id: 1 }, clicked: true },
  [CHANNELS.ANSWER_CALL]: { ...screen, requestId: screen.taskId, allowed: true },
  [CHANNELS.SAVE_VIEW_STATE]: { ...screen, state: "{}" },
  [CHANNELS.SAVE_MODEL_CONTEXT]: { ...screen, content: [] },
};

let service: Record<string, ReturnType<typeof vi.fn>>;
let authorizeTask: ReturnType<typeof vi.fn>;
const total = () =>
  Object.values(service).reduce((count, method) => count + method.mock.calls.length, 0);

beforeEach(() => {
  registered.clear();
  vi.spyOn(rateLimiter, "check").mockReturnValue(true);
  service = Object.fromEntries(
    ["load", "listTools", "callTool", "answer", "saveViewState", "saveModelContext"].map((name) => [
      name,
      vi.fn(async () => name),
    ]),
  );
  authorizeTask = vi.fn(async () => {});
  setupConnectorScreenHandlers({ service: service as Any, authorizeTask });
});

describe("connector screen channels", () => {
  it("check the window's place in the conversation before anything else runs", async () => {
    expect([...registered.keys()].sort()).toEqual(Object.values(CHANNELS).sort());
    const views = [CHANNELS.LOAD, CHANNELS.LIST_TOOLS] as string[];
    for (const [channel, input] of Object.entries(valid)) {
      authorizeTask.mockRejectedValueOnce(new Error("Not a member"));
      await expect(registered.get(channel)!(event, input), channel).rejects.toThrow("Not a member");
      expect(total(), channel).toBe(0);
      expect(authorizeTask).toHaveBeenLastCalledWith(
        event,
        screen.taskId,
        views.includes(channel) ? "view" : "contribute",
      );
    }
    for (const [channel, input] of Object.entries(valid))
      await registered.get(channel)!(event, input);
    expect(total()).toBe(Object.keys(valid).length);
  });

  it("refuse a framed page, extra fields and wrong ids", async () => {
    const framed = { senderFrame: { parent: {} } } as IpcMainInvokeEvent;
    for (const [channel, input] of Object.entries(valid)) {
      const handle = registered.get(channel)!;
      await expect(handle(framed, input), channel).rejects.toThrow("only available to the app");
      await expect(handle(event, { ...input, extra: 1 }), channel).rejects.toThrow();
      await expect(handle(event, { ...input, screenId: "../x" }), channel).rejects.toThrow();
    }
    expect(authorizeTask).not.toHaveBeenCalled();
    expect(total()).toBe(0);
  });

  it("refuse arguments, state and reports over their size", async () => {
    const big = "x".repeat(CONNECTOR_SCREEN_LIMITS.toolArgumentBytes);
    const refused: Array<[string, Record<string, unknown>]> = [
      [CHANNELS.CALL_TOOL, { arguments: { big } }],
      [CHANNELS.SAVE_VIEW_STATE, { state: big }],
      [CHANNELS.SAVE_MODEL_CONTEXT, { structuredContent: { big } }],
    ];
    for (const [channel, change] of refused) {
      await expect(
        registered.get(channel)!(event, { ...valid[channel], ...change }),
        channel,
      ).rejects.toThrow();
    }
    expect(total()).toBe(0);
  });

  it("stay closed to guest windows", () => {
    const open = [...(GUEST_IPC_ALLOWLIST as Iterable<string>)];
    for (const channel of Object.values(CHANNELS)) expect(open).not.toContain(channel);
  });
});
