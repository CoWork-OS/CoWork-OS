/** Where the executor offers skill drafts: after a task, and after a follow-up that corrected it. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Task, TaskEvent } from "../../../shared/types";
import type { SkillDraftOpportunity } from "../skills/SkillDraftService";

const { offer } = vi.hoisted(() => ({ offer: vi.fn() }));
vi.mock("electron", () => ({ app: { getPath: vi.fn().mockReturnValue("/tmp") } }));
vi.mock("../skills/SkillDraftService", () => ({
  SkillDraftService: class {
    offer = offer;
  },
}));

import { TaskExecutor } from "../executor";
import { TypedMessageLog, workFromEvents } from "../executor-skill-drafts";
import { USER_TYPED_FOLLOW_UP } from "../follow-up-provenance";
import { PlaybookService } from "../../memory/PlaybookService";

const CORRECTION = "No, use day.month.year dates";

/** Stored events as the executor logs them, one millisecond apart from `at`. */
function eventLog(at = 1_000) {
  const events: TaskEvent[] = [];
  const log = (type: string, payload: object) =>
    events.push({
      id: `e${events.length}`,
      taskId: "t",
      timestamp: at + events.length,
      type: "timeline_step_updated",
      legacyType: type,
      payload: { taskRunId: "r1", ...payload },
      schemaVersion: 2,
    } as TaskEvent);
  const lane = (id: string) => ({ step: { id: `tool_lane:step:${id}`, description: "Running" } });
  return {
    events,
    log,
    step: (id: string, description: string) => log("step_started", { step: { id, description } }),
    call: (id: string, tool: string, input: object, change: object = {}) => {
      const known = { tool, toolUseId: id, toolBatchPhase: "step", ...change };
      log("step_started", { ...lane(id), ...known });
      log("tool_call", { ...known, input });
      // The tool's own entry about the same call.
      log("tool_call", { tool, input, taskRunId: undefined });
    },
    failed: (id: string, toolFailureReason?: string) =>
      log("step_failed", { ...lane(id), toolFailureReason }),
  };
}

/** A task of two plan steps. The conversation holds the second one only. */
function twoSteps() {
  const work = eventLog();
  work.step("1", "Read");
  work.call("a", "read_file", { path: "a" });
  work.step("2", "Write");
  work.call("b", "write_file", { path: "b.md" });
  return work;
}
const TWO_STEPS = [
  { step: "Read", calls: [{ tool: "read_file", input: { path: "a" } }] },
  { step: "Write", calls: [{ tool: "write_file", input: { path: "b.md" } }] },
];

function createExecutor(): Any {
  const executor = Object.create(TaskExecutor.prototype) as Any;
  executor.task = {
    id: "t",
    title: "Report",
    prompt: "Write it",
    status: "completed",
    runId: "r1",
  };
  executor.userAuthoredTaskText = "Write it";
  executor.typedMessages = new TypedMessageLog();
  executor.appliedSkills = [];
  executor.conversationHistory = [
    {
      role: "assistant",
      content: [{ type: "tool_use", id: "b", name: "write_file", input: { path: "b.md" } }],
    },
  ];
  executor.modelId = "model-1";
  executor.daemon = {
    getTask: () => executor.task,
    getTaskEvents: vi.fn(() => []),
    getWorkEvents: vi.fn(() => twoSteps().events),
    updateTask: vi.fn(),
    completeTask: vi.fn(async () => ({
      id: "t",
      runId: "r1",
      status: "completed",
      terminalStatus: "ok",
    })),
  };
  executor.hasTaskToolAllowlistConfigured = () => false;
  executor.getToolPolicyContext = () => ({ executionMode: "execute", taskDomain: "auto" });
  executor.emitEvent = vi.fn();
  executor.refreshProviderIfSettingsChanged = vi.fn();
  executor.ensureProviderFailoverSelectionsContext = vi.fn();
  executor.getPendingSkillParameterCollection = () => null;
  // A handled /goal command ends the turn right after the message is recorded.
  executor.handleGoalSlashFollowUp = () => ({ handled: true });
  executor.toolUsageCounts = new Map();
  executor.turnSuccessfulToolUsageCounts = new Map();
  executor.currentArtifactReviews = () => ({});
  executor.applyRuntimeTaskProjectionToTask = () => ({});
  executor.prepareFollowUpAnswer = () => ({ text: "Done", sources: [] });
  executor.getCompletionProjectionFields = () => ({});
  return executor;
}

