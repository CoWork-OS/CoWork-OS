/** The check every turn of an added agent passes in the main process before anything starts. */
import { getConnectedAgentRuntime } from "../../../shared/connected-agents";
import type { Task } from "../../../shared/types";
import { isHeadlessMode } from "../../utils/runtime-mode";
import {
  findUnsupportedMode,
  takeTurnPermit,
  type AdmissionDeps,
  type ClaudeCodeTurn,
} from "../claude-code/admission";
import { connectedAgentErrors } from "./errors";

export function admitConnectedAgentTurn(
  task: Task,
  turn: ClaudeCodeTurn,
  deps: Pick<AdmissionDeps, "headless" | "permits"> = {},
): void {
  const name = getConnectedAgentRuntime(task.agentConfig)?.name || "The agent";
  // The permit is used up first, so a refused turn can't be replayed later without the person.
  const permitted = takeTurnPermit(task, turn, deps.permits);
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
