import type { Task } from "../../shared/types";
import { isAutomatedTaskLike } from "../../shared/automated-task-detection";
import {
  allowsHardBlockerHumanInput,
  resolveHumanInputPolicy,
} from "../../shared/human-input-policy";

/**
 * Approval prompts are an opt-in compatibility path. CoWork's normal local
 * runtime follows the same no-prompt posture as the full-auto harnesses; set
 * COWORK_APPROVAL_PROMPTS=on when an operator explicitly wants the legacy
 * approval queue back (tests also opt into it through NODE_ENV=test).
 */
export function approvalPromptsDisabled(): boolean {
  const configured = String(process.env.COWORK_APPROVAL_PROMPTS || "")
    .trim()
    .toLowerCase();
  if (configured === "on" || configured === "enabled" || configured === "true") {
    return false;
  }
  if (configured === "off" || configured === "disabled" || configured === "false") {
    return true;
  }
  if (process.env.NODE_ENV === "test" || process.env.VITEST) return false;
  return true;
}

/**
 * With the legacy queue off, a policy `ask` is delivered as an inline
 * "Deny / Allow once" card in the task timeline
 * (`AgentDaemon.requestAssistantApproval`). The card is only a consent surface
 * when a person can see and answer it, so every context without one keeps the
 * fail-closed denial: headless runs, `cowork run` CLI tasks (the CLI never
 * answers input requests), sub-agents, channel conversations (they use typed
 * channel decision cards instead), scheduled/automated work, and tasks
 * configured for no human input. A local desktop bot conversation is a direct
 * chat with the user, so like other bot apps it pauses and asks in the chat;
 * the pending decision also appears in that bot's Needs you view.
 */
export function canAnswerInlineApproval(
  task: Task | null | undefined,
  runtime: { headless: boolean },
): boolean {
  if (!task || runtime.headless) return false;
  const agentConfig = task.agentConfig;
  if (agentConfig?.cli?.owner === "cowork-run") return false;
  // Only orchestrator-owned team lanes have a desktop consent surface in the
  // parent chat. Disposable helpers and automated children remain fail closed.
  if (task.parentTaskId && agentConfig?.teamWorkItemLane !== true) return false;
  if (agentConfig?.gatewayContext) return false;
  if (isAutomatedTaskLike(task)) return false;
  return allowsHardBlockerHumanInput(resolveHumanInputPolicy({ agentConfig }));
}

/**
 * Who may be asked to pay for a GPU machine: the session the person started, in the app. Never a
 * sub-agent or a team lane, and no work that a hook or an outside program started.
 *
 * Security: an Autonomous session asks nothing else, but renting spends the person's money, so it
 * shows this one card. That needs proof that the person wrote the prompt: `source` also says
 * "manual" for work that came by mail. The exception only adds a question. It answers none, and
 * every other approval of an Autonomous session stays refused.
 */
export function canAnswerRentalQuestion(
  task: Task | null | undefined,
  runtime: { headless: boolean },
): boolean {
  if (!task || task.parentTaskId || task.source === "hook" || task.source === "api") return false;
  if (canAnswerInlineApproval(task, runtime)) return true;
  const agentConfig = task.agentConfig;
  if (agentConfig?.autonomousMode !== true) return false;
  if (task.promptProvenance !== "user_typed" && task.promptProvenance !== "user_spoken")
    return false;
  return canAnswerInlineApproval(
    { ...task, agentConfig: { ...agentConfig, humanInputPolicy: "hard_blockers" } },
    runtime,
  );
}
