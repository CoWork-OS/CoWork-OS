/**
 * Edit and run again: finds what was sent, stops the session if it still works on it, puts files
 * back when asked, and starts a new session with the edited message in place of the old one.
 */
import { stat } from "node:fs/promises";
import path from "node:path";
import { textBeforeAttachedFiles } from "../../shared/attachment-summary";
import {
  isPersonsMessage,
  messageRerunBlock,
  openingRerunBlock,
  rerunLabel,
  rerunTitle,
  rerunVersion,
  type MessageRerunPreview,
  type MessageRerunRequest,
  type MessageRerunTarget,
  type MessageVersions,
} from "../../shared/message-rerun";
import { turnOpenedAt } from "../../shared/person-follow-ups";
import { isIdleFork, isTerminalTaskStatus } from "../../shared/task-status";
import {
  FIRST_TURN_KEY,
  type TurnChangeSet,
  type TurnChangesUndoResult,
} from "../../shared/turn-changes";
import type {
  AgentConfig,
  ImageAttachment,
  IntegrationMentionSelection,
  QuotedAssistantMessage,
  Task,
  TaskEvent,
  TaskPromptProvenance,
  WorktreeRepositoryStart,
} from "../../shared/types";
import { parseUserMessageAttachmentMetadata } from "../../shared/user-message-attachments";

/** What a fork needs to run an edited message; see AgentDaemon.forkTaskSession. */
export interface ForkRerun {
  title: string;
  /** The session and message the versions belong to: the first one's, also after more edits. */
  origin: MessageRerunTarget;
  /** When the message started its turn. A branch starts at its last commit by then. */
  before: number;
  images?: ImageAttachment[];
  quotedAssistantMessage?: QuotedAssistantMessage;
  integrationMentions?: IntegrationMentionSelection[];
  /** What the model must know about the folder it starts in. */
  note?: string;
}

/** The new session exists but its message was refused. */
export class ForkSendError extends Error {
  constructor(
    readonly taskId: string,
    cause: unknown,
  ) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
  }
}

export interface NewRunParams {
  source: Task;
  title: string;
  prompt: string;
  workspaceId: string;
  agentConfig?: AgentConfig;
  budgetTokens?: number;
  budgetCost?: number;
  promptProvenance?: TaskPromptProvenance;
  taskOverrides: Partial<Task>;
  images?: ImageAttachment[];
  fromMainWindow: boolean;
}

interface BranchStart {
  baseBranch: string;
  baseCommit?: string;
  /** Set instead of the two when the session works in several repositories. */
  repositories?: WorktreeRepositoryStart[];
}

export interface MessageRerunHost {
  getTask(taskId: string): Task | undefined;
  getUserMessages(taskId: string): TaskEvent[];
  findReruns(taskId: string): Task[];
  isWorking(task: Task): boolean;
  stop(taskId: string): Promise<void>;
  listChanges(taskId: string, since: number): Promise<TurnChangeSet | null>;
  undoChanges(taskId: string, since: number): Promise<TurnChangesUndoResult>;
  getBranch(task: Task): Promise<(BranchStart & { uncommittedFiles: number }) | null>;
  fork(params: {
    taskId: string;
    fromEventId: string;
    branchLabel: string;
    initialMessage: string;
    keepPromptProvenance: boolean;
    sentFromMainWindow: boolean;
    rerun: ForkRerun;
  }): Promise<Task>;
  startNew(params: NewRunParams): Promise<Task>;
}

/** A session that will go on with its turn by itself or once the person answers. */
export function holdsTurn(task: Task): boolean {
  return !isTerminalTaskStatus(task.status) && !isIdleFork(task);
}

const payloadOf = (event: TaskEvent): Record<string, unknown> =>
  event.payload && typeof event.payload === "object" && !Array.isArray(event.payload)
    ? (event.payload as Record<string, unknown>)
    : {};

const statusOf = (event: TaskEvent) => payloadOf(event).deliveryStatus ?? payloadOf(event).status;

