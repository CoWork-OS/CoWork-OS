import {
  ApplicationVerificationSchema,
  projectApplicationOperation,
  type ApplicationOperation,
} from "../../../shared/application-execution";
import { isSubAgentStillRunning } from "../../../shared/run-outcome";
import type {
  ToolAttemptEffect,
  ToolCoverage,
  ToolResultEnvelopeStatus,
} from "../../../shared/types";

export type CanonicalToolOutcomeStatus = "success" | "error" | "blocked" | "cancelled" | "unknown";

export interface CanonicalToolOutcome {
  status: CanonicalToolOutcomeStatus;
  success: boolean;
  blocked: boolean;
  retryable: boolean;
  /** A queue, running process or sub-agent has the job. Its final effect is still outstanding. */
  pending?: { state: "queued" | "running"; id: string };
  /** CoWork started this process and still tracks it. The start itself is confirmed. */
  startedProcessId?: string;
  /** Only the wait for a started sub-agent ended; the agent goes on. */
  agentRunning?: true;
  result?: unknown;
  error?: unknown;
  reason?: string;
  /** How much of the asked-for scope was checked; absent when the tool does not say. */
  coverage?: ToolCoverage;
  /** When the underlying data was last updated, separate from the query time. */
  dataAsOf?: number;
  queriedAt?: number;
}

const FAILURE_STATUSES = new Set([
  "error",
  "failed",
  "failure",
  "discarded",
  "timeout",
  "timed_out",
  "timed-out",
]);
const BLOCKED_STATUSES = new Set([
  "blocked",
  "denied",
  "unauthorized",
  "forbidden",
  "not_allowed",
  "not-allowed",
  "rejected",
]);
const CANCELLED_STATUSES = new Set(["cancelled", "canceled", "aborted", "interrupted"]);
const TIMEOUT_STATUSES = new Set(["timeout", "timed_out", "timed-out"]);
/**
 * Failures after which a dispatched call may still have had its effect: a timeout, a lost
 * connection or transport, or an abort that arrived while the call was running.
 */
const OUTCOME_UNKNOWN_FAILURE =
  /timed out|timeout|etimedout|econnreset|econnaborted|epipe|socket hang up|connection (?:closed|reset|lost)|transport (?:closed|error|failed|failure)|network error|aborted|outcome unknown/i;

/** What the caller knows about the call beyond its result. */
export interface ToolOutcomeContext {
  /** Supplied by the host, never from result fields. */
  toolName?: string;
  /** Whether the tool can change something; only `read` keeps the old timeout handling. */
  effect?: ToolAttemptEffect;
  /** The call's abort signal fired while it was running. */
  aborted?: boolean;
}

function outcomeUnknown(reasonDetail: string | undefined, error?: unknown): CanonicalToolOutcome {
  return {
    status: "unknown",
    success: false,
    blocked: false,
    retryable: false,
    ...(error !== undefined ? { error } : {}),
    reason: reasonDetail ? `outcome_unknown: ${reasonDetail}` : "outcome_unknown",
  };
}
const UNKNOWN_STATUSES = new Set([
  "unknown",
  "queued",
  "running",
  "pending",
  "in_progress",
  "in-progress",
  "skipped",
]);

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function messageFrom(value: unknown): string | undefined {
  if (typeof value === "string" && value.trim()) return value.trim();
  const record = asRecord(value);
  if (record && typeof record.message === "string" && record.message.trim()) {
    return record.message.trim();
  }
  return undefined;
}

/**
 * CoWork's own report on a process it started and still tracks. The start is confirmed, and
 * reading a running process is a finished read, so neither waits for the process to exit: a
 * dev server never does. The tool name comes from the host, so no connector can claim this.
 */
