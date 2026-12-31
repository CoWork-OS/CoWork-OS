/**
 * Goes on, as a CoWork session, with a chat that the person had with Claude Code or an added agent
 * outside CoWork (docs/outside-chats.md). The program keeps the conversation: CoWork remembers its
 * id, shows a copy of the messages, and starts nothing until the person writes.
 */
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { BUILTIN_ACCESS_PROFILE_IDS } from "../../shared/access-profiles";
import { CLAUDE_CODE_RUNTIME_CONFIG } from "../../shared/claude-code-runtime";
import {
  CLAUDE_CODE_CHATS,
  MAX_OUTSIDE_CHAT_MESSAGE_CHARS,
  MAX_OUTSIDE_CHAT_TITLE,
  type OpenedOutsideChat,
  type OutsideChat,
  type OutsideChatHistory,
  type OutsideChatList,
  type OutsideChatMessage,
  type OutsideChatSource,
  type OutsideChatSources,
  type OutsideChatToOpen,
} from "../../shared/outside-chats";
import type { AgentConfig, Task, Workspace } from "../../shared/types";
import { redactForHistory } from "../agent/claude-code/process";
import type { SavedAgent } from "../agent/connected-agents/settings";
import {
  CLAUDE_CODE_SESSION_FIELD,
  CONNECTED_AGENT_SESSION_FIELD,
} from "../agent/saved-session-fields";
import type { OwnAgentSession } from "../reports/own-agent-sessions-sql";
import { listAgentChats, readAgentChat } from "./agent-chats";
import { isFolder } from "./chat-text";
import { findClaudeChat, listClaudeChats, readClaudeChat } from "./claude-chats";
import { openClaudeChats } from "./open-claude-chats";

export interface NewSessionFromChat {
  title: string;
  workspaceId: string;
  agentConfig: AgentConfig;
  /** The first one is the person's, and opens the session. */
  messages: OutsideChatMessage[];
  /** Kept in the session's log, where the program's runner looks for its conversation. */
  saved: Record<string, unknown>;
}

export interface OutsideChatsDeps {
  claudeDir(): string;
  codexHome(): string;
  isClaudeCodeOn(): boolean;
  agents(): SavedAgent[];
  ownSessions(): Promise<OwnAgentSession[]>;
  getTask(taskId: string): Promise<Task | undefined>;
  /** Whether new sessions already have an access that this program works with. */
  startsWithAccessFor(program: SavedAgent["program"]): boolean;
  /** The check of every turn of an added agent; throws without the access it needs. */
  assertAgentAccess(folder: Workspace | string, config: AgentConfig, name: string): void;
  findWorkspace(folder: string): Promise<Workspace | undefined>;
  addWorkspace(folder: string): Promise<Workspace>;
  createSession(input: NewSessionFromChat): Task;
  listAgent?: typeof listAgentChats;
  readAgent?: typeof readAgentChat;
  /** For tests, which work in a temporary folder themselves. */
  tmpdir?: string;
}

const GONE = "This chat can't be continued any more. Refresh the list.";
const WITHOUT_MESSAGES = "(The messages of this chat can't be shown here.)";

export class OutsideChats {
  /** What each agent's last list held. Only these can be opened: the window names just an id. */
  private readonly offered = new Map<string, Map<string, OutsideChat>>();
  private readonly listing = new Map<string, Promise<OutsideChatList>>();
  private readonly opening = new Map<string, Promise<OpenedOutsideChat>>();

  constructor(private readonly deps: OutsideChatsDeps) {}

