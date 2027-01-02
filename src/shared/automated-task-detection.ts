import { isPersonalRuntime } from "./connected-agents";
import type { Task } from "./types";

const AUTOMATED_TITLE_PATTERNS: RegExp[] = [
  /^heartbeat:/i,
  /^chief of staff briefing$/i,
  /^routine prep:/i,
  /^follow up:/i,
  /^organize work session:/i,
];

export function hasAutomatedTaskTitle(title: string | undefined): boolean {
  const normalized = String(title || "").trim();
  return AUTOMATED_TITLE_PATTERNS.some((pattern) => pattern.test(normalized));
}

/**
 * A background worker started by a `speculate_fix` trigger (see AgentConfig.speculative). The
 * sidebar files it with automated sessions, but it is deliberately not `isAutomatedTaskLike`:
 * that would redirect the new test files it writes into the managed output folder.
 */
export function isSpeculativeTask(task: Pick<Task, "agentConfig"> | null | undefined): boolean {
  return task?.agentConfig?.speculative === true;
}

export function isAutomatedTaskLike(task: Task | null | undefined): boolean {
  if (!task) return false;
  if (task.source === "managed_agent_panel") return false;
  if (task.source === "manual") return false;
  // The person started it from a suggestion card, like a task they typed.
  if (task.source === "suggested_task") return false;
  if (
    task.source === "cron" ||
    task.source === "improvement" ||
    task.source === "subconscious" ||
    task.source === "symphony"
  ) {
    return true;
  }
  if (hasAutomatedTaskTitle(task.title)) return true;
  if (task.source === "hook") return false;
  if (task.source === "api") {
    return Boolean(
      task.companyId || task.goalId || task.projectId || task.issueId || task.heartbeatRunId,
    );
  }
  return !!task.heartbeatRunId;
}

/**
 * Whether the "Automated Tasks Model" from Settings applies to this task when neither it nor
 * its bot has a model: an automated task, and every sub-agent that one started.
 */
export function usesAutomatedTaskModel(task: Task | null | undefined): boolean {
  return task?.agentConfig?.automatedTaskModel === true || isAutomatedTaskLike(task);
}

/**
 * A finished turn does not end a root conversation (Desktop, gateway, bot or a headless
 * client): a later message opens a new turn. A child agent, an automation run and a one-shot
 * CLI run end with their turn.
 */
export function continuesAfterTurn(task: Task): boolean {
  return (
    !task.parentTaskId &&
    !isAutomatedTaskLike(task) &&
    task.agentConfig?.cli?.owner !== "cowork-run"
  );
}

/**
 * Whether the person reads this conversation in the app. A messaging channel, a sub-agent's main
 * task and a scheduled run get the text alone, so what only the app can draw is lost on them.
 */
export function isFollowedInApp(task: Task | null | undefined): boolean {
  return Boolean(task) && continuesAfterTurn(task!) && !task!.agentConfig?.gatewayContext;
}

/**
 * Whether CoWork may ask this session to continue. Agents the person installed or added only take
 * messages the person sends (their admission checks refuse anything else), and a scheduled task or
 * a sub-agent doesn't continue after its turn. Those sessions are never started for the person.
 */
export function takesUnattendedTurns(task: Task): boolean {
  return (
    continuesAfterTurn(task) &&
    !isPersonalRuntime(task.agentConfig) &&
    !task.agentConfig?.externalRuntime
  );
}
