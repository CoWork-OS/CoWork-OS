/**
 * The person's own Codex, over the server that its own apps use (`codex app-server`). To the rest
 * of CoWork it looks like an agent with the Agent Client Protocol: this file says in Codex's words
 * what AgentConnection and the runner ask for, and reports back in theirs.
 *
 * With Ask for approval it works in Codex's read-only sandbox without network, and Codex has to ask
 * before anything leaves it. What the person's settings could answer in their place is switched off
 * for the conversation: trusted hooks, "approve" for tools of servers, plugins, ChatGPT apps, web
 * search and helpers. Saved rules can't be switched off, so CoWork refuses to start with them.
 *
 * Tried with Codex 0.180.0 and a scripted model against settings that allow everything: commands,
 * changed files, typed input and server tools each asked, also in a conversation that was first in
 * Full access. With Full access Codex still asks about every command and changed file, so that
 * CoWork's blocked commands and the person's rules count. CoWork answers those without a card.
 * What a rule saved in Codex allows is the exception: Codex runs it there without a question.
 *
 * A turn that only plans runs in Codex's own Plan mode and always with Ask for approval, whose
 * questions are then all answered with no. Codex stays in that mode until it is told otherwise.
 */
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { randomUUID } from "node:crypto";
import * as os from "node:os";
import * as path from "node:path";
import { isPathStrictlyInside } from "../../utils/path-containment";
import { readQuestions, repliesTo, type AgentAnswers } from "../agent-questions";
import type { OnMessageRead } from "../claude-code/runner";
import {
  earlierUpdates,
  fields,
  isOwnServer,
  itemUpdates,
  plainCommand,
  records,
  serverToolCall,
  typedInput,
} from "./codex-items";
import { findAllowingRules, ruleFolders } from "./codex-rules";
import { connectedAgentErrors } from "./errors";
import type { PlanLimitsReporter } from "./plan-limits";
import {
  AUTH_REQUIRED,
  isRecord,
  METHOD_NOT_FOUND,
  RpcClosedError,
  RpcConnection,
  RpcError,
  text,
  type AgentRpc,
  type RpcHandlers,
  type RpcParams,
} from "./rpc";

type Fields = Record<string, unknown>;

/** How Codex reports its version: "cowork_os/0.180.0 (Mac OS …)". */
const VERSION = /^[^/\s]*\/(\S+)/;
/** Older ones were not tried. */
const ASKS_SINCE = 180;
const INTERRUPT_TIMEOUT_MS = 5_000;
/** Codex asks OpenAI for them, and nothing waits for the answer except a check. */
const LIMITS_TIMEOUT_MS = 15_000;
const LIST_PAGE = 100;
const MAX_MODEL_PAGES = 10;

const ONCE = "once";
const OPTIONS = [
  { optionId: ONCE, name: "Allow once", kind: "allow_once" },
  { optionId: "no", name: "Decline", kind: "reject_once" },
];

/** Switched off with Ask for approval, because each can act or answer without a question. */
const ASK_FIRST_SETTINGS = {
  features: {
    goals: false,
    hooks: false,
    plugins: false,
    apps: false,
    image_generation: false,
    skill_mcp_dependency_install: false,
  },
  agents: { enabled: false },
  web_search: "disabled",
};
/** A goal starts turns by itself after this one, which nobody would see or answer for. */
const FULL_SETTINGS = { features: { goals: false } };

const EFFORT_NAMES: Record<string, string> = { xhigh: "Extra high" };
const effortName = (effort: string): string =>
  EFFORT_NAMES[effort] ?? effort.charAt(0).toUpperCase() + effort.slice(1);

/** CoWork's own update, beside those of the protocol: `addMessage` works from here on. */
export const TAKES_MESSAGES = "takes_messages";
/** And its own request: questions for the person, answered with what they chose, or with nothing. */
export const ASK_PERSON = "cowork/ask_person";

const ASK_IN_REPLY = "(CoWork OS can't show this question. Ask it in your reply instead.)";
const NO_ANSWER = "(The user didn't answer. Go on with a safe default, or ask in your reply.)";