  async sources(): Promise<OutsideChatSources> {
    const { deps } = this;
    const on = deps.isClaudeCodeOn();
    const agents = deps.agents();
    const [hasClaude, hasCodex] = await Promise.all([
      isFolder(path.join(deps.claudeDir(), "projects")),
      isFolder(path.join(deps.codexHome(), "sessions")),
    ]);
    const sources: OutsideChatSource[] = [];
    if (on || hasClaude) {
      sources.push({
        id: CLAUDE_CODE_CHATS,
        name: "Claude Code",
        program: "claude",
        ...(on ? {} : { needs: "turning_on" as const }),
      });
    }
    // Codex itself speaks no protocol CoWork can use: that takes its adapter.
    if (hasCodex && !agents.some((agent) => agent.program === "codex-acp")) {
      sources.push({ id: "codex", name: "Codex", program: "codex-acp", needs: "adding" });
    }
    for (const { id, name, program, enabled } of agents) {
      sources.push({
        id,
        name,
        program,
        ...(enabled ? {} : { needs: "turning_on" as const }),
        ...(deps.startsWithAccessFor(program) ? {} : { needsFullAccess: true as const }),
      });
    }
    return { sources };
  }

  /** Reads the program's own records, or asks it, only because the person opened its list. */
  list(source: string): Promise<OutsideChatList> {
    let running = this.listing.get(source);
    if (!running) {
      running = this.listNow(source).finally(() => this.listing.delete(source));
      this.listing.set(source, running);
    }
    return running;
  }

  private async listNow(source: string): Promise<OutsideChatList> {
    const { deps } = this;
    const agent = source === CLAUDE_CODE_CHATS ? undefined : this.agent(source);
    if (!agent && !deps.isClaudeCodeOn()) throw new Error("Turn on Claude Code first.");
    const sessions = await deps.ownSessions();
    const own = new Map(
      sessions.filter(({ agentId }) => agentId === agent?.id).map((entry) => [entry.id, entry]),
    );
    const added = new Set(deps.agents().map(({ id }) => id));
    // Those that CoWork began are in its own sidebar. The agent may have been removed since, and
    // added again under another id.
    const skip = new Set(
      sessions
        .filter(({ agentId, since }) => {
          const removed = agent && agentId && !added.has(agentId);
          return !since && (agentId === agent?.id || removed);
        })
        .map(({ id }) => id),
    );
    const claudeDir = deps.claudeDir();
    const [{ chats, more }, open] = await Promise.all([
      agent
        ? (deps.listAgent ?? listAgentChats)(agent, { skip })
        : listClaudeChats({ claudeDir, tmpdir: deps.tmpdir, skip }),
      agent ? new Set<string>() : openClaudeChats(claudeDir),
    ]);
    const projects = new Map<string, Promise<Workspace | undefined>>();
    const projectOf = (folder: string) => {
      if (!projects.has(folder)) projects.set(folder, deps.findWorkspace(folder));
      return projects.get(folder)!;
    };
    const known = await Promise.all(
      chats.map(async (chat): Promise<OutsideChat> => {
        const taskId = own.get(chat.id)?.taskId;
        const projectId = (await projectOf(chat.folder))?.id;
        return {
          ...chat,
          ...(projectId ? { projectId } : {}),
          ...(taskId && (await deps.getTask(taskId)) ? { taskId } : {}),
          ...(open.has(chat.id) ? { open: true as const } : {}),
        };
      }),
    );
    if (agent) this.offered.set(agent.id, new Map(known.map((chat) => [chat.id, chat])));
    return { chats: known, more };
  }

  /** A second click waits for the first, and gets the same session. */
  open(input: OutsideChatToOpen): Promise<OpenedOutsideChat> {
    const key = JSON.stringify([input.source, input.id]);
    let running = this.opening.get(key);
    if (!running) {
      running = this.openNow(input).finally(() => this.opening.delete(key));
      this.opening.set(key, running);
    }
    return running;
  }