const say = (executor: Any, message: string, context: object = USER_TYPED_FOLLOW_UP) =>
  (TaskExecutor as Any).prototype.sendMessageUnified.call(executor, message, undefined, undefined, {
    messageContext: { messageSource: "user", ...context },
  });

async function followUp(executor: Any, message: string, context?: object) {
  await say(executor, message, context);
  await executor.finalizeFollowUpCompletion(message);
  await new Promise((resolve) => setImmediate(resolve));
}

const offeredWith = () => offer.mock.calls[0][0] as SkillDraftOpportunity;

beforeEach(() => {
  offer.mockReset().mockResolvedValue({ offered: false, reason: "test" });
});

describe("a finished follow-up", () => {
  it("offers a draft when the person corrected the agent in it", async () => {
    const executor = createExecutor();
    await followUp(executor, CORRECTION);
    expect(offer).toHaveBeenCalledTimes(1);
    expect(offeredWith()).toMatchObject({
      taskId: "t",
      correction: CORRECTION,
      messages: ["Write it"],
      usedSkill: false,
      externalRuntime: false,
    });
    // Read when the draft is written, not at the end of every turn.
    expect(executor.daemon.getWorkEvents).not.toHaveBeenCalled();
    expect(offeredWith().readWork()).toMatchObject(TWO_STEPS);
    expect(offeredWith().stillCurrent()).toBe(true);
    executor.task.runId = "r2";
    expect(offeredWith().stillCurrent()).toBe(false);
  });

  it("offers nothing after an ordinary follow-up, also when an earlier one was a correction", async () => {
    const executor = createExecutor();
    await followUp(executor, "Now send it to the team");
    expect(offer).not.toHaveBeenCalled();
    await followUp(executor, CORRECTION);
    await followUp(executor, "Thanks, add a title");
    expect(offer).toHaveBeenCalledTimes(1);
  });

  it("offers a draft for a wish about the answer, also as the first message after a restart", async () => {
    const wish = "In my reports the totals always come first";
    await followUp(createExecutor(), wish);
    expect(offer).toHaveBeenCalledTimes(1);
    expect(offeredWith().correction).toBe(wish);
  });

  it("does not take words the person did not type as a correction", async () => {
    await followUp(createExecutor(), CORRECTION, {});
    expect(offer).not.toHaveBeenCalled();
  });

  it("offers nothing when the turn did not end well", async () => {
    const executor = createExecutor();
    executor.daemon.completeTask.mockResolvedValue({
      id: "t",
      runId: "r1",
      status: "completed",
      terminalStatus: "partial_success",
    });
    await followUp(executor, CORRECTION);
    expect(offer).not.toHaveBeenCalled();
  });

  it("says when the task used a skill, also before the app was restarted", async () => {
    const executor = createExecutor();
    executor.daemon.getTaskEvents.mockReturnValue([{ type: "skill_applied" }]);
    await followUp(executor, CORRECTION);
    expect(offeredWith().usedSkill).toBe(true);
  });

  it("stays finished when writing the draft fails", async () => {
    offer.mockRejectedValue(new Error("no model"));
    const executor = createExecutor();
    await followUp(executor, CORRECTION);
    expect(executor.task.status).toBe("completed");
    expect(executor.emitEvent).not.toHaveBeenCalledWith("error", expect.anything());
  });
});

