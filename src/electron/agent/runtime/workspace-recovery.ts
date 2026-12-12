import { ApplicationNotDispatchedError } from "../../applications/ApplicationAdapterCatalog";
import type { CoordinatedToolExecutionResult } from "./ToolExecutionCoordinator";
import { IntentNotRecordedError, isToolOutcomeUnknownError } from "./tool-attempts";
import { resolveToolEffect } from "./tool-effect";
import { normalizeToolOutcome } from "./tool-outcome";

export interface WorkspaceAttempt {
  toolName: string;
  input: Any;
  toolTimeoutMs: number;
  targetPaths?: string[];
  stepId?: string;
  followUp?: boolean;
}

export interface WorkspaceRecovery {
  recovered: boolean;
  result?: Any;
  input?: Any;
  failureHint?: string;
  execution?: CoordinatedToolExecutionResult;
}

export function mustStopRecovery(error: unknown): boolean {
  return (
    isToolOutcomeUnknownError(error) ||
    error instanceof IntentNotRecordedError ||
    error instanceof ApplicationNotDispatchedError ||
    (error instanceof Error && error.name === "AbortError")
  );
}

/**
 * A different path is a different attempt. Finish the rejected call on its original
 * target before asking for a second, separately authorized dispatch. An ambiguous
 * result or cancellation is never a reason to try a path alias.
 */
export async function executeWithWorkspaceRecovery(
  request: WorkspaceAttempt,
  dispatch: () => Promise<CoordinatedToolExecutionResult>,
  recover: (request: WorkspaceAttempt & { errorMessage: string }) => Promise<WorkspaceRecovery>,
): Promise<CoordinatedToolExecutionResult & { recoveredInput?: Any }> {
  const { toolName, input } = request;
  const effect = resolveToolEffect(toolName, { input });
  let original: CoordinatedToolExecutionResult | undefined;
  let failure: unknown;
  try {
    original = await dispatch();
  } catch (error) {
    if (
      mustStopRecovery(error) ||
      normalizeToolOutcome(undefined, error, { toolName, effect }).status !== "error"
    )
      throw error;
    failure = error;
  }
  if (original) {
    const verdict =
      original.outcome ??
      normalizeToolOutcome(original.result, original.error, { toolName, effect });
    if (verdict.status !== "error") return original;
  }
  const errorMessage = original
    ? String(original.result?.error || original.result?.message || original.outcome?.reason || "")
    : failure instanceof Error
      ? failure.message
      : String(failure);
  const retry = await recover({ ...request, errorMessage });
  if (retry.recovered && retry.execution)
    return { ...retry.execution, recoveredInput: retry.input };
  if (retry.failureHint) throw new Error(retry.failureHint, { cause: failure });
  if (original) return original;
  throw failure;
}