  private async openNow({ source, id, fullAccess }: OutsideChatToOpen): Promise<OpenedOutsideChat> {
    const { deps } = this;
    const agentId = source === CLAUDE_CODE_CHATS ? undefined : source;
    const already = (await deps.ownSessions()).find(
      (session) => session.id === id && session.agentId === agentId,
    );
    const task = already && (await deps.getTask(already.taskId));
    if (task) return { task, shows: "all" };

    const chat = await this.find(source, id);
    if (!(await isFolder(chat.folder))) throw new Error(GONE);
    const agent = source === CLAUDE_CODE_CHATS ? undefined : this.agent(source);
    const agentConfig: AgentConfig = {
      externalRuntime: agent
        ? { kind: "agent", agentId: agent.id, name: agent.name, options: {} }
        : { ...CLAUDE_CODE_RUNTIME_CONFIG },
      ...(agent && fullAccess ? { accessProfileId: BUILTIN_ACCESS_PROFILE_IDS.fullAccess } : {}),
    };
    let workspace = await deps.findWorkspace(chat.folder);
    // An agent has to start to repeat its messages, so it needs now what every turn needs.
    if (agent) deps.assertAgentAccess(workspace ?? chat.folder, agentConfig, agent.name);
    const history: OutsideChatHistory | null = agent
      ? await (deps.readAgent ?? readAgentChat)(agent, chat)
      : await readClaudeChat((await this.findClaude(id)).file);

    const newProject = !workspace;
    workspace ??= await deps.addWorkspace(chat.folder);
    const messages = (history?.messages ?? []).map((message) => ({
      ...message,
      text: redactForHistory(message.text, MAX_OUTSIDE_CHAT_MESSAGE_CHARS),
    }));
    // An answer whose question was left out would open the session as if the person had said it.
    const from = messages.findIndex(({ role }) => role === "user");
    const shown = from < 0 ? [] : messages.slice(from);
    const title = redactForHistory(chat.title, MAX_OUTSIDE_CHAT_TITLE);
    const cwd = workspace.path;
    const created = deps.createSession({
      title,
      workspaceId: workspace.id,
      agentConfig,
      messages:
        shown.length > 0
          ? shown
          : [{ role: "user", text: `${title}\n\n${WITHOUT_MESSAGES}`, at: chat.updatedAt }],
      saved: {
        message: `This session goes on with a ${agent?.name ?? "Claude Code"} chat from outside CoWork OS.`,
        ...(agent
          ? { [CONNECTED_AGENT_SESSION_FIELD]: { id, agentId: agent.id, cwd, outside: true } }
          : { [CLAUDE_CODE_SESSION_FIELD]: { id, cwd, outside: true } }),
      },
    });
    return {
      task: created,
      shows: shown.length === 0 ? "none" : history?.cut || from > 0 ? "newest" : "all",
      ...(newProject ? { newProject } : {}),
    };
  }

  private async find(source: string, id: string): Promise<OutsideChat> {
    if (source !== CLAUDE_CODE_CHATS) {
      const chat = this.offered.get(this.agent(source).id)?.get(id);
      if (!chat) throw new Error(GONE);
      return chat;
    }
    if (!this.deps.isClaudeCodeOn()) throw new Error("Turn on Claude Code first.");
    return this.findClaude(id);
  }

  private async findClaude(id: string) {
    const { tmpdir } = this.deps;
    const chat = await findClaudeChat(id, { claudeDir: this.deps.claudeDir(), tmpdir });
    if (!chat) throw new Error(GONE);
    return chat;
  }

  private agent(id: string): SavedAgent {
    const agent = this.deps.agents().find((entry) => entry.id === id);
    if (!agent) throw new Error("This agent is no longer in Settings.");
    if (!agent.enabled) throw new Error(`Turn on ${agent.name} first.`);
    return agent;
  }
}

/** The project whose folder this is, also when one of them is reached through a link. */
export async function findWorkspaceOf(
  folder: string,
  workspaces: readonly Workspace[],
): Promise<Workspace | undefined> {
  const wanted = path.resolve(folder);
  const same = workspaces.find((workspace) => path.resolve(workspace.path) === wanted);
  if (same) return same;
  const real = await fs.realpath(wanted).catch(() => wanted);
  for (const workspace of workspaces) {
    if ((await fs.realpath(workspace.path).catch(() => "")) === real) return workspace;
  }
  return undefined;
}