describe("the turn a draft is written from", () => {
  /** Lets the next follow-up start while `slow` is still at work, then lets that finish. */
  async function nextTurnDuring(executor: Any, slow: ReturnType<typeof vi.fn>) {
    let finish: (value: unknown) => void = () => undefined;
    slow.mockImplementation(() => new Promise((resolve) => (finish = resolve)));
    return async (value: unknown) => {
      await vi.waitFor(() => expect(slow).toHaveBeenCalled());
      executor.task.runId = "r2";
      executor.typedMessages.startTurn("No, make it by region", { continues: false });
      const { events, step, call } = eventLog(Date.now() + 1_000);
      step("3", "Sort");
      call("c", "edit_file", { path: "c" });
      executor.daemon.getWorkEvents = () => [...twoSteps().events, ...events];
      finish(value);
      await new Promise((resolve) => setImmediate(resolve));
    };
  }

  const expectOwnTurn = (executor: Any) => {
    expect(offeredWith().correction).toBe(CORRECTION);
    expect(offeredWith().readWork()).toMatchObject(TWO_STEPS);
    expect(offeredWith().stillCurrent()).toBe(false);
    // The next turn still has its own correction.
    expect(executor.typedMessages.takeTurn().correction).toBe("No, make it by region");
  };

  it("is taken before the outcome of a first completion is saved", async () => {
    const executor = createExecutor();
    executor.workspace = { id: "ws", path: "/nonexistent/skill-drafts" };
    executor.toolResultMemory = [];
    executor.getExecutionTaskPrompt = () => "Write it";
    executor.buildResultSummary = () => "";
    executor.typedMessages.startTurn(CORRECTION, { continues: false });
    const capture = vi.spyOn(PlaybookService, "captureOutcome");
    const release = await nextTurnDuring(executor, capture as unknown as ReturnType<typeof vi.fn>);
    const work = executor.capturePlaybookOutcome(
      "success",
      undefined,
      executor.takeSkillDraftTurn(),
    );
    await release({ status: "skipped", reason: "test" });
    await work;
    expectOwnTurn(executor);
    capture.mockRestore();
  });

  it("is gone when nothing may be learned from it", async () => {
    const executor = createExecutor();
    executor.task.agentConfig = { retainMemory: false };
    executor.typedMessages.startTurn(CORRECTION, { continues: false });
    await executor.capturePlaybookOutcome("success", undefined, executor.takeSkillDraftTurn());
    expect(offer).not.toHaveBeenCalled();
    expect(executor.typedMessages.takeTurn().correction).toBeUndefined();
  });

  it("is taken before a follow-up's completion is stored", async () => {
    const executor = createExecutor();
    await say(executor, CORRECTION);
    const completed = { id: "t", runId: "r1", status: "completed", terminalStatus: "ok" };
    let correctionLeft: string | undefined = "not asked";
    executor.daemon.completeTask.mockImplementation(async () => {
      correctionLeft = executor.typedMessages.takeTurn().correction;
      return completed;
    });
    await executor.finalizeFollowUpCompletion(CORRECTION);
    expect(correctionLeft).toBeUndefined();
    expect(offeredWith().correction).toBe(CORRECTION);
  });
});

describe("the model call for a draft", () => {
  const ask = (executor: Any) => executor.askForSkillDraft({ system: "s", prompt: "p" });

  it("is one tracked request to the task's model", async () => {
    const executor = createExecutor();
    executor.createMessageWithTimeout = vi.fn(async () => ({
      content: [{ type: "text", text: "{}" }],
      usage: { inputTokens: 5, outputTokens: 6 },
    }));
    executor.updateTracking = vi.fn();
    expect(await ask(executor)).toBe("{}");
    expect(executor.createMessageWithTimeout).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ model: "model-1", system: "s" }),
      expect.any(Number),
      "Skill draft",
      undefined,
      { suppressStreaming: true },
    );
    expect(executor.updateTracking.mock.calls[0].slice(0, 2)).toEqual([5, 6]);
  });

  it("leaves the finished task as it was when the provider refuses", async () => {
    const executor = createExecutor();
    executor.createMessageWithTimeout = vi.fn(async () => {
      executor.task.providerStop = "refusal" satisfies Task["providerStop"];
      throw new Error("refused");
    });
    await expect(ask(executor)).rejects.toThrow("refused");
    expect(executor.task.providerStop).toBeUndefined();
  });
});