export function codexAskProblem(
  version: string | undefined,
  otherwise = "choose Full access",
): string | undefined {
  const [, major, minor] = /^(\d+)\.(\d+)\./.exec(version ?? "") ?? [];
  if (Number(major) === 0 && Number(minor) >= ASKS_SINCE) return undefined;
  return `CoWork OS knows how to make it ask in version 0.${ASKS_SINCE} and later 0.x versions, not in ${version || "one without a number"}. Update it, or ${otherwise}.`;
}

const shownPath = (file: string): string =>
  isPathStrictlyInside(os.homedir(), file)
    ? path.join("~", path.relative(os.homedir(), file))
    : file;

export class CodexRpc implements AgentRpc {
  private readonly rpc: RpcConnection;
  private codexHome = "";
  private version: string | undefined;
  /** The conversation. Helpers have others, in the same program. */
  private thread = "";
  private ruleFolders: string[] = [];
  private models: Fields[] | undefined;
  private using = { model: "", effort: "", tier: "" };
  /** What was chosen here, sent with every message. */
  private readonly chosen: { model?: string; effort?: string; serviceTierForTurn?: string } = {};

  /** The next message is for a plan only. Set before the conversation is opened. */
  planning = false;
  /** Whether the conversation is in Codex's Plan mode. */
  private inPlanMode = false;
  private running: { resolve: (turn: Fields) => void; reject: (error: Error) => void } | undefined;
  private turnId = "";
  private stopping = false;
  /** Codex leaves the command of a stopped turn running, so the program ends with that turn. */
  private spent = false;
  private readonly items = new Map<string, Fields>();
  private readonly helpers = new Map<string, string>();
  private readonly streamed = new Set<string>();
  /** Actions somebody said yes to: changed files by id, server tools by name and how often. */
  private readonly allowed = new Map<string, number>();
  private nextCall = 0;
  /** Messages added to the turn that Codex has not read yet, by the id they were sent with. */
  private readonly unread = new Map<string, OnMessageRead>();
  /** Settled once the plan limits were asked for. It never fails. */
  limitsRead: Promise<void> = Promise.resolve();

  constructor(
    child: ChildProcessWithoutNullStreams,
    private readonly handlers: RpcHandlers,
    private readonly stop: () => void,
    private readonly name: string,
    /** Codex has to ask before every change. */
    private readonly ask: boolean,
    private readonly limits: PlanLimitsReporter,
  ) {
    this.rpc = new RpcConnection(
      child,
      {
        onActivity: handlers.onActivity,
        onRequest: (method, params) => this.answer(method, params),
        onNotification: (method, params) => this.onNotification(method, params),
      },
      () => {
        this.running?.reject(new RpcClosedError(true));
        stop();
      },
    );
    const ended = () => this.running?.reject(new RpcClosedError());
    child.once("error", ended);
    child.once("close", ended);
  }

  get isClosed(): boolean {
    return this.rpc.isClosed || this.spent;
  }

  notify(method: string, _params: RpcParams): void {
    if (method !== "session/cancel") return;
    this.stopping = true;
    this.spent = true;
    if (this.turnId) this.interrupt(this.thread, this.turnId);
  }

  async request(method: string, params: RpcParams, timeoutMs?: number): Promise<unknown> {
    switch (method) {
      case "initialize":
        return this.initialize(timeoutMs);
      case "session/new":
        return this.open(undefined, params, timeoutMs);
      case "session/resume":
        return this.open(text(params.sessionId), params, timeoutMs);
      case "session/load":
        return this.replay(text(params.sessionId), timeoutMs);
      case "session/list":
        return this.list(text(params.cursor), timeoutMs);
      case "session/set_config_option":
        return this.choose(text(params.configId), text(params.value));
      case "session/prompt":
        return this.prompt(records(params.prompt));
      default:
        throw new RpcError(METHOD_NOT_FOUND, `Codex has nothing like ${method}.`);
    }
  }

  private async initialize(timeoutMs?: number): Promise<unknown> {
    const clientInfo = { name: "cowork_os", title: "CoWork OS", version: "1" };
    const answer = fields(
      await this.rpc.request(
        "initialize",
        // Codex takes its Plan mode only from a client that says this.
        { clientInfo, capabilities: { experimentalApi: true } },
        timeoutMs,
      ),
    );
    this.rpc.notify("initialized", {});
    this.codexHome = text(answer.codexHome);
    this.version = VERSION.exec(text(answer.userAgent))?.[1];
    return {
      protocolVersion: 1,
      agentInfo: { name: "codex", version: this.version ?? "" },
      agentCapabilities: {
        loadSession: true,
        promptCapabilities: { image: true },
        mcpCapabilities: { http: true },
        sessionCapabilities: { resume: {}, list: {} },
      },
    };
  }

