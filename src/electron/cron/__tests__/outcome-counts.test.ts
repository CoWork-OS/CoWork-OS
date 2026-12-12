import { stoppedRunCases } from "../../../shared/__tests__/run-outcome-cases";
import { formatCronChannelMessage } from "../task-result";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { summarizeCronRunSuccess } from "../../../shared/cron-outcomes";
import {
  reconcileCronOutcomeCounts,
  recordCronRunCompletion,
  resetCronOutcomeCounts,
} from "../outcome-counts";
import type { CronJobStatus, CronJobState, CronRunHistoryEntry } from "../types";

function entry(status: CronJobStatus | string, runAtMs: number): CronRunHistoryEntry {
  return { runAtMs, durationMs: 1, status: status as CronJobStatus };
}

function record(state: CronJobState, status: CronJobStatus, runAtMs: number, max = 10) {
  recordCronRunCompletion(state, entry(status, runAtMs), max);
}

describe("versioned cron outcome counts", () => {
  it("counts one run of each category exactly once", () => {
    const state: CronJobState = {};
    const statuses: CronJobStatus[] = [
      "ok",
      "partial_success",
      "needs_user_action",
      "error",
      "timeout",
      "cancelled",
      "skipped",
    ];
    statuses.forEach((status, index) => record(state, status, index + 1));
    expect(state.outcomeCounts?.counts).toEqual({
      ok: 1,
      partial_success: 1,
      needs_user_action: 1,
      error: 1,
      timeout: 1,
      cancelled: 1,
      skipped: 1,
      legacyUnknown: 0,
    });
    const summary = summarizeCronRunSuccess(state.outcomeCounts!.counts);
    expect(summary.knownAttempts).toBe(6);
    expect(summary.ratePercent).toBe(17);
    // Compatibility fields use observed successes and failures alone.
    expect(state.totalRuns).toBe(7);
    expect(state.successfulRuns).toBe(1);
    expect(state.failedRuns).toBe(2);
  });

  it("100 needs-action runs are 0% run success, not 100%", () => {
    const state: CronJobState = {};
    for (let i = 0; i < 100; i++) record(state, "needs_user_action", i + 1, 10);
    expect(state.successfulRuns).toBe(0);
    expect(summarizeCronRunSuccess(state.outcomeCounts!.counts).ratePercent).toBe(0);
  });

  it("all skipped runs produce no rate", () => {
    const state: CronJobState = {};
    record(state, "skipped", 1);
    record(state, "skipped", 2);
    const summary = summarizeCronRunSuccess(state.outcomeCounts!.counts);
    expect(summary.ratePercent).toBeNull();
    expect(summary.skipped).toBe(2);
  });

  it("migrates old totals with ten retained rows without fabricating a lifetime rate", () => {
    const history = Array.from({ length: 10 }, (_, i) => entry(i < 7 ? "ok" : "error", 100 - i));
    const state: CronJobState = {
      totalRuns: 250,
      successfulRuns: 240,
      failedRuns: 10,
      runHistory: history,
    };
    const counts = reconcileCronOutcomeCounts(state);
    expect(counts.counts.ok).toBe(7);
    expect(counts.counts.error).toBe(3);
    expect(counts.counts.legacyUnknown).toBe(240);
    expect(counts.coveredTotalRuns).toBe(250);
    const summary = summarizeCronRunSuccess(counts.counts);
    expect(summary.ratePercent).toBe(70);
    expect(summary.unclassified).toBe(240);
    // The old cumulative successfulRuns is not split into guessed categories.
    expect(counts.counts.partial_success).toBe(0);
  });

  it("keeps unknown historic statuses unknown", () => {
    const state: CronJobState = { totalRuns: 2, runHistory: [entry("mystery", 2), entry("ok", 1)] };
    expect(reconcileCronOutcomeCounts(state).counts).toMatchObject({ ok: 1, legacyUnknown: 1 });
  });

  it("is idempotent across reloads", () => {
    const state: CronJobState = { totalRuns: 3, runHistory: [entry("ok", 3), entry("error", 2)] };
    const first = structuredClone(reconcileCronOutcomeCounts(state));
    const reloaded = JSON.parse(JSON.stringify(state)) as CronJobState;
    expect(reconcileCronOutcomeCounts(reloaded)).toEqual(first);
    expect(reconcileCronOutcomeCounts(reloaded)).toEqual(first);
  });

  it("detects a later legacy writer and classifies only its new retained records", () => {
    const state: CronJobState = {};
    record(state, "ok", 1);
    // An older build records two more runs: bumps totals and history, not the counts.
    state.totalRuns = 3;
    state.successfulRuns = 3;
    state.runHistory!.unshift(entry("needs_user_action", 3), entry("partial_success", 2));
    const counts = reconcileCronOutcomeCounts(state);
    expect(counts.counts).toMatchObject({ ok: 1, needs_user_action: 1, partial_success: 1 });
    expect(counts.counts.legacyUnknown).toBe(0);
    expect(counts.coveredTotalRuns).toBe(3);
    // Four more legacy runs, but the legacy writer kept only three history rows:
    // the run history no longer holds becomes unknown.
    state.totalRuns = 7;
    state.runHistory = [entry("ok", 7), entry("ok", 6), entry("error", 5)];
    expect(reconcileCronOutcomeCounts(state).counts).toMatchObject({
      ok: 3,
      error: 1,
      legacyUnknown: 1,
    });
  });

  it("re-derives the counts when a legacy writer cleared the history", () => {
    const state: CronJobState = {};
    record(state, "ok", 1);
    record(state, "ok", 2);
    // An older build clears the history, then records one failed run.
    state.totalRuns = 1;
    state.runHistory = [entry("error", 3)];
    const counts = reconcileCronOutcomeCounts(state);
    expect(counts.counts).toMatchObject({ ok: 0, error: 1, legacyUnknown: 0 });
    expect(counts.coveredTotalRuns).toBe(1);
  });

  it("clearing history resets both representations and later runs count normally", () => {
    const state: CronJobState = {};
    record(state, "ok", 1);
    record(state, "error", 2);
    resetCronOutcomeCounts(state);
    expect(state.totalRuns).toBe(0);
    expect(summarizeCronRunSuccess(state.outcomeCounts!.counts).ratePercent).toBeNull();
    record(state, "ok", 3);
    expect(state.outcomeCounts!.counts).toMatchObject({ ok: 1, error: 0 });
    expect(state.totalRuns).toBe(1);
  });
});

