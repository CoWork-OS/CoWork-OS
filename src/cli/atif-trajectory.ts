/**
 * Builds an Agent Trajectory Interchange Format (ATIF) document from a task's events:
 * https://github.com/laude-institute/harbor/tree/main/src/harbor/models/trajectories
 *
 * One agent step is one model reply with its tool calls and their results. The runtime
 * reports `llm_usage` when a reply arrives, before the reply's text and tool calls, so that
 * event opens a step.
 */

export const ATIF_SCHEMA_VERSION = "ATIF-v1.7";

type EventPayload = Record<string, unknown>;

export interface AtifToolCall {
  tool_call_id: string;
  function_name: string;
  arguments: Record<string, unknown>;
}

export interface AtifObservationResult {
  source_call_id?: string;
  content?: string;
  subagent_trajectory_ref?: Array<{ trajectory_id: string }>;
}

export interface AtifMetrics {
  prompt_tokens: number;
  completion_tokens: number;
  cached_tokens: number;
  cost_usd?: number;
}

export interface AtifStep {
  step_id: number;
  timestamp: string;
  source: "user" | "agent";
  message: string;
  model_name?: string;
  reasoning_effort?: string;
  tool_calls?: AtifToolCall[];
  observation?: { results: AtifObservationResult[] };
  metrics?: AtifMetrics;
  llm_call_count?: number;
}

export interface AtifTrajectory {
  schema_version: typeof ATIF_SCHEMA_VERSION;
  session_id: string;
  trajectory_id: string;
  agent: { name: string; version: string; model_name?: string };
  steps: AtifStep[];
  final_metrics: {
    total_prompt_tokens: number;
    total_completion_tokens: number;
    total_cached_tokens: number;
    total_cost_usd?: number;
    total_steps: number;
  };
  subagent_trajectories?: AtifTrajectory[];
}

export interface AtifAgentInfo {
  version: string;
  modelName?: string;
  reasoningEffort?: string;
}

interface OpenResult extends AtifObservationResult {
  /** The task a delegation tool started, linked once that task has a trajectory. */
  childTaskId?: string;
  /** What the runtime gave the model, not an error event or a tool's own report. */
  isFinal?: boolean;
}

interface OpenStep extends Omit<AtifStep, "step_id" | "observation"> {
  results: OpenResult[];
  /** Calls the runtime still has to answer. */
  pending: Set<string>;
}

/** The task events a trajectory is built from. */
export const ATIF_EVENT_TYPES = [
  "user_message",
  "llm_usage",
  "assistant_message",
  "tool_call",
  "tool_result",
  "tool_error",
] as const;
export type AtifEventType = (typeof ATIF_EVENT_TYPES)[number];

function record(value: unknown): EventPayload | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as EventPayload)
    : undefined;
}

function text(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === undefined || value === null) return "";
  return JSON.stringify(value) ?? "";
}

