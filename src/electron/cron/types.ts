/**
 * Cron/Scheduled Task Types for CoWork OS
 */

import type { ChannelType } from "../gateway/channels/types";
import type { AgentConfig, SensitiveSourceRef, TaskProviderStop } from "../../shared/types";
import type { AccessProfileId } from "../../shared/access-profiles";
import type { DraftModel } from "../../shared/draft-model";
import type { CronOutcomeCountMap, CronOutcomeCounts } from "../../shared/cron-outcomes";

import type { CronSchedule, CronSchedulerObservation } from "../../shared/cron-schedule";

export { MAX_CRON_EXPRESSION_LENGTH } from "../../shared/cron-schedule";
export type {
  CronSchedule,
  CronSchedulePreview,
  CronSchedulerObservation,
} from "../../shared/cron-schedule";

/**
 * Job status after execution
 */
export type CronJobStatus =
  | "ok"
  | "partial_success"
  | "needs_user_action"
  | "error"
  | "skipped"
  | "timeout"
  | "cancelled"
  // The run was started but its durable outcome was not observed (for example a
  // workflow still running when the scheduler stopped waiting). Never counted as
  // success; reported as unclassified.
  | "unknown";

export type CronDeliveryMode = "direct" | "outbox";
export type CronDeliverableStatus = "none" | "queued" | "sent" | "dead_letter";

/**
 * Single run history entry
 */
export interface CronRunHistoryEntry {
  runAtMs: number;
  durationMs: number;
  status: CronJobStatus;
  outcomeDetail?: string;
  error?: string;
  taskId?: string;
  taskStillRunning?: boolean;
  runMode?: CronJobRunMode;
  workspaceId?: string;
  runWorkspacePath?: string;
  deliveryStatus?: "success" | "failed" | "skipped";
  deliveryError?: string;
  deliveryMode?: CronDeliveryMode;
  deliveryAttempts?: number;
  deliverableStatus?: CronDeliverableStatus;
}

export interface CronWorkspaceContext {
  workspaceId: string;
  workspacePath?: string;
  runWorkspacePath?: string;
  runWorkspaceRelativePath?: string;
}

export type CronJobRunMode = "new_task" | "thread_follow_up" | "workflow";

export interface CronThreadAutomationConfig {
  sourceTaskId?: string;
  sourceTaskTitle?: string;
  sourceLink?: string;
  wakeObjective?: string;
  includeContextBrief?: boolean;
}

/**
 * Runtime state of a cron job
 */
export interface CronJobState {
  nextRunAtMs?: number;
  runningAtMs?: number;
  /** Captures the execution mode when a run lease starts, even if its job is edited later. */
  runningRunMode?: CronJobRunMode;
  lastRunAtMs?: number;
  lastStatus?: CronJobStatus;
  lastError?: string;
  lastDurationMs?: number;
  lastTaskId?: string;
  // Run history (most recent first, limited to maxHistoryEntries)
  runHistory?: CronRunHistoryEntry[];
  // Legacy writers counted partial and needs-action runs as successful.
  // Derive the totals below from outcomeCounts when recording/reloading.
  totalRuns?: number;
  successfulRuns?: number;
  failedRuns?: number;
  /** Versioned per-category outcome counts; only `ok` is a full run success. */
  outcomeCounts?: CronOutcomeCounts;
}

/** When a scheduled run's finish shows a notification. */
export type CronRunNotify = "all" | "attention" | "none";

/**
 * Channel delivery configuration for cron job results
 */
export interface CronDeliveryConfig {
  enabled: boolean;
  channelType?: ChannelType;
  channelDbId?: string; // Database ID of the specific channel instance to deliver through
  channelId?: string; // chatId / conversation ID to deliver to
  deliverOnSuccess?: boolean;
  deliverOnError?: boolean;
  summaryOnly?: boolean; // Only send a summary, not the full result
  deliverOnlyIfResult?: boolean; // Only deliver on success when a non-empty result is available
}

/**
 * Full cron job definition
 */