  // ---- The conversation --------------------------------------------------------------------

  private async open(
    earlier: string | undefined,
    params: RpcParams,
    timeoutMs?: number,
  ): Promise<unknown> {
    const { account, requiresOpenaiAuth } = fields(
      await this.rpc.request("account/read", { refreshToken: false }, timeoutMs),
    );
    const hasPlan = fields(account).type === "chatgpt";
    if (!hasPlan) this.limits.replace(undefined);
    if (requiresOpenaiAuth === true && !isRecord(account)) throw new RpcError(AUTH_REQUIRED, "");
    this.models ??= await this.readModels(timeoutMs);
    const { cwd } = params;
    const settings = await this.readSettings(text(cwd), timeoutMs);
    if (this.ask) await this.requireNoAllowingRules();
    const common = {
      cwd,
      approvalPolicy: this.ask ? "on-request" : "untrusted",
      approvalsReviewer: "user",
      // Starting with more would mark the folder as trusted in Codex. Each message says what it may.
      sandbox: "read-only",
      config: this.conversationSettings(fields(settings.config), records(params.mcpServers)),
    };
    const result = fields(
      earlier
        ? await this.rpc.request(
            "thread/resume",
            { ...common, threadId: earlier, excludeTurns: true },
            timeoutMs,
          )
        : await this.rpc.request("thread/start", common, timeoutMs),
    );
    if (this.ask) this.requireAsking(result);
    this.thread = text(fields(result.thread).id);
    this.inPlanMode = fields(result.collaborationMode).mode === "plan";
    this.using = {
      model: text(result.model),
      effort: text(result.reasoningEffort),
      tier: text(result.serviceTier),
    };
    if (hasPlan) this.limitsRead = this.readLimits();
    return { sessionId: this.thread, configOptions: this.options() };
  }

  private async readLimits(): Promise<void> {
    try {
      // For the provider of this conversation, which the settings of a project can change.
      const params = { threadId: this.thread };
      this.limits.replace(
        fields(await this.rpc.request("account/rateLimits/read", params, LIMITS_TIMEOUT_MS)),
      );
    } catch {
      // It has none to report, or couldn't ask for them. Older figures keep their time.
    }
  }

  private async readSettings(cwd: string, timeoutMs?: number): Promise<Fields> {
    const settings = fields(
      await this.rpc.request("config/read", { includeLayers: true, cwd }, timeoutMs),
    );
    this.ruleFolders = ruleFolders(settings, this.codexHome);
    return settings;
  }

  /** What is different from the person's own settings, for this conversation only. */
  private conversationSettings(own: Fields, offered: Fields[]): Fields {
    const servers: Fields = {};
    for (const [name, raw] of Object.entries(fields(own.mcp_servers))) {
      const { default_tools_approval_mode: decided, tools } = fields(raw);
      if (this.ask) {
        const each = Object.keys(fields(tools)).map((tool) => [tool, { approval_mode: "prompt" }]);
        servers[name] = {
          default_tools_approval_mode: "prompt",
          ...(each.length > 0 ? { tools: Object.fromEntries(each) } : {}),
        };
      } else if (!text(decided)) {
        // As in Codex's own full access, unless the person decided about this server.
        servers[name] = { default_tools_approval_mode: "approve" };
      }
    }
    for (const server of offered) {
      const headers = records(server.headers).map(({ name, value }) => [text(name), text(value)]);
      servers[text(server.name)] = {
        url: text(server.url),
        http_headers: Object.fromEntries(headers),
        // CoWork answers for its own server, and sees each call this way.
        default_tools_approval_mode: "prompt",
      };
    }
    return {
      ...(this.ask ? ASK_FIRST_SETTINGS : FULL_SETTINGS),
      mcp_servers: servers,
    };
  }

  /** Why Codex can't keep to Ask for approval in the folder of the last conversation. */
  async askProblem(): Promise<string | undefined> {
    const otherwise = this.planning ? "choose Do" : "choose Full access";
    const problem = codexAskProblem(this.version, otherwise);
    if (problem) return problem;
    const file = await findAllowingRules(this.ruleFolders);
    return file
      ? `rules saved in ${shownPath(file)} let commands run without asking. Remove them from that file, or ${otherwise}.`
      : undefined;
  }