function runningProcessId(
  records: readonly Record<string, unknown>[],
  toolName: string | undefined,
): string | undefined {
  if (toolName !== "run_command" && toolName !== "process_output") return;
  const report = records.find(
    (record) =>
      record.success === true &&
      record.running === true &&
      record.status === "running" &&
      typeof record.process_id === "string" &&
      record.process_id.trim() !== "" &&
      (toolName === "process_output" || record.background === true),
  );
  return report ? String(report.process_id).slice(0, 4096) : undefined;
}

/**
 * CoWork's own report that it started sub-agents. Words such as "timeout" in it are about the
 * wait or about the agent's work, so they leave no doubt about the start. The tool name comes from
 * the host, so no connector can claim this.
 */
function reportsStartedAgent(
  record: Record<string, unknown> | null,
  toolName: string | undefined,
): boolean {
  const handle =
    toolName === "spawn_agent"
      ? record?.task_id
      : toolName === "orchestrate_agents"
        ? record?.run_id
        : undefined;
  return typeof handle === "string" && handle.trim() !== "";
}

/** An application command can persist a plan without dispatching the planned effect. */
function applicationCommandOutcome(value: unknown): CanonicalToolOutcome | undefined {
  const row = asRecord(value);
  const operation = asRecord(row?.operation);
  if (!row) return;
  // Alternate registry callers may already have projected an unsuccessful
  // command. Keep that status when the coordinator wraps it for the model.
  if (
    row.success === false &&
    ["error", "blocked", "unknown", "cancelled", "running", "queued"].includes(String(row.status))
  )
    return;
  if (!operation) {
    if (row.operationId || row.applicationAction || row.status === "complete") {
      return outcomeUnknown("The application operation receipt is missing.");
    }
    return;
  }
  const action = row.applicationAction;
  const projection = asRecord(row.projection);
  if (
    typeof operation.id !== "string" ||
    !operation.id ||
    operation.id !== row.operationId ||
    projection?.operationId !== operation.id ||
    projection.status !== row.status
  ) {
    return outcomeUnknown("The application operation receipt is missing or inconsistent.");
  }
  const failure = (reason: string): CanonicalToolOutcome => ({
    status: "error",
    success: false,
    blocked: false,
    retryable: false,
    reason,
    result: value,
  });
  if (row.success === false || row.ok === false || row.isError === true) {
    return failure(messageFrom(row.error) ?? "Application command failed.");
  }
  if (row.status === "cancelled") {
    return { status: "cancelled", success: false, blocked: false, retryable: false, result: value };
  }
  if (row.status === "failed" || row.status === "superseded") {
    return failure(messageFrom(row.error) ?? "Application operation did not complete.");
  }
  if (
    action === "cancel" &&
    (operation.cancellation === "unsupported" ||
      (operation.cancellation === "requested" && operation.pendingAction !== "cancel"))
  ) {
    return {
      status: "blocked",
      success: false,
      blocked: true,
      retryable: false,
      result: value,
      reason:
        operation.cancellation === "unsupported"
          ? "The application does not support cancellation. Check the original operation."
          : "Cancellation requested. Check the original operation for confirmation.",
    };
  }
  if (row.status === "unknown")
    return outcomeUnknown(messageFrom(row.error) ?? "Check the original application operation.");
  if (row.error) return failure(messageFrom(row.error) ?? "Application command failed.");
  if (
    (action === "create" || action === "prepare" || action === "review") &&
    ((action === "create" && operation.execution === "planned") ||
      (operation.execution === "prepared" && operation.prepared)) &&
    (row.status === "in_progress" || row.status === "needs_decision")
  ) {
    return { status: "success", success: true, blocked: false, retryable: false, result: value };
  }
  if (
    row.status === "needs_decision" ||
    (row.status === "in_progress" &&
      (operation.execution === "planned" || operation.execution === "prepared"))
  ) {
    return {
      status: "blocked",
      success: false,
      blocked: true,
      retryable: false,
      result: value,
      reason:
        row.status === "needs_decision"
          ? "Review the prepared application action."
          : "The application operation has not been executed.",
    };
  }
  if (row.status === "in_progress") {
    return {
      ...outcomeUnknown("Waiting for the application's final receipt."),
      result: value,
      pending: { state: "running", id: operation.id },
    };
  }
  if (row.status === "partial" || row.status === "unverified") {
    if (action === "execute")
      return outcomeUnknown(
        "The application write could not be verified. Check the original operation before continuing.",
      );
    return failure(
      "The application result is " +
        row.status +
        ". Check the original operation before continuing.",
    );
  }
  if (
    row.status !== "complete" ||
    !row.result ||
    !asRecord(operation.route) ||
    !asRecord(operation.request) ||
    projectApplicationOperation(operation as unknown as ApplicationOperation).status !== "complete"
  ) {
    return outcomeUnknown("The application result has no verified receipt.");
  }
  return { status: "success", success: true, blocked: false, retryable: false, result: value };
}

