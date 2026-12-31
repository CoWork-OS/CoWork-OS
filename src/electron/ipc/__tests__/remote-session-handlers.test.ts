import { afterEach, describe, expect, it, vi } from "vitest";

const handlers = vi.hoisted(
  () => new Map<string, (event: unknown, raw?: unknown) => Promise<unknown>>(),
);
vi.mock("electron", () => ({
  ipcMain: { handle: (channel: string, handler: never) => handlers.set(channel, handler) },
}));

import { REMOTE_SESSION_CHANNELS as C } from "../../../shared/remote-sessions";
import { GUEST_IPC_ALLOWLIST } from "../../security/guest-ipc-allowlist";
import { setupRemoteSessionHandlers } from "../remote-session-handlers";

const TASK = "4f9a1f0e-7f0e-4c36-9a59-0a0d7c1f2b11";
const APPROVAL = "9b1f8a52-6a2b-4f0c-8f1d-0f6f3f5f7a22";
const HASH = "b".repeat(64);
const session = { deviceId: "studio", taskId: TASK };

function setup() {
  const mainFrame = {};
  const sessions = {
    computers: vi.fn(() => []),
    requests: vi.fn(async () => ({ approvals: [], inputRequests: [], elsewhere: false })),
    answer: vi.fn(async () => ({ status: "handled" })),
  };
  setupRemoteSessionHandlers(
    sessions,
    () => ({ isDestroyed: () => false, webContents: mainFrame }) as never,
  );
  const call = (channel: string, raw?: unknown, sender: unknown = mainFrame) =>
    handlers.get(channel)!({ sender }, raw);
  return { sessions, call };
}

afterEach(() => handlers.clear());

describe("remote session IPC", () => {
  it("serves only the app's main window", async () => {
    const { sessions, call } = setup();
    for (const channel of [C.COMPUTERS, C.REQUESTS, C.ANSWER])
      await expect(call(channel, session, {})).rejects.toThrow("main window");
    expect(sessions.computers).not.toHaveBeenCalled();
    for (const channel of Object.values(C))
      expect([...GUEST_IPC_ALLOWLIST.keys()]).not.toContain(channel);
  });

  it("passes on a complete one-time answer", async () => {
    const { sessions, call } = setup();
    const answer = { kind: "approval", approvalId: APPROVAL, revisionHash: HASH, approved: true };
    await expect(call(C.ANSWER, { session, answer })).resolves.toEqual({ status: "handled" });
    expect(sessions.answer).toHaveBeenCalledWith(session, answer);
    await call(C.REQUESTS, session);
    expect(sessions.requests).toHaveBeenCalledWith(session);
  });

  it.each([
    ["no revision", { kind: "approval", approvalId: APPROVAL, approved: true }],
    [
      "a wider scope",
      { kind: "approval", approvalId: APPROVAL, revisionHash: HASH, approved: true, scope: "all" },
    ],
    ["an unknown kind", { kind: "policy", approvalId: APPROVAL }],
    ["a bad id", { kind: "approval", approvalId: "../x", revisionHash: HASH, approved: true }],
  ])("refuses an answer with %s", async (_what, answer) => {
    const { sessions, call } = setup();
    await expect(call(C.ANSWER, { session, answer })).rejects.toThrow();
    expect(sessions.answer).not.toHaveBeenCalled();
  });

  it("refuses a session it can't name", async () => {
    const { sessions, call } = setup();
    await expect(call(C.REQUESTS, { ...session, taskId: "x" })).rejects.toThrow();
    await expect(call(C.REQUESTS, { taskId: TASK })).rejects.toThrow();
    expect(sessions.requests).not.toHaveBeenCalled();
  });
});
