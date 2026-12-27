/**
 * The check every Claude Code turn passes in the main process before anything starts. The access
 * profile is checked separately, by resolveClaudeCodeAccess, on every turn as well.
 */
import { isClaudeCodeReview } from "../../../shared/second-opinion";
import type { Task } from "../../../shared/types";
import { isHeadlessMode } from "../../utils/runtime-mode";
import { isReadOnlyWorkerRole } from "../runtime/worker-role-registry";
import { claudeCodeErrors } from "./errors";
import { claudeCodeTurnPermits, type ClaudeCodeTurnPermits } from "./provenance";
import { ClaudeCodeSettingsManager } from "./settings";

export type ClaudeCodeTurn =
  | { kind: "initial" }
  | { kind: "resume" }
  | { kind: "follow_up"; message: string; messageId?: string; fromPerson: boolean };

export interface AdmissionDeps {
  isEnabled?: () => boolean;
  headless?: () => boolean;
  permits?: Pick<ClaudeCodeTurnPermits, "takeTask" | "takeMessage" | "takeResume">;
}

export function admitClaudeCodeTurn(
  task: Task,
  turn: ClaudeCodeTurn,
  deps: AdmissionDeps = {},
): void {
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

  if (!(deps.isEnabled ?? ClaudeCodeSettingsManager.isEnabled.bind(ClaudeCodeSettingsManager))()) {
    throw claudeCodeErrors.disabled();
  }
  if ((deps.headless ?? isHeadlessMode)() || !permitted) throw claudeCodeErrors.notPersonStarted();
  assertClaudeCodeMode(task);
}

/** Refuses every kind of task whose limits CoWork can't enforce on Claude Code. */
export function assertClaudeCodeMode(task: Task): void {
  const config = task.agentConfig;
  // It gets reading tools only, and every read is checked, so here read-only can be kept.
  const review = isClaudeCodeReview(task);
  // CoWork's own guess from the wording of a prompt is not a limit the person set.
  const chosenMode = config?.executionModeSource === "strategy" ? undefined : config?.executionMode;
  if (config?.interactionMode?.mode === "chat" || chosenMode === "chat") {
    throw claudeCodeErrors.mode("a chat-only session");
  }
  if (chosenMode === "plan" || (chosenMode === "analyze" && !review)) {
    throw claudeCodeErrors.mode("a planning or analysis session");
  }
  if ((config?.readOnlyExecution && !review) || isReadOnlyWorkerRole(task.workerRole, config)) {
    throw claudeCodeErrors.mode("a read-only task");
  }
  if (config?.autonomousMode) throw claudeCodeErrors.mode("an autonomous task");
  if (config?.botConversation) throw claudeCodeErrors.mode("a bot");
  if (config?.collaborativeMode || config?.multitaskMode) {
    throw claudeCodeErrors.mode("a team or multitask session");
  }
  // Claude Code keeps its own transcript of every conversation, which a temporary session forbids.
  if (config?.temporary) throw claudeCodeErrors.mode("a temporary session");
}