export interface CronJob {
  id: string;
  name: string;
  description?: string;
  enabled: boolean;
  /** Named access policy for scheduled executions. */
  accessProfileId?: AccessProfileId;
  /** @deprecated Legacy command-tool override for jobs created before profiles. */
  shellAccess?: boolean;
  allowUserInput?: boolean;
  deleteAfterRun?: boolean; // For one-shot jobs
  /**
   * When a finished run shows a notification: every run (the default), only a run that needs
   * attention (failed, partly done, or waiting on you), or never.
   */
  notify?: CronRunNotify;
  createdAtMs: number;
  updatedAtMs: number;
  schedule: CronSchedule;
  // Task configuration
  workspaceId: string; // Which workspace to run the task in
  taskPrompt: string; // The prompt to send to the agent
  taskTitle?: string; // Optional title for the created task
  assignedAgentRoleId?: string;
  /**
   * How the scheduler executes this job.
   * - new_task: create a fresh task for every run (legacy/default behavior)
   * - thread_follow_up: send the rendered prompt as a follow-up to targetTaskId
   */
  runMode?: CronJobRunMode;
  targetTaskId?: string;
  /** Routine v2 identifier used when runMode is `workflow`. */
  workflowRoutineId?: string;
  threadAutomation?: CronThreadAutomationConfig;
  // Advanced options
  timeoutMs?: number; // Maximum execution time (default: no timeout)
  /**
   * The model every new-task run uses. Without one, a run follows Settings or its bot's model.
   * Thread follow-ups and workflows keep the model of their own conversation or steps.
   */
  model?: DraftModel;
  /** @deprecated A key without its provider; runs ignore it. Use `model`. */
  modelKey?: string;
  maxHistoryEntries?: number; // Max run history entries to keep (default: 10)
  // Agent config (tool restrictions, gateway context, etc.)
  taskAgentConfig?: AgentConfig;
  /**
   * Optional chat context used when resolving chat template variables ({{chat_messages}}, etc.).
   *
   * If not provided, template variables default to the delivery chat (job.delivery.channelType/channelId).
   * This enables "summarize chat A and deliver to chat B" workflows.
   */
  chatContext?: { channelType: ChannelType; channelId: string };
  // Channel delivery
  delivery?: CronDeliveryConfig;
  // Runtime state
  state: CronJobState;
}

/**
 * File format for persisting cron jobs
 */
export interface CronStoreFile {
  version: 1;
  jobs: CronJob[];
  outbox?: CronOutboxEntry[];
}

export interface CronOutboxEntry {
  id: string;
  jobId: string;
  runAtMs: number;
  queuedAtMs: number;
  nextAttemptAtMs: number;
  attempts: number;
  maxAttempts: number;
  /** Attempts made before enqueueing; recovered outcomes queue without a direct attempt. */
  initialAttemptCount?: number;
  status: CronJobStatus;
  channelType: ChannelType;
  channelDbId?: string;
  channelId: string;
  summaryOnly?: boolean;
  resultText?: string;
  outcomeDetail?: string;
  error?: string;
  taskId?: string;
  idempotencyKey: string;
  state: "queued" | "sent" | "dead_letter";
  lastError?: string;
  lastAttemptAtMs?: number;
}

/**
 * Input for creating a new cron job
 */
export type CronJobCreate = Omit<CronJob, "id" | "createdAtMs" | "updatedAtMs" | "state"> & {
  state?: Partial<CronJobState>;
};

/**
 * Input for updating an existing cron job
 */
export type CronJobPatch = Partial<Omit<CronJob, "id" | "createdAtMs" | "state" | "model">> & {
  /** `null` goes back to the default model. */
  model?: DraftModel | null;
  state?: Partial<CronJobState>;
};

/**
 * Event emitted when job status changes
 */
export interface CronEvent {
  jobId: string;
  action: "added" | "updated" | "removed" | "started" | "finished";
  runAtMs?: number;
  durationMs?: number;
  status?: CronJobStatus;
  outcomeDetail?: string;
  error?: string;
  taskId?: string; // ID of the created task
  taskStillRunning?: boolean;
  nextRunAtMs?: number;
}

/**
 * Dependencies required by the cron service
 */
/**
 * Thread follow-ups. A runtime that can send a job's prompt into an existing task must also
 * be able to mark that task with the untrusted sources the job carries, so the two are given
 * together or not at all: a construction site that wires only the sender does not compile.
 */
export type CronThreadFollowUpDeps =
  | { sendTaskMessage?: undefined; takeOnUntrustedSources?: undefined }
  | {
      sendTaskMessage: (params: {
        taskId: string;
        message: string;
        allowUserInput?: boolean;
        agentConfig?: AgentConfig;
      }) => Promise<{ queued: boolean }>;
      /**
       * Adds the untrusted sources a job carries to the task its prompt is about to be sent
       * to (AgentDaemon.takeOnUntrustedSources). Only ever adds a mark.
       */
      takeOnUntrustedSources: (taskId: string, sources: SensitiveSourceRef[]) => void;
    };

export type CronServiceDeps = CronServiceBaseDeps & CronThreadFollowUpDeps;

