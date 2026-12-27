/** The check every turn of an added agent passes in the main process before anything starts. */
import { getConnectedAgentRuntime } from "../../../shared/connected-agents";
import type { Task } from "../../../shared/types";
import { isHeadlessMode } from "../../utils/runtime-mode";
import { findUnsupportedMode, type ClaudeCodeTurn } from "../claude-code/admission";
import { claudeCodeTurnPermits, type ClaudeCodeTurnPermits } from "../claude-code/provenance";
import { connectedAgentErrors } from "./errors";

export function admitConnectedAgentTurn(
  task: Task,
  turn: ClaudeCodeTurn,
  deps: {
    headless?: () => boolean;
    permits?: Pick<ClaudeCodeTurnPermits, "takeTask" | "takeMessage" | "takeResume">;
  } = {},
): void {
  const name = getConnectedAgentRuntime(task.agentConfig)?.name || "The agent";
  // The permit is used up first, so a refused turn can't be replayed later without the person.
  const permits = deps.permits ?? claudeCodeTurnPermits;
  const permitted =
    turn.kind === "initial"
      ? permits.takeTask({
          id: task.id,
          parentTaskId: task.parentTaskId,
          prompt: task.rawPrompt || task.userPrompt || task.prompt,
        })
      : turn.kind === "resume"
        ? permits.takeResume(task.id)
        : turn.fromPerson && permits.takeMessage(task.id, turn.message, turn.messageId);
  if ((deps.headless ?? isHeadlessMode)() || !permitted) {
    throw connectedAgentErrors.notPersonStarted(name);
  }
  assertConnectedAgentMode(task, name);
}

/** Refuses every kind of task whose limits CoWork can't enforce on an outside program. */
export function assertConnectedAgentMode(task: Task, name: string): void {
  const problem = task.parentTaskId ? "a task of another agent" : findUnsupportedMode(task);
  if (problem) throw connectedAgentErrors.mode(name, problem);
}