describe("TypedMessageLog", () => {
  it("counts a correction typed while the turn runs, and gives it once", () => {
    const log = new TypedMessageLog();
    log.startTurn("Make a table", { continues: false });
    log.add(CORRECTION);
    log.add("");
    expect(log.takeTurn()).toEqual({
      correction: CORRECTION,
      correctedAt: expect.any(Number),
      messages: ["Make a table"],
    });
    expect(log.takeTurn()).toEqual({ messages: ["Make a table", CORRECTION] });
  });

  it("keeps the correction while a paused turn goes on, and drops it in the next one", () => {
    const log = new TypedMessageLog();
    log.startTurn(CORRECTION, { continues: false });
    log.startTurn("The blue one", { continues: true });
    expect(log.takeTurn().correction).toBe(CORRECTION);
    log.startTurn(CORRECTION, { continues: false });
    log.startTurn("Now the chart", { continues: false });
    expect(log.takeTurn().correction).toBeUndefined();
  });
});

describe("a wish about the result", () => {
  const WISH = "No, please put the totals first";

  it("counts in a new turn and while that turn runs", () => {
    const log = new TypedMessageLog();
    log.startTurn(WISH, { continues: false });
    expect(log.takeTurn().correction).toBe(WISH);
    log.startTurn("Now the chart", { continues: false });
    log.add(WISH);
    expect(log.takeTurn().correction).toBe(WISH);
  });

  it("does not count while the agent works on its first answer, unlike a clear correction", () => {
    const log = new TypedMessageLog();
    log.add(WISH);
    expect(log.takeTurn()).toEqual({ messages: [WISH] });
    log.add("That's not right, use column F");
    expect(log.takeTurn().correction).toBe("That's not right, use column F");
  });

  it("does not count in the reply to a question of the agent", () => {
    const log = new TypedMessageLog();
    log.startTurn("Now the chart", { continues: false });
    log.startTurn("No, the blue one", { continues: true });
    expect(log.takeTurn().correction).toBeUndefined();
    const clock = vi.spyOn(Date, "now").mockReturnValue(5_000);
    log.startTurn(WISH, { continues: false });
    // The same message again, after a turn limit.
    clock.mockReturnValue(9_000);
    log.startTurn(WISH, { continues: true });
    clock.mockRestore();
    expect(log.takeTurn()).toEqual({
      correction: WISH,
      correctedAt: 5_000,
      messages: ["Now the chart", "No, the blue one"],
    });
  });

  it("does not replace the correction the turn already has", () => {
    const log = new TypedMessageLog();
    log.startTurn(CORRECTION, { continues: false });
    log.add("The title should be blue");
    expect(log.takeTurn().correction).toBe(CORRECTION);
    log.startTurn(WISH, { continues: false });
    log.add(CORRECTION);
    expect(log.takeTurn().correction).toBe(CORRECTION);
  });
});

