import { classifyRunOutcome } from "../../shared/run-outcome";
import { describeOutcomeFollowUp } from "../../shared/run-outcome-presentation";
import { describeCronRunStatus } from "../../shared/cron-outcomes";
import type { CronJobStatus, CronServiceDeps } from "./types";

type CronTask = NonNullable<Awaited<ReturnType<NonNullable<CronServiceDeps["getTaskStatus"]>>>>;
interface CronTaskResult {
  status: CronJobStatus;
  /** Local diagnostics. Never forward a raw error to a channel. */
  error?: string;
  /** Plain text from fixed result labels, safe for delivery and outbox replay. */
  outcomeDetail?: string;
}

/** Null keeps a lease alive during execution or automatic verification. */
export function cronTaskResult(task: CronTask): CronTaskResult | null {
  const outcome = classifyRunOutcome(task);
  if (
    outcome.kind === "active" ||
    (outcome.kind === "waiting" &&
      (task.terminalStatus === "awaiting_verification" || task.outcomeReason === "cancelling"))
  )
    return null;
  if (outcome.successful) return { status: "ok" };

  let status: CronJobStatus;
  switch (outcome.kind) {
    case "legacy":
      status = "unknown";
      break;
    case "partial":
      status = "partial_success";
      break;
    case "needs_action":
    case "waiting":
      status = "needs_user_action";
      break;
    case "cancelled":
      status = "cancelled";
      break;
    default:
      status = "error";
  }
  const outcomeDetail = [outcome.label, describeOutcomeFollowUp(task, outcome)]
    .filter(Boolean)
    .join(" · ");
  return {
    status,
    outcomeDetail,
    error: task.error || (status === "partial_success" ? undefined : outcomeDetail),
  };
}

export function formatCronChannelMessage(
  params: Pick<
    Parameters<NonNullable<CronServiceDeps["deliverToChannel"]>>[0],
    "status" | "outcomeDetail" | "resultText" | "summaryOnly" | "jobName" | "taskId"
  >,
): string {
  const { status, jobName, summaryOnly, taskId } = params;
  const text =
    !summaryOnly &&
    (status === "ok" || status === "partial_success" || status === "needs_user_action")
      ? params.resultText?.trim()
      : undefined;
  if (status === "ok" && text) return `**${jobName}**\n\n${text}`;
  const label = describeCronRunStatus(status);
  return [
    `${label.emoji} **Scheduled Task: ${jobName}**`,
    params.outcomeDetail || label.sentence,
    text,
    taskId && !summaryOnly ? `_Task ID: ${taskId}_` : undefined,
  ]
    .filter(Boolean)
    .join("\n\n");
}
