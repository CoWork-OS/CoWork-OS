import { beforeEach, describe, expect, it, vi } from "vitest";
import { SECOND_OPINION_IPC_CHANNELS as CHANNELS } from "../../../shared/second-opinion";

const { registered } = vi.hoisted(() => ({
  registered: new Map<string, (event: unknown, raw?: unknown) => Promise<unknown>>(),
}));
vi.mock("electron", () => ({
  ipcMain: { handle: vi.fn((channel, handler) => registered.set(channel, handler)) },
}));

import { rateLimiter } from "../../utils/rate-limiter";
import { setupSecondOpinionHandlers } from "../second-opinion-handlers";

const TASK = "11111111-1111-4111-8111-111111111111";
const REVIEW = "22222222-2222-4222-8222-222222222222";
const reviewer = { label: "GPT-6.3 Astra", providerType: "openai", modelKey: "gpt-6.3-astra" };

const mainFrame = {};
const webContents = { mainFrame };
const fromMainWindow = { sender: webContents, senderFrame: mainFrame };
const authorizeTask = vi.fn(async (): Promise<unknown> => ({}));
const service = {
  preview: vi.fn(async () => ({ files: [], leftOut: 0 })),
  start: vi.fn(async () => ({ id: REVIEW })),
  list: vi.fn(async () => []),
  sessionOf: vi.fn(() => TASK),
  stop: vi.fn(async () => {}),
  send: vi.fn(async () => {}),
};
const call = (channel: string, raw?: unknown, event: unknown = fromMainWindow) =>
  registered.get(channel)!(event, raw);

const GOOD: [string, object, keyof typeof service][] = [
  [CHANNELS.PREVIEW, { taskId: TASK, eventId: "e" }, "preview"],
  [CHANNELS.START, { taskId: TASK, eventId: "e", question: "Why?", reviewer }, "start"],
  [CHANNELS.LIST, { taskId: TASK }, "list"],
  [CHANNELS.STOP, { id: REVIEW }, "stop"],
  [CHANNELS.SEND, { id: REVIEW, points: [1, 2] }, "send"],
];

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(rateLimiter, "check").mockReturnValue(true);
  setupSecondOpinionHandlers({
    getMainWindow: () => ({ isDestroyed: () => false, webContents }) as never,
    authorizeTask,
    service: () => service as never,
  });
});

describe("second opinion handlers", () => {
  it.each(GOOD)("%s checks who may manage the session, then acts", async (channel, raw, method) => {
    await call(channel, raw);
    expect(authorizeTask).toHaveBeenCalledWith(fromMainWindow, TASK);
    expect(service[method]).toHaveBeenCalledTimes(1);

    authorizeTask.mockRejectedValueOnce(new Error("Not allowed."));
    await expect(call(channel, raw)).rejects.toThrow("Not allowed.");
    expect(service[method]).toHaveBeenCalledTimes(1);
  });

  it.each(GOOD)("%s refuses other windows and frames", async (channel, raw, method) => {
    for (const event of [
      { sender: { mainFrame }, senderFrame: mainFrame },
      { sender: webContents, senderFrame: {} },
    ]) {
      await expect(call(channel, raw, event)).rejects.toThrow("main window");
    }
    expect(service[method]).not.toHaveBeenCalled();
  });

  it("takes the person's own Claude Code as a reviewer, with a model it knows", async () => {
    const own = { label: "Opus 5.6", runtime: "claude-code", modelKey: "opus" };
    const raw = { taskId: TASK, eventId: "e", reviewer: own };
    await call(CHANNELS.START, raw);
    expect(service.start).toHaveBeenCalledWith(raw, { fromMainWindow: true });
    for (const change of [
      { modelKey: "--help" },
      { runtime: "codex" },
      { providerType: "openai" },
    ]) {
      const bad = { ...raw, reviewer: { ...own, ...change } };
      await expect(call(CHANNELS.START, bad)).rejects.toThrow();
    }
  });

  it.each([
    [CHANNELS.PREVIEW, { taskId: "x", eventId: "e" }],
    [CHANNELS.START, { taskId: TASK, eventId: "e" }],
    [CHANNELS.START, { taskId: TASK, eventId: "e", reviewer: { ...reviewer, providerType: "x" } }],
    [CHANNELS.START, { taskId: TASK, eventId: "e", reviewer: { ...reviewer, label: "a\nb" } }],
    [CHANNELS.START, { taskId: TASK, eventId: "e", reviewer, question: "x".repeat(2_001) }],
    [CHANNELS.START, { taskId: TASK, eventId: "e", reviewer, shellAccess: true }],
    [CHANNELS.SEND, { id: REVIEW, points: [] }],
    [CHANNELS.SEND, { id: REVIEW, points: [1], message: "Do something else" }],
  ])("%s refuses input it doesn't know: %j", async (channel, raw) => {
    await expect(call(channel, raw)).rejects.toThrow();
    expect(authorizeTask).not.toHaveBeenCalled();
  });
});