function statusFrom(value: unknown): CanonicalToolOutcomeStatus | null {
  const normalized = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (BLOCKED_STATUSES.has(normalized)) return "blocked";
  if (CANCELLED_STATUSES.has(normalized)) return "cancelled";
  if (FAILURE_STATUSES.has(normalized)) return "error";
  if (UNKNOWN_STATUSES.has(normalized)) return "unknown";
  // `created` and `already_exists` are a connector's write statuses (WP8): already_exists means
  // an earlier attempt of the same call made the change, so this one succeeded without a duplicate.
  if (
    normalized === "success" ||
    normalized === "completed" ||
    normalized === "ok" ||
    normalized === "created" ||
    normalized === "already_exists"
  ) {
    return "success";
  }
  return null;
}

/**
 * Normalize every tool result shape used by serial execution, parallel
 * execution, persisted events, and progress scoring.  Failure signals always
 * win over optimistic `success` fields; a missing result is unknown rather
 * than silently treated as success.
 */
export function normalizeToolOutcome(
  value: unknown,
  thrownError?: unknown,
  context: ToolOutcomeContext = {},
): CanonicalToolOutcome {
  const mayHaveEffect = context.effect !== undefined && context.effect !== "read";
  if (thrownError !== undefined) {
    const message = messageFrom(thrownError);
    const error = asRecord(thrownError);
    if (
      mayHaveEffect &&
      error?.dispatched !== false &&
      (context.aborted ||
        OUTCOME_UNKNOWN_FAILURE.test(message ?? "") ||
        OUTCOME_UNKNOWN_FAILURE.test(String(error?.code ?? "")))
    ) {
      return outcomeUnknown(message, thrownError);
    }
    return {
      status: "error",
      success: false,
      blocked: false,
      retryable: false,
      error: thrownError,
      reason: message,
    };
  }

  if (context.toolName === "application_operation") {
    const command = applicationCommandOutcome(value);
    if (command) return command;
  }
  if (isSubAgentStillRunning(context.toolName, value)) {
    const answer = value as Record<string, unknown>;
    return {
      ...outcomeUnknown(undefined),
      result: value,
      // Tells the model what to do while the sub-agent works.
      reason: messageFrom(answer.message) ?? "The sub-agent is still running.",
      pending: { state: "running", id: String(answer.task_id).slice(0, 4096) },
    };
  }
  const outer = asRecord(value);
  const envelope = asRecord(outer?.envelope);
  const wrapped = !!outer && Object.prototype.hasOwnProperty.call(outer, "result");
  const result = wrapped
    ? outer.result
    : envelope && Object.prototype.hasOwnProperty.call(envelope, "structuredData")
      ? envelope.structuredData
      : value;
  const nested = asRecord(result);
  // Inspect the connector's structured status before formatting its text for display.
  const records = [
    ...new Set(
      [
        outer,
        envelope,
        nested,
        asRecord(outer?.structuredContent),
        asRecord(nested?.structuredContent),
        asRecord(envelope?.structuredData),
      ].filter((record): record is Record<string, unknown> => !!record),
    ),
  ];
  // Connectors may report a completed POST while their own read-back is missing
  // or contradictory. A declared verification receipt must support the write.
  if (mayHaveEffect) {
    for (const record of records) {
      const structured = asRecord(record.structuredContent);
      if (!structured || !("receipt" in structured)) continue;
      const receipt = ApplicationVerificationSchema.safeParse(structured.receipt);
      if (receipt.success && receipt.data.result?.data?.contract === "case-closure.v1") {
        const check = receipt.data.result.data;
        if (check.technicalStatus === "verified" && check.businessStatus !== "verified") {
          return outcomeUnknown(
            "The record changed, but closure criteria were not met. Review the customer evidence before taking another action.",
          );
        }
        if (
          check.technicalStatus !== "verified" ||
          !/^[a-f0-9]{64}$/.test(String(check.referenceDigest ?? "")) ||
          receipt.data.expiresAt === undefined
        ) {
          return outcomeUnknown(
            "The case closure evidence is incomplete. Review the original record.",
          );
        }
      }
      if (
        !receipt.success ||
        receipt.data.status !== "verified" ||
        !receipt.data.evidence.length ||
        receipt.data.checkedAt > Date.now() ||
        (receipt.data.expiresAt !== undefined && receipt.data.expiresAt <= Date.now()) ||
        receipt.data.result?.unmetCriteria.length
      ) {
        return outcomeUnknown(
          "The connector did not verify the write. Check the original action before retrying.",
        );
      }
    }
  }
  const statuses = records.map((record) => statusFrom(record.status));
  const explicitError = records.find(
    (record) => record.error != null && record.error !== false && record.error !== "",
  )?.error;
  const reason =
    messageFrom(explicitError) ||
    records
      .map((record) => messageFrom(record.reason) ?? messageFrom(record.message))
      .find(Boolean);
  const retryable = records.some((record) => record.retryable === true);
  const blocked = statuses.includes("blocked") || records.some((record) => record.blocked === true);
  if (blocked || statuses.includes("cancelled"))
    return {
      status: blocked ? "blocked" : "cancelled",
      success: false,
      blocked,
      retryable: !blocked && retryable,
      result,
      error: explicitError,
      reason,
    };
  const failed =
    explicitError !== undefined ||
    statuses.includes("error") ||
    records.some(
      (record) =>
        record.isError === true ||
        record.is_error === true ||
        record.success === false ||
        record.ok === false,
    );
  const rawStatus = (record: Record<string, unknown>) =>
    String(record.status ?? "")
      .trim()
      .toLowerCase();
  const dispatched = !records.some((record) => record.dispatched === false);
  const agentStarted = reportsStartedAgent(nested, context.toolName);
  const processId = failed ? undefined : runningProcessId(records, context.toolName);
  if (processId) {
    return {
      status: "success",
      success: true,
      blocked: false,
      retryable: false,
      result,
      ...(mayHaveEffect ? { startedProcessId: processId } : {}),
    };
  }
  if (
    records.some(
      (record) =>
        TIMEOUT_STATUSES.has(rawStatus(record)) ||
        record.timedOut === true ||
        record.timed_out === true,
    )
  ) {
    if (mayHaveEffect && dispatched) return outcomeUnknown("timeout");
    return {
      status: "error",
      success: false,
      blocked: false,
      retryable,
      result,
      reason: reason || "Tool timed out.",
    };
  }
  if (mayHaveEffect && dispatched) {
    if (
      records.some((record) => rawStatus(record) === "unknown") ||
      (failed &&
        !agentStarted &&
        (context.aborted ||
          OUTCOME_UNKNOWN_FAILURE.test(reason ?? "") ||
          records.some((record) => OUTCOME_UNKNOWN_FAILURE.test(String(record.code ?? "")))))
    ) {
      return outcomeUnknown(reason, explicitError);
    }
  }
  const pendingFlag = records.some((record) => record.pending === true || record.queued === true);
  if ((mayHaveEffect || pendingFlag) && dispatched) {
    if (
      !failed ||
      (pendingFlag &&
        !explicitError &&
        !statuses.includes("error") &&
        !records.some(
          (record) => record.isError === true || record.is_error === true || record.ok === false,
        ))
    ) {
      for (const record of records) {
        const status = rawStatus(record);
        const id = record.jobId ?? record.job_id ?? record.operationId ?? record.process_id;
        const running =
          record.running === true || ["running", "in_progress", "in-progress"].includes(status);
        if (
          (record.pending === true ||
            record.queued === true ||
            running ||
            ["accepted", "queued", "pending"].includes(status)) &&
          (typeof id === "string" || typeof id === "number") &&
          String(id).trim()
        ) {
          return {
            ...outcomeUnknown("Waiting for a final receipt."),
            result,
            pending: { state: running ? "running" : "queued", id: String(id).slice(0, 4096) },
          };
        }
        // The proof verifier uses "accepted" for a completed kernel verdict.
        // No other connector may turn a job acknowledgement into a final receipt.
        const proofVerdict =
          context.toolName === "proof_lab_verify" &&
          record.success === true &&
          (record.verdict === "proved" || record.verdict === "disproved") &&
          typeof record.statementSha256 === "string" &&
          /^[a-f0-9]{64}$/.test(record.statementSha256);
        if (status === "accepted" && !proofVerdict)
          return outcomeUnknown("Waiting for a final receipt.");
      }
      if (pendingFlag) return outcomeUnknown("Waiting for a final receipt.");
    }
  }
  if (failed)
    return {
      status: "error",
      success: false,
      blocked: false,
      retryable,
      ...(agentStarted && explicitError === "TIMEOUT" ? { agentRunning: true as const } : {}),
      result,
      error: explicitError || reason,
      reason,
    };
  if (
    mayHaveEffect &&
    dispatched &&
    records.some((record) =>
      ["partial", "unverified", "needs_decision"].includes(rawStatus(record)),
    )
  ) {
    return outcomeUnknown("The change has no final confirmation.");
  }
  if (statuses.includes("unknown"))
    return {
      status: "unknown",
      success: false,
      blocked: false,
      retryable: !mayHaveEffect && retryable,
      result,
      reason: reason || "Tool is still in progress.",
    };
  const wrapperOnly =
    !!outer &&
    !wrapped &&
    !("structuredData" in outer) &&
    !("content" in outer) &&
    ("tool" in outer ||
      "toolUseId" in outer ||
      "tool_use_id" in outer ||
      outer.type === "tool_result" ||
      outer.type === "tool_error") &&
    !envelope?.structuredData;
  if (result == null || wrapperOnly) {
    return {
      status: context.effect === "read" || !dispatched ? "error" : "unknown",
      success: false,
      blocked: false,
      retryable: false,
      reason: "Tool returned no result.",
    };
  }
  return { status: "success", success: true, blocked: false, retryable, result };
}

