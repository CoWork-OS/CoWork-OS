import type { Task, TaskEvent } from "../../shared/types";
import { approvalReplyDisplayText } from "../../shared/approval-reply-message";
import { isAutomatedTaskLike } from "../../shared/automated-task-detection";
import { normalizeInitialPromptText } from "../components/MainContent/task-event-presentation";
import { getEffectiveTaskEventType } from "./task-event-compat";

const LIMIT = 200;

/** Its messages came through a chat channel, where anyone in the chat may have written them. */
const fromChannel = (task: Task) =>
  Boolean(task.agentConfig?.originChannel || task.agentConfig?.gatewayContext);

/** What the person wrote before, newest first: this session, then this project, then the rest. */
export function earlierPrompts(input: {
  events: readonly TaskEvent[];
  tasks: readonly Task[];
  task?: Task | null;
  workspaceId?: string;
}): string[] {
  const channel = Boolean(input.task && fromChannel(input.task));
  const said = (channel ? [] : input.events)
    .filter(
      (event) =>
        getEffectiveTaskEventType(event) === "user_message" &&
        event.payload?.hidden !== true &&
        event.payload?.messageSource !== "agent",
    )
    .sort((a, b) => b.timestamp - a.timestamp)
    .map((event) =>
      typeof event.payload?.message === "string"
        ? normalizeInitialPromptText(approvalReplyDisplayText(event.payload.message))
        : "",
    );
  const first = (task: Task) =>
    normalizeInitialPromptText(task.userPrompt || task.rawPrompt || task.prompt || "");
  const own = input.task && !channel && !isAutomatedTaskLike(input.task) ? [first(input.task)] : [];
  const others = input.tasks
    .filter(
      (task) =>
        task.id !== input.task?.id &&
        !task.parentTaskId &&
        !fromChannel(task) &&
        !task.agentConfig?.botConversation &&
        !isAutomatedTaskLike(task),
    )
    .sort((a, b) => b.createdAt - a.createdAt);
  const here = (task: Task) => task.workspaceId === input.workspaceId;
  const prompts = [
    ...said,
    ...own,
    ...others.filter(here).map(first),
    ...others.filter((task) => !here(task)).map(first),
  ];
  return [...new Set(prompts.filter(Boolean))].slice(0, LIMIT);
}

export interface PromptRecall {
  /** What the message box held before; it comes back below the newest prompt. */
  draft: string;
  matches: string[];
  index: number;
}

/** The next older or newer prompt that contains the draft. Null when there is none that way. */
export function stepPrompt(
  recall: PromptRecall | null,
  older: boolean,
  draft: string,
  prompts: () => readonly string[],
): { recall: PromptRecall | null; text: string } | null {
  if (!recall) {
    if (!older) return null;
    const wanted = draft.trim().toLowerCase();
    const matches = prompts().filter(
      (prompt) => prompt !== draft.trim() && prompt.toLowerCase().includes(wanted),
    );
    return matches.length ? { recall: { draft, matches, index: 0 }, text: matches[0] } : null;
  }
  const index = recall.index + (older ? 1 : -1);
  if (index < 0) return { recall: null, text: recall.draft };
  if (index >= recall.matches.length) return null;
  return { recall: { ...recall, index }, text: recall.matches[index] };
}

type Chord = Pick<KeyboardEvent, "key" | "altKey" | "shiftKey" | "metaKey" | "ctrlKey">;

/**
 * Option/Alt+↑ starts from any draft, plain ↑ from an empty message box. While an unchanged
 * prompt is shown and the cursor is at its end, plain ↑ and ↓ go on.
 */
export function promptStep(
  event: Chord,
  state: { recalling: boolean; empty: boolean; atEnd: boolean },
): "older" | "newer" | null {
  if (event.shiftKey || event.metaKey || event.ctrlKey) return null;
  if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return null;
  const older = event.key === "ArrowUp";
  const plain = state.recalling ? state.atEnd : older && state.empty;
  if (!plain && !event.altKey) return null;
  if (!older && !state.recalling) return null;
  return older ? "older" : "newer";
}
