import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { classifyRunOutcome } from "../../../shared/run-outcome";
import type { Task } from "../../../shared/types";
import { DatabaseManager } from "../../database/schema";
import { TaskStore, WorkspaceStore } from "../../database/repositories";
import { SecureSettingsRepository } from "../../database/SecureSettingsRepository";
import { ToolAttemptStore } from "../../database/tool-attempt-sql";
import { TimelineProjectionOutboxRepository } from "../../database/TimelineProjectionOutboxRepository";
import { PersonalityManager } from "../../settings/personality-manager";
import { AgentTeamStore } from "../../agents/AgentTeamRepository";
import { AgentTeamRunStore } from "../../agents/AgentTeamRunRepository";
import { AgentTeamItemStore } from "../../agents/AgentTeamItemRepository";
import { AgentRoleStore } from "../../agents/AgentRoleRepository";
import * as matcher from "../../agents/capabilityMatcher";
import { MultitaskLanePlanner } from "../../agents/MultitaskLanePlanner";
import { AgentTeamOrchestrator } from "../../agents/AgentTeamOrchestrator";
import { AgentDaemon } from "../daemon";
import { TaskExecutor } from "../executor";
import { LLMProviderFactory } from "../llm/provider-factory";
import { LLMRefusalError } from "../llm/provider-error-classifier";
import { OrchestrationGraphStore } from "../orchestration/OrchestrationGraphRepository";
import { ToolAttemptTracker } from "../runtime/tool-attempts";
import { withRunEvidence } from "../runtime/run-evidence";
import { belongsToTaskRun } from "../../../shared/run-recovery";
import type { VerificationRuntimeResult } from "../runtime/VerificationRuntime";

vi.mock("electron", () => ({
  app: { getPath: () => process.env.COWORK_USER_DATA_DIR, isPackaged: false },
}));

const passed: VerificationRuntimeResult = {
  status: "completed",
  gated: true,
  ran: true,
  verdict: "PASS",
  report: "VERDICT: PASS",
  shouldBlock: false,
};

