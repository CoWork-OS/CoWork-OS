import {
  normalizeToolOutcome,
  projectToolResult,
  toToolEnvelopeStatus,
  type CanonicalToolOutcome,
} from "./tool-outcome";
import { resolveToolEffect } from "./tool-effect";
import type { ToolPolicyTrace } from "../../../shared/types";
import type { ToolRegistry } from "../tools/registry";
import type { ToolInvocationContext } from "./ToolInvocationContext";
import { buildToolResultEnvelope } from "./tool-result-envelope";
import { ApplicationNotDispatchedError } from "../../applications/ApplicationAdapterCatalog";

export interface CoordinatedToolExecutionResult {
  outcome: CanonicalToolOutcome;
  result?: Any;
  error?: unknown;
  durationMs: number;
  resultJson: string;
  envelope: ReturnType<typeof buildToolResultEnvelope>;
  policyTrace?: ToolPolicyTrace;
}

export class ToolExecutionCoordinator {
  constructor(private readonly toolRegistry: ToolRegistry) {}

  private getModelReminder(result: unknown): string | undefined {
    if (!result || typeof result !== "object" || Array.isArray(result)) return undefined;
    const reminder = (result as { immediateReminder?: unknown }).immediateReminder;
    return typeof reminder === "string" && reminder.trim().length > 0 ? reminder.trim() : undefined;
  }

  async executeTool(
    toolName: string,
    input: Any,
    context: ToolInvocationContext,
    toolUseId = `${toolName}:${Date.now()}`,
  ): Promise<CoordinatedToolExecutionResult> {
    const startedAt = Date.now();
    const toolTimeoutMs = context.timeoutMsResolver?.(toolName, input) ?? 30_000;
    const stopHeartbeat = context.beginHeartbeat?.(toolName, toolTimeoutMs, input);

    const effect = context.toolAttempt ? "unknown" : resolveToolEffect(toolName, { input });
    const finish = (
      value: Any,
      error?: unknown,
      policyTrace?: ToolPolicyTrace,
      classified?: CanonicalToolOutcome,
    ): CoordinatedToolExecutionResult => {
      const outcome =
        classified ??
        normalizeToolOutcome(value, error, { toolName, effect, aborted: context.signal?.aborted });
      // Preserve the connector payload for diagnostics but never let a contradictory success
      // flag or missing value reach the model as evidence that the operation completed.
      const result = projectToolResult(value, outcome);
      const envelope = buildToolResultEnvelope({
        toolUseId,
        toolName,
        status: outcome.pending?.state ?? toToolEnvelopeStatus(outcome.status),
        result,
        retryable: outcome.retryable && outcome.status !== "unknown",
        policyTrace,
        modelReminder: this.getModelReminder(value),
        userSummary:
          toolName +
          " " +
          (outcome.success
            ? "completed"
            : outcome.pending
              ? outcome.pending.state
              : outcome.status === "unknown"
                ? "outcome unknown"
                : outcome.status === "error"
                  ? "failed"
                  : outcome.status),
        ...(!outcome.success ? { evidence: [] } : {}),
      });
      context.emitEvent?.("log", {
        metric: "tool_runtime_trace",
        tool: toolName,
        toolUseId,
        envelope,
        policyTrace,
      });
      return {
        outcome,
        result,
        ...(error !== undefined ? { error } : {}),
        durationMs: Date.now() - startedAt,
        resultJson: envelope.modelPayload,
        policyTrace,
        envelope,
      };
    };

    try {
      let executionWithRuntime;
      try {
        executionWithRuntime = await this.toolRegistry.executeToolWithRuntime(toolName, input, {
          toolPolicyContext: context.toolPolicyContext,
          toolUseId,
          signal: context.signal,
          timeoutMs: toolTimeoutMs,
          targetPaths: context.targetPaths,
          followUp: context.followUp,
          stepId: context.stepId,
          applicationAttempt: context.applicationAttempt,
          toolAttempt: context.toolAttempt,
        });
      } catch (error) {
        const outcome = normalizeToolOutcome(undefined, error, {
          effect,
          aborted: context.signal?.aborted,
        });
        if (error instanceof ApplicationNotDispatchedError) {
          return finish(undefined, error, undefined, normalizeToolOutcome(undefined, error));
        }
        return finish(undefined, error, undefined, outcome);
      }
      return finish(executionWithRuntime?.result, undefined, executionWithRuntime?.policyTrace);
    } finally {
      if (typeof stopHeartbeat === "function") {
        stopHeartbeat();
      }
    }
  }
}
