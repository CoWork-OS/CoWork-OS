/** The check every turn of an added agent passes in the main process before anything starts. */
import {
  canPlanFirst,
  getConnectedAgentRuntime,
  type ConnectedAgentKind,
} from "../../../shared/connected-agents";
import { isPlanning } from "../../../shared/interaction-mode";
import type { Task } from "../../../shared/types";
import { isHeadlessMode } from "../../utils/runtime-mode";
import { findUnsupportedMode, type ClaudeCodeTurn } from "../claude-code/admission";
import { claudeCodeTurnPermits, type ClaudeCodeTurnPermits } from "../claude-code/provenance";
import { connectedAgentErrors } from "./errors";
import { ConnectedAgentsStore } from "./settings";

export function admitConnectedAgentTurn(
  task: Task,
  turn: ClaudeCodeTurn,
  deps: {
    headless?: () => boolean;
    permits?: Pick<ClaudeCodeTurnPermits, "takeTask" | "takeMessage" | "takeResume">;
    programOf?: (agentId: string) => ConnectedAgentKind | undefined;
  } = {},
): void {
  const { name = "The agent", agentId = "" } = getConnectedAgentRuntime(task.agentConfig) ?? {};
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
