/**
 * Tests for CronService
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import type {
  CronJob as _CronJob,
  CronJobCreate,
  CronServiceDeps,
  CronStoreFile,
  CronEvent,
} from "../types";

// Job ID counter for tests that need unique IDs
let jobIdCounter = 0;
const getNextJobId = () => `job-${++jobIdCounter}`;

// Mock dependencies
vi.mock("uuid", () => ({
  v4: vi.fn(() => getNextJobId()),
}));

vi.mock("electron", () => ({
  app: {
    getPath: vi.fn().mockReturnValue("/mock/user/data"),
  },
}));

// Create mock store module
const _mockStore: CronStoreFile = { version: 1, jobs: [] };
vi.mock("../store", () => ({
  loadCronStore: vi.fn().mockResolvedValue({ version: 1, jobs: [] }),
  saveCronStore: vi.fn().mockResolvedValue(undefined),
  resolveCronStorePath: vi.fn().mockImplementation((p) => p || "/mock/cron/jobs.json"),
}));

vi.mock("../webhook", () => ({
  CronWebhookServer: vi.fn().mockImplementation(() => ({
    start: vi.fn().mockResolvedValue(undefined),
    stop: vi.fn().mockResolvedValue(undefined),
    getAddress: vi.fn().mockReturnValue(null),
    setTriggerHandler: vi.fn(),
    setJobLookup: vi.fn(),
  })),
}));

// Import after mocking
import { CronService, getCronService, setCronService } from "../service";
import { loadCronStore, saveCronStore } from "../store";

describe("CronService", () => {
  let service: CronService;
  let mockCreateTask: CronServiceDeps["createTask"];
  let mockOnEvent: CronServiceDeps["onEvent"];
  let events: CronEvent[];

  const createService = (overrides: Partial<CronServiceDeps> = {}): CronService => {
    mockCreateTask = vi.fn().mockResolvedValue({ id: "task-123" }) as CronServiceDeps["createTask"];
    mockOnEvent = vi.fn((evt: CronEvent) => events.push(evt)) as CronServiceDeps["onEvent"];

    return new CronService({
      cronEnabled: true,
      storePath: "/test/cron/jobs.json",
      createTask: mockCreateTask,
      onEvent: mockOnEvent,
      nowMs: () => 1000000,
      log: {
        debug: vi.fn(),
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
      },
      ...overrides,
    });
  };

  beforeEach(() => {
    events = [];
    jobIdCounter = 0; // Reset counter for each test
    vi.clearAllMocks();
    (loadCronStore as ReturnType<typeof vi.fn>).mockResolvedValue({ version: 1, jobs: [] });
  });

  afterEach(async () => {
    if (service) {
      await service.stop();
    }
    vi.useRealTimers();
  });

  describe("schedule preview", () => {
    it("pins the observed calendar zone across DST and a change of runner before save", async () => {
      const friday = Date.parse("2025-03-07T23:00:00Z");
      vi.stubEnv("TZ", "America/New_York");
      try {
        service = createService({ runnerKind: "desktop", nowMs: () => friday });
        await service.start();
        const preview = service.previewSchedule({ kind: "cron", expr: "0 9 * * 1-5" });
        expect(preview).toMatchObject({
          status: "scheduled",
          nextRunAtMs: Date.parse("2025-03-10T13:00:00Z"),
          schedule: { kind: "cron", expr: "0 9 * * 1-5", tz: "America/New_York" },
          scheduler: { state: "running", runnerKind: "desktop", observedAtMs: friday },
        });
        await service.stop();
        vi.stubEnv("TZ", "Europe/Lisbon");
        service = createService({ runnerKind: "daemon", nowMs: () => friday + 60_000 });
        await service.start();
        const saved = await service.add({
          name: "Morning brief",
          workspaceId: "ws-1",
          taskPrompt: "Summarize updates",
          enabled: true,
          schedule: preview.schedule,
        });
        expect(saved).toMatchObject({
          ok: true,
          job: { state: { nextRunAtMs: preview.nextRunAtMs } },
        });
      } finally {
        vi.unstubAllEnvs();
      }
    });

    it("preserves the interval anchor through a delayed save and leaves the store untouched during preview", async () => {
      let now = 1_000_000;
      service = createService({ nowMs: () => now });
      await service.start();
      vi.mocked(saveCronStore).mockClear();
      const preview = service.previewSchedule({ kind: "every", everyMs: 1_800_000 });
      expect(preview).toMatchObject({
        status: "scheduled",
        schedule: { kind: "every", anchorMs: now },
        nextRunAtMs: 2_800_000,
      });
      expect(await service.list()).toEqual([]);
      expect(events).toEqual([]);
      expect(saveCronStore).not.toHaveBeenCalled();
      now += 60_000;
      const saved = await service.add({
        name: "Brief",
        workspaceId: "ws-1",
        taskPrompt: "Report",
        enabled: true,
        schedule: preview.schedule,
      });
      expect(saved).toMatchObject({
        ok: true,
        job: { state: { nextRunAtMs: preview.nextRunAtMs } },
      });
    });

    it("distinguishes an inactive runner from a schedule that cannot run", () => {
      service = createService({ runnerKind: "daemon" });
      expect(service.previewSchedule({ kind: "every", everyMs: 5000 })).toMatchObject({
        status: "unavailable",
        nextRunAtMs: 1_005_000,
        scheduler: { runnerKind: "daemon", state: "not_started" },
      });
      expect(service.previewSchedule({ kind: "cron", expr: "*/15oops * * * *" })).toMatchObject({
        status: "invalid",
        nextRunAtMs: null,
        error: expect.stringContaining("five-field"),
      });
      expect(service.previewSchedule({ kind: "at", atMs: 500 })).toMatchObject({
        status: "invalid",
        nextRunAtMs: null,
        error: expect.stringContaining("future"),
      });
      expect(loadCronStore).not.toHaveBeenCalled();
      expect(saveCronStore).not.toHaveBeenCalled();
    });

    it("refuses a stale or stopped preview before registering a job", async () => {
      let now = 1_000_000;
      service = createService({ nowMs: () => now });
      await service.start();
      const preview = service.previewSchedule({ kind: "every", everyMs: 60_000 });
      const input = {
        enabled: true,
        name: "Brief",
        workspaceId: "ws-1",
        taskPrompt: "Summarize",
        schedule: preview.schedule,
      };
      vi.mocked(saveCronStore).mockClear();
      now += 60_001;
      await expect(service.add(input, preview.nextRunAtMs!)).resolves.toMatchObject({
        ok: false,
        error: expect.stringContaining("next run changed"),
      });
      const later = service.previewSchedule(input.schedule);
      await service.stop();
      await expect(service.add(input, later.nextRunAtMs!)).resolves.toMatchObject({
        ok: false,
        error: expect.stringContaining("stopped"),
      });
      expect(await service.list()).toEqual([]);
      expect(saveCronStore).not.toHaveBeenCalled();
    });

    it("keeps the saved store intact if the runner stops during registration", async () => {
      service = createService({
        resolveWorkspaceContext: async () => {
          await service.stop();
          return null;
        },
      });
      await service.start();
      const preview = service.previewSchedule({ kind: "every", everyMs: 60_000 });
      vi.mocked(saveCronStore).mockClear();
      const result = await service.add(
        {
          name: "Brief",
          enabled: true,
          workspaceId: "ws-1",
          taskPrompt: "Summarize",
          schedule: preview.schedule,
        },
        preview.nextRunAtMs!,
      );
      expect(result).toMatchObject({ ok: false, error: expect.stringContaining("expired") });
      expect(await service.list()).toEqual([]);
      expect(saveCronStore).not.toHaveBeenCalled();
    });
  });

  describe("start/stop lifecycle", () => {
    it("should start service and load jobs", async () => {
      service = createService();
      await service.start();

      expect(loadCronStore).toHaveBeenCalled();
    });

    it("should not start if cronEnabled is false", async () => {
      service = createService({ cronEnabled: false });
      await service.start();

      // Store should not be loaded when disabled
      const status = await service.status();
      expect(status.enabled).toBe(false);
    });

    it("should stop cleanly", async () => {
      service = createService();
      await service.start();
      await service.stop();

      // Service should be stopped
      const status = await service.status();
      expect(status.jobCount).toBe(0);
    });

    it("keeps a missed overdue run due on startup so it can catch up", async () => {
      vi.useFakeTimers();
      (loadCronStore as ReturnType<typeof vi.fn>).mockResolvedValue({
        version: 1,
        jobs: [
          {
            id: "job-stale",
            name: "Stale Job",
            enabled: true,
            createdAtMs: 1,
            updatedAtMs: 1,
            workspaceId: "ws-1",
            taskPrompt: "Run stale work",
            schedule: { kind: "every", everyMs: 60000 },
            state: {
              nextRunAtMs: 900000,
              runHistory: [],
              totalRuns: 0,
              successfulRuns: 0,
              failedRuns: 0,
            },
          },
        ],
      } satisfies CronStoreFile);

      service = createService({ nowMs: () => 1000000, defaultTimeoutMs: 10000 });
      await service.start();

      const job = await service.get("job-stale");
      expect(job?.state.lastStatus).toBeUndefined();
      expect(job?.state.nextRunAtMs).toBe(900000);
      expect(job?.state.runHistory).toHaveLength(0);
      expect(mockCreateTask).not.toHaveBeenCalled();
      vi.useRealTimers();
    });

    it("preserves an active matching cron task on startup instead of creating a duplicate", async () => {
      (loadCronStore as ReturnType<typeof vi.fn>).mockResolvedValue({
        version: 1,
        jobs: [
          {
            id: "job-active",
            name: "Active Job",
            enabled: true,
            createdAtMs: 1,
            updatedAtMs: 1,
            workspaceId: "ws-1",
            taskPrompt: "Run active work",
            taskTitle: "Daily CoWork OS Project Brief",
            schedule: { kind: "every", everyMs: 60000 },
            state: {
              nextRunAtMs: 900000,
              runHistory: [],
              totalRuns: 0,
              successfulRuns: 0,
              failedRuns: 0,
            },
          },
        ],
      } satisfies CronStoreFile);

      service = createService({
        nowMs: () => 1000000,
        findActiveTaskForJob: async () => ({ id: "task-active", status: "executing" }),
      });
      await service.start();

      const job = await service.get("job-active");
      expect(job?.state.lastTaskId).toBe("task-active");
      expect(job?.state.runningAtMs).toBe(1000000);
      expect(job?.state.nextRunAtMs).toBe(1060000);

      const result = await service.run("job-active", "due");
      // The active persisted task is checked before the schedule, so no second task starts.
      expect(result).toEqual({ ok: true, ran: false, reason: "already-running" });
      expect(mockCreateTask).not.toHaveBeenCalled();
    });

    it.each([
      ["completed", "ok"],
      ["failed", "error"],
      ["interrupted", "error"],
    ])("recovers an uncheckpointed %s task from its exact occurrence", async (status, expected) => {
      vi.useFakeTimers();
      (loadCronStore as ReturnType<typeof vi.fn>).mockResolvedValue({
        version: 1,
        jobs: [
          {
            id: "job-crash",
            name: "Crash",
            enabled: false,
            createdAtMs: 1,
            updatedAtMs: 1,
            workspaceId: "ws-1",
            taskPrompt: "Work",
            schedule: { kind: "every", everyMs: 60000 },
            state: { runningAtMs: 900000, runningRunMode: "new_task", runHistory: [] },
          },
        ],
      } satisfies CronStoreFile);
      const finder = vi.fn().mockResolvedValue({ id: "committed-task", status });
      service = createService({
        findTaskForRun: finder,
        getTaskStatus: async () => ({
          status,
          terminalStatus: status === "completed" ? "ok" : undefined,
          resultSummary: "Durable result",
        }),
      });
      await service.start();
      const job = await service.get("job-crash");
      expect(finder).toHaveBeenCalledWith({
        jobId: "job-crash",
        workspaceId: "ws-1",
        runAtMs: 900000,
      });
      expect(job?.state).toMatchObject({ lastTaskId: "committed-task", lastStatus: expected });
      expect(job?.state.runningAtMs).toBeUndefined();
      expect(job?.state.runHistory).toEqual([
        expect.objectContaining({ taskId: "committed-task", runAtMs: 900000, status: expected }),
      ]);
      expect(mockCreateTask).not.toHaveBeenCalled();
      expect(saveCronStore).toHaveBeenCalled();
    });

    it.each(["blocked", "completed"])(
      "holds a %s verification lease across restart without resubmitting",
      async (status) => {
        vi.useFakeTimers();
        vi.mocked(loadCronStore).mockResolvedValue({
          version: 1,
          jobs: [
            {
              id: "job-review",
              name: "Review",
              enabled: true,
              createdAtMs: 1,
              updatedAtMs: 1,
              workspaceId: "ws",
              taskPrompt: "Review",
              schedule: { kind: "every", everyMs: 60_000 },
              state: {
                runningAtMs: 900_000,
                runningRunMode: "new_task",
                lastTaskId: "verifying",
                runHistory: [],
              },
            },
          ],
        });
        const getTaskStatus = vi
          .fn()
          .mockResolvedValue({ status, terminalStatus: "awaiting_verification" });
        service = createService({ getTaskStatus });
        await service.start();
        expect(await service.run("job-review", "force")).toMatchObject({
          ran: false,
          reason: "already-running",
        });
        expect((await service.getRunHistory("job-review"))?.entries).toHaveLength(0);
        expect(mockCreateTask).not.toHaveBeenCalled();
        getTaskStatus.mockResolvedValue({ status: "completed", terminalStatus: "partial_success" });
        await service.run("job-review", "due");
        expect((await service.getRunHistory("job-review"))?.entries).toMatchObject([
          { status: "partial_success", taskId: "verifying" },
        ]);
        expect(mockCreateTask).not.toHaveBeenCalled();
      },
    );

    it("does not adopt a matching interrupted task as a live run", async () => {
      (loadCronStore as ReturnType<typeof vi.fn>).mockResolvedValue({
        version: 1,
        jobs: [
          {
            id: "job-interrupted",
            name: "Interrupted Job",
            enabled: true,
            createdAtMs: 1,
            updatedAtMs: 1,
            workspaceId: "ws-1",
            taskPrompt: "Run work",
            taskTitle: "Interrupted brief",
            schedule: { kind: "every", everyMs: 60000 },
            state: {
              nextRunAtMs: 2000000,
              runHistory: [],
              totalRuns: 0,
              successfulRuns: 0,
              failedRuns: 0,
            },
          },
        ],
      } satisfies CronStoreFile);

      service = createService({
        nowMs: () => 1000000,
        // Interrupted, paused and blocked tasks are run outcomes, not in-flight runs.
        findActiveTaskForJob: async () => ({ id: "task-interrupted", status: "interrupted" }),
      });
      await service.start();

      const job = await service.get("job-interrupted");
      expect(job?.state.runningAtMs).toBeUndefined();
      expect(job?.state.lastTaskId).toBeUndefined();
      expect(job?.state.nextRunAtMs).toBe(2000000);
    });

    it("does not use title fallback when multiple enabled jobs share a task title", async () => {
      const finder = vi.fn().mockResolvedValue(null);
      (loadCronStore as ReturnType<typeof vi.fn>).mockResolvedValue({
        version: 1,
        jobs: [
          {
            id: "job-a",
            name: "Shared A",
            enabled: true,
            createdAtMs: 1,
            updatedAtMs: 1,
            workspaceId: "ws-1",
            taskPrompt: "Run A",
            taskTitle: "Shared Title",
            schedule: { kind: "every", everyMs: 60000 },
            state: { nextRunAtMs: 900000, runHistory: [] },
          },
          {
            id: "job-b",
            name: "Shared B",
            enabled: true,
            createdAtMs: 1,
            updatedAtMs: 1,
            workspaceId: "ws-1",
            taskPrompt: "Run B",
            taskTitle: "Shared Title",
            schedule: { kind: "every", everyMs: 60000 },
            state: { nextRunAtMs: 1200000, runHistory: [] },
          },
        ],
      } satisfies CronStoreFile);

      service = createService({
        nowMs: () => 1000000,
        findActiveTaskForJob: finder,
      });
      await service.start();

      expect(finder).toHaveBeenCalledWith(
        expect.objectContaining({
          jobId: "job-a",
          allowTitleFallback: false,
        }),
      );
    });
  });

  describe("retired R&D Council jobs", () => {
    const councilJob = () => ({
      id: "job-council",
      name: "Weekly council",
      description: "[cowork:council:c-1]",
      enabled: true,
      createdAtMs: 1,
      updatedAtMs: 1,
      workspaceId: "ws-1",
      taskPrompt: "<cowork_council:c-1>",
      schedule: { kind: "every" as const, everyMs: 60000 },
      state: {
        nextRunAtMs: 900000,
        runHistory: [],
        totalRuns: 0,
        successfulRuns: 0,
        failedRuns: 0,
      },
    });

    it("disables a Council job on startup with a reason instead of running its trigger", async () => {
      (loadCronStore as ReturnType<typeof vi.fn>).mockResolvedValue({
        version: 1,
        jobs: [councilJob()],
      } satisfies CronStoreFile);

      service = createService();
      await service.start();

      const job = await service.get("job-council");
      expect(job?.enabled).toBe(false);
      expect(job?.state.nextRunAtMs).toBeUndefined();
      expect(job?.state.lastStatus).toBe("needs_user_action");
      expect(job?.state.lastError).toContain("R&D Council");
      expect(job?.state.runHistory).toHaveLength(0);
      expect(mockCreateTask).not.toHaveBeenCalled();
    });

    it("refuses a forced run and re-enabling until the prompt is rewritten", async () => {
      (loadCronStore as ReturnType<typeof vi.fn>).mockResolvedValue({
        version: 1,
        jobs: [councilJob()],
      } satisfies CronStoreFile);

      service = createService();
      await service.start();

      const forced = await service.run("job-council", "force");
      expect(forced).toEqual({ ok: false, error: expect.stringContaining("R&D Council") });
      expect(mockCreateTask).not.toHaveBeenCalled();

      const reenabled = await service.update("job-council", { enabled: true });
      expect(reenabled.ok).toBe(false);
      expect((await service.get("job-council"))?.enabled).toBe(false);

      const renamed = await service.update("job-council", { name: "Old council" });
      expect(renamed.ok).toBe(true);

      const rewritten = await service.update("job-council", {
        enabled: true,
        taskPrompt: "Summarize this week's research notes",
      });
      expect(rewritten.ok).toBe(true);
      const ran = await service.run("job-council", "force");
      expect(ran).toEqual({ ok: true, ran: true, taskId: "task-123" });
    });
  });

  describe("delivery to discontinued channels", () => {
    const outboxEntry = (id: string, channelType: string, runAtMs: number) => ({
      id,
      jobId: "job-twitch",
      runAtMs,
      queuedAtMs: runAtMs,
      nextAttemptAtMs: 0,
      attempts: 1,
      maxAttempts: 5,
      status: "ok" as const,
      channelType: channelType as Any,
      channelId: "chat-1",
      idempotencyKey: `${id}-key`,
      state: "queued" as const,
    });

    it("keeps the job running but turns off its delivery and drops queued sends", async () => {
      (loadCronStore as ReturnType<typeof vi.fn>).mockResolvedValue({
        version: 1,
        jobs: [
          {
            id: "job-twitch",
            name: "Stream digest",
            enabled: true,
            createdAtMs: 1,
            updatedAtMs: 1,
            workspaceId: "ws-1",
            taskPrompt: "Summarize today's notes",
            schedule: { kind: "every" as const, everyMs: 60000 },
            delivery: {
              enabled: true,
              channelType: "twitch" as Any,
              channelDbId: "channel-twitch",
              channelId: "#stream",
              deliverOnError: false,
              summaryOnly: true,
            },
            state: {
              nextRunAtMs: 2000000,
              runHistory: [
                {
                  runAtMs: 800000,
                  durationMs: 10,
                  status: "ok" as const,
                  deliveryStatus: "skipped" as const,
                  deliveryMode: "outbox" as const,
                  deliverableStatus: "queued" as const,
                },
              ],
            },
          },
          {
            id: "job-slack",
            name: "Team digest",
            enabled: true,
            createdAtMs: 1,
            updatedAtMs: 1,
            workspaceId: "ws-1",
            taskPrompt: "Summarize the team channel",
            schedule: { kind: "every" as const, everyMs: 60000 },
            delivery: { enabled: true, channelType: "slack" as Any, channelId: "C1" },
            state: { nextRunAtMs: 2000000 },
          },
        ],
        outbox: [
          outboxEntry("out-twitch", "twitch", 800000),
          outboxEntry("out-x", "x", 700000),
          { ...outboxEntry("out-slack", "slack", 800000), jobId: "job-slack" },
        ],
      } satisfies CronStoreFile);

      service = createService();
      await service.start();

      const job = await service.get("job-twitch");
      expect(job?.enabled).toBe(true);
      expect(job?.state.nextRunAtMs).toBe(2000000);
      expect(job?.delivery).toEqual({ enabled: false, deliverOnError: false, summaryOnly: true });
      expect(job?.state.lastError).toContain("no longer sent to Twitch");
      expect(job?.state.runHistory?.[0]).toMatchObject({
        deliveryStatus: "skipped",
        deliverableStatus: "none",
        deliveryError: expect.stringContaining("discontinued"),
      });

      const slackJob = await service.get("job-slack");
      expect(slackJob?.delivery).toEqual({ enabled: true, channelType: "slack", channelId: "C1" });
      expect(slackJob?.state.lastError).toBeUndefined();

      const internalStore = (service as Any).state.store as CronStoreFile;
      expect(internalStore.outbox?.map((entry) => entry.id)).toEqual(["out-slack"]);
      expect(saveCronStore).toHaveBeenCalled();
    });

    it("runs the job without attempting delivery after the delivery was turned off", async () => {
      const deliverToChannel = vi.fn().mockResolvedValue(undefined);
      (loadCronStore as ReturnType<typeof vi.fn>).mockResolvedValue({
        version: 1,
        jobs: [
          {
            id: "job-x",
            name: "Mentions digest",
            enabled: true,
            createdAtMs: 1,
            updatedAtMs: 1,
            workspaceId: "ws-1",
            taskPrompt: "Summarize mentions",
            schedule: { kind: "every" as const, everyMs: 60000 },
            delivery: { enabled: true, channelType: "x" as Any, channelId: "me" },
            state: { nextRunAtMs: 2000000 },
          },
        ],
      } satisfies CronStoreFile);

      service = createService({
        deliverToChannel,
        getTaskStatus: async () => ({ status: "completed", terminalStatus: "ok" }),
        getTaskResultText: async () => "OK",
      });
      await service.start();

      const ran = await service.run("job-x", "force");
      expect(ran).toEqual({ ok: true, ran: true, taskId: "task-123" });
      expect(deliverToChannel).not.toHaveBeenCalled();
    });
  });

  describe("status", () => {
    it("should return service status", async () => {
      service = createService();
      await service.start();

      const status = await service.status();

      expect(status.enabled).toBe(true);
      expect(status.storePath).toBe("/test/cron/jobs.json");
      expect(status.jobCount).toBe(0);
      expect(status.enabledJobCount).toBe(0);
      expect(status.runningJobCount).toBe(0);
    });
  });

  describe("add", () => {
    it("should add a new job", async () => {
      service = createService();
      await service.start();

      const input: CronJobCreate = {
        name: "Test Job",
        enabled: true,
        workspaceId: "ws-1",
        taskPrompt: "Run test task",
        schedule: { kind: "every", everyMs: 60000 },
      };

      const result = await service.add(input);

      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.job).toBeDefined();
        expect(result.job.name).toBe("Test Job");
        expect(result.job.id).toBe("job-1");
      }
      expect(saveCronStore).toHaveBeenCalled();
    });

    it("persists assigned agent role through update and task execution", async () => {
      service = createService();
      await service.start();
      const added = await service.add({
        name: "Role Job",
        enabled: true,
        workspaceId: "ws-1",
        taskPrompt: "Run role task",
        schedule: { kind: "at", atMs: 1000000 },
        assignedAgentRoleId: "agent-1",
      });
      expect(added.ok).toBe(true);

      const jobId = added.ok ? added.job.id : "";
      const updated = await service.update(jobId, { assignedAgentRoleId: "agent-2" });
      expect(updated.ok && updated.job.assignedAgentRoleId).toBe("agent-2");

      await service.run(jobId, "force");
      expect(mockCreateTask).toHaveBeenCalledWith(
        expect.objectContaining({ assignedAgentRoleId: "agent-2" }),
      );
    });

    it("applies workspace resolution during add when resolver is provided", async () => {
      service = createService({
        resolveWorkspaceContext: async ({ phase }) =>
          phase === "add" ? { workspaceId: "ws-managed" } : null,
      });
      await service.start();

      const result = await service.add({
        name: "Resolved Job",
        enabled: true,
        workspaceId: "ws-temp",
        taskPrompt: "Test",
        schedule: { kind: "every", everyMs: 60000 },
      });

      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.job.workspaceId).toBe("ws-managed");
      }
    });

    it("should emit added event", async () => {
      service = createService();
      await service.start();

      await service.add({
        name: "Event Test",
        enabled: true,
        workspaceId: "ws-1",
        taskPrompt: "Test",
        schedule: { kind: "every", everyMs: 60000 },
      });

      expect(events).toContainEqual(
        expect.objectContaining({
          jobId: "job-1",
          action: "added",
        }),
      );
    });

    it("should compute next run time for enabled jobs", async () => {
      service = createService({ nowMs: () => 1000000 });
      await service.start();

      const result = await service.add({
        name: "Scheduled Job",
        enabled: true,
        workspaceId: "ws-1",
        taskPrompt: "Test",
        schedule: { kind: "every", everyMs: 60000 },
      });

      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.job.state.nextRunAtMs).toBe(1060000); // nowMs + everyMs
      }
    });

    it("should not compute next run time for disabled jobs", async () => {
      service = createService();
      await service.start();

      const result = await service.add({
        name: "Disabled Job",
        enabled: false,
        workspaceId: "ws-1",
        taskPrompt: "Test",
        schedule: { kind: "every", everyMs: 60000 },
      });

      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.job.state.nextRunAtMs).toBeUndefined();
      }
    });
  });

  describe("get", () => {
    it("should get a job by ID", async () => {
      service = createService();
      await service.start();

      await service.add({
        name: "Get Test",
        enabled: true,
        workspaceId: "ws-1",
        taskPrompt: "Test",
        schedule: { kind: "every", everyMs: 60000 },
      });

      const job = await service.get("job-1");

      expect(job).toBeDefined();
      expect(job?.name).toBe("Get Test");
    });

    it("should return null for non-existent job", async () => {
      service = createService();
      await service.start();

      const job = await service.get("non-existent");

      expect(job).toBeNull();
    });
  });

  describe("list", () => {
    it("should list all enabled jobs", async () => {
      service = createService();
      await service.start();

      await service.add({
        name: "Enabled Job",
        enabled: true,
        workspaceId: "ws-1",
        taskPrompt: "Test",
        schedule: { kind: "every", everyMs: 60000 },
      });

      await service.add({
        name: "Disabled Job",
        enabled: false,
        workspaceId: "ws-1",
        taskPrompt: "Test",
        schedule: { kind: "every", everyMs: 60000 },
      });

      const jobs = await service.list();

      expect(jobs).toHaveLength(1);
      expect(jobs[0].name).toBe("Enabled Job");
    });

    it("should list all jobs when includeDisabled is true", async () => {
      service = createService();
      await service.start();

      await service.add({
        name: "Enabled Job",
        enabled: true,
        workspaceId: "ws-1",
        taskPrompt: "Test",
        schedule: { kind: "every", everyMs: 60000 },
      });

      await service.add({
        name: "Disabled Job",
        enabled: false,
        workspaceId: "ws-1",
        taskPrompt: "Test",
        schedule: { kind: "every", everyMs: 60000 },
      });

      const jobs = await service.list({ includeDisabled: true });

      expect(jobs).toHaveLength(2);
    });
  });

  describe("update", () => {
    it("should update a job", async () => {
      service = createService();
      await service.start();

      await service.add({
        name: "Original Name",
        enabled: true,
        workspaceId: "ws-1",
        taskPrompt: "Test",
        schedule: { kind: "every", everyMs: 60000 },
      });

      const result = await service.update("job-1", {
        name: "Updated Name",
        taskPrompt: "Updated prompt",
      });

      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.job.name).toBe("Updated Name");
        expect(result.job.taskPrompt).toBe("Updated prompt");
      }
    });

    it("should return error for non-existent job", async () => {
      service = createService();
      await service.start();

      const result = await service.update("non-existent", { name: "New Name" });

      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error).toBe("Job not found");
      }
    });

    it("should emit updated event", async () => {
      service = createService();
      await service.start();

      await service.add({
        name: "Event Test",
        enabled: true,
        workspaceId: "ws-1",
        taskPrompt: "Test",
        schedule: { kind: "every", everyMs: 60000 },
      });

      events = []; // Clear events from add

      await service.update("job-1", { name: "Updated" });

      expect(events).toContainEqual(
        expect.objectContaining({
          jobId: "job-1",
          action: "updated",
        }),
      );
    });

    it("should recompute next run time when schedule changes", async () => {
      service = createService({ nowMs: () => 1000000 });
      await service.start();

      await service.add({
        name: "Schedule Test",
        enabled: true,
        workspaceId: "ws-1",
        taskPrompt: "Test",
        schedule: { kind: "every", everyMs: 60000 },
      });

      const result = await service.update("job-1", {
        schedule: { kind: "every", everyMs: 120000 },
      });

      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.job.state.nextRunAtMs).toBe(1120000); // nowMs + new everyMs
      }
    });

    it("should clear next run time when job is disabled", async () => {
      service = createService();
      await service.start();

      await service.add({
        name: "Disable Test",
        enabled: true,
        workspaceId: "ws-1",
        taskPrompt: "Test",
        schedule: { kind: "every", everyMs: 60000 },
      });

      const result = await service.update("job-1", { enabled: false });

      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.job.state.nextRunAtMs).toBeUndefined();
      }
    });
  });

  describe("remove", () => {
    it("should remove a job", async () => {
      service = createService();
      await service.start();

      await service.add({
        name: "Remove Test",
        enabled: true,
        workspaceId: "ws-1",
        taskPrompt: "Test",
        schedule: { kind: "every", everyMs: 60000 },
      });

      const result = await service.remove("job-1");

      expect(result.ok).toBe(true);
      expect(result.removed).toBe(true);

      const job = await service.get("job-1");
      expect(job).toBeNull();
    });

    it("should return removed: false for non-existent job", async () => {
      service = createService();
      await service.start();

      const result = await service.remove("non-existent");

      expect(result.ok).toBe(true);
      expect(result.removed).toBe(false);
    });

    it("should emit removed event", async () => {
      service = createService();
      await service.start();

      await service.add({
        name: "Event Test",
        enabled: true,
        workspaceId: "ws-1",
        taskPrompt: "Test",
        schedule: { kind: "every", everyMs: 60000 },
      });

      events = [];

      await service.remove("job-1");

      expect(events).toContainEqual(
        expect.objectContaining({
          jobId: "job-1",
          action: "removed",
        }),
      );
    });
  });

  describe("run", () => {
    it("does not hold the operation lock while a manual run waits for task creation", async () => {
      let resolveCreateTask: (value: { id: string }) => void = () => {};
      const createTask = vi.fn(
        () => new Promise<{ id: string }>((resolve) => (resolveCreateTask = resolve)),
      ) as CronServiceDeps["createTask"] & ReturnType<typeof vi.fn>;
      service = createService({ createTask });
      await service.start();
      await service.add({
        name: "Manual lock test",
        enabled: true,
        workspaceId: "ws-1",
        taskPrompt: "wait",
        schedule: { kind: "every", everyMs: 60_000 },
      });

      const runPromise = service.run("job-1", "force");
      await vi.waitFor(() => expect(createTask).toHaveBeenCalled());
      const listPromise = service.list({ includeDisabled: true });
      await expect(listPromise).resolves.toHaveLength(1);
      resolveCreateTask({ id: "task-manual-lock" });
      await runPromise;
    });

    describe("with its own model", () => {
      const model = {
        providerType: "anthropic",
        modelKey: "sonnet-5-6",
        reasoningEffort: "low",
      } as const;
      const job = {
        name: "Digest",
        enabled: true,
        workspaceId: "ws-1",
        taskPrompt: "Summarize",
        schedule: { kind: "every", everyMs: 60_000 },
        model,
      } satisfies CronJobCreate;
      const startedWith = () =>
        (mockCreateTask as ReturnType<typeof vi.fn>).mock.calls.at(-1)![0].agentConfig;

      it("pins the model, so the run does not follow the global one", async () => {
        service = createService({ modelProblem: () => undefined });
        await service.start();
        await service.add(job);
        await service.run("job-1", "force");
        expect(startedWith()).toMatchObject({
          providerType: "anthropic",
          modelKey: "sonnet-5-6",
          modelPinned: true,
          modelOptions: { reasoningEffort: "low" },
        });
      });

      it("follows the global model again once the choice is cleared", async () => {
        service = createService();
        await service.start();
        await service.add(job);
        await service.update("job-1", { name: "Renamed" });
        expect((await service.get("job-1"))?.model).toEqual(model);
        await service.update("job-1", { model: null });
        await service.run("job-1", "force");
        expect(startedWith()).not.toHaveProperty("modelPinned");
        expect(startedWith()).not.toHaveProperty("modelKey");
      });

      it("starts nothing on another model when the chosen one can't run", async () => {
        service = createService({ modelProblem: () => "Anthropic isn't connected" });
        await service.start();
        await service.add(job);
        await service.run("job-1", "force");
        expect(mockCreateTask).not.toHaveBeenCalled();
        expect((await service.get("job-1"))?.state).toMatchObject({
          lastStatus: "needs_user_action",
          lastError: "Anthropic isn't connected",
        });
      });

      it("keeps a one-time task that could not start", async () => {
        let problem: string | undefined = "Anthropic isn't connected";
        service = createService({ modelProblem: () => problem });
        await service.start();
        await service.add({ ...job, deleteAfterRun: true });
        await service.run("job-1", "force");
        expect(await service.get("job-1")).toBeTruthy();
        problem = undefined;
        await service.run("job-1", "force");
        expect(mockCreateTask).toHaveBeenCalledTimes(1);
        expect(await service.get("job-1")).toBeFalsy();
      });

      it("is not replaced by the older modelKey of the same task", async () => {
        service = createService();
        await service.start();
        await service.add({ ...job, modelKey: "opus-3" });
        await service.run("job-1", "force");
        const params = (mockCreateTask as ReturnType<typeof vi.fn>).mock.calls.at(-1)![0];
        expect(params.modelKey).toBeUndefined();
        expect(params.agentConfig.modelKey).toBe("sonnet-5-6");
      });
    });

    it("should run a job and create a task", async () => {
      service = createService({ nowMs: () => 1000000 });
      await service.start();

      await service.add({
        name: "Run Test",
        enabled: true,
        workspaceId: "ws-1",
        taskPrompt: "Run this task",
        schedule: { kind: "at", atMs: 900000 }, // Past time
        state: { nextRunAtMs: 900000 },
      });

      const result = await service.run("job-1", "force");

      expect(result.ok).toBe(true);
      if (result.ok && "ran" in result && result.ran) {
        expect(result.taskId).toBe("task-123");
      }
      expect(mockCreateTask).toHaveBeenCalledWith(
        expect.objectContaining({
          prompt: expect.stringContaining("Run this task"),
          workspaceId: "ws-1",
          allowUserInput: false,
        }),
      );
    });

    it("passes a named access profile without reapplying the legacy shell restriction", async () => {
      service = createService({ nowMs: () => 1000000 });
      await service.start();

      await service.add({
        name: "Profiled Job",
        enabled: true,
        accessProfileId: "ask_for_approval",
        workspaceId: "ws-1",
        taskPrompt: "Run the profiled task",
        schedule: { kind: "at", atMs: 900000 },
        state: { nextRunAtMs: 900000 },
      });

      await service.run("job-1", "force");

      expect(mockCreateTask).toHaveBeenCalledWith(
        expect.objectContaining({
          agentConfig: expect.objectContaining({ accessProfileId: "ask_for_approval" }),
        }),
      );
      const call = (mockCreateTask as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as Any;
      expect(call.agentConfig.toolRestrictions).toBeUndefined();
    });

    it("persists the run lease before waiting for task creation", async () => {
      let resolveCreateTask: (value: { id: string }) => void = () => {};
      const snapshots: CronStoreFile[] = [];
      (saveCronStore as ReturnType<typeof vi.fn>).mockImplementation(async (_path, store) => {
        snapshots.push(JSON.parse(JSON.stringify(store)) as CronStoreFile);
      });
      const createTask = vi.fn(
        () =>
          new Promise<{ id: string }>((resolve) => {
            resolveCreateTask = resolve;
          }),
      ) as CronServiceDeps["createTask"] & ReturnType<typeof vi.fn>;

      service = createService({
        nowMs: () => 1000000,
        createTask,
      });
      await service.start();

      await service.add({
        name: "Lease Test",
        enabled: true,
        workspaceId: "ws-1",
        taskPrompt: "Run this task",
        schedule: { kind: "every", everyMs: 60000 },
        state: { nextRunAtMs: 900000 },
      });
      snapshots.length = 0;

      const runPromise = service.run("job-1", "force");

      await vi.waitFor(() => {
        expect(snapshots.length).toBeGreaterThan(0);
      });
      expect(snapshots[0].jobs[0].state.runningAtMs).toBe(1000000);
      expect(snapshots[0].jobs[0].state.lastRunAtMs).toBe(1000000);
      expect(snapshots[0].jobs[0].state.nextRunAtMs).toBe(1060000);
      expect(snapshots[0].jobs[0].state.lastTaskId).toBeUndefined();

      resolveCreateTask({ id: "task-created" });
      await runPromise;

      expect(createTask.mock.calls[0]?.[0]).toEqual(
        expect.objectContaining({
          jobId: "job-1",
          agentConfig: expect.objectContaining({ scheduledJobId: "job-1" }),
        }),
      );
      expect(
        snapshots.some((snapshot) => snapshot.jobs[0].state.lastTaskId === "task-created"),
      ).toBe(true);
    });

    it("does not create a due run when the previous cron task is still active", async () => {
      service = createService({
        nowMs: () => 1000000,
        getTaskStatus: async () => ({ status: "executing" }),
      });
      await service.start();

      await service.add({
        name: "Duplicate Guard",
        enabled: true,
        workspaceId: "ws-1",
        taskPrompt: "Run this task",
        schedule: { kind: "at", atMs: 900000 },
      });
      await service.update("job-1", {
        state: {
          nextRunAtMs: 900000,
          runningAtMs: 900000,
          lastTaskId: "task-existing",
        },
      });

      const result = await service.run("job-1", "due");

      expect(result).toEqual({ ok: true, ran: false, reason: "already-running" });
      expect(mockCreateTask).not.toHaveBeenCalled();
    });

    it("persists thread follow-up lastTaskId immediately after sending", async () => {
      const snapshots: CronStoreFile[] = [];
      (saveCronStore as ReturnType<typeof vi.fn>).mockImplementation(async (_path, store) => {
        snapshots.push(JSON.parse(JSON.stringify(store)) as CronStoreFile);
      });
      const sendTaskMessage = vi
        .fn()
        .mockResolvedValue({ queued: true }) as CronServiceDeps["sendTaskMessage"];
      service = createService({ nowMs: () => 1000000, sendTaskMessage });
      await service.start();

      await service.add({
        name: "Follow-up Lease",
        enabled: true,
        workspaceId: "ws-1",
        taskPrompt: "Continue",
        schedule: { kind: "every", everyMs: 60000 },
        runMode: "thread_follow_up",
        targetTaskId: "task-existing",
      });
      snapshots.length = 0;

      await service.run("job-1", "force");

      expect(sendTaskMessage).toHaveBeenCalledTimes(1);
      expect(
        snapshots.some((snapshot) => snapshot.jobs[0].state.lastTaskId === "task-existing"),
      ).toBe(true);
    });

    it("cleans the in-memory running marker when task creation fails", async () => {
      const errorCreateTask = vi
        .fn()
        .mockRejectedValue(new Error("Task creation failed")) as CronServiceDeps["createTask"];
      service = createService({ createTask: errorCreateTask });
      await service.start();

      await service.add({
        name: "Error Cleanup Test",
        enabled: true,
        workspaceId: "ws-1",
        taskPrompt: "Test",
        schedule: { kind: "every", everyMs: 60000 },
      });

      await service.run("job-1", "force");

      expect((service as Any).state.runningJobIds.has("job-1")).toBe(false);
    });

    it("should render custom template variables", async () => {
      service = createService({
        nowMs: () => 1000000,
        resolveTemplateVariables: async () => ({ foo: "bar" }),
      });
      await service.start();

      await service.add({
        name: "Template Test",
        enabled: true,
        workspaceId: "ws-1",
        taskPrompt: "Hello {{foo}}",
        schedule: { kind: "at", atMs: 900000 }, // Past time
        state: { nextRunAtMs: 900000 },
      });

      await service.run("job-1", "force");

      expect(mockCreateTask).toHaveBeenCalledWith(
        expect.objectContaining({
          prompt: expect.stringContaining("Hello bar"),
        }),
      );
    });

    it("applies run workspace context and injects scheduled run paths", async () => {
      service = createService({
        nowMs: () => 1000000,
        resolveWorkspaceContext: async ({ phase }) =>
          phase === "run"
            ? {
                workspaceId: "ws-managed",
                workspacePath: "/managed/workspace",
                runWorkspacePath: "/managed/workspace/.cowork/scheduled-runs/run-1",
                runWorkspaceRelativePath: ".cowork/scheduled-runs/run-1",
              }
            : null,
      });
      await service.start();

      await service.add({
        name: "Run Context",
        enabled: true,
        workspaceId: "ws-temp",
        taskPrompt: "Write output into {{run_workspace_path}}",
        schedule: { kind: "at", atMs: 900000 },
        state: { nextRunAtMs: 900000 },
      });

      await service.run("job-1", "force");

      expect(mockCreateTask).toHaveBeenCalledWith(
        expect.objectContaining({
          workspaceId: "ws-managed",
        }),
      );
      expect(mockCreateTask).toHaveBeenCalledWith(
        expect.objectContaining({
          prompt: expect.stringContaining("/managed/workspace/.cowork/scheduled-runs/run-1"),
        }),
      );

      const job = await service.get("job-1");
      expect(job?.workspaceId).toBe("ws-managed");

      const history = await service.getRunHistory("job-1");
      expect(history?.entries[0].workspaceId).toBe("ws-managed");
      expect(history?.entries[0].runWorkspacePath).toBe(
        "/managed/workspace/.cowork/scheduled-runs/run-1",
      );
    });

    it("should skip delivery when deliverOnlyIfResult is enabled and no result is available", async () => {
      const deliverToChannel = vi.fn().mockResolvedValue(undefined);
      service = createService({
        nowMs: () => 1000000,
        deliverToChannel,
      });
      await service.start();

      await service.add({
        name: "Delivery Test",
        enabled: true,
        workspaceId: "ws-1",
        taskPrompt: "Do work",
        schedule: { kind: "at", atMs: 900000 }, // Past time
        state: { nextRunAtMs: 900000 },
        delivery: {
          enabled: true,
          channelType: "telegram" as Any,
          channelId: "chat-1",
          deliverOnlyIfResult: true,
        },
      });

      await service.run("job-1", "force");

      expect(deliverToChannel).not.toHaveBeenCalled();
    });

    it("should deliver when deliverOnlyIfResult is enabled and a non-empty result is available", async () => {
      const deliverToChannel = vi.fn().mockResolvedValue(undefined);
      service = createService({
        nowMs: () => 1000000,
        deliverToChannel,
        getTaskStatus: async () => ({ status: "completed", terminalStatus: "ok" }),
        getTaskResultText: async () => "OK",
      });
      await service.start();

      await service.add({
        name: "Delivery Test 2",
        enabled: true,
        workspaceId: "ws-1",
        taskPrompt: "Do work",
        schedule: { kind: "at", atMs: 900000 }, // Past time
        state: { nextRunAtMs: 900000 },
        delivery: {
          enabled: true,
          channelType: "telegram" as Any,
          channelId: "chat-1",
          deliverOnlyIfResult: true,
        },
      });

      await service.run("job-1", "force");

      expect(deliverToChannel).toHaveBeenCalledTimes(1);
    });

    it("marks run as partial_success when task completes with partial terminal status", async () => {
      service = createService({
        nowMs: () => 1000000,
        getTaskStatus: async () => ({
          status: "completed",
          terminalStatus: "partial_success",
          resultSummary: "Partial summary",
        }),
        getTaskResultText: async () => "Partial summary",
      });
      await service.start();

      await service.add({
        name: "Partial Status Job",
        enabled: true,
        workspaceId: "ws-1",
        taskPrompt: "Do work",
        schedule: { kind: "at", atMs: 900000 },
        state: { nextRunAtMs: 900000 },
      });

      await service.run("job-1", "force");
      const history = await service.getRunHistory("job-1");
      expect(history?.entries[0]?.status).toBe("partial_success");
      expect(history?.successfulRuns).toBe(0);
      expect(history?.failedRuns).toBe(0);
    });

    it("maps a paused task at the polling deadline to needs_user_action", async () => {
      let nowMs = 1_000_000;
      service = createService({
        nowMs: () => {
          nowMs += 2;
          return nowMs;
        },
        defaultTimeoutMs: 1,
        getTaskStatus: async () => ({
          status: "paused",
          error: "Task paused for user input",
        }),
      });
      await service.start();

      await service.add({
        name: "Paused Deadline Job",
        enabled: true,
        workspaceId: "ws-1",
        taskPrompt: "Do work",
        schedule: { kind: "at", atMs: 900000 },
        state: { nextRunAtMs: 900000 },
      });

      await service.run("job-1", "force");

      const history = await service.getRunHistory("job-1");
      expect(history?.entries[0]?.status).toBe("needs_user_action");
      expect(history?.entries[0]?.error).toBe("Task paused for user input");
      expect(history?.entries[0]?.taskStillRunning).toBeFalsy();
      expect(events).toContainEqual(
        expect.objectContaining({
          action: "finished",
          status: "needs_user_action",
          taskStillRunning: false,
        }),
      );
    });

    it("marks a still-running task at the polling deadline as timeout with taskStillRunning", async () => {
      let nowMs = 1_000_000;
      service = createService({
        nowMs: () => {
          nowMs += 2;
          return nowMs;
        },
        defaultTimeoutMs: 1,
        getTaskStatus: async () => ({
          status: "executing",
        }),
      });
      await service.start();

      await service.add({
        name: "Running Deadline Job",
        enabled: true,
        workspaceId: "ws-1",
        taskPrompt: "Do work",
        schedule: { kind: "at", atMs: 900000 },
        state: { nextRunAtMs: 900000 },
      });

      await service.run("job-1", "force");

      const history = await service.getRunHistory("job-1");
      expect(history?.entries[0]?.status).toBe("timeout");
      expect(history?.entries[0]?.taskStillRunning).toBe(true);
      expect(events).toContainEqual(
        expect.objectContaining({
          action: "finished",
          status: "timeout",
          taskStillRunning: true,
        }),
      );
    });

    it("queues delivery in outbox when direct delivery fails, then sends from outbox", async () => {
      const deliverToChannel = vi
        .fn()
        .mockRejectedValueOnce(new Error("down-1"))
        .mockResolvedValue(undefined);

      service = createService({
        nowMs: () => 1000000,
        deliverToChannel,
        getTaskStatus: async () => ({ status: "completed", terminalStatus: "ok" }),
        getTaskResultText: async () => "OK",
      });
      await service.start();

      await service.add({
        name: "Outbox Delivery Job",
        enabled: true,
        workspaceId: "ws-1",
        taskPrompt: "Do work",
        schedule: { kind: "at", atMs: 900000 },
        state: { nextRunAtMs: 900000 },
        delivery: {
          enabled: true,
          channelType: "telegram" as Any,
          channelId: "chat-1",
        },
      });

      await service.run("job-1", "force");
      const queuedHistory = await service.getRunHistory("job-1");
      expect(queuedHistory?.entries[0]?.deliveryMode).toBe("outbox");
      expect(queuedHistory?.entries[0]?.deliverableStatus).toBe("queued");
      expect(queuedHistory?.entries[0]?.deliveryAttempts).toBe(1);

      const internalStore = (service as Any).state.store as CronStoreFile;
      expect(Array.isArray(internalStore.outbox)).toBe(true);
      expect(internalStore.outbox?.length).toBe(1);
      if (internalStore.outbox?.[0]) {
        internalStore.outbox[0].nextAttemptAtMs = 0;
      }

      await (service as Any).processOutboxQueue();

      const sentHistory = await service.getRunHistory("job-1");
      expect(sentHistory?.entries[0]?.deliverableStatus).toBe("sent");
      expect(sentHistory?.entries[0]?.deliveryAttempts).toBe(2);
      expect(deliverToChannel).toHaveBeenCalledTimes(2);
    });

    it("uses a per-run idempotency key for channel delivery", async () => {
      const deliverToChannel = vi.fn().mockResolvedValue(undefined);
      service = createService({
        nowMs: () => 1000000,
        deliverToChannel,
        getTaskStatus: async () => ({ status: "completed", terminalStatus: "ok" }),
        getTaskResultText: async () => "OK",
      });
      await service.start();

      await service.add({
        name: "Idempotency Key Job",
        enabled: true,
        workspaceId: "ws-1",
        taskPrompt: "Do work",
        schedule: { kind: "at", atMs: 900000 },
        state: { nextRunAtMs: 900000 },
        delivery: {
          enabled: true,
          channelType: "telegram" as Any,
          channelId: "chat-1",
        },
      });

      await service.run("job-1", "force");

      expect(deliverToChannel).toHaveBeenCalledTimes(1);
      const call = deliverToChannel.mock.calls[0]?.[0] as Any;
      expect(call?.idempotencyKey).toBe("job-1:1000000:task-123:telegram:chat-1");
    });

    it("adds scheduled delivery guidance to the task prompt", async () => {
      service = createService({
        nowMs: () => 1000000,
        deliverToChannel: vi.fn().mockResolvedValue({ messageId: "msg-1" }),
      });
      await service.start();

      await service.add({
        name: "Prompt Guidance Job",
        enabled: true,
        workspaceId: "ws-1",
        taskPrompt: "Produce the report",
        schedule: { kind: "at", atMs: 900000 },
        state: { nextRunAtMs: 900000 },
        delivery: {
          enabled: true,
          channelType: "whatsapp" as Any,
          channelId: "chat-1",
        },
      });

      await service.run("job-1", "force");

      const call = (mockCreateTask as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as Any;
      expect(call.prompt).toContain("Scheduled task delivery:");
      expect(call.prompt).toContain(
        "Do not call channel, messaging, or notification tools to message the user yourself.",
      );
      expect(call.prompt).toContain("Produce the report");
    });

    it("does not add delivery guidance when channel delivery is not configured", async () => {
      service = createService({
        nowMs: () => 1000000,
      });
      await service.start();

      await service.add({
        name: "Local Scheduled Job",
        enabled: true,
        workspaceId: "ws-1",
        taskPrompt: "Write the local report",
        schedule: { kind: "at", atMs: 900000 },
        state: { nextRunAtMs: 900000 },
      });

      await service.run("job-1", "force");

      const call = (mockCreateTask as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as Any;
      expect(call.prompt).not.toContain("Scheduled task delivery:");
      expect(call.prompt).toContain("Write the local report");
    });

    it("should return not-found for non-existent job", async () => {
      service = createService();
      await service.start();

      const result = await service.run("non-existent");

      expect(result.ok).toBe(true);
      if (result.ok && "ran" in result && !result.ran) {
        expect(result.reason).toBe("not-found");
      }
    });

    it("should return disabled for disabled job in due mode", async () => {
      service = createService();
      await service.start();

      await service.add({
        name: "Disabled Job",
        enabled: false,
        workspaceId: "ws-1",
        taskPrompt: "Test",
        schedule: { kind: "every", everyMs: 60000 },
      });

      const result = await service.run("job-1", "due");

      expect(result.ok).toBe(true);
      if (result.ok && "ran" in result && !result.ran) {
        expect(result.reason).toBe("disabled");
      }
    });

    it("should run disabled job in force mode", async () => {
      service = createService();
      await service.start();

      await service.add({
        name: "Disabled Job",
        enabled: false,
        workspaceId: "ws-1",
        taskPrompt: "Test",
        schedule: { kind: "every", everyMs: 60000 },
      });

      const result = await service.run("job-1", "force");

      expect(result.ok).toBe(true);
      if (result.ok && "ran" in result) {
        expect(result.ran).toBe(true);
      }
    });

    it("should return not-due if job is not due yet", async () => {
      service = createService({ nowMs: () => 1000000 });
      await service.start();

      await service.add({
        name: "Future Job",
        enabled: true,
        workspaceId: "ws-1",
        taskPrompt: "Test",
        schedule: { kind: "at", atMs: 2000000 }, // Future time
      });

      const result = await service.run("job-1", "due");

      expect(result.ok).toBe(true);
      if (result.ok && "ran" in result && !result.ran) {
        expect(result.reason).toBe("not-due");
      }
    });

    it("should emit started and finished events", async () => {
      service = createService({
        getTaskStatus: async () => ({ status: "completed", terminalStatus: "ok" }),
      });
      await service.start();

      await service.add({
        name: "Event Test",
        enabled: true,
        workspaceId: "ws-1",
        taskPrompt: "Test",
        schedule: { kind: "every", everyMs: 60000 },
      });

      events = [];

      await service.run("job-1", "force");

      expect(events).toContainEqual(
        expect.objectContaining({
          jobId: "job-1",
          action: "started",
        }),
      );

      expect(events).toContainEqual(
        expect.objectContaining({
          jobId: "job-1",
          action: "finished",
          status: "ok",
          taskId: "task-123",
        }),
      );
    });

    it("should send thread follow-up jobs to the target task instead of creating a new task", async () => {
      const sendTaskMessage = vi
        .fn()
        .mockResolvedValue({ queued: true }) as CronServiceDeps["sendTaskMessage"];
      service = createService({ sendTaskMessage });
      await service.start();

      await service.add({
        name: "Continue Existing Task",
        enabled: true,
        workspaceId: "ws-1",
        taskPrompt: "Check the latest status.",
        schedule: { kind: "every", everyMs: 60000 },
        runMode: "thread_follow_up",
        targetTaskId: "task-existing",
        threadAutomation: {
          sourceTaskId: "task-existing",
          sourceTaskTitle: "Original Work",
          wakeObjective: "Follow up on open loops",
        },
      });

      const result = await service.run("job-1", "force");

      expect(result.ok).toBe(true);
      expect(mockCreateTask).not.toHaveBeenCalled();
      expect(sendTaskMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          taskId: "task-existing",
          message: expect.stringContaining("Scheduled thread wake:"),
        }),
      );
      expect(sendTaskMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          message: expect.stringContaining("Check the latest status."),
        }),
      );
      const history = await service.getRunHistory("job-1");
      // Queued behind an active run: the schedule did not observe a result, so it is
      // not a successful run.
      expect(history?.entries[0]).toMatchObject({
        status: "skipped",
        taskId: "task-existing",
        runMode: "thread_follow_up",
      });
    });

    it("should handle createTask errors", async () => {
      const errorCreateTask = vi
        .fn()
        .mockRejectedValue(new Error("Task creation failed")) as CronServiceDeps["createTask"];
      service = createService({ createTask: errorCreateTask });
      await service.start();

      await service.add({
        name: "Error Test",
        enabled: true,
        workspaceId: "ws-1",
        taskPrompt: "Test",
        schedule: { kind: "every", everyMs: 60000 },
      });

      const result = await service.run("job-1", "force");

      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error).toBe("Task creation failed");
      }
    });

    it("should delete one-shot job after run", async () => {
      service = createService();
      await service.start();

      await service.add({
        name: "One-shot Job",
        enabled: true,
        deleteAfterRun: true,
        workspaceId: "ws-1",
        taskPrompt: "Test",
        schedule: { kind: "at", atMs: 900000 },
      });

      await service.run("job-1", "force");

      const job = await service.get("job-1");
      expect(job).toBeNull();
    });
  });

  describe("outbox lifecycle fencing", () => {
    async function startWithQueuedOutbox(
      deliverToChannel: CronServiceDeps["deliverToChannel"],
      count = 1,
    ) {
      service = createService({ deliverToChannel });
      await service.start();
      await service.add({
        name: "Outbox lifecycle",
        enabled: true,
        workspaceId: "ws-1",
        taskPrompt: "outbox",
        schedule: { kind: "every", everyMs: 60_000 },
      });
      const job = await service.get("job-1");
      for (let index = 0; index < count; index += 1) {
        (service as Any).enqueueOutboxEntry({
          job,
          runAtMs: 1000000 + index,
          status: "ok",
          channelType: "telegram",
          channelId: `channel-${index}`,
          idempotencyKey: `outbox-${index}`,
          attemptImmediately: true,
        });
      }
      return service;
    }

    it("does not rearm after stop during a failing in-flight delivery", async () => {
      let rejectDelivery: (error: Error) => void = () => {};
      const delivery = vi.fn(
        () => new Promise<void>((_resolve, reject) => (rejectDelivery = reject)),
      ) as CronServiceDeps["deliverToChannel"] & ReturnType<typeof vi.fn>;
      await startWithQueuedOutbox(delivery);
      const processing = (service as Any).processOutboxQueue();
      await vi.waitFor(() => expect(delivery).toHaveBeenCalledOnce());
      await service.stop();
      rejectDelivery(new Error("fixture failure"));
      await processing;
      expect((service as Any).state.outboxTimer).toBeNull();
    });

    it("does not send a queued entry after stop while processing waits on the lock", async () => {
      const delivery = vi.fn().mockResolvedValue(undefined) as CronServiceDeps["deliverToChannel"] &
        ReturnType<typeof vi.fn>;
      await startWithQueuedOutbox(delivery);
      let releaseLock: () => void = () => {};
      const lockGate = new Promise<void>((resolve) => (releaseLock = resolve));
      const lock = (service as Any).withLock(async () => lockGate);
      const processing = (service as Any).processOutboxQueue();
      await service.stop();
      releaseLock();
      await lock;
      await processing;
      expect(delivery).not.toHaveBeenCalled();
    });

    it("does not send the second queued entry when stop occurs during the first", async () => {
      let resolveFirst: () => void = () => {};
      const delivery = vi.fn((input: Any) => {
        if (input.channelId === "channel-0") {
          return new Promise<void>((resolve) => (resolveFirst = resolve));
        }
        return Promise.resolve();
      }) as CronServiceDeps["deliverToChannel"] & ReturnType<typeof vi.fn>;
      await startWithQueuedOutbox(delivery, 2);
      const processing = (service as Any).processOutboxQueue();
      await vi.waitFor(() => expect(delivery).toHaveBeenCalledOnce());
      await service.stop();
      resolveFirst();
      await processing;
      expect(delivery).toHaveBeenCalledTimes(1);
    });
  });

  describe("run history", () => {
    it("should track run history", async () => {
      service = createService({
        nowMs: () => 1000000,
        getTaskStatus: async () => ({ status: "completed", terminalStatus: "ok" }),
      });
      await service.start();

      await service.add({
        name: "History Test",
        enabled: true,
        workspaceId: "ws-1",
        taskPrompt: "Test",
        schedule: { kind: "every", everyMs: 60000 },
      });

      await service.run("job-1", "force");

      const history = await service.getRunHistory("job-1");

      expect(history).toBeDefined();
      expect(history?.entries).toHaveLength(1);
      expect(history?.entries[0].status).toBe("ok");
      expect(history?.entries[0].taskId).toBe("task-123");
      expect(history?.totalRuns).toBe(1);
      expect(history?.successfulRuns).toBe(1);
      expect(history?.failedRuns).toBe(0);
    });

    it("should return null for non-existent job", async () => {
      service = createService();
      await service.start();

      const history = await service.getRunHistory("non-existent");

      expect(history).toBeNull();
    });

    it("should limit history entries", async () => {
      service = createService({ maxHistoryEntries: 2 });
      await service.start();

      await service.add({
        name: "Limited History",
        enabled: true,
        workspaceId: "ws-1",
        taskPrompt: "Test",
        schedule: { kind: "every", everyMs: 60000 },
      });

      // Run multiple times
      await service.run("job-1", "force");
      await service.run("job-1", "force");
      await service.run("job-1", "force");

      const history = await service.getRunHistory("job-1");

      expect(history?.entries).toHaveLength(2);
      expect(history?.totalRuns).toBe(3);
    });

    it("should clear run history", async () => {
      service = createService();
      await service.start();

      await service.add({
        name: "Clear History Test",
        enabled: true,
        workspaceId: "ws-1",
        taskPrompt: "Test",
        schedule: { kind: "every", everyMs: 60000 },
      });

      await service.run("job-1", "force");

      const cleared = await service.clearRunHistory("job-1");
      expect(cleared).toBe(true);

      const history = await service.getRunHistory("job-1");
      expect(history?.entries).toHaveLength(0);
      expect(history?.totalRuns).toBe(0);
    });
  });
});

describe("singleton functions", () => {
  it("should get and set cron service singleton", () => {
    expect(getCronService()).toBeNull();

    const mockService = {} as CronService;
    setCronService(mockService);

    expect(getCronService()).toBe(mockService);

    setCronService(null);
    expect(getCronService()).toBeNull();
  });
});
