import { classifyRunOutcome, type RunNextAction, type RunOutcomeKind } from "../shared/run-outcome";
import { describeOutcomeFollowUp } from "../shared/run-outcome-presentation";
import type { Task } from "../shared/types";

/**
 * Pauses that can't clear while `cowork run` waits: the daemon doesn't retry them, so the task
 * stays paused until someone fixes the cause and resumes it.
 */
const STUCK_PAUSE_REASONS = new Set(["access_profile_unavailable"]);

export interface RunUserActionStop {
  payload: Record<string, unknown>;
  text: string;
}

/**
 * Whether `cowork run` should stop waiting (exit 3) because a person must act. The daemon marks
 * those pauses `needs_user_action`; other pauses and blocks (an application operation still
 * running, an event wait, independent verification) clear on their own and are waited out.
 * `--exit-on-input` stops at any of them, and a pause that can't clear stops the run anyway.
 */
export function describeUserActionStop(
  task: Pick<
    Task,
    "id" | "status" | "terminalStatus" | "awaitingUserInputReasonCode" | "error" | "outcomeReason"
  >,
  options: { exitOnInput: boolean },
): RunUserActionStop | null {
  if (
    task.status !== "paused" ||
    task.terminalStatus !== "needs_user_action" ||
    classifyRunOutcome(task).nextAction !== "respond"
  )
    return null;
  const reason = task.awaitingUserInputReasonCode?.trim() || "needs_user_action";
  if (!options.exitOnInput && !STUCK_PAUSE_REASONS.has(reason)) return null;
  const message = task.error?.trim() || "The task is waiting for a person to act.";
  return {
    payload: { type: "needs_user_action", reason, taskId: task.id, message },
    text: `Needs your action: ${message}`,
  };
}

/** `cowork run --timeout-ms`: a whole number of milliseconds above zero, or absent. */
export function validateRunTimeoutMs(value: number | undefined): number | undefined {
  if (value === undefined) return undefined;
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error("--timeout-ms must be a whole number of milliseconds greater than 0.");
  }
  return value;
}

/** One final record for a followed run. A client timeout and a signal are not task verdicts. */
export type FollowedTask = Pick<
  Task,
  | "id"
  | "runId"
  | "runRevision"
  | "status"
  | "terminalStatus"
  | "failureClass"
  | "resultSummary"
  | "providerStop"
  | "outcomeReason"
  | "verificationVerdict"
  | "awaitingUserInputReasonCode"
  | "error"
>;

export interface CliTaskOutcome {
  type: "task_outcome";
  taskId: string;
  runId?: string;
  runRevision?: number;
  status?: Task["status"];
  terminalStatus?: Task["terminalStatus"];
  outcome: RunOutcomeKind | "timed_out" | "client_interrupted";
  label: string;
  successful: boolean;
  exitCode: 0 | 1 | 3 | 130;
  nextAction: RunNextAction;
  reason?: string;
  guidance?: string;
}

/** The process waits through recoverable pauses unless it explicitly yielded to a person. */
export function followedTaskOutcome(
  task: FollowedTask,
  inputReason?: string,
): CliTaskOutcome | null {
  const decision = classifyRunOutcome(task);
  if (decision.exitCode === null && !inputReason) return null;
  const reason =
    inputReason ?? task.outcomeReason ?? task.failureClass ?? task.awaitingUserInputReasonCode;
  const guidance = describeOutcomeFollowUp(task, decision);
  return {
    type: "task_outcome",
    taskId: task.id,
    runId: task.runId,
    runRevision: task.runRevision,
    status: task.status,
    terminalStatus: task.terminalStatus,
    outcome: inputReason ? "needs_action" : decision.kind,
    label: inputReason ? "Needs attention" : decision.label,
    successful: decision.successful,
    exitCode: decision.exitCode ?? 3,
    nextAction: inputReason ? "respond" : decision.nextAction,
    ...(reason ? { reason } : {}),
    ...(guidance ? { guidance } : {}),
  };
}

export function clientStopOutcome(
  taskId: string,
  reason: "timed_out" | "client_interrupted",
): CliTaskOutcome {
  return {
    type: "task_outcome",
    taskId,
    outcome: reason,
    label: reason === "timed_out" ? "Timed out" : "Client interrupted",
    successful: false,
    exitCode: reason === "timed_out" ? 1 : 130,
    nextAction: "review",
    guidance: "Check the task before retrying.",
  };
}

export function formatCliTaskOutcome(outcome: CliTaskOutcome): string {
  return [outcome.label, outcome.guidance].filter(Boolean).join(" · ");
}
