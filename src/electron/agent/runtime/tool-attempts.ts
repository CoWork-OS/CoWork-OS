import { withRunEvidence } from "./run-evidence";
import { createHash, randomUUID } from "node:crypto";
import type { ToolAttempt, ToolAttemptEffect } from "../../../shared/types";
import { AGENT_RECORD, BACKGROUND_STARTED } from "../../database/tool-attempt-sql";
import { createLogger } from "../../utils/logger";
import { normalizeToolOutcome, projectToolResult, type CanonicalToolOutcome } from "./tool-outcome";
import { resolveToolEffect, suggestedReadBackTool, toolCallTarget } from "./tool-effect";

const logger = createLogger("ToolAttempts");

/** The persistence the tracker needs; `ToolAttemptRepository` in production. */
export interface ToolAttemptPersistence {
  begin(input: {
    id: string;
    taskId: string;
    runId?: string;
    operationId: string;
    ownerPid: number;
    awaitingDispatch?: boolean;
    applicationCommand?: { action: "execute" | "cancel"; operationId: string };
    expectedHash?: string;
    stepId?: string;
    toolName: string;
    argsHash: string;
    idempotencyKey: string;
    effect: Exclude<ToolAttemptEffect, "read">;
    target?: string;
    startedAt: number;
  }): Promise<ToolAttempt>;
  holdForApproval?(id: string, taskId: string, runId: string): Promise<boolean>;
  markDispatched?(id: string, taskId: string, runId: string): Promise<boolean>;
  bindPilotCase?(
    id: string,
    taskId: string,
    runId: string,
    toolName: string,
    key: string,
    issueKey?: string,
  ): Promise<boolean>;
  bindJob?(
    id: string,
    taskId: string,
    runId: string,
    toolName: string,
    jobHash: string,
  ): Promise<boolean>;
  hasPendingJob?(
    taskId: string,
    runId: string,
    toolName: string,
    jobHash: string,
  ): Promise<boolean>;
  settleJob?(
    taskId: string,
    runId: string,
    toolName: string,
    jobHash: string,
    status: "completed" | "failed" | "cancelled",
  ): Promise<boolean>;
  finish(
    id: string,
    status: "completed" | "failed" | "unknown" | "cancelled",
    finishedAt: number,
    reason?: string,
  ): Promise<ToolAttempt | undefined>;
  confirmFile?(
    taskId: string,
    target: string,
    digest: string,
    at: number,
    runId?: string,
  ): Promise<boolean>;
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([, entry]) => entry !== undefined)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, entry]) => [key, canonicalize(entry)]),
    );
  }
  return value;
}

export function toolArgsHash(input: unknown): string {
  return createHash("sha256")
    .update(JSON.stringify(canonicalize(input ?? null)))
    .digest("hex");
}

/**
 * Only a retry explicitly tied to the same durable intent can reuse the key.
 * Identical arguments alone do not identify a user action.
 */
export function toolIdempotencyKey(
  taskId: string,
  stepId: string | undefined,
  toolName: string,
  input: unknown,
  operationId?: string,
): string {
  return createHash("sha256")
    .update(
      [
        taskId,
        stepId ?? "",
        toolName,
        toolArgsHash(input),
        ...(operationId ? [operationId] : []),
      ].join("\n"),
    )
    .digest("hex")
    .slice(0, 32);
}

/** Thrown in place of a timeout or lost transport for a call that may have had its effect. */
export class ToolOutcomeUnknownError extends Error {
  readonly outcome = "unknown" as const;

  constructor(
    readonly toolName: string,
    readonly idempotencyKey: string,
    readonly attemptId: string,
    readonly target: string | undefined,
    readonly causeMessage: string,
  ) {
    super(
      `Outcome unknown: ${toolName} may have completed (${causeMessage}). ` +
        "Do not repeat it blindly. " +
        `First check the current state with ${suggestedReadBackTool(toolName, target)}. ` +
        `Review the outstanding change before starting another operation. Reference ${idempotencyKey}.`,
    );
    this.name = "ToolOutcomeUnknownError";
  }
}

