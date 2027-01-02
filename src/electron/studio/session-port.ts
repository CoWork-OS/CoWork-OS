/**
 * The CoWork sessions of a film's agents on this computer. They are ordinary sessions: created by
 * the code behind the window's "new session", listed in the sidebar, opened and stopped there.
 *
 * Two rules live here. A turn the person asked for spends their permit first, and only then gets
 * the permit Claude Code and added agents look for. A turn the Studio starts by itself gets one only
 * where the person allowed that for the project (`ProjectPermit`). Without it, such a turn is
 * refused for every program and model that runs on the person's own sign-in or plan.
 */
import { randomUUID } from "node:crypto";
import { sessionWaitReason, classifyTaskActivity } from "../../shared/attention";
import {
  CLAUDE_CODE_MODEL_LABELS,
  CLAUDE_CODE_RUNTIME_CONFIG,
  withClaudeCodeOptions,
} from "../../shared/claude-code-runtime";
import { runtimeWakesItself, type StudioSeatState } from "../../shared/studio";
import { isIdleFork } from "../../shared/task-status";
import {
  LLM_PROVIDER_TYPES,
  type AgentConfig,
  type ClaudeCodeEffort,
  type ClaudeCodeModel,
  type Task,
} from "../../shared/types";
import { claudeCodeTurnPermits, type ClaudeCodeTurnPermits } from "../agent/claude-code/provenance";
import { ConnectedAgentsStore } from "../agent/connected-agents/settings";
import type { AgentDaemon } from "../agent/daemon";
import { untrustedContentSource } from "../agent/security/untrusted-content-source";
import { LLMProviderFactory } from "../agent/llm/provider-factory";
import type { StartPersonTask } from "../ipc/start-person-task";
import { redactSecrets } from "../memory/sensitive-content";
import { createLogger } from "../utils/logger";
import { TaskCreateSchema, validateInput } from "../utils/validation";
import type { LocalRuntime, ProjectPermit, SessionPort, SessionUpdate } from "./contracts";
import { UPDATE_EVENTS, updatesOfSession } from "./crew/session-updates";
import { isStudioToolName, type StudioToolName } from "./tools";
import {
  assertStudioDelivery,
  ONLY_THE_PERSON,
  studioModel,
  studioRoutes,
  type StudioRoutes,
} from "./provider-route";

const logger = createLogger("StudioSessions");

/** Several events of one step arrive together; the Studio reads a session once for all. */
const CHANGE_DELAY_MS = 400;
const DETAIL_LENGTH = 200;
/** Steps kept for sessions that work now; a finished turn takes its entry away. */
const MAX_LIVE_STEPS = 200;
/** The daemon reports a message again when its state changes; these were passed on already. */
const MAX_KNOWN_MESSAGES = 200;
/** Sessions whose updates are kept until something new happens in them. */
const MAX_KEPT_UPDATES = 50;

/** Daemon events after which a session's state or step can be another one. */
const SESSION_EVENTS = [
  "approval_requested",
  "approval_granted",
  "approval_denied",
  "approval_wait_cleared",
  "input_request_created",
  "input_request_dismissed",
  "input_request_submitted",
  "input_request_resolved",
  "task_status",
  "task_queued",
  "task_dequeued",
  "task_paused",
  "task_resumed",
  "task_interrupted",
  "task_completed",
  "task_cancelled",
  "executing",
  "follow_up_completed",
  "follow_up_failed",
  "step_started",
  "step_completed",
  "step_failed",
  "tool_call",
] as const;
/** After these the last tool says nothing about what the session does now. */
const TURN_ENDS = new Set<string>([
  "task_completed",
  "task_cancelled",
  "task_interrupted",
  "task_paused",
  "follow_up_completed",
  "follow_up_failed",
]);

