/**
 * Runs one task's turns in an agent the person added, over the Agent Client Protocol. It has the
 * same shape as ClaudeCodeRunner, so the executor treats both alike (docs/connected-agents.md).
 */
import { isDeepStrictEqual } from "node:util";
import {
  optionsForModel,
  type ConnectedAgentAccess,
  type ConnectedAgentChoices,
} from "../../../shared/connected-agents";
import type { Workspace } from "../../../shared/types";
import type { StudioMcpAccess } from "../../studio/crew/bridge";
import { AgentFileChanges } from "../../turn-changes/agent-file-changes";
import { createLogger } from "../../utils/logger";
import {
  recreateMissingTempWorkspaceDirectorySync,
  TEMP_FOLDER_LOST_MESSAGE,
  TEMP_FOLDER_LOST_NOTE,
} from "../../utils/temp-workspace";
import type { AcpxPromptResult } from "../AcpxRuntimeRunner";
import type { AskQuestions } from "../agent-questions";
import type { LocateOptions } from "../claude-code/locate";
import { stopCommand } from "../claude-code/process";
import type { OnMessageRead } from "../claude-code/runner";
import type { LLMImageContent } from "../llm/types";
import { TAKES_MESSAGES } from "./codex-rpc";
import {
  AgentConnection,
  closeTaskConnection,
  connectionKey,
  describeFailure,
  keepConnection,
  takeConnection,
} from "./connection";
import { AskFirstWatch, asPlainMessage } from "./ask-first";
import { ConnectedAgentError, connectedAgentErrors } from "./errors";
import { applyChoices } from "./options";
import {
  decideAgentPermission,
  permissionOutcome,
  type AgentQuestion,
  type AgentVerdict,
} from "./permission";
import { programOf } from "./programs";
import { isRecord, RpcClosedError, text, type RpcParams } from "./rpc";
import type { SharedToolsForAgent } from "./shared-tools";
import type { SavedAgent } from "./settings";
import { AgentTurn } from "./turn";

const log = createLogger("ConnectedAgents");

/** Nothing arrived for this long, with no question open: it hangs. */
const IDLE_TIMEOUT_MS = 30 * 60_000;
/** How long the agent may take to end a turn the person stopped. */
const CANCEL_WAIT_MS = 5_000;
const PHASE = "connected_agent";

/** The Studio's tools for one agent, and the turn in which they answer. */
export interface StudioForAgent {
  access: StudioMcpAccess;
  briefing?: () => Promise<string>;
  /** `check` runs before every call; the returned function ends the turn. */
  openTurn: (check: () => void) => () => void;
}

export interface ConnectedAgentRunnerInput {
  taskId: string;
  /** Read again for every request, so a change of access counts at once. */
  getWorkspace: () => Workspace;
  /** The saved agent as it is now; undefined when it was removed. */
  getAgent: () => SavedAgent | undefined;
  /** What the task's access lets this agent do now. Throws when it may not run at all. */
  getAccess: () => ConnectedAgentAccess;
  getChoices: () => ConnectedAgentChoices;
  /** Whether the turn that starts now only plans. */
  isPlanning?: () => boolean;
  emitEvent: (type: string, payload: Record<string, unknown>) => void;
  /** With "ask" the person answers every question, whatever their rules allow. */
  ask: (
    question: AgentQuestion,
    signal: AbortSignal,
    access: ConnectedAgentAccess,
  ) => Promise<boolean>;
  /** Questions of the agent's own, on CoWork's card. Without it nobody answers them. */
  askQuestions?: AskQuestions;
  loadSessionId: (agentId: string) => string | undefined;
  saveSessionId: (agentId: string, sessionId: string) => void;
  /** What was said in this session before the message being sent. "" for nothing. */
  earlierConversation: () => string;
  /** The Studio's tools when the session is an agent of a film's crew; asked for every turn. */
  getStudio?: () => Promise<StudioForAgent | null>;
  /** The person's connectors and skills, when they share them with this agent. */
  getShared?: (turn: {
    oneAtATime: <T>(action: () => Promise<T>) => Promise<T>;
  }) => Promise<SharedToolsForAgent | null>;
  /** A message can be added to the turn from now on. */
  onReady?: () => void;
  env?: NodeJS.ProcessEnv;
  locate?: LocateOptions;
  timeouts?: { idleMs?: number; keepMs?: number; cancelMs?: number };
}