describe("the work of a session, from its events", () => {
  const all = { endedAt: Number.MAX_SAFE_INTEGER };

  it("has each call once, under its plan step, and nothing a tool answered", () => {
    const { events, log } = twoSteps();
    log("tool_result", { tool: "read_file", toolUseId: "a", result: "the whole file" });
    const work = workFromEvents(events, all);
    expect(work).toEqual(
      TWO_STEPS.map((part) => ({ ...part, afterCorrection: false, leftOut: 0 })),
    );
  });

  it("marks what failed, with one line of the error", () => {
    const { events, log, call, failed } = twoSteps();
    failed("b");
    call("c", "run_command", { command: "npm test" });
    log("tool_error", { tool: "run_command", toolUseId: "c", error: "exit code 1\nstack" });
    log("tool_error", { tool: "delete_file", toolUseId: "d", error: "Not allowed" });
    const [read, write] = workFromEvents(events, all);
    expect(read.calls[0]).not.toHaveProperty("failed");
    expect(write.calls).toEqual([
      { tool: "write_file", input: { path: "b.md" }, failed: true },
      {
        tool: "run_command",
        input: { command: "npm test" },
        failed: true,
        error: "exit code 1",
      },
      { tool: "delete_file", input: undefined, failed: true, error: "Not allowed" },
    ]);
  });

  it("says why a tool that returned a failure failed", () => {
    const { events, failed } = twoSteps();
    failed("b", "DOCS_TARGET is not set\nstack");
    expect(workFromEvents(events, all)[1].calls[0]).toMatchObject({
      failed: true,
      error: "DOCS_TARGET is not set",
    });
  });

  it("gets that reason from the event the executor logs", () => {
    const finishStep = vi.fn();
    const executor = createExecutor();
    executor.timelineEmitter = { finishStep };
    executor.emitEvent = vi.fn();
    const finish = (result: object) =>
      executor.emitNormalizedToolExecutionResult({
        toolName: "run_command",
        toolUseId: "c",
        result,
        rawResult: JSON.stringify(result),
        correlation: { toolUseId: "c", toolCallIndex: 1, toolBatchPhase: "step", groupId: "g" },
      });
    finish({ success: false, error: "DOCS_TARGET is not set\nstack", exitCode: 1 });
    expect(finishStep.mock.calls[0][1]).toMatchObject({
      legacyType: "step_failed",
      extraPayload: { toolFailureReason: "DOCS_TARGET is not set" },
    });
    finish({ success: true, exitCode: 0 });
    expect(finishStep.mock.calls[1][1]).not.toHaveProperty("extraPayload");
  });

  it("splits at the correction and stops at the end of the turn", () => {
    const { events, call, step } = twoSteps();
    const correctedAt = 1_000 + events.length;
    call("c", "edit_file", { path: "b.md" });
    const endedAt = 1_000 + events.length - 1;
    step("9", "Later");
    call("z", "edit_file", { path: "later" });
    const work = workFromEvents(events, { endedAt, correctedAt });
    expect(work.map(({ step, afterCorrection }) => [step, afterCorrection])).toEqual([
      ["Read", false],
      ["Write", false],
      ["Write", true],
    ]);
  });

  it("puts the calls for a later message under no plan step", () => {
    const { events, call } = twoSteps();
    const followUp = { toolBatchPhase: "follow_up" };
    call("c", "read_file", { path: "c" }, followUp);
    call("d", "read_file", { path: "d" }, { ...followUp, taskRunId: "r2" });
    call("e", "read_file", { path: "e" }, { ...followUp, taskRunId: "r2" });
    const later = workFromEvents(events, all).slice(2);
    expect(later.map(({ step, calls }) => [step, calls.length])).toEqual([
      [undefined, 1],
      [undefined, 2],
    ]);
  });

  it("keeps both ends of a step with thousands of calls", () => {
    const { events, call } = twoSteps();
    for (let n = 0; n < 3_000; n += 1) call(`n${n}`, "read_file", { path: `${n}` });
    const [read, write] = workFromEvents(events, all);
    expect(read.calls).toHaveLength(1);
    expect(write.calls).toHaveLength(60);
    expect(write.leftOut).toBe(3_001 - 60);
    expect(write.calls[0].tool).toBe("write_file");
    expect(write.calls.at(-1)?.input).toEqual({ path: "2999" });
  });
});
