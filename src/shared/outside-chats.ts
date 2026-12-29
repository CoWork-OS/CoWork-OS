/**
 * Chats the person had with Claude Code or an added agent outside CoWork, to go on with one as a
 * session (docs/outside-chats.md). Shared types, IPC channels and limits.
 */
import type { ConnectedAgentKind } from "./connected-agents";
import type { Task } from "./types";

export const OUTSIDE_CHAT_IPC_CHANNELS = {
  SOURCES: "outsideChats:sources",
  LIST: "outsideChats:list",
  OPEN: "outsideChats:open",
} as const;

/** Stands for Claude Code; an added agent is known by its id. */
export const CLAUDE_CODE_CHATS = "claude";

export interface OutsideChatSource {
  /** CLAUDE_CODE_CHATS, or the id of an added agent. */
  id: string;
  name: string;
  program: "claude" | ConnectedAgentKind;
  /** What the person has to do in Settings first. Until then nothing of it is read. */
  needs?: "turning_on" | "adding";
}

export interface OutsideChatSources {
  sources: OutsideChatSource[];
  /** New sessions don't get Full access by themselves, and an added agent works only with it. */
  agentsNeedFullAccess: boolean;
}

export interface OutsideChat {
  source: string;
  /** The program's own id for the conversation. */
  id: string;
  title: string;
  /** Where it ran. A conversation can only go on in the same folder. */
  folder: string;
  /** The project whose folder that is. */
  projectId?: string;
  updatedAt: number;
  /** The CoWork session that already goes on with it. */
  taskId?: string;
  /** Another program has it open right now. */
  open?: true;
}

export interface OutsideChatList {
  /** Newest first. */
  chats: OutsideChat[];
  /** There are older ones that are not listed. */
  more: boolean;
}

export interface OutsideChatMessage {
  role: "user" | "assistant";
  text: string;
  at: number;
}

/** What can be shown of a conversation. The program itself keeps all of it. */
export interface OutsideChatHistory {
  /** Oldest first. */
  messages: OutsideChatMessage[];
  /** Earlier messages were left out. */
  cut: boolean;
}

export interface OutsideChatToOpen {
  source: string;
  id: string;
  /** The person confirmed Full access for this session. */
  fullAccess?: boolean;
}

export interface OpenedOutsideChat {
  task: Task;
  /** How much of the conversation the session shows. The program still has all of it. */
  shows: "all" | "newest" | "none";
  /** Its folder was no project before. */
  newProject?: true;
}

export const MAX_OUTSIDE_CHATS = 500;
export const MAX_OUTSIDE_CHAT_TITLE = 120;
/** The newest messages that a continued chat shows. */
export const MAX_OUTSIDE_CHAT_MESSAGES = 200;
export const MAX_OUTSIDE_CHAT_MESSAGE_CHARS = 50_000;
