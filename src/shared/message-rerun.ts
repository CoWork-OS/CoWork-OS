import type { TurnChangeSet } from "./turn-changes";
import type { Task } from "./types";
import { isWorkspaceProjectRunRecord } from "./workspace-project";

/**
 * Edit and run again: a sent message is changed and runs in a new session that has the
 * conversation up to it. The first session is kept, and the message shows both as versions.
 */
export const MESSAGE_RERUN_CHANNELS = {
  PREVIEW: "messageRerun:preview",
  RUN: "messageRerun:run",
  VERSIONS: "messageRerun:versions",
} as const;

export interface MessageRerunTarget {
  taskId: string;
  /** The id of the user message's event, or FIRST_TURN_KEY for the prompt that began the session. */
  messageId: string;
}

export interface MessageRerunPreview {
  /** The session is still at work, so running again stops it first. */
  working: boolean;
  /** Files changed since the message, in a session that works in the project folder itself. */
  changes?: TurnChangeSet;
  /** The session has a branch of its own: the new one starts at the commit before the message. */
  branch?: { uncommittedFiles: number };
  /** Pictures sent with the message that are no longer on disk. */
  missingPictures: string[];
}

export interface MessageRerunRequest extends MessageRerunTarget {
  /** The message as the person sees it, to find it in what was sent. */
  shownText: string;
  text: string;
  /** Put the files changed since the message back first. */
  undoFiles?: boolean;
}

/** One message that was edited: the sessions that ran each version, the first one first. */
export interface MessageVersions {
  /** Ids the message has in the session asked about. */
  messageIds: string[];
  taskIds: string[];
}

/** How `Task.branchLabel` names a session that runs an edited message: "edit 2" is version two. */
const RERUN_LABEL = /^edit (\d+)$/;
const RERUN_TITLE = /^Edit \d+ · /;

export const rerunLabel = (version: number): string => `edit ${version}`;

export function rerunVersion(task: Pick<Task, "branchLabel">): number | null {
  const version = RERUN_LABEL.exec(task.branchLabel ?? "")?.[1];
  return version ? Number(version) : null;
}

/** A session's branch or fork name. A rerun has neither: its title says which edit it is. */
export const sessionBranchName = (
  task: Pick<Task, "worktreeBranch" | "branchLabel">,
): string | undefined =>
  task.worktreeBranch || (rerunVersion(task) === null ? task.branchLabel : undefined);

/** The version comes first, so a title cut short in the sidebar still says it. */
export const rerunTitle = (title: string, version: number): string =>
  `Edit ${version} · ${title.replace(RERUN_TITLE, "")}`.slice(0, 200);

/**
 * Whether the person wrote this message themself. Messages from the app, a page, a button in an
 * answer or another agent, and retries, stand for something else than their words.
 */
export function isPersonsMessage(payload: Record<string, unknown> | undefined): boolean {
  return (
    typeof payload?.message === "string" &&
    payload.hidden !== true &&
    payload.messageSource !== "agent" &&
    !payload.notificationKind &&
    !payload.surfaceOrigin &&
    !payload.retryOfEventId
  );
}

/**
 * Why the prompt that began this session can't be edited, or null when it can. The new prompt
 * counts as the person's own words, also the parts the editor doesn't show, so the old one must
 * have been theirs: not one from an automation, a webhook, another agent or a handoff.
 */
export function openingRerunBlock(
  task: Pick<Task, "promptProvenance" | "agentConfig">,
): string | null {
  if (!task.promptProvenance) return "Only a message you wrote yourself can be edited.";
  // The goal, its checks and its progress were set up from that message.
  if (task.agentConfig?.goalMode) return "Start a new goal instead of editing this one.";
  return null;
}

/** Why messages of this session can't be edited and run again, or null when they can. */
export function messageRerunBlock(
  task: Pick<Task, "source" | "parentTaskId" | "agentConfig">,
): string | null {
  const config = task.agentConfig;
  if (task.source === "side_chat") return "Messages in a side chat can't be edited.";
  if (config?.botConversation) return "Messages to a bot can't be edited.";
  if (task.parentTaskId) return "Edit the message in the main session instead.";
  if (config?.liveSession) return "A live session can't be run again.";
  if (config?.missionBoardWorkflow) return "Start this work again from Mission Board.";
  if (isWorkspaceProjectRunRecord(task)) return "Start this work again from its project.";
  if (config?.collaborativeMode) return "Messages to a team can't be edited.";
  if (config?.compareGroupId) return "This session is part of a comparison.";
  return null;
}