interface ActiveTurn {
  abort: AbortController;
  /** How the program was started. A later change of the access can end what it may do, not widen it. */
  access: ConnectedAgentAccess;
  /** Nothing it asks for is allowed, and CoWork offers it no tools. */
  planning: boolean;
  /** The model and options the turn runs with. */
  choices?: ConnectedAgentChoices;
  connection?: AgentConnection;
  turn?: AgentTurn;
  /** What the agent changes in its files, for Undo. */
  changes?: AgentFileChanges;
  /** From here on the tools CoWork offers take no more calls of this turn. */
  endStudio?: () => void;
  /** CoWork shows one card at a time in a task. */
  oneAtATime: <T>(action: () => Promise<T>) => Promise<T>;
  /** The last request of the turn was refused. */
  refused?: boolean;
  /** Something happened in the turn. */
  touch?: () => void;
}

function cardQueue(): ActiveTurn["oneAtATime"] {
  let queue: Promise<unknown> = Promise.resolve();
  return (action) => {
    const next = queue.then(action, action);
    queue = next.catch(() => {});
    return next;
  };
}

export class ConnectedAgentRunner {
  /** "stopped": the person stopped the turn after it was let through and before it began. */
  private admitted: "no" | "yes" | "stopped" = "no";
  /** The first turn of a session has nothing before it. */
  private first = false;
  private active: ActiveTurn | null = null;

  constructor(private readonly input: ConnectedAgentRunnerInput) {}

  /** Lets exactly one prompt() through. Call it only after admitConnectedAgentTurn has passed. */
  admitTurn(first = false): void {
    this.admitted = "yes";
    this.first = first;
  }

  async createSession(): Promise<AcpxPromptResult> {
    return { assistantText: "" };
  }

  async ensureSession(): Promise<AcpxPromptResult> {
    return { assistantText: "" };
  }

  hasConversation(): boolean {
    const agent = this.input.getAgent();
    return Boolean(agent && this.input.loadSessionId(agent.id));
  }

  async cancel(): Promise<void> {
    const { active } = this;
    if (!active) {
      if (this.admitted === "yes") this.admitted = "stopped";
      return;
    }
    active.abort.abort();
    active.endStudio?.();
    // Before the turn began there is nothing to end politely.
    if (!active.turn) await active.connection?.stop();
  }

  /** Ends a running turn. After a finished one the program stays for the next message. */
  async closeSession(): Promise<void> {
    await this.cancel();
  }

  /** Ends one command of the running turn. The agent sees that it was stopped and goes on. */
  async stopCommand(id: string, force = false): Promise<boolean> {
    const pid = this.active?.connection?.child.pid;
    const commands = this.active?.turn?.commands;
    const command = commands?.commandOf(id);
    if (!pid || !commands || command === undefined) return false;
    return stopCommand(pid, command, force, undefined, commands.othersThan(id));
  }

  /** Whether messages can be added to a running turn of this agent at all. */
  get takesMessages(): boolean {
    const agent = this.input.getAgent();
    return agent !== undefined && programOf(agent).protocol === "codex";
  }

  /**
   * Adds a message to the running turn. The agent reads it as soon as it can. False when the
   * turn takes none now; otherwise `onRead` tells whether it was read before the turn ended.
   */
  addMessage(prompt: string, images: readonly LLMImageContent[], onRead: OnMessageRead): boolean {
    const { active } = this;
    const { connection, turn } = active ?? {};
    if (!active || !connection || !turn || active.abort.signal.aborted) return false;
    if (images.length > 0 && !connection.takesImages) return false;
    if (!this.input.getAgent()?.enabled || !this.isSetAs(active)) return false;
    const content = [
      { type: "text", text: active.access === "ask" ? asPlainMessage(prompt) : prompt },
      ...images.map(({ data, mimeType }) => ({ type: "image", data, mimeType })),
    ];
    return connection.addMessage(content, (read) => {
      if (read) turn.messageRead();
      onRead(read);
    });
  }

