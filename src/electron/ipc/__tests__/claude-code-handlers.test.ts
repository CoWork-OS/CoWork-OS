import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  CLAUDE_CODE_DISCLOSURE_VERSION,
  CLAUDE_CODE_IPC_CHANNELS as CHANNELS,
  type ClaudeCodeStatus,
} from "../../../shared/claude-code-runtime";
import type { Task } from "../../../shared/types";

const { registered, store, limits } = vi.hoisted(() => ({
  registered: new Map<string, (event: unknown, raw?: unknown) => Promise<Any>>(),
  store: { enabled: false },
  limits: {
    get: vi.fn(() => ({ state: "unchecked", windows: [] })),
    refresh: vi.fn(async () => undefined),
    reset: vi.fn(),
    setListener: vi.fn(),
  },
}));

vi.mock("electron", () => ({
  ipcMain: { handle: vi.fn((channel, handler) => registered.set(channel, handler)) },
}));
vi.mock("../../agent/claude-code/usage-limits", () => ({ claudeCodeUsageLimits: limits }));
vi.mock("../../agent/claude-code/settings", () => ({
  ClaudeCodeSettingsManager: {
    isEnabled: () => store.enabled,
    needsNewConsent: () => false,
    getNewSession: () => ({ chosen: false }),
    setNewSession: vi.fn(),
    sharesTools: () => false,
    setSharesTools: vi.fn(),
    enable: vi.fn(() => {
      store.enabled = true;
    }),
    disable: vi.fn(() => {
      store.enabled = false;
    }),
  },
}));

import { ClaudeCodeSettingsManager } from "../../agent/claude-code/settings";
import type { ClaudeCodeAccountStatus } from "../../agent/claude-code/status";
import { setupClaudeCodeHandlers } from "../claude-code-handlers";

const mainFrame = {};
const webContents = { mainFrame, send: vi.fn() };
const fromMainWindow = { sender: webContents, senderFrame: mainFrame };
const READY: ClaudeCodeStatus = {
  installed: true,
  version: "2.1.358",
  supported: true,
  signedIn: true,
  method: "claude_account",
  checkedAt: 1,
};
const checkStatus = vi.fn(async (): Promise<ClaudeCodeAccountStatus> => READY);
const setTaskOptions = vi.fn((id: string) => ({ id }) as Task);
const sendQueuedNow = vi.fn(async () => {});
const authorizeTask = vi.fn(async (_event: unknown, _taskId: string): Promise<unknown> => ({}));
const call = (channel: string, raw?: unknown, event: unknown = fromMainWindow) =>
  registered.get(channel)!(event, raw);

beforeEach(() => {
  vi.clearAllMocks();
  store.enabled = false;
  checkStatus.mockResolvedValue(READY);
  setupClaudeCodeHandlers({
    getMainWindow: () => ({ isDestroyed: () => false, webContents }) as Any,
    checkStatus,
    authorizeTask,
    setTaskOptions,
    sendQueuedNow,
  });
});