export type SessionDaemon = Pick<
  AgentDaemon,
  | "getTask"
  | "getDurableTaskEvents"
  | "getDurableTaskFollowUpReceipt"
  | "getWatchdogTaskRuntime"
  | "getSessionProgress"
  | "sendMessage"
  | "cancelTask"
  | "cancelTaskRecord"
  | "tellRunningTurn"
  | "hasDrainableFollowUp"
  | "takeOnUntrustedSources"
> & {
  on(event: string, listener: (event: unknown) => void): unknown;
  off(event: string, listener: (event: unknown) => void): unknown;
};

type MessagePermits = Pick<
  ClaudeCodeTurnPermits,
  | "permitMessage"
  | "revokeMessage"
  | "hasMessage"
  | "permitProjectTask"
  | "permitProjectMessage"
  | "takeProjectMessage"
  | "revokeProject"
>;

/** How models and added agents are called in the app. */
export interface RuntimeCatalog extends StudioRoutes {
  modelName(providerType: string, modelKey: string): string | undefined;
  agent(
    agentId: string,
  ):
    | { name: string; program: string; optionName(id: string, value: string): string | undefined }
    | undefined;
}

export interface StudioSessionDeps {
  daemon: SessionDaemon;
  /** Handed over by the window's handlers, which are set up after the Studio. */
  startPersonTask: StartPersonTask;
  /** Throws, in words for the person, when an added agent can't work in this folder. */
  assertAgentAccess: (workspaceId: string, config: AgentConfig, name: string) => Promise<void>;
  permits?: MessagePermits;
  catalog?: RuntimeCatalog;
}

const clip = (text: string, length = DETAIL_LENGTH): string => {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > length ? `${line.slice(0, length - 1).trimEnd()}…` : line;
};
const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);
const textOf = (value: unknown): string => (typeof value === "string" ? value : "");
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));
const wasTaken = ({ deliveryStatus }: { deliveryStatus?: string }) =>
  deliveryStatus !== "failed" && deliveryStatus !== "quarantined";

/** The model menu and Settings > Agents, read at the moment they are asked for. */
export const appRuntimeCatalog: RuntimeCatalog = {
  ...studioRoutes(LLMProviderFactory),
  modelName(providerType, modelKey) {
    const settings = LLMProviderFactory.loadSettings();
    return LLMProviderFactory.getProviderModelStatus({
      ...settings,
      providerType: providerType as typeof settings.providerType,
    }).models.find((model) => model.key === modelKey)?.displayName;
  },
  agent(agentId) {
    const saved = ConnectedAgentsStore.get(agentId);
    if (!saved) return undefined;
    return {
      name: saved.name,
      program: saved.program,
      optionName: (id, value) =>
        saved.options
          .find((option) => option.id === id && option.kind === "model")
          ?.values.find((entry) => entry.value === value)?.name,
    };
  },
};

/** The Studio's own tools on an agent's card, in the words of the project page. */
const STUDIO_STEPS: Record<StudioToolName, string> = {
  studio_status: "Looks at the project",
  studio_inbox: "Reads its messages",
  studio_send: "Writes a message",
  studio_wait: "Waits for a message",
  studio_claim: "Reserves work",
  studio_release: "Gives back a reservation",
  studio_item_update: "Updates a to-do",
  studio_shot_update: "Updates the shot list",
  studio_submit: "Sends work for review",
  studio_job_start: "Starts a job",
  studio_job_status: "Checks a job",
  studio_job_stop: "Stops a job",
};

