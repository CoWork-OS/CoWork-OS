import { beforeEach, describe, expect, it, vi } from "vitest";
import { REMOTE_SESSION_CHANNELS } from "../../../shared/remote-sessions";
import type {
  ApprovalRequest,
  InputRequest,
  ManagedDevice,
  RemoteGatewayStatus,
} from "../../../shared/types";
import { RemoteSessions, waitingSessionNotice } from "../remote-sessions";

const HASH = "c".repeat(64);
const ref = { deviceId: "studio", taskId: "task" };

const approval = (overrides: Partial<ApprovalRequest> = {}): ApprovalRequest => ({
  id: "approval",
  taskId: "task",
  type: "run_command",
  description: "Run a command",
  details: { command: "npm test" },
  status: "pending",
  requestedAt: 1,
  revisionHash: HASH,
  ...overrides,
});

const question: InputRequest = {
  id: "question",
  taskId: "task",
  questions: [
    { header: "Color", id: "color", question: "Which color?", options: [{ label: "Blue" }] },
  ] as InputRequest["questions"],
  status: "pending",
  requestedAt: 1,
};

describe("RemoteSessions", () => {
  let devices: ManagedDevice[];
  let status: Record<string, Partial<RemoteGatewayStatus>>;
  let approvals: ApprovalRequest[];
  let questions: InputRequest[];
  let respond: ReturnType<typeof vi.fn>;
  let send: ReturnType<typeof vi.fn>;
  let onAttentionChanged: ReturnType<typeof vi.fn>;
  let sessions: RemoteSessions;

  beforeEach(() => {
    devices = [{ id: "studio", name: "Studio" }] as ManagedDevice[];
    status = { studio: { state: "connected", scopes: ["admin"] } };
    approvals = [approval()];
    questions = [];
    respond = vi.fn(async () => ({ status: "handled" }));
    send = vi.fn();
    onAttentionChanged = vi.fn();
    sessions = new RemoteSessions({
      getDatabase: () => null,
      listDevices: () => devices,
      nodeAliases: async (device) => [`remote-gateway:${device.id}`],
      getStatus: (id) => status[id] as RemoteGatewayStatus | undefined,
      request: async (_deviceId, method, params) => {
        const { taskId } = (params ?? {}) as { taskId?: string };
        if (method === "approval.list")
          return { approvals: approvals.filter((entry) => entry.taskId === taskId) };
        if (method === "inputRequest.list" || method === "input_request.list")
          return { inputRequests: questions.filter((entry) => entry.taskId === taskId) };
        if (method.endsWith(".respond")) return respond(method, params);
        throw new Error(`Unexpected ${method}`);
      },
      send,
      onAttentionChanged,
      onWaiting: vi.fn(),
      onSettled: vi.fn(),
    });
  });

  it("sends one one-time answer for exactly the request that was shown", async () => {
    const [shown] = (await sessions.requests(ref)).approvals;
    const answer = {
      kind: "approval" as const,
      approvalId: shown.id,
      revisionHash: shown.revisionHash!,
      approved: true,
    };
    await expect(sessions.answer(ref, answer)).resolves.toEqual({ status: "handled" });
    expect(respond).toHaveBeenCalledWith("approval.respond", {
      approvalId: "approval",
      approved: true,
      expectedRevisionHash: HASH,
    });
  });

  it("doesn't answer a request that changed or is already answered", async () => {
    const answer = {
      kind: "approval" as const,
      approvalId: "approval",
      revisionHash: "d".repeat(64),
      approved: true,
    };
    await expect(sessions.answer(ref, answer)).rejects.toThrow("changed");
    approvals = [];
    await expect(sessions.answer(ref, answer)).resolves.toEqual({ status: "not_found" });
    expect(respond).not.toHaveBeenCalled();
  });

  it("doesn't answer what has to be answered over there", async () => {
    approvals = [approval({ details: { draftRevision: 1 } })];
    await expect(sessions.requests(ref)).resolves.toEqual({
      approvals: [],
      inputRequests: [],
      elsewhere: true,
    });
    await sessions.answer(ref, {
      kind: "approval",
      approvalId: "approval",
      revisionHash: HASH,
      approved: true,
    });
    expect(respond).not.toHaveBeenCalled();
  });

  it("passes on only answers the question offers", async () => {
    questions = [question];
    const answer = (optionLabel: string) =>
      sessions.answer(ref, {
        kind: "question",
        requestId: "question",
        status: "submitted",
        answers: { color: { optionLabel }, extra: { otherText: "always" } },
      });
    await expect(answer("Red")).rejects.toThrow("answers shown");
    await answer("Blue");
    expect(respond).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/\.respond$/), {
      requestId: "question",
      status: "submitted",
      answers: { color: { optionLabel: "Blue" } },
    });
  });

  it("reads nothing where this computer may not answer, or can't reach the other one", async () => {
    status.studio = { state: "connected", scopes: ["read"] };
    const answer = {
      kind: "approval" as const,
      approvalId: "approval",
      revisionHash: HASH,
      approved: true,
    };
    await expect(sessions.answer(ref, answer)).resolves.toEqual({ status: "not_found" });
    status.studio = { state: "reconnecting" };
    await expect(sessions.answer(ref, answer)).rejects.toThrow("can't be reached");
    expect(respond).not.toHaveBeenCalled();
  });

  it("tells the window about computers only when something about them changed", async () => {
    vi.spyOn(sessions.sync, "start").mockResolvedValue();
    const stop = vi.spyOn(sessions.sync, "stop");
    const forget = vi.spyOn(sessions.sync, "forget").mockResolvedValue();
    send.mockClear();
    sessions.onConnectionChanged("studio");
    status.studio = { state: "reconnecting" };
    sessions.onConnectionChanged("studio");
    status.studio = { state: "connecting" };
    sessions.onConnectionChanged("studio");
    // Offline once, however often it is tried again.
    expect(send).toHaveBeenCalledExactlyOnceWith(REMOTE_SESSION_CHANNELS.CHANGED, {
      computers: [{ id: "studio", name: "Studio", nodeId: "remote-gateway:studio", online: false }],
    });
    expect(stop).toHaveBeenCalledOnce();
    expect(onAttentionChanged).toHaveBeenCalledTimes(2);

    devices = [];
    await sessions.onDevicesChanged();
    expect(forget).toHaveBeenCalledExactlyOnceWith({
      id: "studio",
      nodeId: "remote-gateway:studio",
    });
    expect(send).toHaveBeenLastCalledWith(REMOTE_SESSION_CHANNELS.CHANGED, { computers: [] });
  });

  it("names the computer in the notice", () => {
    const computer = { id: "studio", name: "Studio", nodeId: "n", aliases: [] };
    expect(
      waitingSessionNotice({ computer, taskId: "task", title: "Fix the build", kind: "approval" }),
    ).toEqual({ title: "Approval needed · Fix the build", message: "Waiting on Studio." });
  });
});
