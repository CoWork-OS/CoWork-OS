/**
 * Which sessions the voice task shortcut may send words to, and what a new one is called.
 */
import type { Task } from "../../shared/types";
import { isCompletionAlertCandidate } from "../notifications/completion-alerts";
import { MAX_VOICE_TASK_TARGETS, type VoiceTaskTarget } from "./voice-task-controller";

/** Statuses of a session that is working now. */
export const VOICE_TASK_WORKING_STATUSES = ["planning", "executing"] as const;

const TITLE_LENGTH = 60;

/**
 * Sessions you started in CoWork (typed or by voice) that are working now, most recently
 * active first. Sub-agents, bots, automations, channel sessions, Mission Board workers and
 * sessions set never to ask a person are left out: words meant for you shouldn't steer them.
 */
export function voiceTaskTargets(tasks: readonly Task[]): VoiceTaskTarget[] {
  return tasks
    .filter(
      (task) =>
        (VOICE_TASK_WORKING_STATUSES as readonly string[]).includes(task.status) &&
        isVoiceTaskSteerable(task),
    )
    .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
    .slice(0, MAX_VOICE_TASK_TARGETS)
    .map((task) => ({ taskId: task.id, title: task.title?.trim() || "Untitled session" }));
}

/** Whether spoken words may go to this session, whatever its status. */
export function isVoiceTaskSteerable(task: Task): boolean {
  return (
    isCompletionAlertCandidate(task) &&
    !task.assignedAgentRoleId &&
    !task.agentConfig?.missionBoardWorkflow &&
    task.agentConfig?.humanInputPolicy !== "none" &&
    task.agentConfig?.cli?.owner !== "cowork-run"
  );
}

/** A short title from the spoken words: the first words, cut at a word boundary. */
export function voiceTaskTitle(text: string): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= TITLE_LENGTH) return clean;
  const cut = clean.slice(0, TITLE_LENGTH);
  const space = cut.lastIndexOf(" ");
  return `${(space > TITLE_LENGTH / 2 ? cut.slice(0, space) : cut).replace(/[\s,.;:]+$/, "")}…`;
}