  private async requireNoAllowingRules(): Promise<void> {
    const problem = await this.askProblem();
    if (problem) throw this.cannotAsk(problem);
  }

  private cannotAsk(why: string): Error {
    return this.planning
      ? connectedAgentErrors.cannotPlanHere(this.name, why)
      : connectedAgentErrors.cannotAskFirst(this.name, why);
  }

  /** What it answers has to say that it will ask. Without that, nothing is sent to it. */
  private requireAsking(result: Fields): void {
    const sandbox = fields(result.sandbox);
    if (
      result.approvalPolicy === "on-request" &&
      result.approvalsReviewer === "user" &&
      sandbox.type === "readOnly" &&
      sandbox.networkAccess === false
    ) {
      return;
    }
    throw this.cannotAsk(
      `it did not confirm that it will ask before every change. Choose ${this.planning ? "Do" : "Full access"}, or pick another model.`,
    );
  }

  private async list(cursor: string, timeoutMs?: number): Promise<unknown> {
    const answer = fields(
      await this.rpc.request(
        "thread/list",
        { limit: LIST_PAGE, sortKey: "updated_at", ...(cursor ? { cursor } : {}) },
        timeoutMs,
      ),
    );
    return {
      sessions: records(answer.data).map((thread) => ({
        sessionId: text(thread.id),
        cwd: text(thread.cwd),
        title: text(thread.name) || text(thread.preview),
        ...(typeof thread.updatedAt === "number"
          ? { updatedAt: new Date(thread.updatedAt * 1_000).toISOString() }
          : {}),
      })),
      nextCursor: answer.nextCursor,
    };
  }

  /** Only reads the messages. The conversation itself is not opened. */
  private async replay(threadId: string, timeoutMs?: number): Promise<unknown> {
    const answer = fields(
      await this.rpc.request("thread/read", { threadId, includeTurns: true }, timeoutMs),
    );
    for (const update of earlierUpdates(fields(answer.thread).turns)) {
      this.handlers.onNotification("session/update", { sessionId: threadId, update });
    }
    return {};
  }

  // ---- Its models --------------------------------------------------------------------------

  private async readModels(timeoutMs?: number): Promise<Fields[]> {
    const models: Fields[] = [];
    let cursor = "";
    try {
      for (let page = 0; page < MAX_MODEL_PAGES; page += 1) {
        const answer = fields(
          await this.rpc.request("model/list", cursor ? { cursor } : {}, timeoutMs),
        );
        models.push(...records(answer.data));
        cursor = text(answer.nextCursor);
        if (!cursor) break;
      }
    } catch (error) {
      if (!(error instanceof RpcError)) throw error;
      // It still works with the model of its settings.
    }
    return models;
  }

  private modelInUse(): Fields {
    return this.models?.find((model) => text(model.model) === this.using.model) ?? {};
  }

  private options(): Fields[] {
    const { model, effort, tier } = this.using;
    const listed = (this.models ?? [])
      .filter((entry) => entry.hidden !== true || text(entry.model) === model)
      .map((entry) => ({
        value: text(entry.model),
        name: text(entry.displayName),
        description: text(entry.description),
      }));
    // A model that only the person's settings name.
    if (model && !listed.some(({ value }) => value === model)) {
      listed.unshift({ value: model, name: model, description: "" });
    }
    const known = this.modelInUse();
    const efforts = records(known.supportedReasoningEfforts).map((entry) => ({
      value: text(entry.reasoningEffort),
      name: effortName(text(entry.reasoningEffort)),
      description: text(entry.description),
    }));
    const tiers = records(known.serviceTiers).map((entry) => ({
      value: text(entry.id),
      name: text(entry.name),
      description: text(entry.description),
    }));
    const select = { type: "select" };
    return [
      {
        ...select,
        id: "model",
        category: "model",
        name: "Model",
        currentValue: model,
        options: listed,
      },
      {
        ...select,
        id: "reasoning_effort",
        category: "thought_level",
        name: "Reasoning",
        currentValue: effort || text(known.defaultReasoningEffort),
        options: efforts,
      },
      {
        ...select,
        id: "speed",
        category: "speed",
        name: "Speed",
        currentValue: tier || text(known.defaultServiceTier) || "default",
        options: tiers.length > 0 ? [{ value: "default", name: "Standard" }, ...tiers] : [],
      },
    ];
  }

