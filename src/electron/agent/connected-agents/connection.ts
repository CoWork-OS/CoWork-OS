/**
 * One running agent program and its conversation. It stays up for a while after a turn, because
 * some need many seconds to start; after that, or in another process, the conversation is resumed
 * by its id. CoWork offers the agent no file or terminal access of its own. An agent in a film's
 * crew gets a connection to the Studio's tools, and one the person shares their connectors and
 * skills with gets a connection to those.
 */
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { createHash } from "node:crypto";
import * as path from "node:path";
import type { ConnectedAgentAccess, ConnectedAgentSignIn } from "../../../shared/connected-agents";
import type { StudioMcpAccess } from "../../studio/crew/bridge";
import { createLogger } from "../../utils/logger";
import type { AgentAnswers, AgentQuestions } from "../agent-questions";
import type { LocateOptions } from "../claude-code/locate";
import type { OnMessageRead } from "../claude-code/runner";
import { redactForHistory, redactForLog, spawnClaude, stopClaude } from "../claude-code/process";
import {
  askFirstStart,
  askFirstVersionProblem,
  isAskFirstProfile,
  readSessionMode,
  type AskFirstStart,
} from "./ask-first";
import { askBeforeFiles } from "./ask-before-files";
import { ASK_PERSON, CodexRpc } from "./codex-rpc";
import { ConnectedAgentError, connectedAgentErrors } from "./errors";
import { readSessionOptions, type SessionOption } from "./options";
import { agentPlanLimits } from "./plan-limits";
import { buildAgentEnvironment, locateAgent, programOf } from "./programs";
import {
  AUTH_REQUIRED,
  isRecord,
  METHOD_NOT_FOUND,
  RpcConnection,
  RpcError,
  RpcClosedError,
  RpcTimeoutError,
  text,
  type AgentRpc,
  type RpcHandlers,
  type RpcParams,
} from "./rpc";
import type { SavedAgent } from "./settings";

const log = createLogger("ConnectedAgents");

const PROTOCOL_VERSION = 1;
const INITIALIZE_TIMEOUT_MS = 90_000;
const SESSION_TIMEOUT_MS = 120_000;
const SETTING_TIMEOUT_MS = 60_000;
/** The person signs in on a web page meanwhile. */
const SIGN_IN_TIMEOUT_MS = 5 * 60_000;
/** With a sign-in from before nobody has to do anything. */
const SAVED_SIGN_IN_TIMEOUT_MS = 20_000;
const IDLE_MS = 10 * 60_000;
const MAX_IDLE = 4;
const MAX_STDERR_CHARS = 64 * 1024;
const MAX_LIST_PAGES = 50;

/** A conversation the agent has, in its own words: nothing here has been checked. */
export interface ListedSession {
  id: string;
  cwd: string;
  title: string;
  /** 0 when the agent didn't say. */
  updatedAt: number;
}

export interface AgentTurnHandlers {
  onUpdate: (update: Record<string, unknown>) => void;
  /** The `outcome` of an agent's permission request. */
  onPermission: (params: RpcParams) => Promise<Record<string, unknown>>;
  /** What the person answers; null when they don't. */
  onQuestions?: (questions: AgentQuestions) => Promise<AgentAnswers | null>;
  onActivity: () => void;
}

/** What the agent said about itself, in one bounded line without secrets. */
export function agentWords(value: string, maxLength = 500): string {
  return redactForHistory(value.replace(/[\p{C}\s]+/gu, " ").trim(), maxLength);
}

export function describeFailure(name: string, error: unknown): Error {
  if (error instanceof RpcError) {
    const detail = agentWords(error.message);
    return error.code === AUTH_REQUIRED
      ? connectedAgentErrors.signedOut(name, detail)
      : connectedAgentErrors.agent(name, detail || "it gave no reason.");
  }
  if (error instanceof RpcTimeoutError) {
    return connectedAgentErrors.startup(name, "it did not answer in time.");
  }
  return error instanceof Error ? error : new Error(String(error));
}

/** Only shown to the person, who runs it. Arguments that would need quoting are left out. */
function shownCommand(command: readonly string[], args: unknown): string {
  const more = (Array.isArray(args) ? args : []).map(String);
  const plain = more.every((arg) => /^[\w./:=@-]+$/.test(arg));
  return [...command, ...(plain ? more : [])].join(" ");
}

