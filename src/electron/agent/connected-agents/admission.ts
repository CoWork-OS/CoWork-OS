/** The check every turn of an added agent passes in the main process before anything starts. */
import {
  canPlanFirst,
  getConnectedAgentRuntime,
  type ConnectedAgentKind,
} from "../../../shared/connected-agents";
import { isPlanning } from "../../../shared/interaction-mode";
import type { Task } from "../../../shared/types";
import { isHeadlessMode } from "../../utils/runtime-mode";
import {
  findUnsupportedMode,
  takeTurnPermit,
  type AdmissionDeps,
  type ClaudeCodeTurn,
} from "../claude-code/admission";
import { connectedAgentErrors } from "./errors";
import { ConnectedAgentsStore } from "./settings";

export function admitConnectedAgentTurn(
  task: Task,
  turn: ClaudeCodeTurn,
  deps: Pick<AdmissionDeps, "headless" | "permits"> & {
    programOf?: (agentId: string) => ConnectedAgentKind | undefined;
  } = {},
): void {
  const { name = "The agent", agentId = "" } = getConnectedAgentRuntime(task.agentConfig) ?? {};
  // The permit is used up first, so a refused turn can't be replayed later without the person.
  const permitted = takeTurnPermit(task, turn, deps.permits);
  if ((deps.headless ?? isHeadlessMode)() || !permitted) {
    throw connectedAgentErrors.notPersonStarted(name);
  }
  const programOf = deps.programOf ?? ((id: string) => ConnectedAgentsStore.get(id)?.program);
  assertConnectedAgentMode(task, name, programOf(agentId));
}

/** Refuses every kind of task whose limits CoWork can't enforce on an outside program. */
export function assertConnectedAgentMode(
  task: Task,
  name: string,
  program: ConnectedAgentKind | undefined,
): void {
  const problem = task.parentTaskId ? "a task of another agent" : findUnsupportedMode(task);
  if (problem) throw connectedAgentErrors.mode(name, problem);
  if (isPlanning(task.agentConfig) && !canPlanFirst(program)) {
    throw connectedAgentErrors.cannotPlan(name);
  }
}