describe("Claude Code IPC", () => {
  it("answers only the main frame of the main window", async () => {
    for (const event of [
      { sender: {}, senderFrame: mainFrame },
      { sender: webContents, senderFrame: {} },
    ]) {
      for (const channel of [
        CHANNELS.GET_STATE,
        CHANNELS.CHECK_STATUS,
        CHANNELS.SET_ENABLED,
        CHANNELS.GET_LIMITS,
        CHANNELS.SET_TASK_OPTIONS,
        CHANNELS.SET_NEW_SESSION,
        CHANNELS.SEND_QUEUED_NOW,
      ]) {
        await expect(call(channel, { enabled: false }, event)).rejects.toThrow("main window");
      }
    }
    expect(checkStatus).not.toHaveBeenCalled();
  });

  it("saves only known models and efforts for a session", async () => {
    const taskId = "11111111-2222-4333-8444-555555555555";
    const result = await call(CHANNELS.SET_TASK_OPTIONS, { taskId, model: "opus", effort: "high" });
    expect(result).toEqual({ id: taskId });
    expect(setTaskOptions).toHaveBeenCalledWith(taskId, { model: "opus", effort: "high" });
    setTaskOptions.mockClear();
    for (const raw of [
      { taskId, model: "--resume" },
      { taskId, effort: "all" },
      { taskId, permissionMode: "approve-all" },
      { taskId: "other", model: "opus" },
    ]) {
      await expect(call(CHANNELS.SET_TASK_OPTIONS, raw)).rejects.toThrow();
    }
    expect(setTaskOptions).not.toHaveBeenCalled();
  });

  it("leaves a session alone when its window may not manage it", async () => {
    const taskId = "11111111-2222-4333-8444-555555555555";
    authorizeTask.mockRejectedValueOnce(new Error("Not allowed"));
    await expect(call(CHANNELS.SET_TASK_OPTIONS, { taskId, model: "opus" })).rejects.toThrow(
      "Not allowed",
    );
    expect(authorizeTask).toHaveBeenCalledWith(fromMainWindow, taskId);
    expect(setTaskOptions).not.toHaveBeenCalled();
  });

  it("sends a waiting message now only for a window that may manage its session", async () => {
    const input = {
      taskId: "11111111-2222-4333-8444-555555555555",
      id: "message-1",
      expectedRevision: 0,
    };
    await call(CHANNELS.SEND_QUEUED_NOW, input);
    expect(sendQueuedNow).toHaveBeenCalledExactlyOnceWith(input);
    sendQueuedNow.mockClear();
    const next = { ...input, delivery: "next_step" };
    await call(CHANNELS.SEND_QUEUED_NOW, next);
    expect(sendQueuedNow).toHaveBeenCalledExactlyOnceWith(next);
    sendQueuedNow.mockClear();
    // The text is never taken from the window: only the waiting message itself is sent.
    for (const raw of [
      { ...input, message: "Other" },
      { ...input, delivery: "force" },
      { ...input, id: " " },
      { id: "x" },
      { taskId: input.taskId, id: input.id },
      { ...input, expectedRevision: -1 },
      { ...input, expectedRevision: 1.5 },
      { ...input, expectedRevision: Number.MAX_SAFE_INTEGER + 1 },
    ]) {
      await expect(call(CHANNELS.SEND_QUEUED_NOW, raw)).rejects.toThrow();
    }
    authorizeTask.mockRejectedValueOnce(new Error("Not allowed"));
    await expect(call(CHANNELS.SEND_QUEUED_NOW, input)).rejects.toThrow("Not allowed");
    expect(sendQueuedNow).not.toHaveBeenCalled();
  });

  it("starts nothing for the composer while the runtime is off", async () => {
    expect(await call(CHANNELS.GET_STATE)).toMatchObject({ enabled: false, status: null });
    expect(checkStatus).not.toHaveBeenCalled();
    // It answers at once, so the composer never waits for the program to open with a choice.
    store.enabled = true;
    expect(await call(CHANNELS.GET_STATE)).toMatchObject({ enabled: true, status: null });
    expect(checkStatus).not.toHaveBeenCalled();
    await call(CHANNELS.CHECK_STATUS);
    expect(await call(CHANNELS.GET_STATE)).toMatchObject({ enabled: true, status: READY });
  });

  it("saves only a known choice for new sessions", async () => {
    const choice = { chosen: true, model: "opus", effort: "high" };
    await call(CHANNELS.SET_NEW_SESSION, choice);
    expect(ClaudeCodeSettingsManager.setNewSession).toHaveBeenCalledWith(choice);
    for (const raw of [{}, { chosen: "yes" }, { chosen: true, model: "x" }, { ...choice, a: 1 }]) {
      await expect(call(CHANNELS.SET_NEW_SESSION, raw)).rejects.toThrow();
    }
    expect(ClaudeCodeSettingsManager.setNewSession).toHaveBeenCalledTimes(1);
  });

  it("shares connectors and skills only on a plain yes or no", async () => {
    await call(CHANNELS.SET_SHARES_TOOLS, { sharesTools: true });
    expect(ClaudeCodeSettingsManager.setSharesTools).toHaveBeenCalledWith(true);
    for (const raw of [undefined, {}, { sharesTools: "yes" }, { sharesTools: true, a: 1 }]) {
      await expect(call(CHANNELS.SET_SHARES_TOOLS, raw)).rejects.toThrow();
    }
    expect(ClaudeCodeSettingsManager.setSharesTools).toHaveBeenCalledTimes(1);
  });

  it("turns on only with the accepted notice and refuses unknown fields", async () => {
    for (const bad of [
      undefined,
      { enabled: true },
      { enabled: true, acceptedDisclosureVersion: "1" },
      { enabled: true, acceptedDisclosureVersion: 1, token: "x" },
    ]) {
      await expect(call(CHANNELS.SET_ENABLED, bad)).rejects.toThrow();
    }
    expect(ClaudeCodeSettingsManager.enable).not.toHaveBeenCalled();
    const accepted = { enabled: true, acceptedDisclosureVersion: CLAUDE_CODE_DISCLOSURE_VERSION };
    expect(await call(CHANNELS.SET_ENABLED, accepted)).toMatchObject({ enabled: true });
    expect(await call(CHANNELS.SET_ENABLED, { enabled: false })).toMatchObject({ enabled: false });
    expect(limits.reset).toHaveBeenCalled();
  });

  it("reads limits only when turned on and signed in", async () => {
    await call(CHANNELS.GET_LIMITS, { refresh: true });
    expect(limits.refresh).not.toHaveBeenCalled();
    store.enabled = true;
    checkStatus.mockResolvedValue({ ...READY, signedIn: false, method: "none" });
    await call(CHANNELS.GET_LIMITS, { refresh: true });
    expect(limits.refresh).not.toHaveBeenCalled();
    checkStatus.mockResolvedValue(READY);
    await call(CHANNELS.CHECK_STATUS);
    await call(CHANNELS.GET_LIMITS, { refresh: false });
    await call(CHANNELS.GET_LIMITS, { refresh: true });
    expect(limits.refresh.mock.calls).toEqual([["automatic"], ["person"]]);
  });

  it("forgets one sign-in's figures when another is found", async () => {
    await call(CHANNELS.CHECK_STATUS);
    limits.reset.mockClear();
    await call(CHANNELS.CHECK_STATUS);
    expect(limits.reset).not.toHaveBeenCalled();
    checkStatus.mockResolvedValue({ ...READY, method: "api_key" });
    await call(CHANNELS.CHECK_STATUS);
    expect(limits.reset).toHaveBeenCalledOnce();
  });

  it("notices another account before it shows figures, and never sends the fingerprint", async () => {
    store.enabled = true;
    const signedInAs = (account: string) => ({ ...READY, account, checkedAt: Date.now() - 11_000 });
    checkStatus.mockResolvedValue(signedInAs("a"));
    await call(CHANNELS.GET_LIMITS, { refresh: false });
    await call(CHANNELS.GET_LIMITS, { refresh: false });
    expect(limits.reset).not.toHaveBeenCalled();
    // A check that failed says nothing about the account.
    checkStatus.mockResolvedValue({ ...READY, signedIn: false, problem: "sign_in_unreadable" });
    await call(CHANNELS.CHECK_STATUS);
    expect(limits.reset).not.toHaveBeenCalled();
    limits.refresh.mockClear();
    checkStatus.mockResolvedValue({ ...signedInAs("b"), checkedAt: Date.now() });
    await call(CHANNELS.GET_LIMITS, { refresh: false });
    expect(limits.reset).toHaveBeenCalledOnce();
    expect(limits.reset.mock.invocationCallOrder[0]).toBeLessThan(
      limits.refresh.mock.invocationCallOrder[0],
    );
    // Asked again within seconds, it doesn't start the program for this.
    checkStatus.mockClear();
    await call(CHANNELS.GET_LIMITS, { refresh: false });
    expect(checkStatus).not.toHaveBeenCalled();
    expect((await call(CHANNELS.GET_STATE)).status).not.toHaveProperty("account");
  });

  it("still tries to read when its own account check fails, and stays signed in", async () => {
    store.enabled = true;
    checkStatus.mockResolvedValue({ ...READY, checkedAt: Date.now() - 11_000 });
    await call(CHANNELS.CHECK_STATUS);
    const failed = { ...READY, supported: false, signedIn: false, method: "none" as const };
    checkStatus.mockResolvedValue({ ...failed, problem: "version_unreadable" });
    await call(CHANNELS.GET_LIMITS, { refresh: true });
    expect(limits.refresh).toHaveBeenCalledExactlyOnceWith("person");
    expect((await call(CHANNELS.GET_STATE)).status).toMatchObject({ signedIn: true });
    // Someone who asks for the check sees that it failed.
    expect((await call(CHANNELS.CHECK_STATUS)).status).toMatchObject({
      problem: "version_unreadable",
    });
  });

  it("returns exactly the documented fields", async () => {
    store.enabled = true;
    const state = await call(CHANNELS.CHECK_STATUS);
    expect(Object.keys(state).sort()).toEqual([
      "enabled",
      "limits",
      "newSession",
      "noticeChanged",
      "sharesTools",
      "status",
    ]);
    expect(Object.keys(state.status).sort()).toEqual([
      "checkedAt",
      "installed",
      "method",
      "signedIn",
      "supported",
      "version",
    ]);
  });
});