/**
 * How agents said it before the protocol had a type for it: the whole command, with its path.
 * Empty when it can't be shown exactly, because half of a command does something else.
 */
export function olderTerminalCommand(
  program: string,
  given: Record<string, unknown>,
  windows = process.platform === "win32",
): string {
  const file = text(given.command);
  const name = (windows ? path.win32 : path.posix).basename(file);
  const own = !file || (windows ? name.replace(/\.(exe|cmd|bat)$/i, "") : name) === program;
  const args = (Array.isArray(given.args) ? given.args : []).map(String);
  const words = [own ? program : file, ...args];
  if (words.join(" ").length > 1_000) return "";
  const plain = windows ? /^[\w./\\:=@-]+$/ : /^[\w./:=@-]+$/;
  // Double quotes on Windows don't stop variables, and hidden characters could mislead.
  const unsafe = windows ? /[\p{C}"%!$`]/u : /\p{C}/u;
  if (words.some((word) => unsafe.test(word))) return "";
  return words
    .map((word) => {
      if (plain.test(word)) return word;
      return windows ? `"${word}"` : `'${word.replaceAll("'", "'\\''")}'`;
    })
    .join(" ");
}

const live = new Set<AgentConnection>();

export class AgentConnection {
  readonly rpc: AgentRpc;
  /** Set while a turn runs. Outside one, updates are ignored and requests are declined. */
  turn: AgentTurnHandlers | undefined;
  sessionId: string | undefined;
  options: SessionOption[] = [];
  /** What the agent itself had chosen when this conversation was made here. */
  ownChoices: Record<string, string> | undefined;
  version: string | undefined;
  signIn: ConnectedAgentSignIn[] = [];
  takesImages = false;
  private canLoad = false;
  private takesHttpServers = false;
  private triedSavedSignIn = false;
  private abilities: Record<string, unknown> = {};
  private stderr = "";
  private stopped = false;

  private constructor(
    readonly agent: SavedAgent,
    readonly cwd: string,
    readonly key: string,
    readonly child: ChildProcessWithoutNullStreams,
    /** The tools CoWork offers this one agent; the token must not reach a log. */
    private readonly studio?: StudioMcpAccess,
    access: ConnectedAgentAccess = "full",
    /** OpenCode's own agent that asks before every change, when it was started with one. */
    readonly askFirst?: string,
  ) {
    live.add(this);
    child.once("close", (code) => {
      live.delete(this);
      if (this.stderr.trim() && !this.stopped) {
        log.warn(`${agent.program} (exit ${code}): ${redactForLog(this.stderr)}`);
      }
    });
    child.once("error", () => live.delete(this));
    child.stderr.on("data", (chunk: Buffer) => {
      this.stderr = (this.stderr + chunk.toString("utf8")).slice(-MAX_STDERR_CHARS);
      this.turn?.onActivity();
    });
    const handlers: RpcHandlers = {
      onActivity: () => this.turn?.onActivity(),
      onRequest: (method, params) => this.answer(method, params),
      onNotification: (method, params) => {
        if (method !== "session/update" || params.sessionId !== this.sessionId) return;
        if (isRecord(params.update)) this.turn?.onUpdate(params.update);
      },
    };
    const stop = () => void this.stop();
    this.rpc =
      programOf(agent).protocol === "codex"
        ? new CodexRpc(
            child,
            handlers,
            stop,
            agent.name,
            access === "ask",
            agentPlanLimits.reporter(agent.id),
          )
        : new RpcConnection(child, handlers, stop);
  }

  /** Starts the program and agrees on the protocol. `onStarted` gets it early, to stop it. */
  static async start(
    agent: SavedAgent,
    cwd: string,
    input: {
      source?: NodeJS.ProcessEnv;
      locate?: LocateOptions;
      onStarted?: (connection: AgentConnection) => void;
      /** The person is about to sign in, so the agent may open their browser. */
      signingIn?: boolean;
      /** `cwd` is an empty folder CoWork just made, so the agent may trust it. */
      emptyFolder?: boolean;
      /** The Studio's tools, or the person's connectors and skills. */
      studio?: StudioMcpAccess;
      /** "ask": it has to ask before every change, or not start. */
      access?: ConnectedAgentAccess;
    } = {},
  ): Promise<AgentConnection> {
    const source = input.source ?? process.env;
    const launcher = await locateAgent(agent, {
      env: source,
      ...input.locate,
      excludedRoots: [cwd, ...(input.locate?.excludedRoots ?? [])],
    });
    if (!launcher) throw connectedAgentErrors.notInstalled(agent.name);
    const { args, savedSignIn, folderTrust, protocol } = programOf(agent);
    const plain = buildAgentEnvironment(source, launcher, agent);
    // Codex is told in every conversation and message that it has to ask, not when it starts.
    const askFirst: AskFirstStart | undefined =
      input.access === "ask" && protocol !== "codex"
        ? await askFirstStart(agent.name, launcher, cwd, plain, input.studio?.name)
        : undefined;
    const env =
      askFirst?.env ??
      (input.access === "full" && agent.program === "opencode"
        ? await askBeforeFiles(launcher, cwd, plain)
        : plain);
    const child = spawnClaude(launcher, (input.emptyFolder && folderTrust?.args) || args, {
      cwd,
      env: {
        ...env,
        ...(input.signingIn ? {} : savedSignIn?.quiet),
      },
    });
    const { studio, access } = input;
    const key = connectionKey(agent, cwd, studio, access);
    const profile = askFirst?.profile;
    const connection = new AgentConnection(agent, cwd, key, child, studio, access, profile);
    input.onStarted?.(connection);
    try {
      await connection.initialize();
      const problem = askFirst && askFirstVersionProblem(connection.version, askFirst.version);
      if (problem) throw connectedAgentErrors.cannotAskFirst(agent.name, problem);
      return connection;
    } catch (error) {
      await connection.stop();
      if (error instanceof ConnectedAgentError) throw error;
      if (error instanceof RpcError || error instanceof RpcTimeoutError) {
        throw describeFailure(agent.name, error);
      }
      const words = agentWords(connection.stderr.slice(-1_000), 300);
      throw connectedAgentErrors.startup(
        agent.name,
        words ? `it ended at once and said: ${words}` : "the program could not be run.",
      );
    }
  }

  private async initialize(): Promise<void> {
    const answer = await this.rpc.request(
      "initialize",
      {
        protocolVersion: PROTOCOL_VERSION,
        clientCapabilities: {
          fs: { readTextFile: false, writeTextFile: false },
          terminal: false,
          // The person gets the command for it. Many agents offer their sign-in only then.
          auth: { terminal: true },
        },
        clientInfo: { name: "cowork-os", title: "CoWork OS", version: "1" },
      },
      INITIALIZE_TIMEOUT_MS,
    );
    const init = isRecord(answer) ? answer : {};
    if (init.protocolVersion !== PROTOCOL_VERSION) {
      throw new RpcError(0, "It uses another version of the Agent Client Protocol.");
    }
    const able = isRecord(init.agentCapabilities) ? init.agentCapabilities : {};
    this.canLoad = able.loadSession === true;
    this.abilities = isRecord(able.sessionCapabilities) ? able.sessionCapabilities : {};
    this.takesImages = isRecord(able.promptCapabilities) && able.promptCapabilities.image === true;
    this.takesHttpServers = isRecord(able.mcpCapabilities) && able.mcpCapabilities.http === true;
    const info = isRecord(init.agentInfo) ? init.agentInfo : {};
    this.version = agentWords(text(info.version), 40) || undefined;
    this.signIn = this.readSignIn(init.authMethods);
  }

  private readSignIn(methods: unknown): ConnectedAgentSignIn[] {
    const program = programOf(this.agent);
    const { command, args: own, signInCommands = {}, signIn, savedSignIn } = program;
    const offered = (Array.isArray(methods) ? methods : [])
      .filter(isRecord)
      .slice(0, 10)
      .flatMap((method) => {
        const id = text(method.id);
        if (!id) return [];
        const older = isRecord(method._meta) ? method._meta["terminal-auth"] : undefined;
        const terminal =
          method.type === "terminal"
            ? shownCommand([command, ...own], method.args)
            : isRecord(older)
              ? olderTerminalCommand(command, older)
              : "";
        const run = signInCommands[id] ?? (terminal && (signIn ?? terminal));
        const description =
          savedSignIn?.method === id
            ? savedSignIn.description
            : agentWords(text(method.description), 300);
        return [
          {
            id,
            name: agentWords(text(method.name), 80) || id,
            ...(description ? { description } : {}),
            ...(run ? { command: run } : {}),
          },
        ];
      });
    if (offered.length > 0 || !signIn) return offered;
    return [{ id: "terminal", name: "Sign in from a terminal", command: signIn }];
  }

  /** Asks the agent to sign in, which usually opens a page in the person's browser. */
  async authenticate(methodId: string): Promise<void> {
    await this.rpc.request("authenticate", { methodId }, SIGN_IN_TIMEOUT_MS);
  }

  private async openSession(method: string, params: Record<string, unknown>): Promise<unknown> {
    try {
      return await this.askForSession(method, params);
    } catch (error) {
      const { folderTrust } = programOf(this.agent);
      if (error instanceof RpcError && folderTrust?.refusal.test(error.message)) {
        throw connectedAgentErrors.agent(this.agent.name, folderTrust.howTo);
      }
      throw error;
    }
  }

  /** Asks for a conversation, once more after the sign-in that some need in every process. */
  private async askForSession(method: string, params: Record<string, unknown>): Promise<unknown> {
    try {
      return await this.rpc.request(method, params, SESSION_TIMEOUT_MS);
    } catch (error) {
      const { savedSignIn } = programOf(this.agent);
      const signedOut = error instanceof RpcError && error.code === AUTH_REQUIRED;
      if (!signedOut || !savedSignIn || this.triedSavedSignIn) throw error;
      this.triedSavedSignIn = true;
      try {
        const methodId = savedSignIn.method;
        await this.rpc.request("authenticate", { methodId }, SAVED_SIGN_IN_TIMEOUT_MS);
      } catch (failure) {
        if (failure instanceof RpcClosedError) throw failure; // It was stopped, or it crashed.
        throw error; // Not signed in before: the person has to do it.
      }
      return this.rpc.request(method, params, SESSION_TIMEOUT_MS);
    }
  }

  /** Name of the Studio's server when the conversation was opened with its tools. */
  get studioKind() {
    return this.studio?.kind;
  }

  get studioServer(): string | undefined {
    return this.studio?.offers ? undefined : this.studio?.name;
  }

  /** The same for the person's connectors and skills. */
  get sharedServer(): string | undefined {
    return this.studio?.offers === "shared" ? this.studio.name : undefined;
  }

  /** What CoWork adds to the agent's own tools: nothing, the Studio, or what the person shares. */
  private mcpServers(): Array<Record<string, unknown>> {
    if (!this.studio) return [];
    const { name: server, http, stdio } = this.studio;
    // Every agent has to be able to start a server; reaching one over HTTP is optional.
    if (!this.takesHttpServers) {
      const env = Object.entries(stdio.env).map(([name, value]) => ({ name, value }));
      return [{ name: server, command: stdio.command, args: stdio.args, env }];
    }
    const headers = [{ name: "Authorization", value: `Bearer ${http.token}` }];
    return [{ type: "http", name: server, url: http.url, headers }];
  }

  /**
   * Makes the conversation use the agent that asks, and one of OpenCode's own again after that. A
   * conversation remembers it, also when the program that knew it has ended.
   */
  private async setMode(result: unknown): Promise<void> {
    const mode = readSessionMode(result);
    const wanted = this.askFirst ?? (mode && isAskFirstProfile(mode) ? mode.values[0] : undefined);
    if (!wanted || mode?.current === wanted) return;
    const answer = mode?.values.includes(wanted)
      ? await this.rpc.request(
          "session/set_config_option",
          { sessionId: this.sessionId, configId: mode.id, value: wanted },
          SETTING_TIMEOUT_MS,
        )
      : undefined;
    this.requireAskFirst(answer);
  }

  /** What it answers has to say that it will ask. Without that, nothing is sent to it. */
  private requireAskFirst(answer: unknown): void {
    if (!this.askFirst || readSessionMode(answer)?.current === this.askFirst) return;
    throw connectedAgentErrors.cannotAskFirst(
      this.agent.name,
      "it did not confirm that it will ask before every change. Choose Full access, or pick another model.",
    );
  }

  async newSession(): Promise<void> {
    const params = { cwd: this.cwd, mcpServers: this.mcpServers() };
    const result = await this.openSession("session/new", params);
    const id = isRecord(result) ? text(result.sessionId) : "";
    if (!id) throw new RpcError(0, "It reported no conversation id.");
    this.sessionId = id;
    await this.setMode(result);
    this.options = readSessionOptions(result);
    this.ownChoices = Object.fromEntries(this.options.map((o) => [o.id, o.current]));
  }

  /** Goes on with an earlier conversation. False when the agent can't or no longer has it. */
  async continueSession(sessionId: string): Promise<boolean> {
    const method = isRecord(this.abilities.resume)
      ? "session/resume"
      : this.canLoad
        ? "session/load"
        : null;
    if (!method) return false;
    try {
      const params = { sessionId, cwd: this.cwd, mcpServers: this.mcpServers() };
      const result = await this.openSession(method, params);
      this.sessionId = sessionId;
      await this.setMode(result);
      this.options = readSessionOptions(result);
      return true;
    } catch (error) {
      this.sessionId = undefined;
      if (error instanceof RpcError && error.code !== AUTH_REQUIRED) return false;
      throw error;
    }
  }

  /** Whether it can say which conversations it has, and go on with one of them. */
  get listsSessions(): boolean {
    return isRecord(this.abilities.list) && (this.canLoad || isRecord(this.abilities.resume));
  }

  /** Conversations of the person's own account and computer, in the agent's own order. */
  async listSessions(limit: number): Promise<{ sessions: ListedSession[]; more: boolean }> {
    const sessions: ListedSession[] = [];
    let cursor = "";
    for (let page = 0; page < MAX_LIST_PAGES; page += 1) {
      const answer = await this.openSession("session/list", cursor ? { cursor } : {});
      const listed = isRecord(answer) ? answer : {};
      for (const entry of Array.isArray(listed.sessions) ? listed.sessions : []) {
        if (!isRecord(entry) || !text(entry.sessionId)) continue;
        if (sessions.length >= limit) return { sessions, more: true };
        const updatedAt = Date.parse(text(entry.updatedAt));
        sessions.push({
          id: text(entry.sessionId),
          cwd: text(entry.cwd),
          title: text(entry.title),
          updatedAt: Number.isFinite(updatedAt) ? updatedAt : 0,
        });
      }
      const next = text(listed.nextCursor);
      if (!next || next === cursor) return { sessions, more: false };
      cursor = next;
    }
    return { sessions, more: true };
  }

  /**
   * Opens an earlier conversation only to hear its messages again. False when the agent can go
   * on with one but not repeat it. What the agent asks for meanwhile is declined.
   */
  async replaySession(
    sessionId: string,
    onUpdate: (update: Record<string, unknown>) => void,
  ): Promise<boolean> {
    if (!this.canLoad) return false;
    this.sessionId = sessionId;
    this.turn = {
      onUpdate,
      onPermission: async () => ({ outcome: "cancelled" }),
      onActivity: () => {},
    };
    try {
      await this.openSession("session/load", { sessionId, cwd: this.cwd, mcpServers: [] });
      return true;
    } finally {
      this.turn = undefined;
    }
  }

  async choose(option: SessionOption, value: string): Promise<void> {
    const { sessionId } = this;
    const result =
      option.via === "model"
        ? await this.rpc.request(
            "session/set_model",
            { sessionId, modelId: value },
            SETTING_TIMEOUT_MS,
          )
        : await this.rpc.request(
            "session/set_config_option",
            {
              sessionId,
              configId: option.id,
              ...(option.via === "boolean"
                ? { type: "boolean", value: value === "true" }
                : { value }),
            },
            SETTING_TIMEOUT_MS,
          );
    this.requireAskFirst(result);
    // A model can change which other options there are.
    const next = readSessionOptions(result);
    if (next.length > 0) this.options = next;
    else option.current = value;
  }

  /** Why it can't keep to Ask for approval on this computer, when it says so before a turn. */
  async askProblem(): Promise<string | undefined> {
    return this.rpc instanceof CodexRpc ? this.rpc.askProblem() : undefined;
  }

  /** Whether the next message is for a plan only. Codex has to know it before it is asked. */
  setPlanning(planning: boolean): void {
    if (this.rpc instanceof CodexRpc) this.rpc.planning = planning;
  }

  /** Adds a message to the running turn. False when the agent can't take one now, or never can. */
  addMessage(content: Array<Record<string, unknown>>, onRead: OnMessageRead): boolean {
    return this.rpc instanceof CodexRpc && this.rpc.addMessage(content, onRead);
  }

  /** Settled once the agent was asked for its plan limits, where it reports any. */
  async limitsRead(): Promise<void> {
    if (this.rpc instanceof CodexRpc) await this.rpc.limitsRead;
  }

  /** Drops the conversation that a check made, where the agent can do that. */
  async discardSession(): Promise<void> {
    const { sessionId } = this;
    if (!sessionId) return;
    for (const ability of ["close", "delete"]) {
      if (!isRecord(this.abilities[ability])) continue;
      await this.rpc.request(`session/${ability}`, { sessionId }, 5_000).catch(() => {});
    }
  }

  private async answer(method: string, params: RpcParams): Promise<unknown> {
    // Only CodexRpc asks this way, after it has read the questions: no agent can send it itself.
    if (method === ASK_PERSON && this.rpc instanceof CodexRpc) {
      return (await this.turn?.onQuestions?.(params.questions as AgentQuestions)) ?? null;
    }
    if (method !== "session/request_permission") {
      throw new RpcError(METHOD_NOT_FOUND, "CoWork OS does not offer this.");
    }
    if (!this.turn || params.sessionId !== this.sessionId) {
      return { outcome: { outcome: "cancelled" } };
    }
    return { outcome: await this.turn.onPermission(params) };
  }

  async stop(): Promise<void> {
    this.stopped = true;
    live.delete(this);
    await stopClaude(this.child);
  }
}

/**
 * Two connections with the same key are interchangeable. A conversation keeps the servers it was
 * opened with, so one without the Studio, or with an address that ended, is not used again.
 */
export function connectionKey(
  agent: SavedAgent,
  cwd: string,
  studio?: StudioMcpAccess,
  access: ConnectedAgentAccess = "full",
): string {
  const variables = Object.entries(agent.variables).sort(([a], [b]) => (a < b ? -1 : 1));
  return createHash("sha256")
    .update(
      JSON.stringify([
        agent.id,
        agent.program,
        agent.launch ?? null,
        cwd,
        variables,
        ...(studio ? [studio] : []),
        ...(access === "ask" ? [access] : []),
      ]),
    )
    .digest("hex");
}

const idle = new Map<string, { connection: AgentConnection; timer: NodeJS.Timeout }>();

function dropIdle(taskId: string): AgentConnection | undefined {
  const kept = idle.get(taskId);
  if (!kept) return undefined;
  clearTimeout(kept.timer);
  idle.delete(taskId);
  return kept.connection;
}

/** Keeps the program of a finished turn for the task's next message. */
export function keepConnection(
  taskId: string,
  connection: AgentConnection,
  idleMs = IDLE_MS,
): void {
  connection.turn = undefined;
  const other = dropIdle(taskId);
  if (other && other !== connection) void other.stop();
  const timer = setTimeout(() => void dropIdle(taskId)?.stop(), idleMs);
  timer.unref();
  idle.set(taskId, { connection, timer });
  // The one that waited longest goes first.
  for (const [oldest] of idle) {
    if (idle.size <= MAX_IDLE) break;
    void dropIdle(oldest)?.stop();
  }
}

/** The task's waiting program, unless it ended or was started for something else. */
export function takeConnection(taskId: string, key: string): AgentConnection | undefined {
  const connection = dropIdle(taskId);
  if (!connection) return undefined;
  if (connection.key === key && !connection.rpc.isClosed) return connection;
  void connection.stop();
  return undefined;
}

export async function closeTaskConnection(taskId: string): Promise<void> {
  await dropIdle(taskId)?.stop();
}

/** The person turned the agent off or removed it, so nothing of it may go on. */
export async function closeAgentConnections(agentId: string): Promise<void> {
  for (const [taskId, { connection }] of idle) {
    if (connection.agent.id === agentId) dropIdle(taskId);
  }
  const running = [...live].filter((connection) => connection.agent.id === agentId);
  await Promise.all(running.map((connection) => connection.stop()));
}