export interface CronServiceBaseDeps {
  /** Runtime admission check before resolving sources, executing or delivering a job. */
  beforeExecuteJob?: (
    job: CronJob,
  ) => Promise<void | { skipReason?: string; agentConfig?: AgentConfig }>;
  /** Rechecked before direct or queued channel delivery; denial spends no send attempt. */
  beforeDeliverJob?: (jobId: string) => Promise<void>;
  nowMs?: () => number;
  storePath: string;
  cronEnabled: boolean;
  /** Identifies the process hosting this scheduler; it does not imply exclusive ownership. */
  runnerKind?: "desktop" | "daemon" | "unknown";
  maxConcurrentRuns?: number; // Max jobs that can run at once (default: 1)
  defaultTimeoutMs?: number; // Default job timeout (default: 30 minutes)
  maxHistoryEntries?: number; // Default max history entries per job (default: 10)
  webhook?: CronWebhookConfig; // Webhook server configuration
  /**
   * Optional template variable resolver for job prompts.
   * Variables are referenced as `{{var_name}}` and substituted before task creation.
   */
  resolveTemplateVariables?: (params: {
    job: CronJob;
    runAtMs: number;
    prevRunAtMs?: number;
  }) => Promise<Record<string, string>>;
  /**
   * Optional workspace resolver for cron jobs.
   * Enables runtime migration away from temp/missing workspaces and per-run folders.
   */
  resolveWorkspaceContext?: (params: {
    job: CronJob;
    nowMs: number;
    phase: "add" | "run";
  }) => Promise<CronWorkspaceContext | null | undefined>;
  /** Why a job's chosen model can't run now, or undefined when it can. Checked before a run. */
  modelProblem?: (model: DraftModel) => string | undefined;
  createTask: (params: {
    jobId?: string;
    title: string;
    prompt: string;
    workspaceId: string;
    assignedAgentRoleId?: string;
    modelKey?: string; // Optional model override
    allowUserInput?: boolean; // Whether task can pause awaiting user input
    agentConfig?: AgentConfig; // Optional agent config override (gateway context, tool restrictions, etc.)
  }) => Promise<{ id: string }>;
  executeWorkflow?: (params: {
    routineId: string;
    jobId: string;
    runAtMs: number;
    agentConfig?: AgentConfig;
  }) => Promise<{
    runId: string;
    status: "queued" | "running" | "completed" | "partial_success" | "needs_user_action" | "failed";
    resultText?: string;
    error?: string;
  }>;
  // Optional task status hooks (enables waiting for completion + delivering final output)
  getTaskStatus?: (taskId: string) => Promise<{
    runId?: string;
    runRevision?: number;
    status: string;
    error?: string | null;
    resultSummary?: string | null;
    outcomeReason?: string | null;
    providerStop?: TaskProviderStop | null;
    verificationVerdict?: string | null;
    terminalStatus?:
      | "ok"
      | "partial_success"
      | "needs_user_action"
      | "awaiting_approval"
      | "awaiting_verification"
      | "resume_available"
      | "failed"
      | null;
    failureClass?:
      | "budget_exhausted"
      | "tool_error"
      | "contract_error"
      | "contract_unmet_write_required"
      | "required_contract"
      | "required_verification"
      | "optional_enrichment"
      | "dependency_unavailable"
      | "provider_quota"
      | "user_blocker"
      | "unknown"
      | null;
    budgetUsage?: {
      turns: number;
      toolCalls: number;
      webSearchCalls: number;
      duplicatesBlocked: number;
      rateLimitBlocked?: number;
    } | null;
  } | null>;
  getTaskResultText?: (
    taskId: string,
    expected?: { runId?: string; runRevision?: number },
  ) => Promise<string | undefined>;
  findTaskForRun?: (params: {
    jobId: string;
    workspaceId: string;
    runAtMs: number;
  }) => Promise<{ id: string; status: string } | null>;
  findActiveTaskForJob?: (params: {
    jobId: string;
    taskTitle?: string;
    workspaceId: string;
    runMode: CronJobRunMode;
    allowTitleFallback?: boolean;
  }) => Promise<{ id: string; status: string } | null>;
  // Channel delivery handler for sending results to messaging platforms
  deliverToChannel?: (params: {
    channelType: ChannelType;
    channelDbId?: string; // Database ID of the specific channel instance
    channelId: string;
    jobName: string;
    status: CronJobStatus;
    taskId?: string;
    outcomeDetail?: string;
    error?: string;
    summaryOnly?: boolean;
    resultText?: string;
    idempotencyKey?: string;
  }) => Promise<void>;
  onEvent?: (evt: CronEvent) => void;
  log?: {
    debug: (msg: string, data?: unknown) => void;
    info: (msg: string, data?: unknown) => void;
    warn: (msg: string, data?: unknown) => void;
    error: (msg: string, data?: unknown) => void;
  };
}