/** A write may return a structured receipt directly or inside the connector envelope. */
export function normalizeStructuredWriteOutcome(value: unknown): CanonicalToolOutcome {
  const context = { effect: "unknown" } as const;
  const direct = normalizeToolOutcome(value, undefined, context);
  if (!direct.success) return direct;
  const wrapped = normalizeToolOutcome({ structuredContent: value }, undefined, context);
  if (!wrapped.success) return wrapped;
  const record = asRecord(value);
  if (
    record?.running === true ||
    ["partial", "preview", "unverified", "needs_decision"].includes(
      String(record?.status).trim().toLowerCase(),
    )
  ) {
    return outcomeUnknown("Waiting for a final receipt.");
  }
  return direct;
}

/** The model and direct callers see the same verdict even if a connector said success as well. */
export function projectToolResult(value: unknown, outcome: CanonicalToolOutcome): unknown {
  if (outcome.success) return value;
  const original = asRecord(value);
  const payload = {
    ...original,
    success: false,
    ...(original && "ok" in original ? { ok: false } : {}),
    status: outcome.pending?.state ?? outcome.status,
    retryable: outcome.retryable && outcome.status !== "unknown",
  };
  if (outcome.pending)
    return { ...payload, pending: true, jobId: outcome.pending.id, message: outcome.reason };
  return {
    ...payload,
    error: outcome.reason ?? String(outcome.error ?? commandExitText(original) ?? outcome.status),
  };
}