/** What a tool call does, in a few words. Commands can carry a key, so they are cleaned. */
export function describeToolStep(tool: string, input: unknown): string {
  if (isStudioToolName(tool)) return STUDIO_STEPS[tool];
  const fields = isRecord(input) ? input : {};
  const file = (textOf(fields.path) || textOf(fields.file_path)).split(/[\\/]/).at(-1) ?? "";
  switch (tool) {
    case "run_command": {
      // Only its beginning is shown; a command can carry a whole file.
      const command = clip(redactSecrets(textOf(fields.command).slice(0, 8_000)).text, 120);
      return command ? `Runs ${command}` : "Runs a command";
    }
    case "read_file":
      return file ? `Reads ${clip(file, 80)}` : "Reads a file";
    case "write_file":
    case "edit_file":
      return file ? `Changes ${clip(file, 80)}` : "Changes a file";
    default:
      return tool ? `Uses ${clip(tool.replace(/[_-]+/g, " "), 80)}` : "";
  }
}

export class StudioSessions implements SessionPort {
  private readonly listeners = new Set<(taskId: string) => void>();
  private readonly writeListeners = new Set<(taskId: string, afterTurn: boolean) => void>();
  private readonly knownMessages = new Set<string>();
  private readonly pending = new Map<string, NodeJS.Timeout>();
  /** What a working session did last. Kept here because these events are not a plan's steps. */
  private readonly steps = new Map<string, string>();
  private readonly updatesOf = new Map<string, SessionUpdate[]>();
  private readonly detach: () => void;
  private readonly permits: MessagePermits;
  private readonly catalog: RuntimeCatalog;

  constructor(private readonly deps: StudioSessionDeps) {
    this.permits = deps.permits ?? claudeCodeTurnPermits;
    this.catalog = deps.catalog ?? appRuntimeCatalog;
    const listen = (name: string, listener: (event: unknown) => void) => {
      deps.daemon.on(name, listener);
      return () => deps.daemon.off(name, listener);
    };
    const listeners = [
      ...SESSION_EVENTS.map((name) => listen(name, (event) => this.onEvent(name, event))),
      listen("user_message", (event) => this.onMessage(event)),
      ...UPDATE_EVENTS.map((name) => listen(name, (event) => this.onWork(event))),
    ];
    this.detach = () => listeners.forEach((remove) => remove());
  }

  close(): void {
    this.detach();
    for (const timer of this.pending.values()) clearTimeout(timer);
    this.pending.clear();
    this.listeners.clear();
    this.writeListeners.clear();
    this.knownMessages.clear();
    this.steps.clear();
    this.updatesOf.clear();
  }