/** A message sent while the session worked has one event per delivery step, under one id. */
function receiptsOf(messages: readonly TaskEvent[], event: TaskEvent): TaskEvent[] {
  const messageId = payloadOf(event).messageId;
  return typeof messageId === "string" && messageId
    ? messages.filter((other) => payloadOf(other).messageId === messageId)
    : [event];
}

/** A window that saw the event live can know it by its other id. */
const idsOf = (events: readonly TaskEvent[]): string[] => [
  ...new Set(events.flatMap((event) => [event.id, ...(event.eventId ? [event.eventId] : [])])),
];

interface SentMessage {
  /** The history before this event is what the message was answered from. */
  eventId: string;
  startedAt: number;
  ids: string[];
  message: string;
  payload: Record<string, unknown>;
}

/** The message as it was sent, or null when it can't be edited. */
export function findSentMessage(
  messages: readonly TaskEvent[],
  messageId: string,
): SentMessage | null {
  const event = messages.find((other) => other.id === messageId || other.eventId === messageId);
  if (!event) return null;
  const receipts = receiptsOf(messages, event);
  // While it waited, the turn before it went on: what was said then comes before the message.
  const begun = receipts.find((receipt) => statusOf(receipt) !== "queued");
  const payload = payloadOf(event);
  if (!begun || !isPersonsMessage(payload)) return null;
  return {
    eventId: begun.id,
    startedAt: turnOpenedAt(begun),
    ids: idsOf(receipts),
    message: payload.message as string,
    payload,
  };
}

/** Puts the edited words where the old ones were, and keeps what was sent along with them. */
export function replaceSentText(sent: string, shown: string, text: string): string {
  const at = shown ? sent.indexOf(shown) : -1;
  if (at >= 0) return sent.slice(0, at) + text + sent.slice(at + shown.length);
  const attached = sent.slice(textBeforeAttachedFiles(sent).length).trim();
  return attached ? `${text}\n\n${attached}` : text;
}

/** File names are quoted, so a name with line breaks can't read as more of the note. */
function keptFilesNote(changes: TurnChangeSet): string {
  const shown = changes.files.slice(0, 40).map((file) => `- ${JSON.stringify(file.displayPath)}`);
  if (changes.files.length > shown.length)
    shown.push(`- and ${changes.files.length - shown.length} more`);
  return [
    "Note from CoWork OS: the user edited this message and is running it again from here. The earlier run went on to change these files, which are still as it left them. That part of the conversation isn't shown above, so read the files before relying on their contents:",
    ...shown,
  ].join("\n");
}

async function loadPictures(
  payload: Record<string, unknown>,
): Promise<{ pictures: ImageAttachment[]; missing: string[] }> {
  const pictures: ImageAttachment[] = [];
  const missing: string[] = [];
  for (const picture of parseUserMessageAttachmentMetadata(payload.images)) {
    const file = picture.filePath ? await stat(picture.filePath).catch(() => undefined) : undefined;
    if (file?.isFile() && file.size > 0) pictures.push({ ...picture, sizeBytes: file.size });
    else
      missing.push(
        picture.filename || (picture.filePath ? path.basename(picture.filePath) : "a picture"),
      );
  }
  return { pictures, missing };
}

export class MessageRerunService {
  /** Messages being run again right now, so a second click doesn't start two sessions. */
  private readonly running = new Set<string>();

  constructor(private readonly host: MessageRerunHost) {}