function count(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

export class AtifTrajectoryBuilder {
  private readonly steps: OpenStep[] = [];

  constructor(
    readonly taskId: string,
    private readonly agent: AtifAgentInfo,
    prompt?: string,
  ) {
    if (prompt) this.addUserMessage(prompt, Date.now());
  }

  add(type: AtifEventType, payload: EventPayload, at: number = Date.now()): void {
    switch (type) {
      case "user_message":
        this.addUserMessage(text(payload.message), at);
        return;
      case "llm_usage":
        this.addUsage(payload, at);
        return;
      case "assistant_message":
        this.addAgentText(text(payload.message ?? payload.text ?? payload.content), at);
        return;
      case "tool_call":
        this.addToolCall(payload, at);
        return;
      case "tool_result":
      case "tool_error":
        this.addToolResult(payload, type === "tool_error", at);
        return;
    }
  }

  /** `children` are the builders of the tasks this one delegated to, already as documents. */
  build(sessionId: string, children: AtifTrajectory[] = []): AtifTrajectory {
    const childIds = new Set(children.map((child) => child.trajectory_id));
    const steps = this.steps.map(({ results, pending: _pending, ...step }, index): AtifStep => {
      const observed = results.map(
        ({ childTaskId, isFinal: _isFinal, ...result }): AtifObservationResult =>
          childTaskId && childIds.has(childTaskId)
            ? { ...result, subagent_trajectory_ref: [{ trajectory_id: childTaskId }] }
            : result,
      );
      return {
        step_id: index + 1,
        ...step,
        ...(observed.length > 0 ? { observation: { results: observed } } : {}),
      };
    });

    const totals = { prompt: 0, completion: 0, cached: 0 };
    let cost: number | undefined;
    for (const { metrics } of steps) {
      if (!metrics) continue;
      totals.prompt += metrics.prompt_tokens;
      totals.completion += metrics.completion_tokens;
      totals.cached += metrics.cached_tokens;
      if (metrics.cost_usd !== undefined) cost = (cost ?? 0) + metrics.cost_usd;
    }
    // The format counts sub-agents in the cost, but not in the token totals.
    for (const child of children) {
      const childCost = child.final_metrics.total_cost_usd;
      if (childCost !== undefined) cost = (cost ?? 0) + childCost;
    }

    return {
      schema_version: ATIF_SCHEMA_VERSION,
      session_id: sessionId,
      trajectory_id: this.taskId,
      agent: {
        name: "cowork-os",
        version: this.agent.version,
        ...(this.agent.modelName ? { model_name: this.agent.modelName } : {}),
      },
      steps,
      final_metrics: {
        total_prompt_tokens: totals.prompt,
        total_completion_tokens: totals.completion,
        total_cached_tokens: totals.cached,
        ...(cost === undefined ? {} : { total_cost_usd: cost }),
        total_steps: steps.length,
      },
      ...(children.length > 0 ? { subagent_trajectories: children } : {}),
    };
  }

  /** The document format requires at least one step. */
  get isEmpty(): boolean {
    return this.steps.length === 0;
  }

  private addUserMessage(message: string, at: number): void {
    if (!message.trim()) return;
    // The runtime reports the prompt again once the task starts.
    const last = this.steps.at(-1);
    if (last?.source === "user" && last.message === message) return;
    this.steps.push({
      timestamp: new Date(at).toISOString(),
      source: "user",
      message,
      results: [],
      pending: new Set(),
    });
  }

  private openAgentStep(at: number, modelName?: string): OpenStep {
    const model = modelName || this.agent.modelName;
    const step: OpenStep = {
      timestamp: new Date(at).toISOString(),
      source: "agent",
      message: "",
      ...(model ? { model_name: model } : {}),
      ...(this.agent.reasoningEffort ? { reasoning_effort: this.agent.reasoningEffort } : {}),
      results: [],
      pending: new Set(),
    };
    this.steps.push(step);
    return step;
  }

  private currentAgentStep(): OpenStep | undefined {
    const last = this.steps.at(-1);
    return last?.source === "agent" ? last : undefined;
  }

  private addUsage(payload: EventPayload, at: number): void {
    const delta = record(payload.delta) ?? {};
    const modelName = typeof payload.modelId === "string" ? payload.modelId : undefined;
    const current = this.currentAgentStep();
    // A reply that gave neither text nor a tool call (cut off, then asked again) has nothing
    // to show, so its tokens go to the reply that follows.
    const reuse =
      current && !current.message && !current.tool_calls && current.results.length === 0;
    const step = reuse ? current : this.openAgentStep(at, modelName);
    const previous = step.metrics;
    const cost =
      typeof delta.cost === "number" && delta.costKnown !== false ? delta.cost : undefined;
    step.metrics = {
      prompt_tokens: (previous?.prompt_tokens ?? 0) + count(delta.inputTokens),
      completion_tokens: (previous?.completion_tokens ?? 0) + count(delta.outputTokens),
      cached_tokens: (previous?.cached_tokens ?? 0) + count(delta.cachedTokens),
      ...(cost === undefined && previous?.cost_usd === undefined
        ? {}
        : { cost_usd: (previous?.cost_usd ?? 0) + (cost ?? 0) }),
    };
    step.llm_call_count = (step.llm_call_count ?? 0) + 1;
  }

  private addAgentText(message: string, at: number): void {
    if (!message.trim()) return;
    const current = this.currentAgentStep();
    // Text after a tool call belongs to a new reply, also from a server that reports no usage.
    const step = current && !current.tool_calls ? current : this.openAgentStep(at);
    if (step.message.includes(message)) return;
    // Longer versions of the same text replace the preview they grew from.
    step.message =
      !step.message || message.startsWith(step.message) ? message : `${step.message}\n\n${message}`;
  }

  /**
   * The runtime reports each call and result with the model's call id. Many tools report the same
   * call again while it runs, without an id and with other fields.
   */
  private addToolCall(payload: EventPayload, at: number): void {
    const runtimeId = text(payload.toolUseId);
    if (!runtimeId && this.currentAgentStep()?.pending.size) return;
    const step = this.currentAgentStep() ?? this.openAgentStep(at);
    const calls = (step.tool_calls ??= []);
    const id = runtimeId || `call_${this.steps.length}_${calls.length + 1}`;
    if (calls.some((call) => call.tool_call_id === id)) return;
    if (runtimeId) step.pending.add(id);
    calls.push({
      tool_call_id: id,
      function_name: text(payload.tool) || "unknown",
      arguments:
        record(payload.input) ?? (payload.input === undefined ? {} : { input: payload.input }),
    });
  }

  private addToolResult(payload: EventPayload, isError: boolean, at: number): void {
    const runtimeId = text(payload.toolUseId);
    if (!runtimeId && !isError && this.currentAgentStep()?.pending.size) return;
    const tool = text(payload.tool);
    const envelope = record(payload.envelope);
    const content = isError
      ? `Error: ${text(payload.error) || "the tool failed"}`
      : text(envelope?.modelPayload) || text(payload.result);
    const target = this.findCall(runtimeId, tool);
    const childTaskId = record(payload.result)?.task_id;
    const result: OpenResult = {
      ...(target ? { source_call_id: target.callId } : {}),
      content: target || !tool ? content : `${tool}: ${content}`,
      ...(typeof childTaskId === "string" ? { childTaskId } : {}),
      isFinal: Boolean(runtimeId) && !isError,
    };
    if (!target) {
      (this.currentAgentStep() ?? this.openAgentStep(at)).results.push(result);
      return;
    }
    const { results, pending } = target.step;
    if (runtimeId) pending.delete(runtimeId);
    const existing = results.findIndex((entry) => entry.source_call_id === target.callId);
    if (existing < 0) results.push(result);
    // A failure is reported more than once. What the model was given says the most.
    else if (!results[existing].isFinal) results[existing] = result;
  }

  /** The newest call with this id, or the newest unanswered call of this tool without one. */
  private findCall(id: string, tool: string): { step: OpenStep; callId: string } | undefined {
    for (let index = this.steps.length - 1; index >= 0; index -= 1) {
      const step = this.steps[index];
      const call = step.tool_calls?.findLast((candidate) =>
        id
          ? candidate.tool_call_id === id
          : candidate.function_name === tool &&
            !step.results.some((entry) => entry.source_call_id === candidate.tool_call_id),
      );
      if (call) return { step, callId: call.tool_call_id };
    }
    return undefined;
  }
}