  /**
   * A turn keeps the access, model and options it began with. A message sent after a change of
   * one is for the next turn.
   */
  private isSetAs({ access, choices, planning }: ActiveTurn): boolean {
    try {
      return (
        this.accessFor(planning) === access && isDeepStrictEqual(this.input.getChoices(), choices)
      );
    } catch {
      return false;
    }
  }

  /** A plan is made with Ask for approval also in Full access: only what is asked can be refused. */
  private accessFor(planning: boolean): ConnectedAgentAccess {
    const access = this.input.getAccess();
    return planning ? "ask" : access;
  }

  async prompt(prompt: string, images: readonly LLMImageContent[] = []): Promise<AcpxPromptResult> {
    const { admitted } = this;
    this.admitted = "no";
    const agent = this.requireAgent();
    if (admitted === "stopped") return { assistantText: "", stopReason: "cancelled" };
    if (admitted === "no") throw connectedAgentErrors.notPersonStarted(agent.name);
    if (this.active) throw connectedAgentErrors.startup(agent.name, "another turn still runs.");
    const planning = this.input.isPlanning?.() === true;
    const active: ActiveTurn = {
      abort: new AbortController(),
      access: this.accessFor(planning),
      planning,
      oneAtATime: cardQueue(),
    };
    this.active = active;
    try {
      return await this.runTurn(agent, prompt, images, active);
    } catch (error) {
      await active.connection?.stop();
      if (active.abort.signal.aborted) return { assistantText: "", stopReason: "cancelled" };
      this.requireAgent(); // Turned off or removed meanwhile, which ended it.
      if (error instanceof RpcClosedError) throw connectedAgentErrors.crashed(agent.name);
      throw describeFailure(agent.name, error);
    } finally {
      active.endStudio?.();
      active.turn?.stop();
      const context = active.turn?.takeSize();
      // Only for the meter: it counts no model call, so it is not a usage event.
      if (context) {
        this.input.emitEvent("log", {
          message: "The agent reported the size of its conversation.",
          agentId: agent.id,
          context,
        });
      }
      await active.changes?.settle();
      if (this.active === active) this.active = null;
    }
  }

  private requireAgent(): SavedAgent {
    const agent = this.input.getAgent();
    if (!agent) throw connectedAgentErrors.unknown();
    if (!agent.enabled) throw connectedAgentErrors.disabled(agent.name);
    return agent;
  }

  /** A program that was started without asking first can't begin to ask in the middle of a turn. */
  private assertAccess(started: ConnectedAgentAccess): void {
    if (this.input.getAccess() === "ask" && started === "full") {
      throw new Error("The session's access changed to Ask for approval.");
    }
  }

  private say(message: string): void {
    this.input.emitEvent("progress_update", { phase: PHASE, message, state: "active" });
  }

  /** The Studio's tools for this turn. Without an answer the turn still runs, and says so. */
  private async studioForTurn(
    agent: SavedAgent,
  ): Promise<StudioForAgent | "no answer" | undefined> {
    try {
      return (await this.input.getStudio?.()) ?? undefined;
    } catch (error) {
      log.warn("Could not ask the Studio about this session:", error);
      this.say(`The Studio did not answer, so ${agent.name} works without its tools this time.`);
      return "no answer";
    }
  }