export function isToolOutcomeUnknownError(error: unknown): error is ToolOutcomeUnknownError {
  return error instanceof ToolOutcomeUnknownError;
}

export interface ToolAttemptHandle {
  attempt: ToolAttempt;
}

function digest(content: string): string {
  return createHash("sha256").update(content, "utf8").digest("hex");
}

function jobKey(toolName: string, provider: string, jobId: string): string {
  if (!toolName?.trim() || !provider?.trim() || !jobId?.trim())
    throw new Error("Missing job identity.");
  return digest(JSON.stringify([toolName, provider, jobId]));
}

function applicationCommand(toolName: string, input: unknown) {
  const command = input as { action?: unknown; operationId?: unknown } | undefined;
  const action = command?.action;
  if (
    toolName !== "application_operation" ||
    (action !== "execute" && action !== "cancel") ||
    typeof command?.operationId !== "string" ||
    !command.operationId ||
    command.operationId.length > 256
  )
    return;
  return { action, operationId: command.operationId } as const;
}

function expectedFileDigest(name: string, input: unknown): string | undefined {
  const write = input as {
    path?: unknown;
    content?: unknown;
    append?: unknown;
    mode?: unknown;
  } | null;
  if (
    name !== "write_file" ||
    typeof write?.path !== "string" ||
    write.path !== toolCallTarget(write) ||
    write.path.length >= 1000 ||
    typeof write.content !== "string" ||
    write.append ||
    write.mode === "append"
  )
    return;
  return digest(write.content);
}

/** The call broke off, but CoWork's own records show that its sub-agent was started. */
export class AgentStartedError extends Error {
  constructor(toolName: string, reason: string) {
    super(
      `${toolName} did not finish (${reason}), but its sub-agent was started and may still be ` +
        "running. Do not start it again. Find it with list_agents, then use wait_for_agent.",
    );
    this.name = "AgentStartedError";
  }
}

/** An unrecorded mutation must stop before any tool handler can run. */
export class IntentNotRecordedError extends Error {
  constructor(name: string, cause?: unknown) {
    const message =
      cause instanceof Error && /outstanding change|no longer active/.test(cause.message)
        ? cause.message
        : "The change log is unavailable. Restore storage and retry the request.";
    super(name + " was not dispatched. " + message, { cause });
    this.name = "IntentNotRecordedError";
  }
}

export class ToolAttemptTracker {
  private readonly active = new Map<string, ToolAttempt>();
  constructor(
    private readonly store: ToolAttemptPersistence | undefined,
    private readonly taskId: string,
    readonly runId?: string,
    /** A local checkout check binds its dispatch to the reviewed revision, including after approval. */
    readonly verifyShellContext?: () => Promise<void>,
  ) {}

  owns(name: string, ref?: { attemptId: string; idempotencyKey: string }): boolean {
    if (!ref) return false;
    const attempt = this.active.get(ref.attemptId);
    return attempt?.toolName === name && attempt.idempotencyKey === ref.idempotencyKey;
  }

  async bindPilotCase(
    name: string,
    ref: { attemptId: string; idempotencyKey: string },
    key: string,
    issueKey?: string,
  ): Promise<void> {
    if (!this.store?.bindPilotCase) return;
    if (
      !this.owns(name, ref) ||
      !(await this.store.bindPilotCase(
        ref.attemptId,
        this.taskId,
        this.runId ?? this.taskId,
        name,
        key,
        issueKey,
      ))
    )
      throw new IntentNotRecordedError(name);
  }

  /** Local approval may span a restart. No command starts until the owning run
   * moves this specific recorded intent past the dispatch barrier. */
  async authorizeShellDispatch(ref?: { attemptId: string; idempotencyKey: string }): Promise<void> {
    if (this.verifyShellContext) await this.verifyShellContext();
    return this.crossApprovalBoundary("run_command", "markDispatched", ref);
  }

