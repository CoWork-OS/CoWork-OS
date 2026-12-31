/**
 * The chats an added agent has, as the agent itself tells them. It is started for that and sent no
 * message, so it costs nothing.
 */
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import {
  MAX_OUTSIDE_CHAT_MESSAGE_CHARS,
  MAX_OUTSIDE_CHAT_MESSAGES,
  MAX_OUTSIDE_CHAT_TITLE,
  MAX_OUTSIDE_CHATS,
  type OutsideChat,
  type OutsideChatHistory,
  type OutsideChatList,
  type OutsideChatMessage,
} from "../../shared/outside-chats";
import { AgentConnection, describeFailure } from "../agent/connected-agents/connection";
import { ConnectedAgentError, connectedAgentErrors } from "../agent/connected-agents/errors";
import { isRecord, text } from "../agent/connected-agents/rpc";
import type { SavedAgent } from "../agent/connected-agents/settings";
import type { LocateOptions } from "../agent/claude-code/locate";
import { cutText, isFolder, oneLine } from "./chat-text";

/** Some name a conversation by the path of a file. */
const MAX_SESSION_ID = 500;

export interface AgentChatsOptions {
  env?: NodeJS.ProcessEnv;
  locate?: LocateOptions;
}

/** Runs `use` with the agent's program, which ends in any case. */
async function withAgent<T>(
  agent: SavedAgent,
  folder: string,
  emptyFolder: boolean,
  options: AgentChatsOptions,
  use: (connection: AgentConnection) => Promise<T>,
): Promise<T> {
  let connection: AgentConnection | undefined;
  try {
    connection = await AgentConnection.start(agent, folder, {
      source: options.env,
      locate: options.locate,
      emptyFolder,
    });
    return await use(connection);
  } catch (error) {
    const failure = describeFailure(agent.name, error);
    // The usual words are about a message that was sent.
    throw failure instanceof ConnectedAgentError && failure.reason === "signed_out"
      ? new Error(
          `${agent.name} isn't signed in. Sign in from Settings > AI & Models > Agents, then try again.`,
        )
      : failure;
  } finally {
    await connection?.stop();
  }
}

/** Newest first. Chats whose folder is gone can't go on, so they are left out. */
export async function listAgentChats(
  agent: SavedAgent,
  options: AgentChatsOptions & { skip?: ReadonlySet<string> } = {},
): Promise<OutsideChatList> {
  const empty = await fs.mkdtemp(path.join(os.tmpdir(), "cowork-agent-"));
  try {
    return await withAgent(agent, empty, true, options, async (connection) => {
      if (!connection.listsSessions) {
        throw connectedAgentErrors.agent(agent.name, "it can't list its earlier chats.");
      }
      const { sessions, more } = await connection.listSessions(MAX_OUTSIDE_CHATS);
      const folders = new Map<string, Promise<boolean>>();
      const exists = (folder: string) => {
        if (!folders.has(folder)) folders.set(folder, isFolder(folder));
        return folders.get(folder)!;
      };
      const chats: OutsideChat[] = [];
      for (const { id, cwd, title, updatedAt } of sessions) {
        if (id.length > MAX_SESSION_ID || options.skip?.has(id) || !(await exists(cwd))) continue;
        chats.push({
          source: agent.id,
          id,
          title: oneLine(title, MAX_OUTSIDE_CHAT_TITLE) || "Untitled chat",
          folder: cwd,
          updatedAt,
        });
      }
      chats.sort((a, b) => b.updatedAt - a.updatedAt);
      return { chats, more };
    });
  } finally {
    await fs.rm(empty, { recursive: true, force: true }).catch(() => {});
  }
}

/** Joins the pieces an agent sends back into messages, and keeps the newest of them. */
export class ReplayedMessages {
  private readonly messages: OutsideChatMessage[] = [];
  private cut = false;
  private current: { role: OutsideChatMessage["role"]; id: string; text: string } | undefined;

  observe(update: Record<string, unknown>): void {
    const role =
      update.sessionUpdate === "user_message_chunk"
        ? "user"
        : update.sessionUpdate === "agent_message_chunk"
          ? "assistant"
          : undefined;
    if (!role) {
      // Thoughts and tool calls end the message before them. Other news says nothing about it.
      if (/^(?:agent_thought_chunk|tool_call)$/.test(text(update.sessionUpdate))) this.flush();
      return;
    }
    const content = isRecord(update.content) ? update.content : {};
    const piece =
      content.type === "image" ? "[Picture]" : content.type === "text" ? text(content.text) : "";
    if (!piece) return;
    const id = text(update.messageId);
    if (this.current?.role !== role || this.current.id !== id) {
      this.flush();
      this.current = { role, id, text: "" };
    }
    if (this.current.text.length <= MAX_OUTSIDE_CHAT_MESSAGE_CHARS) this.current.text += piece;
  }

  private flush(): void {
    const message = this.current?.text.trim();
    if (this.current && message) {
      const { role } = this.current;
      this.messages.push({ role, text: cutText(message, MAX_OUTSIDE_CHAT_MESSAGE_CHARS), at: 0 });
      if (this.messages.length > MAX_OUTSIDE_CHAT_MESSAGES) {
        this.messages.shift();
        this.cut = true;
      }
    }
    this.current = undefined;
  }

  /** The protocol gives no times, so the messages lead up to the chat's last change. */
  finish(updatedAt: number): OutsideChatHistory {
    this.flush();
    const { length } = this.messages;
    return {
      messages: this.messages.map((message, index) => ({
        ...message,
        at: updatedAt - (length - 1 - index) * 1_000,
      })),
      cut: this.cut,
    };
  }
}

/** The messages of one chat; null when the agent can go on with it but not repeat it. */
export async function readAgentChat(
  agent: SavedAgent,
  chat: OutsideChat,
  options: AgentChatsOptions = {},
): Promise<OutsideChatHistory | null> {
  return withAgent(agent, chat.folder, false, options, async (connection) => {
    const messages = new ReplayedMessages();
    const told = await connection.replaySession(chat.id, (update) => messages.observe(update));
    return told ? messages.finish(chat.updatedAt || Date.now()) : null;
  });
}