  private find(target: MessageRerunTarget): { task: Task; sent: SentMessage } {
    const task = this.host.getTask(target.taskId);
    if (!task) throw new Error("This session no longer exists.");
    const block = messageRerunBlock(task);
    if (block) throw new Error(block);
    const messages = this.host.getUserMessages(task.id);
    if (target.messageId === FIRST_TURN_KEY) {
      const openingBlock = openingRerunBlock(task);
      if (openingBlock) throw new Error(openingBlock);
      const message = task.rawPrompt || task.userPrompt || task.prompt;
      // The prompt is also logged as the first message, and only there with its pictures.
      const opening = messages.map(payloadOf).find((payload) => {
        return payload.message === message || payload.message === task.prompt;
      });
      if (!opening && messages.some((event) => payloadOf(event).forkedFromTaskId))
        throw new Error("Edit this message in the session it came from.");
      return {
        task,
        sent: {
          eventId: FIRST_TURN_KEY,
          startedAt: 0,
          ids: [FIRST_TURN_KEY],
          message,
          payload: opening ?? {},
        },
      };
    }
    const sent = findSentMessage(messages, target.messageId);
    if (!sent) throw new Error("This message can't be edited.");
    return { task, sent };
  }

  async preview(target: MessageRerunTarget): Promise<MessageRerunPreview> {
    const { task, sent } = this.find(target);
    const [branch, { missing }] = await Promise.all([
      this.host.getBranch(task),
      loadPictures(sent.payload),
    ]);
    const changes = branch ? null : await this.host.listChanges(task.id, sent.startedAt);
    return {
      working: this.host.isWorking(task),
      ...(changes ? { changes } : {}),
      ...(branch ? { branch: { uncommittedFiles: branch.uncommittedFiles } } : {}),
      missingPictures: missing,
    };
  }

  async run(
    request: MessageRerunRequest,
    caller: { fromMainWindow: boolean },
  ): Promise<{ task: Task; sourceTaskId: string }> {
    const { task, sent } = this.find(request);
    const text = request.text.trim();
    if (!text) throw new Error("Write a message first.");
    const key = `${task.id}:${sent.eventId}`;
    if (this.running.has(key)) throw new Error("This message is already being run again.");
    this.running.add(key);
    try {
      const branch = await this.host.getBranch(task);
      if (this.host.isWorking(task)) await this.host.stop(task.id);
      let note: string | undefined;
      if (!branch) {
        if (request.undoFiles) {
          const undone = await this.host.undoChanges(task.id, sent.startedAt);
          if (!undone.ok)
            throw new Error(`The files couldn't be put back. ${undone.error ?? ""}`.trim());
        } else {
          const kept = await this.host.listChanges(task.id, sent.startedAt);
          if (kept) note = keptFilesNote(kept);
        }
      }
      const message = replaceSentText(sent.message, request.shownText.trim(), text);
      const { pictures } = await loadPictures(sent.payload);
      const origin = this.originOf(task, sent);
      const version = this.nextVersion(origin);
      const branchLabel = rerunLabel(version);
      const created =
        request.messageId === FIRST_TURN_KEY
          ? await this.host.startNew({
              source: task,
              title: rerunTitle(text.replace(/\s+/g, " ").slice(0, 60), version),
              prompt: message,
              workspaceId: task.workspaceId,
              agentConfig: this.openingConfig(task, branch, note),
              budgetTokens: task.budgetTokens,
              budgetCost: task.budgetCost,
              promptProvenance: "user_typed",
              taskOverrides: {
                branchFromTaskId: origin.taskId,
                branchFromEventId: origin.messageId,
                branchLabel,
                ...(task.assignedAgentRoleId
                  ? { assignedAgentRoleId: task.assignedAgentRoleId }
                  : {}),
              },
              images: pictures,
              fromMainWindow: caller.fromMainWindow,
            })
          : await this.host.fork({
              taskId: task.id,
              fromEventId: sent.eventId,
              branchLabel,
              initialMessage: message,
              keepPromptProvenance: true,
              sentFromMainWindow: caller.fromMainWindow,
              rerun: {
                title: rerunTitle(this.host.getTask(origin.taskId)?.title ?? task.title, version),
                origin,
                before: sent.startedAt,
                ...(pictures.length ? { images: pictures } : {}),
                quotedAssistantMessage: sent.payload.quotedAssistantMessage as
                  | QuotedAssistantMessage
                  | undefined,
                integrationMentions: Array.isArray(sent.payload.integrationMentions)
                  ? (sent.payload.integrationMentions as IntegrationMentionSelection[])
                  : undefined,
                note,
              },
            });
      return { task: created, sourceTaskId: task.id };
    } finally {
      this.running.delete(key);
    }
  }