  private choose(id: string, value: string): unknown {
    if (id === "model") {
      this.chosen.model = this.using.model = value;
      const model = this.modelInUse();
      const offers = (list: unknown, key: string, wanted: string) =>
        records(list).some((entry) => entry[key] === wanted);
      // What the last model could do and this one can't goes back to this one's own.
      if (!offers(model.supportedReasoningEfforts, "reasoningEffort", this.using.effort)) {
        this.using.effort = text(model.defaultReasoningEffort);
        this.chosen.effort = this.using.effort || undefined;
      }
      if (!offers(model.serviceTiers, "id", this.using.tier)) {
        this.using.tier = "";
        this.chosen.serviceTierForTurn = undefined;
      }
    } else if (id === "reasoning_effort") {
      this.chosen.effort = this.using.effort = value;
    } else if (id === "speed") {
      this.chosen.serviceTierForTurn = this.using.tier = value;
    } else {
      throw new RpcError(METHOD_NOT_FOUND, `Codex has no option ${id}.`);
    }
    return { configOptions: this.options() };
  }

  // ---- One turn ----------------------------------------------------------------------------

  private async prompt(content: Fields[]): Promise<unknown> {
    // One could have been saved in a terminal since the last message.
    if (this.ask) await this.requireNoAllowingRules();
    this.turnId = "";
    this.items.clear();
    this.streamed.clear();
    this.allowed.clear();
    const ended = new Promise<Fields>((resolve, reject) => {
      this.running = { resolve, reject };
    });
    ended.catch(() => {}); // Also when the message is refused before anyone waits for it.
    try {
      const started = fields(
        await this.rpc.request("turn/start", {
          threadId: this.thread,
          input: userInput(content),
          approvalPolicy: this.ask ? "on-request" : "untrusted",
          approvalsReviewer: "user",
          sandboxPolicy: this.ask
            ? { type: "readOnly", networkAccess: false }
            : { type: "dangerFullAccess" },
          ...this.chosen,
          ...this.modeForTurn(),
        }),
      );
      this.inPlanMode = this.planning;
      this.turnId = text(fields(started.turn).id);
      if (this.stopping) this.interrupt(this.thread, this.turnId);
      else this.report({ sessionUpdate: TAKES_MESSAGES });
      const { status, error } = await ended;
      if (status === "failed") throw turnError(fields(error));
      return { stopReason: this.stopping ? "cancelled" : "end_turn" };
    } finally {
      this.running = undefined;
      for (const id of this.unread.keys()) this.settleMessage(id, false);
      // Nobody would see what they do from here on, or answer them.
      for (const [thread, turn] of this.helpers) this.interrupt(thread, turn);
      this.helpers.clear();
    }
  }

  /** Its settings count instead of those beside it. Without a mode Codex stays in the last one. */
  private modeForTurn(): Fields {
    if (!this.planning && !this.inPlanMode) return {};
    const { model, effort } = this.using;
    const settings = { model, reasoning_effort: effort || null, developer_instructions: null };
    return { collaborationMode: { mode: this.planning ? "plan" : "default", settings } };
  }

  /**
   * Adds a message to the running turn. Codex reads it as soon as it can and says so. False
   * when the turn takes none now; otherwise `onRead` tells whether it was read before the end.
   */
  addMessage(content: Fields[], onRead: OnMessageRead): boolean {
    if (!this.running || !this.turnId || this.stopping) return false;
    const clientUserMessageId = randomUUID();
    this.unread.set(clientUserMessageId, onRead);
    this.rpc
      .request("turn/steer", {
        threadId: this.thread,
        // Refused when that turn ended meanwhile.
        expectedTurnId: this.turnId,
        clientUserMessageId,
        input: userInput(content),
      })
      .catch(() => this.settleMessage(clientUserMessageId, false));
    return true;
  }

  private settleMessage(id: string, read: boolean): void {
    const onRead = this.unread.get(id);
    this.unread.delete(id);
    onRead?.(read);
  }

  private interrupt(threadId: string, turnId: string): void {
    this.rpc.request("turn/interrupt", { threadId, turnId }, INTERRUPT_TIMEOUT_MS).catch(() => {}); // It ended by itself, or the program is stopped anyway.
  }