  onChanged(listener: (taskId: string) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  onPersonWrote(listener: (taskId: string, afterTurn: boolean) => void): () => void {
    this.writeListeners.add(listener);
    return () => this.writeListeners.delete(listener);
  }

  async create(input: Parameters<SessionPort["create"]>[0]): Promise<{ taskId: string }> {
    const agentConfig = this.agentConfigFor(input.runtime, input.accessProfileId);
    const request = validateInput(
      TaskCreateSchema,
      {
        title: input.title,
        prompt: input.prompt,
        workspaceId: input.workspaceId,
        agentConfig,
      },
      "session",
    );
    if (input.runtime.kind === "agent") {
      const agent = this.catalog.agent(input.runtime.agentId);
      if (!agent) throw new Error("This agent is no longer in Settings. Choose another program.");
      await this.deps.assertAgentAccess(input.workspaceId, agentConfig, agent.name);
    }
    const { permit } = input;
    // Last, so that a mistake in the form doesn't use up the person's click.
    if (permit) permit.spend(input.seatId);
    else if (!runtimeWakesItself(input.runtime, this.planProviders())) {
      throw new Error(ONLY_THE_PERSON);
    }
    // After the check of the form, which leaves out what only CoWork itself may set.
    const started = {
      ...request,
      agentConfig: {
        ...request.agentConfig,
        ...(input.briefing ? { startNote: input.briefing } : {}),
        ...(input.runtime.kind === "provider"
          ? { studioInitialTurn: permit?.from ?? ("automatic" as const) }
          : {}),
      },
    };
    const task = await this.deps.startPersonTask(started, {
      fromMainWindow: permit?.from === "person",
      // It can hold messages of other agents beside the person's, so it does not count as the
      // person's own typed words.
      provenance: {},
      onCreated: async (created) => {
        if (input.fromAgents) this.markAgentText(created.id);
        await input.onCreated?.(created.id);
        // The account can change while the new task is being saved and linked to its seat.
        if (!permit) this.assertDelivery(created.id, true);
        // Policy: the person switched on for this project that messages may start agents on their own
        // sign-ins. The permit is for this one start, and the program still passes its admission.
        // A provider's model looks for it when its first turn begins.
        if (permit?.from === "project") {
          this.assertNotWithdrawn(permit);
          this.permits.permitProjectTask(created.id, permit.projectId);
        }
      },
    });
    return { taskId: task.id };
  }

  acceptedOpening(taskId: string, messageId?: string): boolean {
    const { daemon } = this.deps;
    if (messageId !== undefined) {
      const status = daemon.getDurableTaskFollowUpReceipt(taskId, messageId)?.deliveryStatus;
      return status === "queued" || status === "accepted" || status === "delivered";
    }
    // A linked pending task already looks busy. Only the daemon's queue or start
    // transition for the original run (whose id is the task id) proves admission.
    return ["task_created", "task_queued"].some((type) =>
      daemon
        .getDurableTaskEvents(taskId, type)
        .some(({ payload }) => isRecord(payload) && payload.runId === taskId),
    );
  }

  async sendAsPerson(input: Parameters<SessionPort["sendAsPerson"]>[0]): Promise<void> {
    const admissionGuard = () => this.assertDelivery(input.taskId, false);
    admissionGuard();
    input.permit.spend(input.seatId);
    if (input.fromAgents) this.markAgentText(input.taskId);
    await this.send(input.messageId, async (messageId) => {
      if (input.beforeSend) await input.beforeSend(messageId);
      if (input.beforeSend || messageId !== input.messageId) admissionGuard();
      this.permits.permitMessage(input.taskId, input.text, messageId);
      // Sent by the Studio, so it is not one the person wrote in the session.
      this.rememberMessage(messageId);
      try {
        const result = await this.deps.daemon.sendMessage(
          input.taskId,
          input.text,
          undefined,
          undefined,
          {
            // The person's turn, but not their typed words: it can carry agents' messages.
            messageSource: "user",
            admissionGuard,
            messageId,
            deliveryMode: "follow_up",
            returnOnAccepted: true,
          },
        );
        // Sent before or refused: this try started nothing, so its permit must not wait for
        // another turn.
        if (result.duplicate || !wasTaken(result)) {
          this.permits.revokeMessage(input.taskId, messageId);
        }
        return result;
      } catch (error) {
        this.permits.revokeMessage(input.taskId, messageId);
        throw error;
      }
    });
  }

  /**
   * An id the session knows is not taken twice. But a session also remembers the id of a try that
   * failed before the turn began and answers it like a message it has, so that one is sent again
   * under a new id instead of being counted as delivered.
   */
  private async send(
    messageId: string,
    deliver: (messageId: string) => ReturnType<SessionDaemon["sendMessage"]>,
  ): Promise<void> {
    let result = await deliver(messageId);
    if (result.duplicate && (result.deliveryStatus === "started" || !wasTaken(result))) {
      result = await deliver(randomUUID());
    }
    if (!wasTaken(result)) throw new Error("The session didn't take the message.");
  }

  planProviders(): string[] {
    return LLM_PROVIDER_TYPES.filter((providerType) => this.catalog.onPlan(providerType));
  }

  updates(taskId: string): SessionUpdate[] {
    const kept = this.updatesOf.get(taskId);
    if (kept) return kept;
    const { daemon } = this.deps;
    const updates = updatesOfSession(
      UPDATE_EVENTS.flatMap((type) =>
        daemon
          .getDurableTaskEvents(taskId, type)
          .map(({ id, timestamp, payload }) => ({ type, id, at: timestamp, payload })),
      ),
    );
    this.updatesOf.set(taskId, updates);
    if (this.updatesOf.size > MAX_KEPT_UPDATES) {
      const [oldest] = this.updatesOf.keys();
      this.updatesOf.delete(oldest);
    }
    return updates;
  }

  currentRuntime(taskId: string): LocalRuntime | null {
    try {
      const task = this.deps.daemon.getTask(taskId);
      return task ? this.runtimeFor(task) : null;
    } catch {
      // A broken session must not block other agents or start on the global provider.
      return null;
    }
  }

  private runtimeFor(task: Task): LocalRuntime | null {
    const config = task.agentConfig;
    const program = config?.externalRuntime;
    if (program?.kind === "agent") {
      return { kind: "agent", agentId: program.agentId, options: program.options };
    }
    if (program) {
      return program.agent === "claude"
        ? { kind: "claude_code", model: program.model, effort: program.effort }
        : null;
    }
    return studioModel(config, this.catalog);
  }

  private assertDelivery(taskId: string, automatic: boolean): void {
    assertStudioDelivery(this.requireTask(taskId).agentConfig, this.catalog, automatic);
  }

  /** The switch can go off while a start is being prepared, after its permit was made. */
  private assertNotWithdrawn(permit: ProjectPermit): void {
    if (permit.withdrawn()) throw new Error(ONLY_THE_PERSON);
  }

  /** The person switched off that messages start agents: what still waits in a queue is refused. */
  revokeProjectStarts(projectId: string): void {
    this.permits.revokeProject(projectId);
  }

  async wake(input: Parameters<SessionPort["wake"]>[0]): Promise<void> {
    const { permit, taskId } = input;
    // Recheck after the daemon's asynchronous admission steps and on every delivery attempt.
    const project = permit?.from === "project" ? permit : null;
    const admissionGuard = () => this.assertDelivery(taskId, !project);
    admissionGuard();
    permit?.spend(input.seatId);
    await this.send(input.messageId, async (messageId) => {
      admissionGuard();
      if (input.fromAgents) this.markAgentText(taskId);
      // Policy: as in `create`, the person's yes for the project allows exactly this message.
      if (project) {
        this.assertNotWithdrawn(project);
        this.permits.permitProjectMessage(taskId, messageId, project.projectId);
      }
      let taken = false;
      try {
        const result = await this.deps.daemon.sendMessage(
          taskId,
          input.text,
          undefined,
          undefined,
          {
            messageSource: "agent",
            admissionGuard,
            notificationKind: "studio",
            // If a person started a turn in the meantime, keep this wake on its own admission path.
            waitForTurn: true,
            senderLabel: "Studio",
            messageId,
            deliveryMode: "follow_up",
            returnOnAccepted: true,
          },
        );
        taken = !result.duplicate && wasTaken(result);
        return result;
      } finally {
        // This try started nothing, so its permit must not wait for another turn.
        if (project && !taken) this.permits.takeProjectMessage(taskId, messageId);
      }
    });
  }

  async state(taskId: string): ReturnType<SessionPort["state"]> {
    const task = this.deps.daemon.getTask(taskId);
    if (!task) return null;
    const read = (state: StudioSeatState, detail?: string) => ({
      state,
      ...(detail ? { detail: clip(detail) } : {}),
      lastActiveAt: task.updatedAt,
    });
    if (task.sessionArchived) return read("stopped", "The session is archived.");
    const runtime = this.deps.daemon.getWatchdogTaskRuntime(taskId);
    if (runtime.waitingForUser) return read("needs_you", this.waitingFor(task));
    if (runtime.queued) return read("working", "Waits for a free place to start");
    if (runtime.executorRunning || runtime.retryPending) return read("working", this.step(task));
    switch (task.status) {
      case "completed":
        return read("idle");
      case "failed":
        return read("failed", redactSecrets(task.error ?? "").text || undefined);
      case "cancelled":
        return read("stopped");
      case "interrupted":
        return {
          ...read("stopped", "It was interrupted. Open the session to resume it."),
          interrupted: true,
        };
      case "paused":
      case "blocked":
        // A session that waits for an event, such as a render, goes on without the person.
        return classifyTaskActivity(task)?.category === "running"
          ? read("working", "Waits for a job to finish")
          : read("needs_you", this.waitingFor(task));
      default:
        return isIdleFork(task) ? read("idle") : read("working", this.step(task));
    }
  }

  tellTurn(taskId: string, text: string, onlyIfItWaits = false): Promise<boolean> | null {
    return this.deps.daemon.tellRunningTurn(taskId, text, onlyIfItWaits);
  }

  messageWaits(taskId: string): boolean {
    return this.deps.daemon.hasDrainableFollowUp(taskId);
  }

  async stop(taskId: string): Promise<void> {
    if (!this.deps.daemon.getTask(taskId)) return;
    try {
      await this.deps.daemon.cancelTask(taskId);
    } finally {
      const current = this.deps.daemon.getTask(taskId);
      if (current && !["completed", "failed", "cancelled"].includes(current.status)) {
        // As the window's Stop does when the daemon failed before it saved the end.
        this.deps.daemon.cancelTaskRecord(taskId, "Task was stopped by user");
      }
    }
  }

  async describe(runtime: LocalRuntime): Promise<{ label: string; icon: string }> {
    if (runtime.kind === "provider") {
      let name: string | undefined;
      try {
        name = this.catalog.modelName(runtime.providerType, runtime.modelKey);
      } catch (error) {
        logger.warn("Couldn't read the model's name:", errorText(error));
      }
      const model = name || runtime.modelKey;
      const label =
        runtime.providerType === "openai"
          ? `${this.catalog.onPlan("openai") ? "ChatGPT plan" : "OpenAI API"} · ${model}`
          : model;
      return { label, icon: runtime.providerType };
    }
    if (runtime.kind === "claude_code") {
      const model = CLAUDE_CODE_MODEL_LABELS[runtime.model as ClaudeCodeModel];
      return { label: model ? `Claude Code · ${model}` : "Claude Code", icon: "claude-code" };
    }
    const agent = this.catalog.agent(runtime.agentId);
    if (!agent) return { label: "Removed agent", icon: "agent" };
    const model = Object.entries(runtime.options ?? {})
      .map(([id, value]) => agent.optionName(id, value))
      .find(Boolean);
    return { label: model ? `${agent.name} · ${model}` : agent.name, icon: agent.program };
  }

  /**
   * The same mark that reading the inbox leaves, for messages that come with a turn: an agent on
   * a rented server can have written them.
   */
  private markAgentText(taskId: string): void {
    this.deps.daemon.takeOnUntrustedSources(taskId, [
      untrustedContentSource("channel", "studio://messages", "studio_inbox"),
    ]);
  }

  private agentConfigFor(runtime: LocalRuntime, accessProfileId?: string): AgentConfig {
    const access = {
      // The crew shares the film's folder. In a worktree of its own an agent would see none of
      // the others' files, and the Studio would not find its frames.
      worktreeMode: "local" as const,
      ...(accessProfileId ? { accessProfileId } : {}),
    };
    switch (runtime.kind) {
      case "provider":
        return {
          providerType: runtime.providerType as AgentConfig["providerType"],
          modelKey: runtime.modelKey,
          // Another provider must not answer for the one the person chose for this agent.
          modelPinned: true,
          ...access,
        };
      case "claude_code":
        return {
          externalRuntime: withClaudeCodeOptions(CLAUDE_CODE_RUNTIME_CONFIG, {
            ...(runtime.model ? { model: runtime.model as ClaudeCodeModel } : {}),
            ...(runtime.effort ? { effort: runtime.effort as ClaudeCodeEffort } : {}),
          }),
          ...access,
        };
      case "agent":
        return {
          externalRuntime: {
            kind: "agent",
            agentId: runtime.agentId,
            ...(runtime.options ? { options: runtime.options } : {}),
          },
          ...access,
        };
    }
  }

  private requireTask(taskId: string): Task {
    const task = this.deps.daemon.getTask(taskId);
    if (!task) throw new Error("This agent's session was deleted.");
    if (task.sessionArchived)
      throw new Error("This agent's session is archived. Restore it first.");
    return task;
  }

  private waitingFor(task: Task): string {
    const progress = this.deps.daemon.getSessionProgress(task.id);
    return progress?.waiting?.reason || sessionWaitReason(task) || "Waits for your answer";
  }

  private step(task: Task): string | undefined {
    const step = this.deps.daemon.getSessionProgress(task.id)?.currentStep;
    return step?.status === "in_progress" ? step.description : this.steps.get(task.id);
  }

  /**
   * Schedules, channels, other agents and the Studio's own wake-ups arrive as messages as well.
   * Only for one that was sent in the app's own window there is a permit, whatever its sender says.
   */
  private onMessage(event: unknown): void {
    if (!isRecord(event)) return;
    const taskId = textOf(event.taskId);
    // As a timeline event or flat, as in `onEvent`.
    const fields = isRecord(event.payload) ? event.payload : event;
    const messageId = textOf(fields.messageId);
    if (!taskId || fields.messageSource === "agent" || fields.surfaceOrigin) return;
    if (messageId && this.knownMessages.has(messageId)) return;
    if (!this.permits.hasMessage(taskId, textOf(fields.message), messageId || undefined)) return;
    if (messageId) this.rememberMessage(messageId);
    this.tell(this.writeListeners, taskId, fields.waitForTurn === true);
  }

  private rememberMessage(messageId: string): void {
    this.knownMessages.add(messageId);
    if (this.knownMessages.size <= MAX_KNOWN_MESSAGES) return;
    const [oldest] = this.knownMessages;
    this.knownMessages.delete(oldest);
  }

  private tell<Rest extends unknown[]>(
    listeners: ReadonlySet<(taskId: string, ...rest: Rest) => void>,
    taskId: string,
    ...rest: Rest
  ): void {
    for (const listener of listeners) {
      try {
        listener(taskId, ...rest);
      } catch (error) {
        logger.warn("A Studio listener failed:", errorText(error));
      }
    }
  }

  private onEvent(name: string, event: unknown): void {
    if (!isRecord(event)) return;
    const taskId = textOf(event.taskId);
    if (!taskId) return;
    if (name === "tool_call") {
      // The daemon reports a tool call as a timeline event or, for older listeners, flat.
      const fields = isRecord(event.payload) ? event.payload : event;
      const step = describeToolStep(textOf(fields.tool), fields.input);
      this.steps.delete(taskId);
      if (step) this.steps.set(taskId, step);
      if (this.steps.size > MAX_LIVE_STEPS) {
        const [oldest] = this.steps.keys();
        this.steps.delete(oldest);
      }
    } else if (TURN_ENDS.has(name)) {
      this.steps.delete(taskId);
    }
    this.tellSoon(taskId);
  }

  /** Something the crew page shows of this session is new. */
  private onWork(event: unknown): void {
    const taskId = isRecord(event) ? textOf(event.taskId) : "";
    if (!taskId) return;
    this.updatesOf.delete(taskId);
    this.tellSoon(taskId);
  }

  private tellSoon(taskId: string): void {
    if (this.listeners.size === 0 || this.pending.has(taskId)) return;
    const timer = setTimeout(() => {
      this.pending.delete(taskId);
      this.tell(this.listeners, taskId);
    }, CHANGE_DELAY_MS);
    timer.unref?.();
    this.pending.set(taskId, timer);
  }
}
