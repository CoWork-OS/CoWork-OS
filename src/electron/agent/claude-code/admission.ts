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

type TurnPermits = Pick<
  ClaudeCodeTurnPermits,
  "takeTask" | "takeMessage" | "takeResume" | "takeProjectTask" | "takeProjectMessage"
>;

export interface AdmissionDeps {
  isEnabled?: () => boolean;
  headless?: () => boolean;
  permits?: TurnPermits;
}

/**
 * Uses up the permit of this turn and says whether there was one: the person's own, or that of a
 * Studio project where they let the crew's messages start agents. Shared with added agents.
 */
export function takeTurnPermit(
  task: Task,
  turn: ClaudeCodeTurn,
  permits: TurnPermits = claudeCodeTurnPermits,
): boolean {
  switch (turn.kind) {
    case "initial":
      return (
        permits.takeTask({
          id: task.id,
          parentTaskId: task.parentTaskId,
          prompt: task.rawPrompt || task.userPrompt || task.prompt,
        }) || permits.takeProjectTask(task.id)
      );
    case "resume":
      return permits.takeResume(task.id);
    case "follow_up":
      return turn.fromPerson
        ? permits.takeMessage(task.id, turn.message, turn.messageId)
        : turn.messageId !== undefined && permits.takeProjectMessage(task.id, turn.messageId);
  }
}

export function admitClaudeCodeTurn(
  task: Task,
  turn: ClaudeCodeTurn,
  deps: AdmissionDeps = {},
): void {
  // The permit is used up first, so a refused turn can't be replayed later without the person.
  const permitted = takeTurnPermit(task, turn, deps.permits);

  if (!(deps.isEnabled ?? ClaudeCodeSettingsManager.isEnabled.bind(ClaudeCodeSettingsManager))()) {
    throw claudeCodeErrors.disabled();
  }
  if ((deps.headless ?? isHeadlessMode)() || !permitted) throw claudeCodeErrors.notPersonStarted();
  assertClaudeCodeMode(task);
}

/** Refuses every kind of task whose limits CoWork can't enforce on Claude Code. */
export function assertClaudeCodeMode(task: Task): void {
  // It gets reading tools only, and every read is checked, so here read-only can be kept.
  const problem = findUnsupportedMode(task, isClaudeCodeReview(task));
  if (problem) throw claudeCodeErrors.mode(problem);
}

/** The kind of task that a program outside CoWork's own tools can't be held to; null for none. */
export function findUnsupportedMode(task: Task, review = false): string | null {
  const config = task.agentConfig;
  // CoWork's own guess from the wording of a prompt is not a limit the person set.
  const chosenMode = config?.executionModeSource === "strategy" ? undefined : config?.executionMode;
  if (config?.interactionMode?.mode === "chat" || chosenMode === "chat") {
    return "a chat-only session";
  }
  // Planning is allowed: it starts with what reads only (docs/interaction-modes.md).
  if (chosenMode === "analyze" && !review) return "an analysis session";
  if ((config?.readOnlyExecution && !review) || isReadOnlyWorkerRole(task.workerRole, config)) {
    return "a read-only task";
  }
  if (config?.autonomousMode) return "an autonomous task";
  if (config?.botConversation) return "a bot";
  if (config?.collaborativeMode || config?.multitaskMode) return "a team or multitask session";
  // The program keeps its own transcript of every conversation, which a temporary session forbids.
  if (config?.temporary) return "a temporary session";
  return null;
}