  private report(update: Fields): void {
    this.handlers.onNotification("session/update", { sessionId: this.thread, update });
  }

  private onNotification(method: string, params: RpcParams): void {
    if (method === "account/rateLimits/updated") {
      return this.limits.merge(params.rateLimits);
    }
    if (!this.running) return;
    const threadId = text(params.threadId);
    const own = threadId === this.thread;
    const itemId = text(params.itemId);
    switch (method) {
      case "turn/started":
        if (!own && threadId) this.helpers.set(threadId, text(fields(params.turn).id));
        return;
      case "turn/completed":
        if (own) this.running.resolve(fields(params.turn));
        else this.helpers.delete(threadId);
        return;
      case "thread/tokenUsage/updated": {
        const { last, modelContextWindow: size } = fields(params.tokenUsage);
        const used = fields(last).totalTokens;
        if (own && size) this.report({ sessionUpdate: "usage_update", used, size });
        return;
      }
      case "item/started":
        return this.onItem(fields(params.item), false, own);
      case "item/completed":
        return this.onItem(fields(params.item), true, own);
      case "item/fileChange/patchUpdated": {
        const item = this.items.get(itemId);
        if (item) this.items.set(itemId, { ...item, changes: params.changes });
        return;
      }
      // Only the conversation itself speaks to the person. A helper's steps are shown, not its words.
      case "item/agentMessage/delta":
      case "item/plan/delta":
        if (own) this.say("agent_message_chunk", itemId, text(params.delta));
        return;
      case "item/reasoning/summaryTextDelta":
      case "item/reasoning/textDelta": {
        const part = String(params.summaryIndex ?? params.contentIndex ?? "");
        if (own) this.say("agent_thought_chunk", `${itemId}:${part}`, text(params.delta));
      }
    }
  }

  private say(sessionUpdate: string, messageId: string, piece: string): void {
    this.streamed.add(messageId);
    this.report({ sessionUpdate, messageId, content: { type: "text", text: piece } });
  }

  private onItem(item: Fields, done: boolean, own: boolean): void {
    const id = text(item.id);
    if (item.type === "userMessage") {
      if (own) this.settleMessage(text(item.clientId), true);
      return;
    }
    if (item.type === "agentMessage" || item.type === "plan") {
      if (own && done && !this.streamed.has(id))
        this.say("agent_message_chunk", id, text(item.text));
      return;
    }
    if (done) this.items.delete(id);
    else this.items.set(id, item);
    for (const update of itemUpdates(item, done)) this.report(update);
    if (done && this.ask) this.checkThatItAsked(item);
  }

  /** Too late to prevent it, so the turn ends and the person is told. */
  private checkThatItAsked(item: Fields): void {
    if (item.status !== "completed") return;
    const file = item.type === "fileChange";
    if (!file && (item.type !== "mcpToolCall" || isOwnServer(item))) return;
    const key = file ? text(item.id) : toolKey(text(item.server), text(item.tool));
    const left = this.allowed.get(key) ?? 0;
    if (left > 0) {
      this.allowed.set(key, left - 1);
      return;
    }
    const what = file
      ? `changed ${text(records(item.changes)[0]?.path) || "a file"}`
      : `used ${text(item.tool)} of ${text(item.server)}`;
    this.running?.reject(
      connectedAgentErrors.askedTooLate(this.name, `${what} without asking`, this.planning),
    );
    this.stop();
  }

  // ---- What it asks ------------------------------------------------------------------------

  /** One yes is for one action: an answer that Codex would remember is never given. */
  /** `patch` names all parts of the patch it belongs to, and whether more questions follow. */
  private async isAllowed(
    toolCall: Fields,
    patch?: { parts: Fields[]; more: boolean },
  ): Promise<boolean> {
    const answer = fields(
      await this.handlers.onRequest("session/request_permission", {
        sessionId: this.thread,
        toolCall,
        ...patch,
        options: OPTIONS,
      }),
    );
    return fields(answer.outcome).optionId === ONCE;
  }

  private remember(key: string): void {
    this.allowed.set(key, (this.allowed.get(key) ?? 0) + 1);
  }