  /** A reviewed write waits for its approval before any effect, and that wait may span a
   * restart. `hold` records the wait; `release` ends it, and nothing is written unless it
   * succeeds. A write made on behalf of another tool has no intent of its own to hold. */
  reviewedWriteBarrier(ref?: {
    attemptId: string;
    idempotencyKey: string;
  }): { hold: () => Promise<void>; release: () => Promise<void> } | undefined {
    if (!ref || !this.owns("write_file", ref)) return undefined;
    return {
      hold: () => this.crossApprovalBoundary("write_file", "holdForApproval", ref),
      release: () => this.crossApprovalBoundary("write_file", "markDispatched", ref),
    };
  }

  private async crossApprovalBoundary(
    toolName: string,
    move: "holdForApproval" | "markDispatched",
    ref?: { attemptId: string; idempotencyKey: string },
  ): Promise<void> {
    if (!this.store?.[move]) return;
    if (!ref || !this.owns(toolName, ref)) throw new IntentNotRecordedError(toolName);
    try {
      if (await this.store[move](ref.attemptId, this.taskId, this.runId ?? this.taskId)) return;
      throw new Error("This run is no longer active.");
    } catch (error) {
      throw new IntentNotRecordedError(toolName, error);
    }
  }

  /** Bind the receipt before exposing a submitted job. Losing the acknowledgement
   * must leave this attempt uncertain, never grant permission to submit it again. */
  async bindJob(
    ref: { attemptId: string; idempotencyKey: string } | undefined,
    provider: string,
    jobId: string,
    toolName = "generate_video",
  ): Promise<void> {
    if (!ref || !this.owns(toolName, ref))
      throw new Error("The job does not belong to this operation.");
    const attempt = this.active.get(ref.attemptId)!;
    try {
      if (
        await this.store?.bindJob?.(
          attempt.id,
          this.taskId,
          this.runId ?? this.taskId,
          toolName,
          jobKey(toolName, provider, jobId),
        )
      )
        return;
    } catch (error) {
      logger.warn("Could not save an accepted job reference", toolName, error);
    }
    // This is a failure after dispatch, even if the storage error sounds like a rejection.
    const reason = "the accepted job reference could not be recorded";
    await this.record(
      { attempt },
      { success: false, status: "unknown", blocked: false, retryable: false, reason },
    );
    throw new ToolOutcomeUnknownError(
      toolName,
      attempt.idempotencyKey,
      attempt.id,
      attempt.target,
      reason,
    );
  }

  async hasPendingJob(
    provider: string,
    jobId: string,
    toolName = "generate_video",
  ): Promise<boolean> {
    return !!(await this.store?.hasPendingJob?.(
      this.taskId,
      this.runId ?? this.taskId,
      toolName,
      jobKey(toolName, provider, jobId),
    ));
  }

  async settleJob(
    provider: string,
    jobId: string,
    status: "completed" | "failed" | "cancelled",
    toolName = "generate_video",
  ): Promise<boolean> {
    return !!(await this.store?.settleJob?.(
      this.taskId,
      this.runId ?? this.taskId,
      toolName,
      jobKey(toolName, provider, jobId),
      status,
    ));
  }

  /** A host callback closes the exact command attempt. Names or matching arguments are not receipts. */
  backgroundExit(ref?: {
    attemptId: string;
    idempotencyKey: string;
  }): ((exitCode: number | null, stopped: boolean) => void) | undefined {
    if (!ref || !this.owns("run_command", ref)) return;
    const attempt = this.active.get(ref.attemptId)!;
    return (code, stopped) => {
      if (code == null || stopped) return;
      void this.lateReceipt(
        { attempt },
        normalizeToolOutcome({ success: code === 0, exitCode: code }),
      );
    };
  }

  identity(ref?: { attemptId: string; idempotencyKey: string }): {
    runId?: string;
    operationId?: string;
  } {
    if (!ref) return {};
    const attempt = this.active.get(ref.attemptId);
    return attempt?.idempotencyKey === ref.idempotencyKey
      ? { runId: attempt.runId, operationId: attempt.operationId }
      : {};
  }