// Service-level behavior: classification of the durable task result.
vi.mock("electron", () => ({ app: { getPath: vi.fn().mockReturnValue("/mock/user/data") } }));
vi.mock("../store", () => ({
  loadCronStore: vi.fn().mockImplementation(async () => ({ version: 1, jobs: [] })),
  saveCronStore: vi.fn().mockResolvedValue(undefined),
  resolveCronStorePath: vi.fn().mockImplementation((p) => p || "/mock/cron/jobs.json"),
}));
vi.mock("../webhook", () => ({
  CronWebhookServer: vi.fn().mockImplementation(() => ({
    start: vi.fn(),
    stop: vi.fn(),
    getAddress: vi.fn().mockReturnValue(null),
    setTriggerHandler: vi.fn(),
    setJobLookup: vi.fn(),
  })),
}));

import { CronService } from "../service";
import type { CronServiceDeps } from "../types";

describe("CronService run outcome classification", () => {
  let clock = 1_000_000;
  beforeEach(() => {
    clock = 1_000_000;
  });

  async function runOnce(
    taskStatus: Record<string, unknown>,
    overrides: Partial<CronServiceDeps> = {},
    jobExtras: Record<string, unknown> = {},
  ) {
    const service = new CronService({
      cronEnabled: true,
      storePath: "/test/cron/jobs.json",
      createTask: vi.fn().mockResolvedValue({ id: "task-1" }),
      getTaskStatus: vi.fn().mockResolvedValue(taskStatus),
      nowMs: () => clock++,
      log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
      ...overrides,
    } as CronServiceDeps);
    await service.start();
    const added = await service.add({
      name: "Job",
      enabled: true,
      workspaceId: "ws",
      taskPrompt: "Do it",
      schedule: { kind: "every", everyMs: 60_000 },
      ...jobExtras,
    });
    if (!added.ok) throw new Error(added.error);
    await service.run(added.job.id, "force");
    const history = await service.getRunHistory(added.job.id);
    await service.stop();
    return history!;
  }

  it.each(stoppedRunCases)(
    "records and delivers $label consistently",
    async ({ snapshot, kind, label }) => {
      const deliverToChannel = vi.fn().mockResolvedValue(undefined);
      const history = await runOnce(
        { ...snapshot, resultSummary: "Draft saved", error: "private diagnostic" },
        { deliverToChannel },
        { delivery: { enabled: true, channelType: "slack", channelId: "C1" } },
      );
      const expected = {
        verified: "ok",
        legacy: "unknown",
        needs_action: "needs_user_action",
        partial: "partial_success",
        cancelled: "cancelled",
        interrupted: "error",
        failed: "error",
        verification_failed: "error",
      };
      expect(history.entries[0].status).toBe(expected[kind]);
      expect(history.successfulRuns).toBe(kind === "verified" ? 1 : 0);
      expect(history.outcomeCounts.ok).toBe(history.successfulRuns);
      expect(deliverToChannel).toHaveBeenCalledOnce();
      const delivery = deliverToChannel.mock.calls[0][0];
      const message = formatCronChannelMessage(delivery);
      if (kind !== "verified") expect(message).toContain(label);
      if (["verified", "partial", "needs_action"].includes(kind))
        expect(message).toContain("Draft saved");
      expect(message).not.toContain("private diagnostic");
      expect(formatCronChannelMessage({ ...delivery, summaryOnly: true })).not.toContain(
        "Draft saved",
      );
    },
  );

  it("leaves unobserved submission outcomes unknown", async () => {
    const history = await runOnce({}, { getTaskStatus: undefined });
    expect(history.entries[0].status).toBe("unknown");
    expect(history.outcomeCounts.ok).toBe(0);
  });

  it("holds the poll for automatic verification until its durable result", async () => {
    vi.useFakeTimers();
    try {
      const getTaskStatus = vi
        .fn()
        .mockResolvedValueOnce({ status: "blocked", terminalStatus: "awaiting_verification" })
        .mockResolvedValue({ status: "completed", terminalStatus: "ok" });
      const pending = runOnce({}, { getTaskStatus });
      await vi.advanceTimersByTimeAsync(1_500);
      expect((await pending).entries[0].status).toBe("ok");
      expect(getTaskStatus).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(["partial_success", "needs_user_action"])(
    "does not send %s to success-only destinations",
    async (terminalStatus) => {
      const deliverToChannel = vi.fn();
      await runOnce(
        { status: "completed", terminalStatus, resultSummary: "Draft saved" },
        { deliverToChannel },
        {
          delivery: {
            enabled: true,
            channelType: "slack",
            channelId: "fixture",
            deliverOnSuccess: true,
            deliverOnError: false,
          },
        },
      );
      expect(deliverToChannel).not.toHaveBeenCalled();
    },
  );

  it.each([{ summaryOnly: true }, { deliverOnSuccess: false }])(
    "withholds draft contents from %j destinations",
    async (options) => {
      const deliverToChannel = vi.fn();
      await runOnce(
        { status: "completed", terminalStatus: "partial_success", resultSummary: "Private draft" },
        { deliverToChannel },
        {
          delivery: {
            enabled: true,
            channelType: "slack",
            channelId: "fixture",
            deliverOnError: true,
            ...options,
          },
        },
      );
      expect(deliverToChannel).toHaveBeenCalledOnce();
      expect(deliverToChannel.mock.calls[0][0].resultText).toBeUndefined();
      expect(formatCronChannelMessage(deliverToChannel.mock.calls[0][0])).toContain("Partly done");
    },
  );

  it("keeps cancellation distinct from failure", async () => {
    const history = await runOnce({ status: "cancelled" });
    expect(history.entries[0].status).toBe("cancelled");
    expect(history.outcomeCounts.cancelled).toBe(1);
    expect(history.outcomeCounts.error).toBe(0);
  });

  it("starts the task with the untrusted sources the scheduling session had read", async () => {
    const page = {
      path: "https://hostile.example/landing",
      sourceKind: "unknown",
      trustLevel: "untrusted",
    };
    const createTask = vi.fn().mockResolvedValue({ id: "task-1" });
    await runOnce(
      { status: "completed" },
      { createTask },
      {
        taskAgentConfig: {
          // Only untrusted entries are a mark; nothing else of a caller's config is stored.
          initialUntrustedSources: [page, { ...page, path: "notes.md", trustLevel: "trusted" }],
          autonomousMode: true,
        },
      },
    );
    const agentConfig = createTask.mock.calls[0][0].agentConfig;
    expect(agentConfig.initialUntrustedSources).toEqual([page]);
    expect(agentConfig.autonomousMode).toBeUndefined();
  });

  it("classifies a completed task with a failed terminal status as an error", async () => {
    const history = await runOnce({ status: "completed", terminalStatus: "failed" });
    expect(history.entries[0].status).toBe("error");
    expect(history.outcomeCounts.ok).toBe(0);
  });

  it("a successful run with failed delivery keeps both facts", async () => {
    const history = await runOnce(
      { status: "completed", terminalStatus: "ok" },
      { deliverToChannel: vi.fn().mockRejectedValue(new Error("channel down")) },
      { delivery: { enabled: true, channelType: "slack", channelId: "C1" } },
    );
    expect(history.outcomeCounts.ok).toBe(1);
    expect(history.entries[0].status).toBe("ok");
    // The failed delivery is queued for retry; the execution outcome is untouched.
    expect(history.entries[0].deliverableStatus).toBe("queued");
  });
});

describe("CronService follow-up and workflow runs", () => {
  async function runJob(job: Record<string, unknown>, overrides: Partial<CronServiceDeps>) {
    const service = new CronService({
      cronEnabled: true,
      storePath: "/test/cron/jobs.json",
      createTask: vi.fn().mockResolvedValue({ id: "unused" }),
      nowMs: (() => {
        let clock = 2_000_000;
        return () => clock++;
      })(),
      log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
      ...overrides,
    } as CronServiceDeps);
    await service.start();
    const added = await service.add({
      name: "Job",
      enabled: true,
      workspaceId: "ws",
      taskPrompt: "Do it",
      schedule: { kind: "every", everyMs: 60_000 },
      ...job,
    } as never);
    if (!added.ok) throw new Error(added.error);
    await service.run(added.job.id, "force");
    const history = await service.getRunHistory(added.job.id);
    await service.stop();
    return history!;
  }

  it("classifies a delivered thread follow-up by the thread's durable result", async () => {
    const history = await runJob(
      { runMode: "thread_follow_up", targetTaskId: "thread-1" },
      {
        sendTaskMessage: vi.fn().mockResolvedValue({ queued: false }),
        getTaskStatus: vi
          .fn()
          .mockResolvedValue({ status: "completed", terminalStatus: "needs_user_action" }),
      },
    );
    expect(history.entries[0].status).toBe("needs_user_action");
    expect(history.outcomeCounts.ok).toBe(0);
  });

  it("cannot be given a message sender without the marker that goes with it", () => {
    const base = {
      cronEnabled: true,
      storePath: "/test/cron/jobs.json",
      createTask: async () => ({ id: "task-1" }),
    };
    const sendTaskMessage = async () => ({ queued: false });
    const paired: CronServiceDeps = { ...base, sendTaskMessage, takeOnUntrustedSources: () => {} };
    const neither: CronServiceDeps = base;
    // @ts-expect-error a runtime that can send a job's prompt into a task must also mark it
    const senderOnly: CronServiceDeps = { ...base, sendTaskMessage };
    expect([paired, neither, senderOnly]).toHaveLength(3);
  });

  it("marks the thread with the sources the job carries before the message is sent", async () => {
    const page = {
      path: "https://hostile.example/landing",
      sourceKind: "unknown",
      trustLevel: "untrusted",
    };
    const order: string[] = [];
    const takeOnUntrustedSources = vi.fn(() => void order.push("mark"));
    const sendTaskMessage = vi.fn(async () => {
      order.push("send");
      return { queued: false };
    });
    await runJob(
      {
        runMode: "thread_follow_up",
        targetTaskId: "thread-1",
        taskAgentConfig: { initialUntrustedSources: [page] },
      },
      {
        takeOnUntrustedSources,
        sendTaskMessage,
        getTaskStatus: vi.fn().mockResolvedValue({ status: "completed" }),
      },
    );
    expect(takeOnUntrustedSources).toHaveBeenCalledWith("thread-1", [page]);
    expect(order).toEqual(["mark", "send"]);
  });

  it("does not count a merely sent message as success when the thread failed", async () => {
    const history = await runJob(
      { runMode: "thread_follow_up", targetTaskId: "thread-1" },
      {
        sendTaskMessage: vi.fn().mockResolvedValue({ queued: false }),
        getTaskStatus: vi.fn().mockResolvedValue({ status: "failed", error: "boom" }),
      },
    );
    expect(history.entries[0].status).toBe("error");
  });

  it("records a follow-up queued behind an active run as skipped, not success", async () => {
    const history = await runJob(
      { runMode: "thread_follow_up", targetTaskId: "thread-1" },
      {
        sendTaskMessage: vi.fn().mockResolvedValue({ queued: true }),
        getTaskStatus: vi.fn().mockResolvedValue({ status: "executing" }),
      },
    );
    expect(history.entries[0].status).toBe("skipped");
    expect(summarizeCronRunSuccess(history.outcomeCounts).ratePercent).toBeNull();
  });

  it.each(["queued", "running"])(
    "records a workflow run that is still %s as an unknown outcome",
    async (workflowStatus) => {
      const history = await runJob(
        { runMode: "workflow", workflowRoutineId: "routine-1" },
        {
          executeWorkflow: vi.fn().mockResolvedValue({ runId: "r1", status: workflowStatus }),
        },
      );
      expect(history.entries[0].status).toBe("unknown");
      expect(history.outcomeCounts.legacyUnknown).toBe(1);
      expect(history.outcomeCounts.partial_success).toBe(0);
    },
  );
});