/** A shell result carries an exit code but no error text; name the code, not just "error". */
function commandExitText(result: Record<string, unknown> | null): string | undefined {
  return result?.terminationReason === "normal" &&
    typeof result.exitCode === "number" &&
    result.exitCode !== 0
    ? `Command exited with code ${result.exitCode}`
    : undefined;
}

function textOf(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, 300) : undefined;
}

/**
 * Coverage of a search, list or query result, from the fields tools already return. `partial`
 * when part of the scope was not checked (a limit, a time budget, a policy filter, another page);
 * `complete` only when the tool says it was not truncated; absent when the tool does not say.
 */
export function deriveToolCoverage(toolName: string, result: unknown): ToolCoverage | undefined {
  const record = asRecord(result);
  if (!record || record.success === false) return undefined;
  const explicit = asRecord(record.coverage);
  if (
    explicit &&
    (explicit.status === "complete" ||
      explicit.status === "partial" ||
      explicit.status === "unknown")
  ) {
    return {
      status: explicit.status,
      ...(textOf(explicit.reason) ? { reason: textOf(explicit.reason) } : {}),
    };
  }
  if (record.scanTruncated === true) {
    return {
      status: "partial",
      reason: textOf(record.truncationReason) || "the scan stopped before covering everything",
    };
  }
  if (record.truncated === true) {
    return {
      status: "partial",
      reason:
        textOf(record.truncationReason) ||
        (toolName === "list_directory"
          ? "the folder has more entries than were listed"
          : "results were cut off at the tool's limit"),
    };
  }
  const metadata = asRecord(record.metadata);
  const filteredOut = Number(metadata?.filteredOutCount ?? record.filteredOutCount);
  if (Number.isFinite(filteredOut) && filteredOut > 0) {
    return {
      status: "partial",
      reason: `${filteredOut} result${filteredOut === 1 ? " was" : "s were"} removed by the domain policy`,
    };
  }
  for (const key of ["nextPageToken", "next_page_token", "nextCursor"]) {
    if (textOf(record[key])) {
      return { status: "partial", reason: "more results are available on another page" };
    }
  }
  if (record.hasMore === true) {
    return { status: "partial", reason: "more results are available on another page" };
  }
  if (record.truncated === false) return { status: "complete" };
  return undefined;
}

/** When the data a result describes was last updated, if the tool reports it. */
export function deriveToolDataAsOf(result: unknown): number | undefined {
  const record = asRecord(result);
  if (!record) return undefined;
  for (const key of ["dataAsOf", "lastModified", "modifiedTime", "updatedAt", "modified"]) {
    const value = record[key];
    const time =
      typeof value === "number"
        ? value
        : typeof value === "string"
          ? Date.parse(value)
          : Number.NaN;
    if (Number.isFinite(time) && time > 0) return Math.floor(time);
  }
  return undefined;
}

export function toToolEnvelopeStatus(status: CanonicalToolOutcomeStatus): ToolResultEnvelopeStatus {
  switch (status) {
    case "success":
      return "success";
    case "blocked":
      return "blocked";
    case "cancelled":
      return "cancelled";
    case "unknown":
      return "unknown";
    case "error":
    default:
      return "error";
  }
}