  async begin(
    toolName: string,
    input: unknown,
    effect: ToolAttemptEffect,
    stepId?: string,
  ): Promise<ToolAttemptHandle | null> {
    if (effect === "read") return null;
    if (!this.store) throw new IntentNotRecordedError(toolName);
    const operationId = randomUUID();
    const id = randomUUID();
    try {
      const attempt = await this.store.begin({
        id,
        taskId: this.taskId,
        operationId,
        runId: this.runId ?? this.taskId,
        ownerPid: process.pid,
        ...(toolName === "run_command" && this.store.markDispatched
          ? { awaitingDispatch: true }
          : {}),
        applicationCommand: applicationCommand(toolName, input),
        stepId,
        toolName,
        argsHash: toolArgsHash(input),
        idempotencyKey: toolIdempotencyKey(this.taskId, stepId, toolName, input, operationId),
        effect,
        target: toolCallTarget(input),
        expectedHash: expectedFileDigest(toolName, input),
        startedAt: Date.now(),
      });
      if (attempt?.id !== id || attempt.status !== "started")
        throw new Error("Intent was not stored.");
      this.active.set(id, attempt);
      return { attempt };
    } catch (error) {
      throw new IntentNotRecordedError(toolName, error);
    }
  }

  /** Shared by coordinated, direct, and streaming calls. Never reinterpret a thrown storage failure as a tool rejection. */
  async record(handle: ToolAttemptHandle | null, outcome: CanonicalToolOutcome): Promise<void> {
    if (!handle) return;
    const { attempt } = handle;
    this.active.delete(attempt.id);
    // An agent that outlasted the wait was still started, so a retry must not start it again.
    const status =
      outcome.success || outcome.agentRunning
        ? "completed"
        : outcome.status === "unknown"
          ? "unknown"
          : outcome.status === "cancelled"
            ? "cancelled"
            : "failed";
    // Do not store provider exception text or raw payloads in the ledger.
    let reason = outcome.reason?.slice(0, 200) ?? "no final result";
    try {
      const saved = await this.store?.finish(
        attempt.id,
        status,
        Date.now(),
        status === "completed"
          ? outcome.startedProcessId
            ? BACKGROUND_STARTED
            : undefined
          : status === "unknown"
            ? outcome.pending
              ? "awaiting_receipt"
              : "outcome_unknown"
            : outcome.status,
      );
      if (saved?.status === status && (status !== "unknown" || outcome.pending)) return;
      if (status === "unknown" && saved?.resolution === AGENT_RECORD) {
        if (saved.status === "completed") throw new AgentStartedError(attempt.toolName, reason);
        return;
      }
      if (saved?.status === "cancelled" && saved.reason === "not_dispatched") {
        if (outcome.success || outcome.pending)
          throw new IntentNotRecordedError(
            attempt.toolName,
            new Error("This run is no longer active."),
          );
        return;
      }
      // The exit callback may have won the race with a startup acknowledgement.
      if (
        (outcome.pending || outcome.startedProcessId) &&
        (saved?.status === "completed" ||
          saved?.status === "failed" ||
          saved?.status === "cancelled")
      )
        return;
      if (saved?.status !== status) reason = "the result could not be recorded";
    } catch (error) {
      if (error instanceof IntentNotRecordedError || error instanceof AgentStartedError)
        throw error;
      logger.warn("Could not save tool outcome", attempt.toolName, error);
      reason = "the result could not be recorded";
    }
    throw new ToolOutcomeUnknownError(
      attempt.toolName,
      attempt.idempotencyKey,
      attempt.id,
      attempt.target,
      reason,
    );
  }

  async failed(
    handle: ToolAttemptHandle | null,
    error: unknown,
    aborted: boolean,
  ): Promise<unknown> {
    if (!handle || isToolOutcomeUnknownError(error)) return error;
    try {
      await this.record(
        handle,
        normalizeToolOutcome(undefined, error, { effect: handle.attempt.effect, aborted }),
      );
      return error;
    } catch (unknownError) {
      return unknownError;
    }
  }