  /** The versions of each edited message that shows in this session. */
  versions(taskId: string): MessageVersions[] {
    const task = this.host.getTask(taskId);
    if (!task) return [];
    const messages = this.host.getUserMessages(taskId);
    const result: MessageVersions[] = [];
    const own = this.ownMessage(task, messages);
    if (own && task.branchFromTaskId && task.branchFromEventId)
      result.push({
        messageIds: own,
        taskIds: this.versionTasks({
          taskId: task.branchFromTaskId,
          messageId: task.branchFromEventId,
        }).map((version) => version.id),
      });
    const edited = new Set(this.reruns(taskId).map((rerun) => rerun.branchFromEventId!));
    for (const messageId of edited) {
      const event = messages.find((other) => other.id === messageId);
      if (!event && messageId !== FIRST_TURN_KEY) continue;
      result.push({
        messageIds: event ? idsOf(receiptsOf(messages, event)) : [messageId],
        taskIds: this.versionTasks({ taskId, messageId }).map((version) => version.id),
      });
    }
    return result.filter((group) => group.taskIds.length > 1);
  }

  private reruns(taskId: string): Task[] {
    return this.host
      .findReruns(taskId)
      .filter((task) => rerunVersion(task) !== null && Boolean(task.branchFromEventId));
  }

  private versionTasks(origin: MessageRerunTarget): Task[] {
    const first = this.host.getTask(origin.taskId);
    return [
      ...(first ? [first] : []),
      ...this.reruns(origin.taskId).filter((task) => task.branchFromEventId === origin.messageId),
    ];
  }

  private nextVersion(origin: MessageRerunTarget): number {
    return Math.max(1, ...this.versionTasks(origin).map((task) => rerunVersion(task) ?? 1)) + 1;
  }

  /** The ids of the edited message this session was made to run, or null in any other session. */
  private ownMessage(task: Task, messages: readonly TaskEvent[]): string[] | null {
    if (rerunVersion(task) === null) return null;
    if (task.branchFromEventId === FIRST_TURN_KEY) return [FIRST_TURN_KEY];
    const first = messages.find((event) => !payloadOf(event).forkedFromTaskId);
    return first ? idsOf(receiptsOf(messages, first)) : null;
  }

  /** Editing an edited message again adds a version to the first one, not a branch of a branch. */
  private originOf(task: Task, sent: SentMessage): MessageRerunTarget {
    const own = this.ownMessage(task, this.host.getUserMessages(task.id));
    return task.branchFromTaskId && task.branchFromEventId && own?.includes(sent.ids[0]!)
      ? { taskId: task.branchFromTaskId, messageId: task.branchFromEventId }
      : { taskId: task.id, messageId: sent.eventId };
  }

  /** The settings the session began with, on a new branch when it had one. */
  private openingConfig(
    task: Task,
    branch: BranchStart | null,
    startNote: string | undefined,
  ): AgentConfig | undefined {
    const {
      secondOpinion: _review,
      startNote: _earlier,
      // Whoever asked in a chat waits for the original, not for this version.
      gatewayRequester: _requester,
      ...copied
    } = task.agentConfig ?? {};
    const config: AgentConfig = { ...copied, ...(startNote ? { startNote } : {}) };
    if (branch)
      return {
        ...config,
        worktreeMode: "worktree",
        requireWorktree: true,
        ...(branch.repositories
          ? { worktreeRepositories: branch.repositories }
          : { worktreeBaseBranch: branch.baseBranch, worktreeBaseCommit: branch.baseCommit }),
      };
    return task.agentConfig || startNote ? config : undefined;
  }
}