  private async runTurn(
    agent: SavedAgent,
    prompt: string,
    images: readonly LLMImageContent[],
    active: ActiveTurn,
  ): Promise<AcpxPromptResult> {
    const { taskId } = this.input;
    const { signal } = active.abort;
    const { access, planning } = active;
    const { isTemp, path: cwd } = this.input.getWorkspace();
    if (isTemp && recreateMissingTempWorkspaceDirectorySync(cwd)) {
      // A program that is still in the lost folder can't work.
      await closeTaskConnection(taskId);
      this.say(TEMP_FOLDER_LOST_MESSAGE);
      prompt = `${TEMP_FOLDER_LOST_NOTE}\n\n${prompt}`;
    }

    const asked = planning ? undefined : await this.studioForTurn(agent);
    const studio = asked === "no answer" ? undefined : asked;
    // A crew works with the project's own tools only, also when the Studio could not say whether
    // this session is in one.
    const shared =
      asked || planning
        ? null
        : await this.input.getShared?.({ oneAtATime: active.oneAtATime }).catch((error) => {
            log.warn("Could not offer connectors and skills:", error);
            this.say(`${agent.name} works without your connectors and skills this time.`);
            return null;
          });
    if (signal.aborted) throw new RpcClosedError();
    // The program calls them by itself, so the access is checked here and not only on its cards.
    const offered = studio ?? shared ?? undefined;
    active.endStudio = offered?.openTurn(() => {
      active.touch?.();
      this.assertAccess(access);
    });
    let connection = takeConnection(taskId, connectionKey(agent, cwd, offered?.access, access));
    if (!connection) {
      this.say(`Starting ${agent.name}`);
      connection = await AgentConnection.start(agent, cwd, {
        source: this.input.env,
        locate: this.input.locate,
        studio: offered?.access,
        access,
        onStarted: (started) => {
          active.connection = started;
          if (signal.aborted) void started.stop();
        },
      });
    }
    active.connection = connection;
    connection.setPlanning(planning);
    const continued = Boolean(connection.sessionId);
    const saved = continued ? undefined : this.input.loadSessionId(agent.id);
    const earlier = await this.openConversation(agent, connection, saved);
    const isNew = !continued && connection.sessionId !== saved;
    const choices = this.input.getChoices();
    active.choices = choices;
    // A resumed program can offer different models from those saved in Settings. A Studio
    // assignment names a specific model, so never send its prompt using a substitute.
    const studioModel = studio
      ? [...agent.options, ...connection.options].find(
          ({ kind, id }) => kind === "model" && choices[id] !== undefined,
        )
      : undefined;
    const own =
      connection.ownChoices ?? Object.fromEntries(agent.options.map((o) => [o.id, o.current]));
    const defaults = optionsForModel(agent, choices);
    const missing = await applyChoices(
      connection,
      choices,
      defaults === agent.options
        ? own
        : {
            ...own,
            ...Object.fromEntries(
              defaults.filter((o) => o.kind !== "model").map((o) => [o.id, o.current]),
            ),
          },
    );
    if (
      studioModel &&
      !connection.options.some(
        ({ kind, id, current }) =>
          kind === "model" && id === studioModel.id && current === choices[id],
      )
    ) {
      throw connectedAgentErrors.agent(
        agent.name,
        "the selected model is unavailable. Choose a model in the session and send the request again.",
      );
    }
    if (missing.length > 0) {
      this.say(`${agent.name} no longer offers ${missing.join(", ")}, so it uses its own choice.`);
    }
    if (images.length > 0 && !connection.takesImages) {
      throw connectedAgentErrors.agent(agent.name, "it can't take pictures. Remove them.");
    }
    if (signal.aborted) throw new RpcClosedError();
    this.requireAgent(); // Turned off or removed while it started.

    const brief = !this.first && isNew && studio?.briefing ? await studio.briefing() : "";
    if (signal.aborted) throw new RpcClosedError();
    if (access === "ask") prompt = asPlainMessage(prompt);
    const content = [
      ...(brief ? [{ type: "text", text: `Current Studio project context:\n${brief}` }] : []),
      {
        type: "text",
        text: earlier
          ? `This conversation continues from an earlier one. Its messages were:\n\n${earlier}\n\nThe user's new message is:\n\n${prompt}`
          : prompt,
      },
      ...images.map(({ data, mimeType }) => ({ type: "image", data, mimeType })),
    ];
    let accepted = !isNew;
    const { stopReason } = await this.converse(agent, connection, content, active, () => {
      if (accepted) return;
      this.input.saveSessionId(agent.id, connection.sessionId!);
      accepted = true;
    });
    const cancelled = stopReason === "cancelled";
    const result = await active.turn!.finish(cancelled);
    if (!accepted || connection.rpc.isClosed) void connection.stop();
    else keepConnection(taskId, connection, this.input.timeouts?.keepMs);
    return {
      assistantText: result.assistantText,
      stopReason,
      sessionId: connection.sessionId,
      ...(result.changedPaths.length > 0 ? { changedPaths: result.changedPaths } : {}),
      ...(active.refused ? { lastRequestRefused: true } : {}),
    };
  }