  /** An exact receipt may arrive after an outer timeout. It never changes task lifecycle. */
  async lateReceipt(handle: ToolAttemptHandle, outcome: CanonicalToolOutcome): Promise<void> {
    if (outcome.status === "unknown") return;
    const status = outcome.success
      ? "completed"
      : outcome.status === "cancelled"
        ? "cancelled"
        : "failed";
    try {
      await this.store?.finish(handle.attempt.id, status, Date.now(), "late_receipt");
    } catch (error) {
      logger.warn("Could not save a late receipt", handle.attempt.toolName, error);
    }
  }

  /** A stat, partial read, extracted document or different file cannot resolve a write. */
  async readBack(name: string, input: unknown, result: unknown): Promise<void> {
    if (!this.store?.confirmFile || name !== "read_file") return;
    const path = (input as { path?: unknown })?.path;
    const file = result as {
      content?: unknown;
      path?: unknown;
      truncated?: unknown;
      format?: unknown;
      size?: number;
      window?: { start: number; end: number; total: number };
    } | null;
    if (
      typeof path !== "string" ||
      !path ||
      path.length >= 1000 ||
      path !== file?.path ||
      file.truncated !== false ||
      file.format ||
      typeof file.content !== "string" ||
      file.content.includes("\ufffd") ||
      Buffer.byteLength(file.content) !== file.size ||
      file.window?.start !== 0 ||
      file.window.end !== file.size ||
      file.window.total !== file.size
    )
      return;
    try {
      await this.store.confirmFile(this.taskId, path, digest(file.content), Date.now(), this.runId);
    } catch (error) {
      // The read is usable. The outstanding effect stays open.
      logger.warn("Could not confirm a file read-back", error);
    }
  }

  /** Alternate registry entry points share exactly the same dispatch and verdict rules. */
  async dispatch<T>(
    name: string,
    input: unknown,
    runtime: Record<string, unknown> | undefined,
    invoke: (runtime: Record<string, unknown>) => Promise<T>,
    resultOf: (value: T) => unknown,
  ): Promise<T> {
    const effect = resolveToolEffect(name, { input });
    const signal = runtime?.signal instanceof AbortSignal ? runtime.signal : undefined;
    signal?.throwIfAborted();
    const handle = await this.begin(
      name,
      input,
      effect,
      typeof runtime?.stepId === "string" ? runtime.stepId : undefined,
    );
    let value: T;
    if (signal?.aborted) {
      await this.record(handle, normalizeToolOutcome({ status: "cancelled" }));
      signal.throwIfAborted();
    }
    try {
      value = await withRunEvidence({ id: this.taskId, runId: this.runId }, () =>
        invoke({
          ...runtime,
          ...(handle
            ? {
                toolAttempt: {
                  attemptId: handle.attempt.id,
                  idempotencyKey: handle.attempt.idempotencyKey,
                },
              }
            : {}),
        }),
      );
    } catch (error) {
      throw await this.failed(handle, error, !!signal?.aborted);
    }
    const result = resultOf(value);
    const outcome = normalizeToolOutcome(result, undefined, {
      toolName: name,
      effect,
      aborted: signal?.aborted,
    });
    await this.record(handle, outcome);
    if (!handle && outcome.success) await this.readBack(name, input, result);
    if (outcome.success) return value;
    const projected = projectToolResult(result, outcome);
    return (value === result ? projected : { ...value, result: projected }) as T;
  }
}

export function unresolvedUnknownAttempts(attempts: readonly ToolAttempt[]): ToolAttempt[] {
  return attempts.filter((attempt) => attempt.status === "unknown" || attempt.status === "started");
}

export function describeUnverifiedAttempts(attempts: readonly ToolAttempt[]): string {
  const listed = attempts
    .slice(0, 5)
    .map((attempt) =>
      attempt.target ? `${attempt.toolName} on ${attempt.target}` : attempt.toolName,
    );
  const more =
    attempts.length > listed.length ? `, and ${attempts.length - listed.length} more` : "";
  return `Not verified: ${listed.join("; ")}${more}. ${attempts.length === 1 ? "This call" : "These calls"} may or may not have taken effect (the outcome was unknown after a timeout, a lost connection or a stop). Check before relying on this result.`;
}