  private async answer(method: string, params: RpcParams): Promise<unknown> {
    switch (method) {
      case "item/commandExecution/requestApproval":
        return { decision: (await this.isAllowed(this.commandOf(params))) ? "accept" : "decline" };
      case "item/fileChange/requestApproval":
        return { decision: (await this.allowsFiles(params)) ? "accept" : "decline" };
      case "mcpServer/elicitation/request": {
        const yes = await this.allowsServerTool(params);
        return { action: yes ? "accept" : "decline", content: yes ? {} : null, _meta: null };
      }
      case "item/permissions/requestApproval":
        // More rights for everything that follows. CoWork says yes to one action at a time.
        return { permissions: {}, scope: "turn" };
      case "item/tool/requestUserInput":
        return { answers: await this.askPerson(records(params.questions)) };
      default:
        throw new RpcError(METHOD_NOT_FOUND, "CoWork OS does not offer this.");
    }
  }

  private async askPerson(asked: Fields[]): Promise<Fields> {
    const questions = readQuestions(asked, "codex_question_");
    const answers = questions && (await this.handlers.onRequest(ASK_PERSON, { questions }));
    const replies = questions && repliesTo(questions, fields(answers) as AgentAnswers);
    const instead = questions ? NO_ANSWER : ASK_IN_REPLY;
    return Object.fromEntries(
      asked.map(({ id }, index) => [text(id), { answers: [replies?.[index] || instead] }]),
    );
  }

  private commandOf(params: RpcParams): Fields {
    const { host, protocol } = fields(params.networkApprovalContext);
    const toolCallId = text(params.approvalId) || text(params.itemId);
    const description = text(params.reason);
    if (text(host)) {
      const url = `${text(protocol) || "https"}://${text(host)}`;
      return { toolCallId, kind: "fetch", title: "Reach a host", rawInput: { url } };
    }
    const item = this.items.get(text(params.itemId)) ?? {};
    // What is typed into a running shell can be a command too, so the same rules answer for it.
    const command =
      typedInput(text(params.command)) ?? plainCommand(text(params.command) || text(item.command));
    const cwd = text(params.cwd) || text(item.cwd);
    return {
      toolCallId,
      kind: "execute",
      title: command || "Run a command",
      rawInput: { command, cwd, ...(description ? { description } : {}) },
    };
  }

  private async allowsFiles(params: RpcParams): Promise<boolean> {
    const itemId = text(params.itemId);
    const item = this.items.get(itemId);
    const updates = item ? itemUpdates(item, false) : [];
    // Without the files there is nothing to decide on, and a folder would be for later changes too.
    if (updates.length === 0 || text(params.grantRoot)) return false;
    for (const [index, update] of updates.entries()) {
      const patch = { parts: updates, more: index < updates.length - 1 };
      if (!(await this.isAllowed(update, patch))) return false;
    }
    // It could have changed while a card was open.
    if (JSON.stringify(this.items.get(itemId)?.changes) !== JSON.stringify(item?.changes)) {
      return false;
    }
    this.remember(itemId);
    return true;
  }

  private async allowsServerTool(params: RpcParams): Promise<boolean> {
    const { codex_approval_kind: kind, tool_name: tool, tool_params: args } = fields(params._meta);
    const server = text(params.serverName);
    // A server's own form or page is not a question about an action.
    if (kind !== "mcp_tool_call" || !server || !text(tool)) return false;
    const same = [...this.items.values()].find(
      (item) =>
        item.type === "mcpToolCall" &&
        item.server === server &&
        item.tool === tool &&
        JSON.stringify(item.arguments ?? {}) === JSON.stringify(args ?? {}),
    );
    const toolCallId = text(same?.id) || `tool-${(this.nextCall += 1)}`;
    if (!(await this.isAllowed({ toolCallId, ...serverToolCall(server, text(tool), args) }))) {
      return false;
    }
    this.remember(toolKey(server, text(tool)));
    return true;
  }
}

const userInput = (content: Fields[]): Fields[] =>
  content.map((part) =>
    part.type === "image"
      ? { type: "image", url: `data:${text(part.mimeType)};base64,${text(part.data)}` }
      : { type: "text", text: text(part.text), text_elements: [] },
  );

const toolKey = (server: string, tool: string): string => JSON.stringify([server, tool]);

function turnError(error: Fields): RpcError {
  const signedOut = error.codexErrorInfo === "unauthorized";
  return new RpcError(signedOut ? AUTH_REQUIRED : 0, text(error.message) || "it gave no reason.");
}