  /** Continues the saved conversation or makes a new one; returns what the new one must be told. */
  private async openConversation(
    agent: SavedAgent,
    connection: AgentConnection,
    saved: string | undefined,
  ): Promise<string> {
    if (connection.sessionId) return "";
    if (saved && (await connection.continueSession(saved))) return "";
    await connection.newSession();
    const earlier = this.first ? "" : this.input.earlierConversation();
    if (earlier) {
      this.say(
        saved
          ? `${agent.name} no longer has the earlier conversation, so a new one was started. It gets the text of the earlier messages, but not what its tools returned.`
          : `${agent.name} starts a new conversation for this session. It gets the text of the earlier messages, but not what tools returned.`,
      );
    }
    return earlier;
  }

  /** One prompt and everything the agent does with it. */
  private async converse(
    agent: SavedAgent,
    connection: AgentConnection,
    prompt: Array<Record<string, unknown>>,
    active: ActiveTurn,
    onAccepted: () => void,
  ): Promise<{ stopReason: string }> {
    const { signal } = active.abort;
    const { sessionId } = connection;
    active.changes ??= new AgentFileChanges(this.input.taskId);
    const turn = new AgentTurn(
      connection.cwd,
      this.input.emitEvent,
      connection.sharedServer,
      active.changes,
    );
    active.turn = turn;
    // Cards of this turn are withdrawn when it ends for any reason.
    const cards = new AbortController();
    let openRequests = 0;
    let timedOut = false;
    const watch = connection.askFirst ? new AskFirstWatch(connection.askFirst) : undefined;
    let notAsked: ConnectedAgentError | undefined;
    let idleTimer: NodeJS.Timeout | undefined;
    const idleMs = this.input.timeouts?.idleMs ?? IDLE_TIMEOUT_MS;
    const touch = () => {
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        if (openRequests > 0) return touch();
        timedOut = true;
        void connection.stop();
      }, idleMs);
    };
    active.touch = touch;
    const { oneAtATime } = active;
    const whileWaiting = async <T>(action: () => Promise<T>): Promise<T> => {
      onAccepted();
      openRequests += 1;
      try {
        return await action();
      } finally {
        openRequests -= 1;
        touch();
      }
    };
    const onPermission = (params: RpcParams) =>
      whileWaiting(async () => {
        const call = turn.describe(params.toolCall);
        const verdict = await this.decide(
          agent,
          call,
          cards.signal,
          (question) =>
            oneAtATime(
              async () =>
                !cards.signal.aborted && this.input.ask(question, cards.signal, active.access),
            ),
          connection,
          active,
        );
        const parts = Array.isArray(params.parts) ? params.parts : [params.toolCall];
        if (!verdict.allow) for (const part of parts) turn.refused(part);
        // The agent waits, so its files are still as they were. One patch can be several questions:
        // only after the last yes nothing holds it back, and the person may edit until then.
        else if (params.more !== true) await Promise.all(parts.map((part) => turn.allowed(part)));
        if (cards.signal.aborted) return { outcome: "cancelled" };
        const outcome = permissionOutcome(params, verdict);
        active.refused = !verdict.allow && !active.planning;
        watch?.answered(call.id, verdict.allow && outcome.outcome === "selected");
        if (!verdict.allow) {
          this.say(
            `CoWork OS refused ${call.command ? "a command" : call.title || "an action"} of ${agent.name}: ${verdict.reason}.`,
          );
        } else if (outcome.outcome === "cancelled") {
          this.say(
            `${agent.name} offered no way to allow ${call.title || "an action"} just once, so it was refused.`,
          );
        }
        return outcome;
      });
    connection.turn = {
      onActivity: touch,
      onUpdate: (update) => {
        if (update.sessionUpdate === TAKES_MESSAGES) return this.input.onReady?.();
        // A write to stdin can still be rejected. Save the id at the first sign of work so a
        // restart mid-turn can resume it, but a rejected handoff gets its history again.
        if (
          [
            "agent_message_chunk",
            "agent_thought_chunk",
            "tool_call",
            "tool_call_update",
            "plan",
          ].includes(text(update.sessionUpdate))
        ) {
          onAccepted();
        }
        const problem =
          !notAsked &&
          watch?.problem(update, text(update.toolCallId) ? turn.describe(update) : undefined);
        turn.observe(update);
        if (problem) {
          notAsked = connectedAgentErrors.askedTooLate(agent.name, problem);
          void connection.stop();
        }
      },
      onPermission,
      onQuestions: (questions) =>
        whileWaiting(() =>
          oneAtATime(async () =>
            cards.signal.aborted
              ? null
              : ((await this.input.askQuestions?.({ questions }, cards.signal)) ?? null),
          ),
        ),
    };
    let cancelTimer: NodeJS.Timeout | undefined;
    const onAbort = () => {
      cards.abort();
      connection.rpc.notify("session/cancel", { sessionId });
      cancelTimer = setTimeout(
        () => void connection.stop(),
        this.input.timeouts?.cancelMs ?? CANCEL_WAIT_MS,
      );
    };
    signal.addEventListener("abort", onAbort, { once: true });
    touch();
    try {
      const answer = await connection.rpc.request("session/prompt", { sessionId, prompt });
      const stopReason = isRecord(answer) ? text(answer.stopReason) : "";
      if (stopReason && stopReason !== "cancelled") onAccepted();
      if (notAsked) throw notAsked;
      if (signal.aborted) return { stopReason: "cancelled" };
      // OpenCode 2 calls it cancelled when the person said no to an action. Nobody stopped the task.
      return { stopReason: stopReason === "cancelled" && active.refused ? "end_turn" : stopReason };
    } catch (error) {
      if (notAsked) throw notAsked;
      if (signal.aborted) return { stopReason: "cancelled" };
      if (timedOut) throw connectedAgentErrors.timeout(agent.name);
      throw error;
    } finally {
      // A late call of a tool must not start the timer again: the program may stay for later turns.
      active.touch = undefined;
      clearTimeout(idleTimer);
      clearTimeout(cancelTimer);
      signal.removeEventListener("abort", onAbort);
      cards.abort();
      connection.turn = undefined;
    }
  }

  private async decide(
    agent: SavedAgent,
    call: Parameters<typeof decideAgentPermission>[0],
    signal: AbortSignal,
    ask: (question: AgentQuestion) => Promise<boolean>,
    connection: AgentConnection,
    { access, planning }: ActiveTurn,
  ): Promise<AgentVerdict> {
    if (planning) return { allow: false, reason: "this turn only plans" };
    try {
      this.assertAccess(access);
      const workspace = this.input.getWorkspace();
      const verdict = await decideAgentPermission(call, {
        name: agent.name,
        workspace,
        signal,
        ask,
        studio: connection.studioServer,
        studioKind: connection.studioKind,
        shared: connection.sharedServer,
      });
      // The person may have narrowed the access while the card was open.
      this.assertAccess(access);
      return verdict;
    } catch (error) {
      log.warn("Refused an action because the task's access changed:", error);
      return { allow: false, reason: "the access of this session changed" };
    }
  }
}