/**
 * Webhook server configuration
 */
export interface CronWebhookConfig {
  enabled: boolean;
  port: number;
  host?: string;
  secret?: string; // Authentication secret for webhook requests
}

/**
 * Status summary returned by the service
 */
export interface CronStatusSummary {
  enabled: boolean;
  storePath: string;
  jobCount: number;
  enabledJobCount: number;
  runningJobCount: number;
  maxConcurrentRuns: number;
  nextWakeAtMs: number | null;
  nextWakeReason?: "scheduled_job" | "task_recovery_check" | "run_timeout_check";
  nextWakeScheduleKind?: CronSchedule["kind"];
  nextWakeTimeZone?: string;
  /** Current-process snapshot only; this does not establish future uptime or a single runner. */
  scheduler: CronSchedulerObservation;
  webhook?: {
    enabled: boolean;
    host: string;
    port: number;
  };
}

/**
 * Run history query result
 */
export interface CronRunHistoryResult {
  jobId: string;
  jobName: string;
  entries: CronRunHistoryEntry[];
  /** Only observed ok runs count toward successfulRuns. Other categories are separate. */
  totalRuns: number;
  successfulRuns: number;
  failedRuns: number;
  /** Per-category counts; the rate is ok / classified attempts. */
  outcomeCounts: CronOutcomeCountMap;
}

/**
 * Result types for service operations
 */
export type CronRunResult =
  | { ok: true; ran: true; taskId: string }
  | {
      ok: true;
      ran: false;
      reason:
        | "not-due"
        | "disabled"
        | "not-found"
        | "already-running"
        | "no-signal"
        | "future-paused";
    }
  | { ok: false; error: string };

export type CronRemoveResult =
  | { ok: true; removed: boolean }
  | { ok: false; removed: false; error: string };

export type CronAddResult = { ok: true; job: CronJob } | { ok: false; error: string };
export type CronUpdateResult = { ok: true; job: CronJob } | { ok: false; error: string };
export type CronListResult = CronJob[];

/**
 * Human-friendly schedule description
 */
export function describeSchedule(schedule: CronSchedule): string {
  switch (schedule.kind) {
    case "at": {
      const date = new Date(schedule.atMs);
      return `Once at ${date.toLocaleString()}`;
    }
    case "every": {
      const ms = schedule.everyMs;
      if (ms >= 86400000) {
        const days = Math.round(ms / 86400000);
        return `Every ${days} day${days > 1 ? "s" : ""}`;
      }
      if (ms >= 3600000) {
        const hours = Math.round(ms / 3600000);
        return `Every ${hours} hour${hours > 1 ? "s" : ""}`;
      }
      if (ms >= 60000) {
        const minutes = Math.round(ms / 60000);
        return `Every ${minutes} minute${minutes > 1 ? "s" : ""}`;
      }
      return `Every ${Math.round(ms / 1000)} seconds`;
    }
    case "cron": {
      // Common cron expressions with friendly names
      const commonPatterns: Record<string, string> = {
        "0 * * * *": "Every hour",
        "*/15 * * * *": "Every 15 minutes",
        "*/30 * * * *": "Every 30 minutes",
        "0 0 * * *": "Daily at midnight",
        "0 9 * * *": "Daily at 9:00 AM",
        "0 9 * * 1-5": "Weekdays at 9:00 AM",
        "0 0 * * 0": "Weekly on Sunday",
        "0 0 1 * *": "Monthly on the 1st",
      };
      return (
        commonPatterns[schedule.expr] ||
        `Cron: ${schedule.expr}${schedule.tz ? ` (${schedule.tz})` : ""}`
      );
    }
  }
}

/**
 * Parse a human-friendly interval string into milliseconds
 * Examples: "5m", "1h", "30s", "1d"
 */
export function parseIntervalToMs(interval: string): number | null {
  const match = interval
    .trim()
    .match(
      /^(\d+(?:\.\d+)?)\s*(s|sec|second|seconds|m|min|minute|minutes|h|hr|hour|hours|d|day|days)$/i,
    );
  if (!match) return null;

  const value = parseFloat(match[1]);
  const unit = match[2].toLowerCase();

  switch (unit) {
    case "s":
    case "sec":
    case "second":
    case "seconds":
      return value * 1000;
    case "m":
    case "min":
    case "minute":
    case "minutes":
      return value * 60 * 1000;
    case "h":
    case "hr":
    case "hour":
    case "hours":
      return value * 60 * 60 * 1000;
    case "d":
    case "day":
    case "days":
      return value * 24 * 60 * 60 * 1000;
    default:
      return null;
  }
}
