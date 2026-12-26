import { describe, expect, it } from "vitest";
import type { Task, TaskEvent } from "../../../shared/types";
import {
  deriveAgentReasoningPanelState,
  shouldShowLiveProgress,
} from "../../components/MainContent/task-feed-logic";
import { deriveCommandOutputSessions } from "../task-event-derived";
import { filterVerboseTimelineNoise } from "../task-event-visibility";
import { deriveActivityGroups } from "../task-status-projection";

let seq = 0;
const event = (type: string, payload: Record<string, unknown>): TaskEvent =>
  ({
    id: `e${(seq += 1)}`,
    taskId: "t",
    timestamp: seq,
    type,
    payload,
    schemaVersion: 2,
    seq,
  }) as TaskEvent;

describe("commands that run side by side", () => {
  const output = (commandId: string, type: string, more = {}) =>
    event("command_output", {
      command: `cmd ${commandId}`,
      commandId,
      type,
      acceptsInput: false,
      ...more,
    });

  it("keep their own output and state", () => {
    const sessions = deriveCommandOutputSessions([
      output("a", "start", { output: "$ cmd a\n" }),
      output("b", "start", { output: "$ cmd b\n" }),
      output("b", "stdout", { output: "from b" }),
      output("b", "end", { exitCode: 0 }),
      output("a", "stdout", { output: "from a" }),
    ]);
    expect(sessions).toMatchObject([
      { commandId: "a", output: "$ cmd a\nfrom a", isRunning: true, acceptsInput: false },
      { commandId: "b", output: "$ cmd b\nfrom b", isRunning: false, exitCode: 0 },
    ]);
  });
});

describe("what the status shows while the model has the turn", () => {
  const label = (events: TaskEvent[]) =>
    deriveActivityGroups({
      timelineItems: [{ kind: "action_block", blockId: "b", events, timestamp: 1 } as never],
      fallbackEvents: events,
      planSteps: [],
      task: { id: "t", status: "executing" } as Task,
    })[0].latestActivityLabel;
  const call = (id: string) => event("tool_call", { tool: "run_command", toolUseId: id });
  const result = (id: string) =>
    event("tool_result", { tool: "run_command", toolUseId: id, success: true });

  it("does not name a finished step as the current one", () => {
    const running = label([call("1")]);
    expect(running).not.toBe("Thinking");
    expect(label([call("1"), result("1")])).toBe("Thinking");
    expect(label([call("1"), call("2"), result("2")])).toBe(running);
  });
});

describe("the steps of an external runtime with Verbose on", () => {
  it("shows those that have no batch and no row of their own", () => {
    const wrapped = (type: string, payload: object) => ({
      ...event("timeline_step_updated", { legacyType: type, ...payload }),
      legacyType: type,
    });
    const list = [
      wrapped("tool_call", { tool: "read_file", toolUseId: "1", ownRow: true }),
      wrapped("tool_result", { tool: "read_file", toolUseId: "1", ownRow: true }),
      wrapped("tool_call", { tool: "run_command", toolUseId: "2" }),
    ] as TaskEvent[];
    expect(filterVerboseTimelineNoise(list)).toEqual(list.slice(0, 2));
  });
});

describe("the live line", () => {
  const show = (more: object) =>
    shouldShowLiveProgress({
      isTaskWorking: true,
      isReplayMode: false,
      isChatTask: false,
      verboseSteps: true,
      transcriptMode: "inspect",
      followsLatest: true,
      ...more,
    });

  it("is over once the tool runs, even within the same millisecond", () => {
    const line = event("llm_streaming", { text: "Preparing the next action", streaming: true });
    const call = event("tool_call", { tool: "run_command" });
    const state = (events: TaskEvent[]) =>
      deriveAgentReasoningPanelState({ events, taskId: "t", isTaskWorking: true }).isStreaming;
    expect(state([call, line])).toBe(true);
    expect(state([line, call])).toBe(false);
    expect(state([{ ...call, timestamp: line.timestamp }, line])).toBe(false);
  });

  it("shows with Verbose on and off, but not away from the live work", () => {
    expect(show({})).toBe(true);
    expect(show({ verboseSteps: false, transcriptMode: "live" })).toBe(true);
    expect(show({ verboseSteps: false })).toBe(false);
    expect(show({ followsLatest: false })).toBe(false);
    expect(show({ isReplayMode: true })).toBe(false);
    expect(show({ isChatTask: true })).toBe(false);
    expect(show({ isTaskWorking: false })).toBe(false);
  });
});