describe("daemon run decisions on a disposable SQLite profile", () => {
  let directory: string;
  let workspaceId: string;
  let daemon: AgentDaemon;
  let manager: DatabaseManager;
  let tasks: TaskStore;
  let ledger: ToolAttemptStore;
  const verify = vi.fn<() => Promise<VerificationRuntimeResult | undefined>>();

  function open() {
    manager = new DatabaseManager({ dbPath: path.join(directory, "state.db") });
    tasks = new TaskStore(manager.getDatabase());
    ledger = new ToolAttemptStore(manager.getDatabase());
    daemon = new AgentDaemon(manager, { startupRecovery: false });
    Object.assign(daemon, { runPostCompletionVerification: verify });
  }
  async function close() {
    await daemon.shutdown();
    manager.close();
  }
  function create(strict = true) {
    return tasks.create({
      title: "Answer",
      prompt: "What is six times seven?",
      workspaceId,
      status: "executing",
      agentConfig: strict
        ? { reviewPolicy: "strict", verificationAgent: true }
        : { reviewPolicy: "off" },
    });
  }
  const reference = (task: Task) => ({
    taskId: task.id,
    runId: task.runId ?? task.id,
    runRevision: task.runRevision ?? 0,
  });
  function events(task: Task, legacy: string) {
    const rows = manager
      .getDatabase()
      .prepare("SELECT payload FROM task_events WHERE task_id=? AND legacy_type=? ORDER BY seq")
      .all(task.id, legacy) as { payload: string }[];
    return rows.map(({ payload }) => JSON.parse(payload));
  }
  function startChange(task: Task, stepId?: string) {
    const id = randomUUID();
    ledger.begin({
      id,
      operationId: "op-" + id,
      runId: task.runId,
      stepId,
      taskId: task.id,
      toolName: "write_file",
      effect: "write",
      target: "report.md",
      argsHash: "args-" + id,
      idempotencyKey: "key-" + id,
      startedAt: Date.now(),
    });
    return id;
  }
  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-daemon-run-"));
    vi.stubEnv("COWORK_USER_DATA_DIR", directory);
    vi.stubEnv("COWORK_DB_WORKER", "0");
    vi.spyOn(PersonalityManager, "recordTaskCompleted").mockImplementation(() => {});
    verify.mockReset().mockResolvedValue(passed);
    open();
    workspaceId = new WorkspaceStore(manager.getDatabase()).create("Isolated", directory, {
      read: true,
      write: true,
      delete: false,
      network: false,
      shell: false,
    }).id;
  });
  afterEach(async () => {
    try {
      await close();
    } finally {
      vi.restoreAllMocks();
      vi.unstubAllEnvs();
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  function teamAdmission() {
    const db = manager.getDatabase();
    const members = new AgentRoleStore(db)
      .seedDefaults()
      .filter((role) => role.isActive)
      .slice(0, 2);
    expect(members).toHaveLength(2);
    const task = tasks.create({
      title: "Compare two local drafts",
      prompt: "Compare two local drafts",
      workspaceId,
      status: "queued",
      agentConfig: { collaborativeMode: true, multitaskMode: true, multitaskLaneCount: 2 },
    });
    const selection = { members, leader: members[0], source: "keyword" as const };
    const select = vi.spyOn(matcher, "selectAgentsForTask").mockResolvedValue(selection);
    const lanes = ["A", "B"].map((title) => ({ title, description: "Read draft " + title }));
    const plan = vi.spyOn(MultitaskLanePlanner, "plan").mockResolvedValue(lanes);
    const tick = vi.fn(async () => {});
    const orchestrator = Object.assign(Object.create(AgentTeamOrchestrator.prototype), {
      tickRun: tick,
      onTaskTerminal: async () => {},
    });
    daemon.setTeamOrchestrator(orchestrator);
    const launch = () =>
      (
        daemon as unknown as { maybeLaunchCollaborativeTask(task: Task): Promise<boolean> }
      ).maybeLaunchCollaborativeTask(task);
    const count = (table: string) =>
      db
        .prepare("SELECT COUNT(*) FROM " + table)
        .pluck()
        .get();
    const counts = () =>
      ["agent_teams", "agent_team_runs", "agent_team_members", "agent_team_items"].map(count);
    return { task, db, launch, tick, plan, counts, lanes, selection, select };
  }

  function configuredTeam(status: "running" | "cancelled" | "paused" = "running") {
    const setup = teamAdmission();
    const { db, task, selection } = setup;
    const ownerAgentRoleId = selection.leader.id;
    const team = new AgentTeamStore(db).create({
      workspaceId,
      name: "Configured",
      leadAgentRoleId: ownerAgentRoleId,
    });
    const run = new AgentTeamRunStore(db).create({
      teamId: team.id,
      rootTaskId: task.id,
      status,
      collaborativeMode: true,
    });
    const items = new AgentTeamItemStore(db);
    const item = items.create({
      teamRunId: run.id,
      title: "Review",
      ownerAgentRoleId,
      status: "todo",
    });
    return { ...setup, items, item, run };
  }

  it("releases idle device work once and refuses a stale revision or recorded action", () => {
    const deviceRun = { groupId: randomUUID(), slot: 1, sync: true, migrate: true };
    const idle = () =>
      tasks.create({
        title: "Device assignment",
        prompt: "Draft ideas",
        workspaceId,
        status: "interrupted",
        agentConfig: { deviceRun },
      });
    const first = idle();
    const destination = randomUUID();
    expect(daemon.releaseDeviceRunTask(first, destination)).toBe(true);
    expect(tasks.findById(first.id)).toMatchObject({
      status: "cancelled",
      outcomeReason: `device_run_moved:${destination}`,
    });
    expect(daemon.releaseDeviceRunTask(first, randomUUID())).toBe(false);
    const changed = idle();
    tasks.update(changed.id, { status: "executing" });
    expect(daemon.releaseDeviceRunTask(changed, destination)).toBe(false);
    startChange(tasks.findById(changed.id)!);
    tasks.update(changed.id, { status: "interrupted" });
    expect(daemon.releaseDeviceRunTask(tasks.findById(changed.id)!, destination)).toBe(false);
  });

  it("uses an explicitly prepared managed team without selecting different members", async () => {
    const { task, run, launch, select, counts, tick } = configuredTeam();
    await launch();
    expect(tasks.findById(task.id)?.status).toBe("executing");
    expect(select).not.toHaveBeenCalled();
    expect(counts()).toEqual([1, 1, 0, 1]);
    expect(tick).toHaveBeenCalledExactlyOnceWith(run.id, expect.any(String));
  });

  it.each(["cancelled", "paused"] as const)(
    "cannot reactivate a %s team via task startup",
    async (status) => {
      const { task, launch, select, tick } = configuredTeam(status);
      await expect(launch()).rejects.toThrow();
      expect(tasks.findById(task.id)?.status).toBe("queued");
      expect(daemon.findTeamRunByRootTaskId(task.id)?.status).toBe(status);
      expect(select).not.toHaveBeenCalled();
      expect(tick).not.toHaveBeenCalled();
    },
  );

  it("claims a direct team child once and rejects a stopped parent at dequeue", async () => {
    const { task, run, item, items, launch, db } = configuredTeam();
    await launch();
    vi.spyOn(daemon, "startTask").mockResolvedValue();
    const childInput = {
      title: "Reviewer",
      prompt: "Review the local draft.",
      workspaceId,
      parentTaskId: task.id,
      agentType: "sub" as const,
      teamRunId: run.id,
      teamItemId: item.id,
      assignedAgentRoleId: item.ownerAgentRoleId,
    };
    const child = await daemon.createChildTask(childInput);
    expect(items.findById(item.id)?.sourceTaskId).toBe(child.id);
    expect(child.status).toBe("queued");
    await expect(daemon.createChildTask(childInput)).rejects.toThrow();
    expect(daemon.startTask).toHaveBeenCalledOnce();
    // A previous config snapshot cannot erase the worker's ownership check.
    tasks.update(child.id, { agentConfig: { reviewPolicy: "off" } });
    const queued = tasks.findById(child.id)!;
    expect(queued.agentConfig?.teamWorkItemAdmission).toEqual({
      teamRunId: run.id,
      teamItemId: item.id,
    });
    new AgentTeamRunStore(db).update(run.id, { status: "paused" });
    expect(() => tasks.transition(queued, { status: "planning" })).toThrow(/team/i);
    expect(tasks.findById(child.id)?.status).toBe("queued");
    await daemon.cancelTask(task.id);
    expect(daemon.findTeamRunByRootTaskId(task.id)?.status).toBe("cancelled");
    expect(tasks.findById(child.id)?.status).toBe("cancelled");
    expect(tasks.transition(queued, { status: "planning" })).toBe(false);
  });

  it("rejects a stale role selected before a team is committed", async () => {
    const { task, launch, tick, db, plan, counts, lanes, selection } = teamAdmission();
    plan.mockImplementation(async () => {
      db.prepare("UPDATE agent_roles SET is_active=0 WHERE id=?").run(selection.leader.id);
      return lanes;
    });
    await expect(launch()).rejects.toThrow(/role/i);
    expect(counts()).toEqual([0, 0, 0, 0]);
    expect(tasks.findById(task.id)?.status).toBe("queued");
    expect(tick).not.toHaveBeenCalled();
  });

  it("plans the user's request without turning strategy instructions or titles into team items", async () => {
    const { task, launch, select, plan } = teamAdmission();
    const brief = task.userPrompt;
    task.title = "- Rewritten title\n- Generated label";
    task.prompt = "Additional strategy\n- Internal detail\n- Second detail\n" + task.prompt;
    await launch();
    expect(select.mock.calls[0][0]).toBe(brief);
    expect(plan.mock.calls[0][0]).toBe(brief);
    expect(plan.mock.calls[0][1]?.agentConfig).toMatchObject({ collaborativeMode: true });
  });

  it.each(["selection", "planning"])(
    "records a model block during team %s without fallback",
    async (phase) => {
      const { task, select, plan, counts, tick } = teamAdmission();
      const error = new LLMRefusalError("Do not display this vendor response", "content_filter");
      if (phase === "selection") select.mockRejectedValueOnce(error);
      else plan.mockRejectedValueOnce(error);
      await daemon.startTaskImmediate(task);
      const saved = tasks.findById(task.id)!;
      expect(saved).toMatchObject({
        status: "failed",
        providerStop: "refusal",
        outcomeReason: "provider_refusal",
      });
      expect(saved.error).not.toContain("vendor response");
      expect(select).toHaveBeenCalledOnce();
      expect(plan).toHaveBeenCalledTimes(phase === "selection" ? 0 : 1);
      expect(counts()).toEqual([0, 0, 0, 0]);
      expect(tick).not.toHaveBeenCalled();
    },
  );

  it("publishes a collaborative root, members and all items just once after planning", async () => {
    const { task, launch, tick, plan, counts, lanes } = teamAdmission();
    plan.mockImplementation(async () => {
      expect(tasks.findById(task.id)?.status).toBe("queued");
      expect(counts()).toEqual([0, 0, 0, 0]);
      return lanes;
    });
    await Promise.all([launch(), launch()]);
    expect(tasks.findById(task.id)?.status).toBe("executing");
    expect(counts()).toEqual([1, 1, 2, 2]);
    expect(events(task, "task_status")).toHaveLength(1);
    expect(tick).toHaveBeenCalledOnce();
  });

  it.each(["selection", "planning"])("a stop during team %s cannot create work", async (phase) => {
    const { task, launch, tick, counts, plan, lanes, select, selection } = teamAdmission();
    if (phase === "selection")
      select.mockImplementation(async () => {
        await daemon.cancelTask(task.id);
        return selection;
      });
    else
      plan.mockImplementation(async () => {
        await daemon.cancelTask(task.id);
        return lanes;
      });
    await launch();
    expect(tasks.findById(task.id)?.status).toBe("cancelled");
    expect(counts()).toEqual([0, 0, 0, 0]);
    expect(tick).not.toHaveBeenCalled();
    if (phase === "selection") expect(plan).not.toHaveBeenCalled();
  });

  it.each(["IGNORE", "ABORT, 'fixture'"])(
    "rolls back team setup when SQLite rejects an item with %s",
    async (failure) => {
      const { task, db, launch, tick, counts } = teamAdmission();
      db.exec(
        "CREATE TRIGGER reject_item BEFORE INSERT ON agent_team_items WHEN NEW.title = 'B' BEGIN SELECT RAISE(" +
          failure +
          "); END;",
      );
      await expect(launch()).rejects.toThrow();
      expect(counts()).toEqual([0, 0, 0, 0]);
      expect(tasks.findById(task.id)?.status).toBe("queued");
      expect(events(task, "task_status")).toEqual([]);
      expect(tick).not.toHaveBeenCalled();
    },
  );

  it("commits one verified terminal row, event and success callback across two contenders", async () => {
    const task = create();
    await Promise.all([daemon.completeTask(task.id, "42"), daemon.completeTask(task.id, "42")]);
    const result = tasks.findById(task.id)!;
    expect(verify).toHaveBeenCalledOnce();
    expect(classifyRunOutcome(result).canAdvance).toBe(true);
    expect(events(task, "task_completed")).toEqual([
      expect.objectContaining({
        runId: result.runId,
        runRevision: result.runRevision,
        terminalStatus: "ok",
      }),
    ]);
    expect(PersonalityManager.recordTaskCompleted).toHaveBeenCalledOnce();
  });

  it.each(["blocked", "paused"] as const)(
    "does not let late completion override a %s wait",
    async (status) => {
      const task = create(false);
      tasks.update(task.id, { status, terminalStatus: "needs_user_action" });
      const before = tasks.findById(task.id);
      await daemon.completeTask(task.id, "Late response.", { expectedRunId: task.runId });
      expect(tasks.findById(task.id)).toEqual(before);
      expect(events(task, "task_completed")).toHaveLength(0);
    },
  );

  it.each([
    ["", undefined, "failed"],
    ["42", "failed", "failed"],
    ["42", "partial_success", "partial_success"],
    ["42", "ok", "ok"],
  ] as const)(
    "checks interactive chat answer '%s' with declared state %s",
    async (answer, terminalStatus, expected) => {
      const task = create(false);
      tasks.update(task.id, {
        agentConfig: { executionMode: "chat", executionModeSource: "user", reviewPolicy: "off" },
      });
      await daemon.completeTask(task.id, answer, { terminalStatus, expectedRunId: task.runId });
      const result = tasks.findById(task.id)!;
      expect(result.terminalStatus).toBe(expected);
      expect(classifyRunOutcome(result).canAdvance).toBe(expected === "ok");
      expect(result.resultSummary).toBe(answer && expected !== "ok" ? answer : undefined);
    },
  );

  it.each(["started", "unknown", "completed", "checked"] as const)(
    "never automatically repeats a plan with a %s change",
    (status) => {
      const task = create(false);
      const id = startChange(task);
      if (status === "checked") {
        ledger.finish(id, "unknown", Date.now());
        expect(ledger.resolveAttempt(task.id, id, "op-" + id, "observed", Date.now())).toBe(true);
      } else if (status !== "started") ledger.finish(id, status, Date.now());
      expect(() => daemon.beginPlanRetry(task.id, task.runId!, 2, 3, "check")).toThrow(
        /previous change/i,
      );
      expect(daemon.handleTransientTaskFailure(task.id, "provider error", 50, task.runId)).toBe(
        false,
      );
      expect(tasks.findById(task.id)).toMatchObject({
        runId: task.runId,
        runRevision: task.runRevision,
        status: "executing",
      });
      expect(events(task, "retry_started")).toEqual([]);
      expect(ledger.listForTask(task.id)).toHaveLength(1);
    },
  );

  it("rotates the run only for the winning retry and discards old evidence", async () => {
    const first = create(false);
    const id = startChange(first);
    ledger.finish(id, "failed", Date.now());
    tasks.update(first.id, {
      resultSummary: "previous",
      verificationVerdict: "PASS",
      providerStop: "transport_error",
    });
    const retry = daemon.beginPlanRetry(first.id, first.runId!, 2, 3, "check")!;
    expect(retry.runId).not.toBe(first.runId);
    expect(retry.currentAttempt).toBe(2);
    expect(retry.providerStop).toBeUndefined();
    expect(retry.resultSummary).toBeUndefined();
    expect(retry.verificationVerdict).toBeUndefined();
    expect(daemon.beginPlanRetry(first.id, first.runId!, 2, 3, "check")).toBeUndefined();
    expect(daemon.handleTransientTaskFailure(first.id, "late", 100, first.runId)).toBe(false);
    expect(daemon.failTask(first.id, "late", { expectedRunId: first.runId })).toBe(false);
    await daemon.completeTask(first.id, "late", { expectedRunId: first.runId });
    expect(() => startChange(first)).toThrow(/no longer active/);
    expect(tasks.findById(first.id)).toEqual(retry);
    expect(events(first, "retry_started")).toEqual([
      expect.objectContaining({ taskRunId: retry.runId, previousRunId: first.runId }),
    ]);
  });

  it("does not allow a generic status patch to certify work", () => {
    for (const method of ["status", "patch"]) {
      const task = create(false);
      daemon.updateTask(task.id, { terminalStatus: "ok" });
      expect(tasks.findById(task.id)?.terminalStatus).toBeUndefined();
      if (method === "status") daemon.updateTaskStatus(task.id, "completed");
      else daemon.updateTask(task.id, { status: "completed", terminalStatus: "ok" });
      const result = tasks.findById(task.id)!;
      expect(classifyRunOutcome(result)).toMatchObject({ canAdvance: false, exitCode: 1 });
      expect(events(task, "task_completed")).toHaveLength(0);
    }
    expect(PersonalityManager.recordTaskCompleted).not.toHaveBeenCalled();
  });

  it("invalidates earlier decisions and isolates a late provider stop", async () => {
    const task = create(false);
    daemon.updateTask(task.id, { providerStop: "refusal" }, task.runId);
    expect(tasks.transition(task, { status: "completed", terminalStatus: "ok" })).toBe(false);
    await daemon.completeTask(task.id, "The request stopped.");
    const stopped = tasks.findById(task.id)!;
    expect(stopped.status).toBe("failed");
    const next = daemon.beginFollowUpRun(task.id, stopped)!;
    daemon.updateTask(task.id, { providerStop: "refusal" }, task.runId);
    expect(tasks.findById(task.id)).toEqual(next);
    expect(next.providerStop).toBeUndefined();
  });

  it("stores a follow-up's own answer, or none, but never the one already saved", async () => {
    for (const answer of ["Paris.", undefined]) {
      const task = create(false);
      daemon.updateTask(task.id, { resultSummary: "Berlin is the capital of Germany." });
      await daemon.completeTask(task.id, answer, { followUp: { message: "Follow-up completed" } });
      expect(tasks.findById(task.id)).toMatchObject({ status: "completed", terminalStatus: "ok" });
      expect(tasks.findById(task.id)!.resultSummary).toBe(answer);
      expect(events(task, "task_completed").at(-1)?.resultSummary).toBe(answer);
    }
  });

  it("keeps history visible while excluding previous and late work from a new turn", async () => {
    const first = create(false);
    daemon.logEvent(first.id, "file_created", { path: "old.md" });
    const gate = Promise.withResolvers<void>();
    const late = withRunEvidence(first, async () => {
      await gate.promise;
      daemon.logEvent(first.id, "file_created", { path: "late.md" });
    });
    await daemon.completeTask(first.id, "Earlier output.", {
      semanticSummary: "Previous answer.",
      verificationVerdict: "PASS",
      verificationReport: "The earlier output was checked.",
    });
    const before = tasks.findById(first.id)!;
    expect(before.resultSummary).toBe("Earlier output.");
    expect(before.verificationReport).toBe("The earlier output was checked.");
    const current = daemon.beginFollowUpRun(first.id, before)!;
    expect(current.runId).not.toBe(first.runId);
    expect(current.resultSummary).toBeUndefined();
    expect(current.semanticSummary).toBeUndefined();
    expect(current.verificationVerdict).toBeUndefined();
    expect(current.verificationReport).toBeUndefined();
    gate.resolve();
    await late;
    daemon.logEvent(first.id, "file_created", {
      path: "current.md",
      runId: "a-different-domain-run",
    });
    const files = events(first, "file_created");
    expect(files.map((payload) => payload.path)).toEqual(["old.md", "late.md", "current.md"]);
    expect(files.map((payload) => payload.taskRunId)).toEqual([
      first.runId,
      first.runId,
      current.runId,
    ]);
    expect(
      files.filter((payload) => belongsToTaskRun(current, { taskId: first.id, payload })),
    ).toMatchObject([{ path: "current.md", runId: "a-different-domain-run" }]);
    expect(belongsToTaskRun(current, { taskId: first.id, payload: {} })).toBe(false);
    expect(belongsToTaskRun(first, { taskId: first.id, payload: {} })).toBe(true);
    expect(events(first, "task_resumed")[0]).toMatchObject({
      previousRunId: first.runId,
      taskRunId: current.runId,
    });
  });

  it("does not resolve a new wait when old application lookup returns after cancellation", async () => {
    const initial = create(false);
    tasks.update(initial.id, { status: "paused" });
    const service = daemon.getApplicationExecutionService();
    const gate = Promise.withResolvers<Any[]>();
    const list = vi.spyOn(service.repository, "list").mockReturnValueOnce(gate.promise);
    const contracts = daemon.getWorkSessionContractService();
    vi.spyOn(contracts, "getForTask").mockReturnValue({ session: { id: "session" } } as Any);
    vi.spyOn(contracts.getRepository(), "findWaitStateByRequest").mockReturnValue({
      status: "pending",
    } as Any);
    const resolve = vi.spyOn(contracts, "resolveWait");
    const resume = vi.spyOn(daemon as Any, "resumeTaskAfterDurableWait");
    await daemon.resumeAfterApplicationOperations(initial.id, "older-run");
    expect(list).not.toHaveBeenCalled();
    const settling = daemon.resumeAfterApplicationOperations(initial.id, initial.runId);
    expect(list).toHaveBeenCalledOnce();
    tasks.transition(tasks.findById(initial.id)!, { status: "cancelled" });
    gate.resolve([{ taskRunId: initial.runId, request: { workspaceId, taskId: initial.id } }]);
    await settling;
    expect(resolve).not.toHaveBeenCalled();
    expect(resume).not.toHaveBeenCalled();
  });

  it("leaves a cancelled run stopped when verification returns", async () => {
    const task = create();
    const response = Promise.withResolvers<VerificationRuntimeResult>();
    verify.mockReturnValueOnce(response.promise);
    const completion = daemon.completeTask(task.id, "42");
    await vi.waitFor(() => expect(verify).toHaveBeenCalledOnce());
    await daemon.cancelTask(task.id);
    response.resolve(passed);
    await completion;
    expect(tasks.findById(task.id)).toMatchObject({ status: "cancelled" });
    expect(events(task, "task_cancelled")).toHaveLength(1);
    expect(events(task, "task_completed")).toHaveLength(0);
    expect(PersonalityManager.recordTaskCompleted).not.toHaveBeenCalled();
  });

  it("rejects a follow-up that awaited context while the user stopped the run", async () => {
    const task = create(false);
    const gate = Promise.withResolvers<{ message: string }>();
    const admission = vi
      .spyOn(daemon as Any, "buildAnnotationFollowUpContext")
      .mockReturnValueOnce(gate.promise);
    const dispatch = vi.spyOn(daemon as Any, "forwardRootFollowUpToActiveTeamLanes");
    const response = daemon.sendMessage(task.id, "Continue with the draft.");
    await vi.waitFor(() => expect(admission).toHaveBeenCalledOnce());
    await daemon.cancelTask(task.id);
    gate.resolve({ message: "Continue with the draft." });
    await expect(response).rejects.toThrow("changed or stopped");
    expect(dispatch).not.toHaveBeenCalled();
    expect(events(task, "user_message")).toHaveLength(0);
    expect(tasks.findById(task.id)?.status).toBe("cancelled");
    const stopped = tasks.findById(task.id)!;
    expect(daemon.beginFollowUpRun(task.id, task)).toBeUndefined();
    const next = daemon.beginFollowUpRun(task.id, stopped)!;
    expect(next.status).toBe("executing");
    expect(next.runId).not.toBe(task.runId);
    daemon.recordExternalTaskCancellation(task.id, "Late cancellation", task.runId);
    expect(tasks.findById(task.id)).toEqual(next);
  });

  it("retains a durable stop and unknown effects if cancellation cleanup fails", async () => {
    const task = create(false);
    const id = startChange(task);
    const service = daemon.getApplicationExecutionService();
    vi.spyOn(service, "cancelForTask").mockRejectedValueOnce(
      new Error("fixture cancellation failed"),
    );
    await expect(daemon.cancelTask(task.id, { strictCleanup: true })).rejects.toThrow(/cleanup/i);
    expect(tasks.findById(task.id)).toMatchObject({
      status: "cancelled",
      outcomeReason: "tool_outcome_unknown",
    });
    await daemon.completeTask(task.id, "Late reply");
    expect(ledger.openForTask(task.id)).toMatchObject([{ id, status: "unknown" }]);
    expect(events(task, "task_cancelled")).toHaveLength(1);
    expect(events(task, "task_completed")).toHaveLength(0);
    expect(daemon.beginFollowUpRun(task.id)).toBeUndefined();
  });

  it("holds an interrupted run against stale completions, updates, failures and cancellation reports", async () => {
    const task = create(false);
    expect(tasks.transition(task, { status: "interrupted" })).toBe(true);
    const before = tasks.findById(task.id)!;
    daemon.updateTaskStatus(task.id, "executing");
    daemon.updateTask(task.id, { status: "completed", terminalStatus: "ok" });
    daemon.failTask(task.id, "late", { expectedRunId: task.runId });
    daemon.recordExternalTaskCancellation(task.id, "late", task.runId);
    await daemon.completeTask(task.id, "late");
    expect(tasks.findById(task.id)).toEqual(before);
    expect(events(task, "task_completed")).toHaveLength(0);
  });

  it("retries verification alone after restart and rejects a repeated request", async () => {
    const task = create();
    verify.mockRejectedValueOnce(new Error("verifier offline"));
    await daemon.completeTask(task.id, "42");
    const failed = tasks.findById(task.id)!;
    expect(failed).toMatchObject({
      status: "failed",
      outcomeReason: "verification_unavailable",
      resultSummary: "42",
    });
    await close();
    open();
    const start = vi.spyOn(daemon, "startTaskImmediate");
    const request = { ...reference(failed), action: "retry_verification" as const };
    await daemon.recoverTaskRun(request, "reviewer");
    expect(tasks.findById(task.id)).toMatchObject({
      status: "completed",
      terminalStatus: "ok",
      runId: task.runId,
      resultSummary: "42",
    });
    await expect(daemon.recoverTaskRun(request, "reviewer")).rejects.toThrow("changed");
    expect(start).not.toHaveBeenCalled();
    expect(verify).toHaveBeenCalledTimes(2);
    expect(events(task, "task_completed")).toHaveLength(1);
  });

  it("retains an interrupted change across two restarts without claiming success or sending again", async () => {
    const task = create(false);
    const id = startChange(task);
    await daemon.cancelTask(task.id);
    for (let i = 0; i < 2; i++) {
      await close();
      open();
      const saved = tasks.findById(task.id)!;
      expect(saved).toMatchObject({ status: "cancelled", outcomeReason: "tool_outcome_unknown" });
      const review = await daemon.recoverTaskRun(
        { ...reference(saved), action: "inspect" },
        "reviewer",
      );
      expect(review.pending).toEqual([
        expect.objectContaining({ attemptId: id, canResolve: true }),
      ]);
    }
    const before = tasks.findById(task.id)!;
    const command = {
      ...reference(before),
      action: "resolve" as const,
      attemptId: id,
      operationId: "op-" + id,
      decision: "observed" as const,
    };
    await daemon.recoverTaskRun(command, "reviewer");
    await expect(daemon.recoverTaskRun(command, "reviewer")).rejects.toThrow("changed");
    expect(tasks.findById(task.id)).toMatchObject({
      status: "cancelled",
      outcomeReason: "effects_reviewed",
    });
    expect(ledger.openForTask(task.id)).toHaveLength(0);
    expect(
      events(task, "log").filter((event) => event.action === "tool_outcome_reviewed"),
    ).toHaveLength(1);
    expect(events(task, "task_completed")).toHaveLength(0);
  });

  describe("sub-agent starts, which CoWork records itself", () => {
    function startAgentCall(task: Task, id: string = randomUUID()): string {
      ledger.begin({
        id,
        operationId: randomUUID(),
        taskId: task.id,
        runId: task.runId,
        toolName: "spawn_agent",
        argsHash: "args-" + id,
        idempotencyKey: "key-" + id,
        effect: "write",
        startedAt: Date.now(),
      });
      return id;
    }
    function recordAgent(
      task: Task,
      metadata: Record<string, unknown> = {},
      node: Record<string, unknown> = {},
    ) {
      return new OrchestrationGraphStore(manager.getDatabase()).createRun({
        run: {
          id: randomUUID(),
          rootTaskId: task.id,
          workspaceId,
          kind: "delegation",
          status: "running",
          maxParallel: 1,
          metadata: { createdBy: "spawn_agent", ...metadata },
        },
        nodes: [
          {
            id: randomUUID(),
            key: "spawn-1",
            title: "Research",
            prompt: "Research",
            kind: "child_task",
            status: "running",
            dispatchTarget: "native_child_task",
            ...node,
          } as never,
        ],
      });
    }
    const row = (task: Task, id: string) =>
      ledger.listForTask(task.id).find((attempt) => attempt.id === id);

    it("asks nobody to check a started agent after a stop", async () => {
      const task = create(false);
      const id = startAgentCall(task);
      recordAgent(task, { toolAttemptId: id });
      await daemon.cancelTask(task.id);
      expect(row(task, id)).toMatchObject({ status: "completed", resolution: "agent_record" });
      expect(classifyRunOutcome(tasks.findById(task.id)!).nextAction).toBe("none");
      // A replay of the plan would start the agent a second time.
      expect(() => ledger.assertReplayable(task.id, task.runId ?? task.id)).toThrow();
    });

    it("knows that nothing started when no agent was recorded for the call", async () => {
      const task = create(false);
      const id = startAgentCall(task);
      recordAgent(task, { toolAttemptId: "another-call" });
      await daemon.cancelTask(task.id);
      expect(row(task, id)).toMatchObject({ status: "cancelled", reason: "not_dispatched" });
      expect(classifyRunOutcome(tasks.findById(task.id)!).nextAction).toBe("none");
    });

    it("still asks about a remote agent that may have received the work", async () => {
      const task = create(false);
      const id = startAgentCall(task);
      recordAgent(task, { toolAttemptId: id }, { dispatchTarget: "remote_acp" });
      await daemon.cancelTask(task.id);
      expect(row(task, id)).toMatchObject({ status: "unknown" });
      expect(classifyRunOutcome(tasks.findById(task.id)!).nextAction).toBe("reconcile");
    });

    it("clears the question on a task that an earlier version left with one", async () => {
      const task = create(false);
      const id = startAgentCall(task);
      recordAgent(task);
      manager
        .getDatabase()
        .prepare("UPDATE tool_attempts SET status='unknown', finished_at=? WHERE id=?")
        .run(Date.now() + 1000, id);
      manager
        .getDatabase()
        .prepare(
          "UPDATE tasks SET status='cancelled', outcome_reason='tool_outcome_unknown' WHERE id=?",
        )
        .run(task.id);
      await close();
      open();
      await (daemon as Any).protectInterruptedWork([]);
      expect(row(task, id)).toMatchObject({ status: "completed" });
      expect(tasks.findById(task.id)).toMatchObject({
        status: "cancelled",
        outcomeReason: "effects_reviewed",
      });
    });

    it("tells the agent not to start a sub-agent again after a timeout, and allows another", async () => {
      const task = create(false);
      const tracker = new ToolAttemptTracker(
        daemon.getToolAttemptRepository(),
        task.id,
        task.runId,
      );
      const call = await tracker.begin("spawn_agent", { prompt: "one" }, "write");
      recordAgent(task, { toolAttemptId: call!.attempt.id });
      const error = await tracker.failed(call, new Error("Tool spawn_agent timed out"), true);
      expect(String(error)).toMatch(/was started.*Do not start it again/s);
      expect(ledger.openForTask(task.id)).toEqual([]);
      await expect(tracker.begin("spawn_agent", { prompt: "two" }, "write")).resolves.toBeTruthy();
    });
  });

  function monitorReplay() {
    vi.spyOn(LLMProviderFactory, "createProvider").mockReturnValue(
      {} as ReturnType<typeof LLMProviderFactory.createProvider>,
    );
    const resume = vi
      .spyOn(TaskExecutor.prototype, "resumeAfterInterruption")
      .mockResolvedValue(undefined);
    const fresh = vi.spyOn(TaskExecutor.prototype, "execute").mockResolvedValue(undefined);
    const setPlan = vi.spyOn(TaskExecutor.prototype, "setPlan");
    return { resume, fresh, setPlan };
  }

  it("does not replay a saved step when the host died between its write receipt and step completion", async () => {
    const task = create(false);
    daemon.logEvent(task.id, "plan_created", {
      plan: {
        description: "Deliver",
        steps: [{ id: "send", description: "Send", status: "pending" }],
      },
    });
    const id = startChange(task, "send");
    ledger.finish(id, "completed", Date.now());
    expect(tasks.transition(task, { status: "interrupted" })).toBe(true);
    const { resume, fresh } = monitorReplay();
    for (let i = 0; i < 2; i++) {
      await close();
      open();
      const enqueue = vi.spyOn(daemon["queueManager"], "enqueue").mockResolvedValue(undefined);
      expect(await daemon.resumeTask(task.id)).toBe(false);
      expect(resume).not.toHaveBeenCalled();
      expect(fresh).not.toHaveBeenCalled();
      expect(enqueue).not.toHaveBeenCalled();
      const saved = tasks.findById(task.id)!;
      expect(saved).toMatchObject({
        status: "completed",
        terminalStatus: "needs_user_action",
        outcomeReason: "review_before_replay",
        resultSummary: expect.stringMatching(/follow-up/i),
      });
      expect(classifyRunOutcome(saved).canAdvance).toBe(false);
      expect(ledger.listForTask(task.id)).toMatchObject([{ id, status: "completed" }]);
    }
    const next = daemon.beginFollowUpRun(task.id);
    expect(next?.status).toBe("executing");
    expect(next?.runId).not.toBe(task.runId);
    expect(ledger.hasUncheckpointedEffect(next!.id, next!.runId!)).toBe(false);
  });

  it("checks a reviewed receipt before a snapshot-free restart or a watchdog retry", async () => {
    const task = create(false);
    const id = startChange(task);
    ledger.finish(id, "unknown", Date.now());
    expect(ledger.resolveAttempt(task.id, id, "op-" + id, "observed", Date.now())).toBe(true);
    expect(tasks.transition(task, { status: "interrupted" })).toBe(true);
    const enqueue = vi.spyOn(daemon["queueManager"], "enqueue").mockResolvedValue(undefined);
    expect(await daemon.resumeTask(task.id)).toBe(false);
    expect(enqueue).not.toHaveBeenCalled();
    expect(tasks.findById(task.id)?.outcomeReason).toBe("review_before_replay");

    const failed = create(false);
    ledger.finish(startChange(failed), "completed", Date.now());
    expect(tasks.transition(failed, { status: "failed", terminalStatus: "failed" })).toBe(true);
    const original = tasks.findById(failed.id)!;
    expect(await daemon.recoverTaskForWatchdog(failed.id, "network", { allowFailed: true })).toBe(
      false,
    );
    expect(tasks.findById(failed.id)).toEqual(original);
  });

  it("keeps a stale follow-up receipt behind its applied write but recovers a fresh request", async () => {
    const task = create(false);
    daemon.logEvent(task.id, "user_message", {
      deliveryMode: "follow_up",
      deliveryStatus: "started",
      messageId: "before",
      message: "Send",
    });
    ledger.finish(startChange(task), "completed", Date.now());
    expect(tasks.transition(task, { status: "interrupted" })).toBe(true);
    await daemon.resumeTask(task.id);
    await close();
    open();
    expect(daemon["recoverUnstartedUserFollowUpsOnStartup"]([task.id])).toHaveLength(0);
    expect(tasks.findById(task.id)?.outcomeReason).toBe("review_before_replay");
    daemon.logEvent(task.id, "user_message", {
      deliveryMode: "follow_up",
      deliveryStatus: "queued",
      messageId: "after",
      message: "Show me the receipt.",
    });
    const [recovered] = daemon["recoverUnstartedUserFollowUpsOnStartup"]([task.id]);
    expect(recovered.status).toBe("interrupted");
    expect(recovered.runId).not.toBe(task.runId);
  });

  it("restores only unfinished steps when concurrency forced a checkpoint back into the queue", async () => {
    const task = create(false);
    const send = { id: "send", description: "Send", status: "pending" };
    const read = { id: "read", description: "Read", status: "pending" };
    daemon.logEvent(task.id, "plan_created", {
      plan: { description: "Deliver", steps: [send, read] },
    });
    ledger.finish(startChange(task, send.id), "completed", Date.now());
    daemon.logEvent(task.id, "step_completed", { step: { ...send, status: "completed" } });
    expect(tasks.transition(task, { status: "interrupted" })).toBe(true);
    await close();
    open();
    const { resume, fresh, setPlan } = monitorReplay();
    const registration = vi
      .spyOn(daemon["queueManager"], "registerResumedTask")
      .mockReturnValueOnce(false);
    await daemon.resumeTask(task.id);
    const queued = tasks.findById(task.id)!;
    expect(queued.status).toBe("queued");
    expect(resume).not.toHaveBeenCalled();
    expect(registration).toHaveBeenCalledOnce();
    await daemon.startTaskImmediate(queued);
    expect(fresh).not.toHaveBeenCalled();
    expect(resume).toHaveBeenCalledOnce();
    expect(setPlan).toHaveBeenLastCalledWith({
      description: "Deliver",
      steps: [{ ...send, status: "completed" }, read],
    });
  });

  it("rejects a stale checkpoint, a reused step id and a dequeued write with no checkpoint", async () => {
    const task = create(false);
    const send = { id: "send", description: "Send", status: "pending" };
    daemon.logEvent(task.id, "plan_created", { plan: { description: "Deliver", steps: [send] } });
    ledger.finish(startChange(task, send.id), "completed", Date.now());
    expect(ledger.hasUncheckpointedEffect(task.id, task.id, new Map([[send.id, 1]]))).toBe(true);
    daemon.logEvent(task.id, "step_completed", { taskRunId: "earlier", step: send });
    expect(tasks.transition(task, { status: "queued" })).toBe(true);
    await close();
    open();
    const { fresh, resume } = monitorReplay();
    await daemon.startTaskImmediate(tasks.findById(task.id)!);
    expect(tasks.findById(task.id)?.outcomeReason).toBe("review_before_replay");
    expect(fresh).not.toHaveBeenCalled();
    expect(resume).not.toHaveBeenCalled();
  });

  it("requires a fresh revision for each decision and allows closing a review after a late receipt", async () => {
    const task = create(false);
    const first = startChange(task);
    const second = startChange(task);
    await daemon.cancelTask(task.id);
    const before = reference(tasks.findById(task.id)!);
    await expect(
      daemon.recoverTaskRun({ ...before, action: "finish_review" }, "reviewer"),
    ).rejects.toThrow("changed");
    const recorded = await daemon.recoverTaskRun(
      {
        ...before,
        action: "resolve",
        attemptId: first,
        operationId: "op-" + first,
        decision: "not_applied",
      },
      "reviewer",
    );
    expect(recorded.runRevision).toBeGreaterThan(before.runRevision);
    expect(recorded.pending.map((item) => item.attemptId)).toEqual([second]);
    await expect(
      daemon.recoverTaskRun(
        {
          ...before,
          action: "resolve",
          attemptId: second,
          operationId: "op-" + second,
          decision: "observed",
        },
        "reviewer",
      ),
    ).rejects.toThrow("changed");
    ledger.finish(second, "completed", Date.now());
    const current = reference(tasks.findById(task.id)!);
    const inspected = await daemon.recoverTaskRun({ ...current, action: "inspect" }, "reviewer");
    expect(inspected.pending).toEqual([]);
    await daemon.recoverTaskRun({ ...current, action: "finish_review" }, "reviewer");
    expect(tasks.findById(task.id)).toMatchObject({
      status: "cancelled",
      outcomeReason: "effects_reviewed",
    });
    expect(events(task, "task_completed")).toHaveLength(0);
    expect(PersonalityManager.recordTaskCompleted).not.toHaveBeenCalled();
  });

  it("repairs a committed event left in the outbox before delivery, once", async () => {
    const task = create(false);
    const outbox = () => new TimelineProjectionOutboxRepository(manager.getDatabase());
    const wake = vi.fn();
    Object.assign(daemon, { timelineProjection: { notifyEnqueued: wake, stop: vi.fn() } });
    await daemon.completeTask(task.id, "42");
    expect(wake).toHaveBeenCalled();
    expect(outbox().count()).toBeGreaterThan(0);
    for (let i = 0; i < 2; i++) {
      await close();
      open();
      await daemon["configureTimelineProjection"]();
      expect(outbox().count()).toBe(0);
      expect(events(task, "task_completed")).toHaveLength(1);
      expect(tasks.findById(task.id)?.terminalStatus).toBe("ok");
    }
  });

  it("retries a session in several repositories in its own checkouts, whatever the project's branches do", async () => {
    const project = path.join(directory, "shop");
    const git = (repo: string, ...args: string[]) =>
      execFileSync("git", ["-C", path.join(project, repo), ...args], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        env: { ...process.env, GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_NOSYSTEM: "1" },
      }).trim();
    for (const repo of ["shop-api", "shop-web"]) {
      fs.mkdirSync(path.join(project, repo), { recursive: true });
      git(repo, "init", "-b", "develop");
      git(repo, "config", "user.name", "QA");
      git(repo, "config", "user.email", "fixture@example.invalid");
      git(repo, "commit", "--allow-empty", "-m", "Initial commit");
    }
    // Default settings: the shared store still holds an earlier test's closed database.
    vi.spyOn(SecureSettingsRepository, "isInitialized").mockReturnValue(false);
    const { fresh } = monitorReplay();
    const { id } = tasks.create({
      title: "Add discounts",
      prompt: "Add discounts",
      workspaceId: new WorkspaceStore(manager.getDatabase()).create("Shop", project, {
        read: true,
        write: true,
        delete: false,
        network: false,
        shell: false,
      }).id,
      status: "queued",
      agentConfig: { reviewPolicy: "off", worktreeMode: "worktree" },
    });
    await daemon.startTaskImmediate(tasks.findById(id)!);
    const started = tasks.findById(id)!;
    expect(started.worktreePath).toBeTruthy();
    expect(started.agentConfig?.worktreeRepositories).toHaveLength(2);
    expect(fresh).toHaveBeenCalledOnce();

    // The starting branch is renamed, and neither repository is on a branch any more.
    git("shop-api", "branch", "-m", "develop", "trunk");
    for (const repo of ["shop-api", "shop-web"]) git(repo, "checkout", "--detach");
    tasks.update(id, { status: "queued" });
    await daemon.startTaskImmediate(tasks.findById(id)!);
    expect(tasks.findById(id)).toMatchObject({
      worktreePath: started.worktreePath,
      worktreeBranch: started.worktreeBranch,
      agentConfig: { worktreeRepositories: started.agentConfig!.worktreeRepositories },
    });
    expect(tasks.findById(id)?.error).toBeFalsy();
    expect(fresh).toHaveBeenCalledTimes(2);
  });

  it("recovers an inline lifecycle projection after an abort without replaying the run", async () => {
    const task = create(false);
    const outbox = () => new TimelineProjectionOutboxRepository(manager.getDatabase());
    const stop = vi
      .spyOn(daemon["transitionOutbox"], "projectCommitted")
      .mockImplementationOnce((eventId) => {
        return outbox().projectCommitted(eventId, () => {
          throw new Error("simulate a crash after claiming the event");
        });
      });
    await daemon.completeTask(task.id, "42");
    expect(stop).toHaveBeenCalledOnce();
    expect(outbox().count()).toBe(1);
    expect(events(task, "task_completed")).toHaveLength(1);
    expect(tasks.findById(task.id)?.terminalStatus).toBe("ok");
    await close();
    open();
    const start = vi.spyOn(daemon, "startTaskImmediate");
    await daemon["configureTimelineProjection"]();
    expect(outbox().count()).toBe(0);
    expect(events(task, "task_completed")).toHaveLength(1);
    expect(start).not.toHaveBeenCalled();
    expect(PersonalityManager.recordTaskCompleted).toHaveBeenCalledOnce();
  });
});
