/**
 * ChannelGateway follow-up persistence tests
 *
 * Follow-up assistant replies are delivered via assistant_message + follow_up_completed/failed.
 * These tests ensure the gateway flushes debounced buffers and finalizes Telegram draft streams
 * so digests/transcripts can include assistant output from follow-ups.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { EventEmitter } from "events";

// Mock better-sqlite3 (native module) before importing ChannelGateway
vi.mock("better-sqlite3", () => {
  return {
    default: vi.fn().mockImplementation(() => ({
      exec: vi.fn(),
      prepare: vi.fn().mockReturnValue({
        run: vi.fn().mockReturnValue({ changes: 1 }),
        get: vi.fn(),
        all: vi.fn().mockReturnValue([]),
      }),
      close: vi.fn(),
    })),
  };
});

// Mock electron APIs used by gateway modules
vi.mock("electron", () => ({
  app: {
    getPath: vi.fn().mockReturnValue("/tmp/test-cowork"),
  },
  BrowserWindow: {
    getAllWindows: vi.fn().mockReturnValue([]),
  },
}));

import { ChannelGateway } from "../index";

function createMockDb() {
  return {
    prepare: vi.fn().mockReturnValue({
      run: vi.fn().mockReturnValue({ changes: 1 }),
      get: vi.fn(),
      all: vi.fn().mockReturnValue([]),
    }),
    transaction: vi.fn((fn: Any) => fn),
  } as Any;
}

const tick = () => new Promise<void>((resolve) => setImmediate(() => resolve()));

describe("ChannelGateway follow-up listeners", () => {
  let agentDaemon: EventEmitter;

  beforeEach(() => {
    agentDaemon = Object.assign(new EventEmitter(), {
      getTask: (id: string) => ({
        id,
        runId: "current",
        runRevision: 4,
        status: "completed",
        terminalStatus: "ok",
      }),
    });
  });

  const emitTimeline = (
    timelineType: string,
    taskId: string,
    legacyType: string,
    payload: Record<string, unknown> = {},
  ) => {
    agentDaemon.emit(timelineType, {
      taskId,
      payload: {
        legacyType,
        ...payload,
      },
      timestamp: Date.now(),
      schemaVersion: 2,
      status: timelineType === "timeline_step_finished" ? "completed" : "in_progress",
    });
  };

  it("flushes + finalizes when a follow-up produced assistant output", async () => {
    const db = createMockDb();
    const gateway = new ChannelGateway(db, { agentDaemon: agentDaemon as Any });

    const router = (gateway as Any).router;
    router.sendTaskUpdate = vi.fn().mockResolvedValue(undefined);
    router.flushStreamingUpdateForTask = vi.fn().mockResolvedValue(undefined);
    router.finalizeDraftStreamForTask = vi.fn().mockResolvedValue(undefined);
    router.sendArtifacts = vi.fn().mockResolvedValue(undefined);

    emitTimeline("timeline_step_updated", "t1", "user_message", { message: "follow-up" });
    emitTimeline("timeline_step_updated", "t1", "assistant_message", {
      message: "Follow-up response",
    });
    emitTimeline("timeline_step_updated", "t1", "follow_up_completed");

    await tick();
    await tick();

    expect(router.flushStreamingUpdateForTask).toHaveBeenCalledWith("t1");
    expect(router.finalizeDraftStreamForTask).toHaveBeenCalledWith("t1", "Follow-up response");
    expect(router.sendArtifacts).toHaveBeenCalledWith(
      "t1",
      expect.objectContaining({ runId: "current", runRevision: 4 }),
    );
    // assistant_message should be the only call to sendTaskUpdate (no extra confirmation)
    expect(router.sendTaskUpdate).toHaveBeenCalledTimes(1);
  });

  it("sends a confirmation when a follow-up produced no assistant output", async () => {
    const db = createMockDb();
    const gateway = new ChannelGateway(db, { agentDaemon: agentDaemon as Any });

    const router = (gateway as Any).router;
    router.sendTaskUpdate = vi.fn().mockResolvedValue(undefined);
    router.flushStreamingUpdateForTask = vi.fn().mockResolvedValue(undefined);
    router.finalizeDraftStreamForTask = vi.fn().mockResolvedValue(undefined);
    router.sendArtifacts = vi.fn().mockResolvedValue(undefined);

    emitTimeline("timeline_step_updated", "t2", "user_message", { message: "follow-up" });
    emitTimeline("timeline_step_updated", "t2", "follow_up_completed");

    await tick();
    await tick();

    expect(router.flushStreamingUpdateForTask).not.toHaveBeenCalled();
    expect(router.finalizeDraftStreamForTask).not.toHaveBeenCalled();
    expect(router.sendTaskUpdate).toHaveBeenCalledTimes(1);
    expect(router.sendArtifacts).toHaveBeenCalledWith(
      "t2",
      expect.objectContaining({ runId: "current", runRevision: 4 }),
    );
  });

  it.each([
    { terminalStatus: "partial_success", label: "Partly done" },
    { terminalStatus: "needs_user_action", label: "Needs attention" },
    { terminalStatus: undefined, label: "Unverified" },
  ])(
    "labels $label instead of confirming or forwarding artifacts",
    async ({ terminalStatus, label }) => {
      Object.assign(agentDaemon, {
        getTask: () => ({
          id: "t",
          status: "completed",
          terminalStatus,
          resultSummary: "Saved draft",
        }),
      });
      const gateway = new ChannelGateway(createMockDb(), { agentDaemon: agentDaemon as Any });
      const router = (gateway as Any).router;
      router.sendTaskUpdate = vi.fn().mockResolvedValue(undefined);
      router.sendArtifacts = vi.fn().mockResolvedValue(undefined);

      emitTimeline("timeline_step_updated", "t", "user_message", { message: "follow-up" });
      emitTimeline("timeline_step_updated", "t", "follow_up_completed");
      await tick();

      expect(router.sendTaskUpdate).toHaveBeenCalledWith("t", expect.stringContaining(label));
      expect(router.sendTaskUpdate).toHaveBeenCalledWith(
        "t",
        expect.stringContaining("Saved draft"),
      );
      expect(router.sendArtifacts).not.toHaveBeenCalled();
    },
  );

  it("cannot deliver an earlier turn's completion after a new run", async () => {
    const gateway = new ChannelGateway(createMockDb(), { agentDaemon: agentDaemon as Any });
    const router = (gateway as Any).router;
    router.sendTaskUpdate = vi.fn().mockResolvedValue(undefined);
    router.sendArtifacts = vi.fn().mockResolvedValue(undefined);

    emitTimeline("timeline_step_updated", "t", "follow_up_completed", {
      runId: "earlier",
      runRevision: 2,
    });
    await tick();

    expect(router.sendTaskUpdate).not.toHaveBeenCalled();
    expect(router.sendArtifacts).not.toHaveBeenCalled();
  });

  it("does not finalize or publish when a later turn begins during a stream flush", async () => {
    const gateway = new ChannelGateway(createMockDb(), { agentDaemon: agentDaemon as Any });
    const router = (gateway as Any).router;
    router.sendTaskUpdate = vi.fn();
    router.finalizeDraftStreamForTask = vi.fn();
    router.sendArtifacts = vi.fn();
    router.flushStreamingUpdateForTask = vi.fn(async () => {
      Object.assign(agentDaemon, {
        getTask: (id: string) => ({ id, status: "executing", runId: "next", runRevision: 5 }),
      });
    });
    emitTimeline("timeline_step_updated", "t", "user_message", { message: "follow-up" });
    emitTimeline("timeline_step_updated", "t", "assistant_message", { message: "Earlier answer" });
    emitTimeline("timeline_step_updated", "t", "follow_up_completed", {
      runId: "current",
      runRevision: 4,
    });
    await tick();
    expect(router.flushStreamingUpdateForTask).toHaveBeenCalledOnce();
    expect(router.finalizeDraftStreamForTask).not.toHaveBeenCalled();
    expect(router.sendArtifacts).not.toHaveBeenCalled();
  });

  it("withholds closed approvals, old failures and internal notes", async () => {
    const gateway = new ChannelGateway(createMockDb(), { agentDaemon: agentDaemon as Any });
    const router = (gateway as Any).router;
    router.sendTaskUpdate = vi.fn();
    router.sendApprovalRequest = vi.fn();
    router.handleTaskFailure = vi.fn();
    router.handleTaskCancelled = vi.fn();
    emitTimeline("timeline_step_updated", "t", "assistant_message", {
      internal: true,
      message: "Private note",
    });
    emitTimeline("timeline_step_updated", "t", "approval_requested", {
      approval: { id: "closed" },
    });
    emitTimeline("timeline_error", "t", "error", { runId: "old", runRevision: 2 });
    emitTimeline("timeline_step_updated", "t", "follow_up_failed", {
      runId: "old",
      runRevision: 2,
    });
    emitTimeline("timeline_step_updated", "t", "task_cancelled", { runId: "old", runRevision: 2 });
    await tick();
    expect(router.sendTaskUpdate).not.toHaveBeenCalled();
    expect(router.sendApprovalRequest).not.toHaveBeenCalled();
    expect(router.handleTaskFailure).not.toHaveBeenCalled();
    expect(router.handleTaskCancelled).not.toHaveBeenCalled();
  });

  it("flushes + finalizes partial output on follow-up failure, then sends a failure message", async () => {
    Object.assign(agentDaemon, {
      getTask: (id: string) => ({ id, status: "failed", terminalStatus: "failed" }),
    });
    const db = createMockDb();
    const gateway = new ChannelGateway(db, { agentDaemon: agentDaemon as Any });

    const router = (gateway as Any).router;
    router.sendTaskUpdate = vi.fn().mockResolvedValue(undefined);
    router.flushStreamingUpdateForTask = vi.fn().mockResolvedValue(undefined);
    router.finalizeDraftStreamForTask = vi.fn().mockResolvedValue(undefined);

    emitTimeline("timeline_step_updated", "t3", "user_message", { message: "follow-up" });
    emitTimeline("timeline_step_updated", "t3", "assistant_message", { message: "Partial answer" });
    emitTimeline("timeline_step_updated", "t3", "follow_up_failed", { error: "boom" });

    await tick();
    await tick();

    expect(router.flushStreamingUpdateForTask).toHaveBeenCalledWith("t3");
    expect(router.finalizeDraftStreamForTask).toHaveBeenCalledWith("t3", "Partial answer");
    // assistant_message + follow_up_failed each send one update
    expect(router.sendTaskUpdate).toHaveBeenCalledTimes(2);
  });

  it("finalizes paused task output so draft streaming does not leave a dangling cursor", async () => {
    Object.assign(agentDaemon, {
      getTask: (id: string) => ({ id, status: "paused", terminalStatus: "needs_user_action" }),
    });
    const db = createMockDb();
    const gateway = new ChannelGateway(db, { agentDaemon: agentDaemon as Any });

    const router = (gateway as Any).router;
    router.flushStreamingUpdateForTask = vi.fn().mockResolvedValue(undefined);
    router.finalizeDraftStreamForTask = vi.fn().mockResolvedValue(undefined);

    emitTimeline("timeline_step_updated", "t4", "task_paused", {
      message: "Need more input",
      reason: "user_input",
    });

    await tick();
    await tick();

    expect(router.flushStreamingUpdateForTask).toHaveBeenCalledWith("t4");
    expect(router.finalizeDraftStreamForTask).toHaveBeenCalledWith("t4", "Need more input");
  });
});
