import { useState, useEffect, useCallback, useRef } from "react";
import {
  addCronOutcomeCountMaps,
  emptyCronOutcomeCountMap,
  summarizeCronRunSuccess,
  type CronOutcomeCountMap,
  type CronOutcomeCounts,
  type CronRunSuccessSummary,
} from "../../shared/cron-outcomes";
import { createRendererLogger } from "../utils/logger";
import {
  BUILTIN_ACCESS_PROFILE_IDS,
  BUILTIN_ACCESS_PROFILES,
  getAccessProfileLabel,
  type AccessProfileDefinition,
  type AccessProfileId,
} from "../../shared/access-profiles";
import { endOfLocalDay, formatLocalDateInput } from "../utils/schedule-end-date";
import { settingsChannelsCommonCopy } from "../i18n/settings/channels-common";
import { settingsCommonCopy } from "../i18n/settings/common";
import { translate, type Translator } from "../i18n/catalog";
import { getLanguage } from "../i18n";
import { useTranslation } from "../i18n/useTranslation";

const logger = createRendererLogger("ScheduledTasks");

// Types from preload (duplicated for renderer use)
type CronSchedule =
  | { kind: "at"; atMs: number }
  | { kind: "every"; everyMs: number; anchorMs?: number; endAtMs?: number }
  | { kind: "cron"; expr: string; tz?: string; endAtMs?: number };

interface CronDeliveryConfig {
  enabled: boolean;
  channelType?: string;
  channelDbId?: string;
  channelId?: string;
  deliverOnSuccess?: boolean;
  deliverOnError?: boolean;
  summaryOnly?: boolean;
  deliverOnlyIfResult?: boolean;
}

interface CronJobState {
  nextRunAtMs?: number;
  runningAtMs?: number;
  lastRunAtMs?: number;
  lastStatus?:
    | "ok"
    | "partial_success"
    | "needs_user_action"
    | "awaiting_approval"
    | "awaiting_verification"
    | "resume_available"
    | "error"
    | "skipped"
    | "timeout"
    | "cancelled"
    | "unknown";
  lastError?: string;
  lastDurationMs?: number;
  lastTaskId?: string;
  runHistory?: CronRunHistoryEntry[];
  totalRuns?: number;
  outcomeCounts?: CronOutcomeCounts;
}

type CronDeliveryMode = "direct" | "outbox";
type CronDeliverableStatus = "none" | "queued" | "sent" | "dead_letter";
type CronJobRunMode = "new_task" | "thread_follow_up";

interface CronRunHistoryEntry {
  runAtMs: number;
  durationMs: number;
  status: NonNullable<CronJobState["lastStatus"]>;
  error?: string;
  taskId?: string;
  runMode?: CronJobRunMode;
  workspaceId?: string;
  runWorkspacePath?: string;
  deliveryStatus?: "success" | "failed" | "skipped";
  deliveryError?: string;
  deliveryMode?: CronDeliveryMode;
  deliveryAttempts?: number;
  deliverableStatus?: CronDeliverableStatus;
}

interface CronRunHistoryResult {
  jobId: string;
  jobName: string;
  entries: CronRunHistoryEntry[];
  totalRuns: number;
}

interface CronJob {
  id: string;
  name: string;
  description?: string;
  enabled: boolean;
  accessProfileId?: AccessProfileId;
  shellAccess?: boolean;
  allowUserInput?: boolean;
  deleteAfterRun?: boolean;
  notify?: "all" | "attention" | "none";
  createdAtMs: number;
  updatedAtMs: number;
  schedule: CronSchedule;
  workspaceId: string;
  taskPrompt: string;
  taskTitle?: string;
  runMode?: CronJobRunMode;
  targetTaskId?: string;
  delivery?: CronDeliveryConfig;
  state: CronJobState;
}

interface CronSchedulerObservation {
  profileScope: "current_profile" | "unknown";
  runnerKind: "desktop" | "daemon" | "unknown";
  runnerHost?: string;
  state: "running" | "disabled" | "not_started" | "unavailable";
  observedAtMs: number;
  timeZone: string;
  runnerExclusivity: "not_verified" | "unknown";
}

interface CronStatusSummary {
  enabled: boolean;
  storePath: string;
  jobCount: number;
  enabledJobCount: number;
  runningJobCount: number;
  maxConcurrentRuns: number;
  nextWakeAtMs: number | null;
  nextWakeReason?: "scheduled_job" | "task_recovery_check" | "run_timeout_check";
  nextWakeScheduleKind?: "at" | "every" | "cron";
  nextWakeTimeZone?: string;
  // Older Electron main processes may still be active while the renderer hot reloads.
  scheduler?: CronSchedulerObservation;
}

function isWarningLikeLastStatus(status?: CronJobState["lastStatus"]): boolean {
  return (
    status === "partial_success" ||
    status === "needs_user_action" ||
    status === "awaiting_approval" ||
    status === "awaiting_verification" ||
    status === "resume_available"
  );
}

// Minimal Workspace type for the UI
interface Workspace {
  id: string;
  name: string;
  path: string;
}

// Schedule presets
type SchedulePresetKey =
  | "every5Minutes"
  | "every15Minutes"
  | "every30Minutes"
  | "everyHour"
  | "every2Hours"
  | "every6Hours"
  | "every12Hours"
  | "daily";
type CronPresetKey =
  | "everyMinute"
  | "every5Minutes"
  | "every15Minutes"
  | "everyHour"
  | "dailyMidnight"
  | "daily9am"
  | "daily6pm"
  | "weekdays9am"
  | "weeklyMonday"
  | "monthlyFirst";

// Stable access-profile ids mapped to their catalog label keys.
const ACCESS_PROFILE_LABEL_KEYS = {
  ask_for_approval: "settings.scheduledTasks.accessProfileLabels.ask_for_approval",
  approve_for_me: "settings.scheduledTasks.accessProfileLabels.approve_for_me",
  full_access: "settings.scheduledTasks.accessProfileLabels.full_access",
} as const;

type BuiltinAccessProfileLabelId = keyof typeof ACCESS_PROFILE_LABEL_KEYS;

const SCHEDULE_PRESETS: Array<{
  labelKey: SchedulePresetKey;
  schedule: Extract<CronSchedule, { kind: "every" }>;
}> = [
  { labelKey: "every5Minutes", schedule: { kind: "every", everyMs: 5 * 60 * 1000 } },
  { labelKey: "every15Minutes", schedule: { kind: "every", everyMs: 15 * 60 * 1000 } },
  { labelKey: "every30Minutes", schedule: { kind: "every", everyMs: 30 * 60 * 1000 } },
  { labelKey: "everyHour", schedule: { kind: "every", everyMs: 60 * 60 * 1000 } },
  { labelKey: "every2Hours", schedule: { kind: "every", everyMs: 2 * 60 * 60 * 1000 } },
  { labelKey: "every6Hours", schedule: { kind: "every", everyMs: 6 * 60 * 60 * 1000 } },
  { labelKey: "every12Hours", schedule: { kind: "every", everyMs: 12 * 60 * 60 * 1000 } },
  { labelKey: "daily", schedule: { kind: "every", everyMs: 24 * 60 * 60 * 1000 } },
];

const CRON_PRESETS: Array<{ key: CronPresetKey; value: string }> = [
  { key: "everyMinute", value: "* * * * *" },
  { key: "every5Minutes", value: "*/5 * * * *" },
  { key: "every15Minutes", value: "*/15 * * * *" },
  { key: "everyHour", value: "0 * * * *" },
  { key: "dailyMidnight", value: "0 0 * * *" },
  { key: "daily9am", value: "0 9 * * *" },
  { key: "daily6pm", value: "0 18 * * *" },
  { key: "weekdays9am", value: "0 9 * * 1-5" },
  { key: "weeklyMonday", value: "0 0 * * 1" },
  { key: "monthlyFirst", value: "0 0 1 * *" },
];

// Icons as inline SVGs
const Icons = {
  clock: (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <circle cx="12" cy="12" r="10" />
      <polyline points="12 6 12 12 16 14" />
    </svg>
  ),
  play: (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
      <polygon points="5 3 19 12 5 21 5 3" />
    </svg>
  ),
  pause: (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
      <rect x="6" y="4" width="4" height="16" />
      <rect x="14" y="4" width="4" height="16" />
    </svg>
  ),
  edit: (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
      <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
    </svg>
  ),
  trash: (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <polyline points="3 6 5 6 21 6" />
      <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
    </svg>
  ),
  plus: (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <line x1="12" y1="5" x2="12" y2="19" />
      <line x1="5" y1="12" x2="19" y2="12" />
    </svg>
  ),
  check: (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <polyline points="20 6 9 17 4 12" />
    </svg>
  ),
  x: (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <line x1="18" y1="6" x2="6" y2="18" />
      <line x1="6" y1="6" x2="18" y2="18" />
    </svg>
  ),
  calendar: (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
      <line x1="16" y1="2" x2="16" y2="6" />
      <line x1="8" y1="2" x2="8" y2="6" />
      <line x1="3" y1="10" x2="21" y2="10" />
    </svg>
  ),
  repeat: (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <polyline points="17 1 21 5 17 9" />
      <path d="M3 11V9a4 4 0 0 1 4-4h14" />
      <polyline points="7 23 3 19 7 15" />
      <path d="M21 13v2a4 4 0 0 1-4 4H3" />
    </svg>
  ),
  chevronDown: (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <polyline points="6 9 12 15 18 9" />
    </svg>
  ),
  zap: (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
    </svg>
  ),
  activity: (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <polyline points="22 12 18 12 15 21 9 3 6 12 2 12" />
    </svg>
  ),
  send: (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <line x1="22" y1="2" x2="11" y2="13" />
      <polygon points="22 2 15 22 11 13 2 9 22 2" />
    </svg>
  ),
};

function describeSchedule(
  schedule: CronSchedule,
  schedulerTimeZone: string | undefined,
  t: Translator,
): string {
  switch (schedule.kind) {
    case "at": {
      return t("settings.scheduledTasks.onceAt", {
        time: schedulerTimeZone
          ? formatScheduledTime(schedule.atMs, schedulerTimeZone)
          : new Date(schedule.atMs).toLocaleString(),
      });
    }
    case "every": {
      const ms = schedule.everyMs;
      if (ms >= 86400000) {
        const days = Math.round(ms / 86400000);
        return days === 1
          ? t("settings.scheduledTasks.everyDays.one")
          : t("settings.scheduledTasks.everyDays.many", { count: days });
      }
      if (ms >= 3600000) {
        const hours = Math.round(ms / 3600000);
        return hours === 1
          ? t("settings.scheduledTasks.everyHours.one")
          : t("settings.scheduledTasks.everyHours.many", { count: hours });
      }
      if (ms >= 60000) {
        const minutes = Math.round(ms / 60000);
        return minutes === 1
          ? t("settings.scheduledTasks.everyMinutes.one")
          : t("settings.scheduledTasks.everyMinutes.many", { count: minutes });
      }
      return t("settings.scheduledTasks.everySeconds", { count: Math.round(ms / 1000) });
    }
    case "cron": {
      // Try to find a matching preset for friendly name
      const preset = CRON_PRESETS.find((p) => p.value === schedule.expr);
      return preset ? t(`settings.scheduledTasks.cronPresets.${preset.key}.label`) : schedule.expr;
    }
  }
}

function getScheduleIcon(schedule: CronSchedule) {
  if (schedule.kind === "at") return Icons.calendar;
  return Icons.repeat;
}

function formatRelativeTime(ms: number, t: Translator): string {
  const now = Date.now();
  const diff = ms - now;
  const absDiff = Math.abs(diff);
  const isPast = diff < 0;

  if (absDiff < 60000) {
    return isPast
      ? t("settings.scheduledTasks.justNow")
      : t("settings.scheduledTasks.inLessThanMinute");
  }
  if (absDiff < 3600000) {
    const minutes = Math.round(absDiff / 60000);
    return isPast
      ? t("settings.scheduledTasks.minutesAgo", { minutes })
      : t("settings.scheduledTasks.inMinutes", { minutes });
  }
  if (absDiff < 86400000) {
    const hours = Math.round(absDiff / 3600000);
    return isPast
      ? t("settings.scheduledTasks.hoursAgo", { hours })
      : t("settings.scheduledTasks.inHours", { hours });
  }
  const days = Math.round(absDiff / 86400000);
  return isPast
    ? t("settings.scheduledTasks.daysAgo", { days })
    : t("settings.scheduledTasks.inDays", { days });
}

function formatScheduledTime(ms: number, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat(undefined, {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone,
    }).format(new Date(ms));
  } catch {
    return new Date(ms).toLocaleString();
  }
}

function getLocalTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

function formatLocalDateTimeInput(timestampMs: number): string {
  const date = new Date(timestampMs);
  return new Date(timestampMs - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

function schedulerStateLabel(
  state: CronSchedulerObservation["state"] | undefined,
  t: Translator,
): string {
  switch (state) {
    case "running":
      return t("settings.scheduledTasks.schedulerRunning");
    case "disabled":
      return t("settings.scheduledTasks.schedulerDisabled");
    case "not_started":
      return t("settings.scheduledTasks.schedulerNotStarted");
    default:
      return t("settings.scheduledTasks.schedulerUnavailable");
  }
}

function schedulerRunnerLabel(
  scheduler: CronSchedulerObservation | undefined,
  t: Translator,
): string {
  if (!scheduler) return t("settings.scheduledTasks.schedulerRunnerUnknown");
  const kind =
    scheduler.runnerKind === "desktop"
      ? t("settings.scheduledTasks.runnerDesktop")
      : scheduler.runnerKind === "daemon"
        ? t("settings.scheduledTasks.runnerDaemon")
        : t("settings.scheduledTasks.runnerProcess");
  return scheduler.runnerHost
    ? `${kind}${t("settings.scheduledTasks.runnerHostSuffix", { host: scheduler.runnerHost })}`
    : kind;
}

function getJobScheduleTimeZone(job: CronJob, scheduler?: CronSchedulerObservation): string | null {
  if (job.schedule.kind === "cron") {
    return job.schedule.tz || scheduler?.timeZone || getLocalTimeZone();
  }
  return job.schedule.kind === "at" ? scheduler?.timeZone || getLocalTimeZone() : null;
}

function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  if (ms < 60000) return `${Math.round(ms / 1000)}s`;
  const minutes = Math.floor(ms / 60000);
  const seconds = Math.round((ms % 60000) / 1000);
  return `${minutes}m ${seconds}s`;
}

function formatStatusLabel(status: CronJobState["lastStatus"] | undefined, t: Translator): string {
  switch (status) {
    case "ok":
      return t("settings.scheduledTasks.statusCompleted");
    case "partial_success":
      return t("settings.scheduledTasks.statusPartialResult");
    case "needs_user_action":
      return t("settings.scheduledTasks.statusNeedsReply");
    case "awaiting_approval":
      return t("settings.scheduledTasks.statusAwaitingApproval");
    case "awaiting_verification":
      return t("settings.scheduledTasks.statusVerifying");
    case "resume_available":
      return t("settings.scheduledTasks.statusResumeAvailable");
    case "error":
      return t("settings.scheduledTasks.statusFailed");
    case "skipped":
      return t("settings.scheduledTasks.statusSkipped");
    case "timeout":
      return t("settings.scheduledTasks.statusTimedOut");
    case "cancelled":
      return t("settings.scheduledTasks.statusCancelled");
    case "unknown":
      return t("settings.scheduledTasks.statusUnknown");
    default:
      return t("settings.scheduledTasks.statusNoRuns");
  }
}

function getStatusTone(
  status?: CronJobState["lastStatus"],
): "success" | "warning" | "error" | "muted" {
  if (!status || status === "skipped" || status === "cancelled" || status === "unknown")
    return "muted";
  if (status === "ok") return "success";
  if (isWarningLikeLastStatus(status)) return "warning";
  return "error";
}

function getToneColors(tone: "success" | "warning" | "error" | "muted") {
  switch (tone) {
    case "success":
      return {
        bg: "var(--color-success-subtle)",
        fg: "var(--color-success)",
        border: "color-mix(in srgb, var(--color-success) 28%, transparent)",
      };
    case "warning":
      return {
        bg: "var(--color-warning-subtle)",
        fg: "var(--color-warning)",
        border: "color-mix(in srgb, var(--color-warning) 30%, transparent)",
      };
    case "error":
      return {
        bg: "var(--color-error-subtle)",
        fg: "var(--color-error)",
        border: "color-mix(in srgb, var(--color-error) 30%, transparent)",
      };
    default:
      return {
        bg: "var(--color-bg-secondary)",
        fg: "var(--color-text-muted)",
        border: "var(--color-border-subtle)",
      };
  }
}

function getDeliveryLabel(
  job: CronJob,
  entry: CronRunHistoryEntry | undefined,
  t: Translator,
): string {
  if (!job.delivery?.enabled) return t("settings.scheduledTasks.deliveryOff");
  if (!entry) return t("settings.scheduledTasks.deliveryConfigured");
  if (entry.deliveryStatus === "success") {
    return entry.deliverableStatus === "queued"
      ? t("settings.scheduledTasks.deliveryQueued")
      : t("settings.scheduledTasks.delivered");
  }
  if (entry.deliveryStatus === "failed") return t("settings.scheduledTasks.deliveryFailed");
  if (entry.deliverableStatus === "queued") return t("settings.scheduledTasks.deliveryQueued");
  if (entry.deliveryStatus === "skipped") return t("settings.scheduledTasks.deliverySkipped");
  return t("settings.scheduledTasks.deliveryPending");
}

function getDeliveryTone(
  job: CronJob,
  entry?: CronRunHistoryEntry,
): "success" | "warning" | "error" | "muted" {
  if (!job.delivery?.enabled) return "muted";
  if (!entry) return "warning";
  if (entry.deliveryStatus === "success") return "success";
  if (entry.deliveryStatus === "failed") return "error";
  if (entry.deliverableStatus === "queued" || entry.deliveryStatus === "skipped") return "warning";
  return "warning";
}

/** Versioned outcome counts for a job; the main process classifies every loaded job. */
function jobOutcomeCounts(state: CronJobState): CronOutcomeCountMap {
  return state.outcomeCounts?.counts ?? emptyCronOutcomeCountMap();
}

/** Secondary line for a run-success figure: what the rate excludes and why. */
function describeRunSuccess(summary: CronRunSuccessSummary, t: Translator): string {
  const parts = [t("settings.scheduledTasks.runSuccessOk", { count: summary.ok })];
  if (summary.partial)
    parts.push(t("settings.scheduledTasks.runSuccessPartial", { count: summary.partial }));
  if (summary.needsAttention)
    parts.push(
      t("settings.scheduledTasks.runSuccessNeedsAttention", { count: summary.needsAttention }),
    );
  if (summary.failed)
    parts.push(t("settings.scheduledTasks.runSuccessFailed", { count: summary.failed }));
  if (summary.cancelled)
    parts.push(t("settings.scheduledTasks.runSuccessCancelled", { count: summary.cancelled }));
  const excluded: string[] = [];
  if (summary.skipped)
    excluded.push(t("settings.scheduledTasks.runSuccessSkipped", { count: summary.skipped }));
  if (summary.unclassified)
    excluded.push(
      t("settings.scheduledTasks.runSuccessUnclassified", { count: summary.unclassified }),
    );
  const joinedParts = parts.join(" · ");
  return excluded.length > 0
    ? t("settings.scheduledTasks.runSuccessSummary.withExcluded", {
        parts: joinedParts,
        excluded: excluded.join(", "),
      })
    : t("settings.scheduledTasks.runSuccessSummary.withoutExcluded", { parts: joinedParts });
}

// Styles
const styles = {
  container: {
    padding: 0,
    maxWidth: "100%",
    width: "100%",
  } as React.CSSProperties,
  statsGrid: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))",
    gap: "12px",
    marginBottom: "24px",
  } as React.CSSProperties,
  statCard: {
    backgroundColor: "var(--color-bg-glass)",
    border: "1px solid var(--color-border-subtle)",
    borderRadius: "var(--radius-md)",
    padding: "16px",
    display: "flex",
    flexDirection: "column" as const,
    gap: "4px",
  } as React.CSSProperties,
  statLabel: {
    fontSize: "12px",
    color: "var(--color-text-muted)",
    textTransform: "uppercase" as const,
    letterSpacing: "0.5px",
  } as React.CSSProperties,
  statValue: {
    fontSize: "24px",
    fontWeight: 600,
    color: "var(--color-text-primary)",
  } as React.CSSProperties,
  statHint: {
    fontSize: "12px",
    color: "var(--color-text-muted)",
    minHeight: "16px",
  } as React.CSSProperties,
  jobCard: {
    backgroundColor: "var(--color-bg-glass)",
    border: "1px solid var(--color-border-subtle)",
    borderRadius: "var(--radius-md)",
    marginBottom: "12px",
    overflow: "hidden",
    transition: "color 0.2s ease, background-color 0.2s ease, border-color 0.2s ease",
  } as React.CSSProperties,
  jobHeader: {
    display: "flex",
    alignItems: "center",
    padding: "16px",
    gap: "12px",
    cursor: "pointer",
  } as React.CSSProperties,
  statusDot: {
    width: "10px",
    height: "10px",
    borderRadius: "50%",
    flexShrink: 0,
  } as React.CSSProperties,
  jobInfo: {
    flex: 1,
    minWidth: 0,
  } as React.CSSProperties,
  jobName: {
    fontSize: "15px",
    fontWeight: 500,
    color: "var(--color-text-primary)",
    marginBottom: "4px",
    display: "flex",
    alignItems: "center",
    gap: "8px",
  } as React.CSSProperties,
  jobMeta: {
    display: "flex",
    alignItems: "center",
    gap: "12px",
    fontSize: "13px",
    color: "var(--color-text-muted)",
  } as React.CSSProperties,
  scheduleTag: {
    display: "inline-flex",
    alignItems: "center",
    gap: "4px",
    padding: "2px 8px",
    backgroundColor: "var(--color-bg-secondary)",
    borderRadius: "4px",
    fontSize: "12px",
  } as React.CSSProperties,
  nextRun: {
    display: "flex",
    alignItems: "center",
    gap: "6px",
    padding: "6px 12px",
    backgroundColor: "var(--color-accent-subtle)",
    color: "var(--color-accent)",
    borderRadius: "6px",
    fontSize: "13px",
    fontWeight: 500,
  } as React.CSSProperties,
  actions: {
    display: "flex",
    gap: "4px",
  } as React.CSSProperties,
  actionBtn: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    width: "32px",
    height: "32px",
    padding: 0,
    backgroundColor: "transparent",
    border: "1px solid var(--color-border-subtle)",
    borderRadius: "6px",
    color: "var(--color-text-secondary)",
    cursor: "pointer",
    transition: "color 0.15s ease, background-color 0.15s ease, border-color 0.15s ease",
  } as React.CSSProperties,
  expandedContent: {
    borderTop: "1px solid var(--color-border-subtle)",
    padding: "16px",
    backgroundColor: "var(--color-bg-darker)",
  } as React.CSSProperties,
  runResults: {
    display: "grid",
    gridTemplateColumns: "minmax(240px, 0.9fr) minmax(0, 1.4fr)",
    gap: "16px",
    marginBottom: "18px",
  } as React.CSSProperties,
  latestRunPanel: {
    border: "1px solid var(--color-border-subtle)",
    borderRadius: "var(--radius-md)",
    backgroundColor: "var(--color-bg-glass)",
    padding: "14px",
    display: "flex",
    flexDirection: "column" as const,
    gap: "12px",
  } as React.CSSProperties,
  panelEyebrow: {
    fontSize: "11px",
    fontWeight: 600,
    color: "var(--color-text-muted)",
    textTransform: "uppercase" as const,
    letterSpacing: "0.08em",
  } as React.CSSProperties,
  latestRunTitle: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "12px",
  } as React.CSSProperties,
  resultBadge: {
    display: "inline-flex",
    alignItems: "center",
    gap: "5px",
    width: "fit-content",
    padding: "4px 8px",
    borderRadius: "999px",
    border: "1px solid transparent",
    fontSize: "12px",
    fontWeight: 600,
  } as React.CSSProperties,
  resultMetrics: {
    display: "grid",
    gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
    gap: "8px",
  } as React.CSSProperties,
  resultMetric: {
    padding: "9px",
    borderRadius: "8px",
    backgroundColor: "var(--color-bg-secondary)",
    minWidth: 0,
  } as React.CSSProperties,
  resultMetricValue: {
    display: "block",
    fontSize: "16px",
    fontWeight: 600,
    color: "var(--color-text-primary)",
    lineHeight: 1.2,
  } as React.CSSProperties,
  resultMetricLabel: {
    display: "block",
    marginTop: "3px",
    fontSize: "11px",
    color: "var(--color-text-muted)",
  } as React.CSSProperties,
  runHistoryPanel: {
    border: "1px solid var(--color-border-subtle)",
    borderRadius: "var(--radius-md)",
    backgroundColor: "var(--color-bg-glass)",
    overflow: "hidden",
  } as React.CSSProperties,
  runHistoryHeader: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "12px",
    padding: "12px 14px",
    borderBottom: "1px solid var(--color-border-subtle)",
  } as React.CSSProperties,
  runHistoryList: {
    display: "flex",
    flexDirection: "column" as const,
    maxHeight: "280px",
    overflow: "auto",
  } as React.CSSProperties,
  runHistoryRow: {
    display: "grid",
    gridTemplateColumns:
      "minmax(92px, 0.6fr) minmax(90px, 0.7fr) minmax(100px, 0.8fr) minmax(0, 1.2fr) auto",
    alignItems: "center",
    gap: "10px",
    padding: "10px 14px",
    borderBottom: "1px solid var(--color-border-subtle)",
    fontSize: "12px",
  } as React.CSSProperties,
  runHistoryCell: {
    minWidth: 0,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap" as const,
    color: "var(--color-text-secondary)",
  } as React.CSSProperties,
  inlineTextButton: {
    border: "1px solid var(--color-border-subtle)",
    backgroundColor: "transparent",
    color: "var(--color-text-secondary)",
    borderRadius: "6px",
    padding: "5px 8px",
    fontSize: "12px",
    cursor: "pointer",
  } as React.CSSProperties,
  detailGrid: {
    display: "grid",
    gridTemplateColumns: "120px 1fr",
    gap: "8px 16px",
    fontSize: "13px",
  } as React.CSSProperties,
  detailLabel: {
    color: "var(--color-text-muted)",
  } as React.CSSProperties,
  detailValue: {
    color: "var(--color-text-primary)",
    wordBreak: "break-word" as const,
  } as React.CSSProperties,
  emptyState: {
    textAlign: "center" as const,
    padding: "60px 20px",
    color: "var(--color-text-muted)",
  } as React.CSSProperties,
  emptyIcon: {
    width: "64px",
    height: "64px",
    margin: "0 auto 16px",
    opacity: 0.3,
  } as React.CSSProperties,
  emptyTitle: {
    fontSize: "18px",
    fontWeight: 500,
    color: "var(--color-text-secondary)",
    marginBottom: "8px",
  } as React.CSSProperties,
  emptyDesc: {
    fontSize: "14px",
    maxWidth: "400px",
    margin: "0 auto",
  } as React.CSSProperties,
  errorBanner: {
    display: "flex",
    alignItems: "center",
    gap: "12px",
    padding: "12px 16px",
    backgroundColor: "var(--color-error-subtle)",
    border: "1px solid var(--color-error)",
    borderRadius: "var(--radius-md)",
    marginBottom: "16px",
    color: "var(--color-error)",
    fontSize: "14px",
  } as React.CSSProperties,
  lastRunBadge: {
    display: "inline-flex",
    alignItems: "center",
    gap: "4px",
    padding: "2px 6px",
    borderRadius: "4px",
    fontSize: "11px",
    fontWeight: 500,
  } as React.CSSProperties,
};

interface ScheduledTasksSettingsProps {
  onOpenTask?: (taskId: string) => void;
  focusJobId?: string;
}

export function ScheduledTasksSettings({ onOpenTask, focusJobId }: ScheduledTasksSettingsProps) {
  const { t, language } = useTranslation();
  const channelsCommon = settingsChannelsCommonCopy[language];
  const [status, setStatus] = useState<CronStatusSummary | null>(null);
  const [jobs, setJobs] = useState<CronJob[]>([]);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [editingJob, setEditingJob] = useState<CronJob | null>(null);
  const [expandedJobId, setExpandedJobId] = useState<string | null>(null);
  const [runHistoryByJobId, setRunHistoryByJobId] = useState<Record<string, CronRunHistoryResult>>(
    {},
  );
  const [historyLoadingJobId, setHistoryLoadingJobId] = useState<string | null>(null);
  const appliedFocusJobId = useRef<string | null>(null);
  const loadRequestId = useRef(0);

  const loadData = useCallback(async () => {
    const requestId = ++loadRequestId.current;
    try {
      setError(null);
      const [statusResult, jobsResult, workspacesResult] = await Promise.all([
        window.electronAPI.getCronStatus(),
        window.electronAPI.listCronJobs({ includeDisabled: true }),
        window.electronAPI.listWorkspaces(),
      ]);
      if (requestId !== loadRequestId.current) return;
      setStatus(statusResult);
      setJobs(jobsResult);
      setWorkspaces(workspacesResult);
      setRunHistoryByJobId((prev) => {
        const next = { ...prev };
        for (const job of jobsResult) {
          if (next[job.id]) {
            next[job.id] = {
              jobId: job.id,
              jobName: job.name,
              entries: job.state.runHistory ?? next[job.id].entries,
              totalRuns: job.state.totalRuns ?? next[job.id].totalRuns,
            };
          }
        }
        return next;
      });
    } catch (err: Any) {
      if (requestId === loadRequestId.current) {
        setError(err.message || translate(getLanguage(), "settings.scheduledTasks.loadFailed"));
      }
    } finally {
      if (requestId === loadRequestId.current) setLoading(false);
    }
  }, [t]);

  const loadRunHistory = useCallback(
    async (job: CronJob, force = false) => {
      if (!force && runHistoryByJobId[job.id]) return;
      try {
        setHistoryLoadingJobId(job.id);
        const history = await window.electronAPI.getCronRunHistory(job.id);
        setRunHistoryByJobId((prev) => ({
          ...prev,
          [job.id]: history ?? {
            jobId: job.id,
            jobName: job.name,
            entries: job.state.runHistory ?? [],
            totalRuns: job.state.totalRuns ?? 0,
          },
        }));
      } catch (err: Any) {
        setError(
          err.message || translate(getLanguage(), "settings.scheduledTasks.loadRunHistoryFailed"),
        );
      } finally {
        setHistoryLoadingJobId((current) => (current === job.id ? null : current));
      }
    },
    [runHistoryByJobId, t],
  );

  const handleExpandJob = (job: CronJob) => {
    const nextExpanded = expandedJobId === job.id ? null : job.id;
    setExpandedJobId(nextExpanded);
    if (nextExpanded) {
      void loadRunHistory(job);
    }
  };

  useEffect(() => {
    if (!focusJobId || loading || appliedFocusJobId.current === focusJobId) return;
    appliedFocusJobId.current = focusJobId;
    const job = jobs.find((entry) => entry.id === focusJobId);
    if (!job) {
      setError(t("settings.scheduledTasks.focusUnavailable"));
      return;
    }
    setExpandedJobId(job.id);
    void loadRunHistory(job);
  }, [focusJobId, jobs, loading, loadRunHistory, t]);

  useEffect(() => {
    loadData();

    // Subscribe to cron events
    const unsubscribe = window.electronAPI.onCronEvent((event) => {
      logger.info("Cron event:", event);
      loadData();
    });

    return () => {
      loadRequestId.current++;
      unsubscribe();
    };
  }, [loadData]);

  const handleToggleJob = async (job: CronJob, e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      const result = await window.electronAPI.updateCronJob(job.id, { enabled: !job.enabled });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      await loadData();
    } catch (err: Any) {
      setError(err.message);
    }
  };

  const handleDeleteJob = async (job: CronJob, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!confirm(t("settings.scheduledTasks.deleteConfirm", { name: job.name }))) return;

    try {
      const result = await window.electronAPI.removeCronJob(job.id);
      if (!result.ok) {
        setError(
          (result as Any).error || translate(getLanguage(), "settings.scheduledTasks.deleteFailed"),
        );
        return;
      }
      await loadData();
    } catch (err: Any) {
      setError(err.message);
    }
  };

  const handleRunNow = async (job: CronJob, e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      setExpandedJobId(job.id);
      const result = await window.electronAPI.runCronJob(job.id, "force");
      if (!result.ok) {
        setError(result.error);
        return;
      }
      if (result.ran) {
        logger.info(`Created task: ${result.taskId}`);
      }
      await loadData();
      await loadRunHistory(job, true);
    } catch (err: Any) {
      setError(err.message);
    }
  };

  const handleClearRunHistory = async (job: CronJob) => {
    if (!confirm(t("settings.scheduledTasks.clearRunHistoryConfirm", { name: job.name }))) {
      return;
    }
    try {
      const ok = await window.electronAPI.clearCronRunHistory(job.id);
      if (!ok) {
        setError(translate(getLanguage(), "settings.scheduledTasks.clearRunHistoryFailed"));
        return;
      }
      setRunHistoryByJobId((prev) => {
        const next = { ...prev };
        next[job.id] = {
          jobId: job.id,
          jobName: job.name,
          entries: [],
          totalRuns: 0,
        };
        return next;
      });
      await loadData();
    } catch (err: Any) {
      setError(
        err.message || translate(getLanguage(), "settings.scheduledTasks.clearRunHistoryFailed"),
      );
    }
  };

  const handleEditJob = (job: CronJob, e: React.MouseEvent) => {
    e.stopPropagation();
    setEditingJob(job);
    setShowCreateModal(true);
  };

  if (loading) {
    return (
      <div className="settings-loading" lang={language}>
        {t("settings.scheduledTasks.loading")}
      </div>
    );
  }

  const lastRunJob = jobs.reduce<CronJob | null>((latest, job) => {
    if (!job.state.lastRunAtMs) return latest;
    if (!latest || !latest.state.lastRunAtMs) return job;
    return job.state.lastRunAtMs > latest.state.lastRunAtMs ? job : latest;
  }, null);
  const runStats = jobs.reduce(
    (acc, job) => {
      acc.counts = addCronOutcomeCountMaps(acc.counts, jobOutcomeCounts(job.state));
      if (
        job.state.lastStatus === "error" ||
        job.state.lastStatus === "timeout" ||
        isWarningLikeLastStatus(job.state.lastStatus)
      ) {
        acc.needsAttention += 1;
      }
      return acc;
    },
    { counts: emptyCronOutcomeCountMap(), needsAttention: 0 },
  );
  const aggregateSuccess = summarizeCronRunSuccess(runStats.counts);
  const schedulerTimeZone = status?.scheduler?.timeZone || getLocalTimeZone();
  const nextWakeTimeZone = status?.nextWakeTimeZone || schedulerTimeZone;

  return (
    <div style={styles.container} lang={language}>
      <div className="settings-section">
        <div className="settings-section-header">
          <h3>{t("settings.scheduledTasks.heading")}</h3>
        </div>
        <p className="settings-description">{t("settings.scheduledTasks.description")}</p>
        <div
          role="note"
          style={{
            display: "grid",
            gap: 6,
            marginTop: 12,
            padding: 12,
            border: "1px solid var(--color-border-subtle)",
            borderRadius: 10,
            color: "var(--color-text-secondary)",
            fontSize: 13,
            lineHeight: 1.5,
          }}
        >
          <div>
            <strong style={{ color: "var(--color-text-primary)" }}>
              {t("settings.scheduledTasks.schedulerAvailability")}
            </strong>
            {status?.scheduler ? (
              <span>
                {t("settings.scheduledTasks.schedulerSummary", {
                  runner: schedulerRunnerLabel(status.scheduler, t),
                  state: schedulerStateLabel(status.scheduler.state, t),
                  observed: new Date(status.scheduler.observedAtMs).toLocaleTimeString(),
                  timeZone: status.scheduler.timeZone,
                })}
              </span>
            ) : (
              <span>
                {status
                  ? t("settings.scheduledTasks.schedulerUnavailableFromProcess")
                  : t("settings.scheduledTasks.schedulerChecking")}
              </span>
            )}
          </div>
          <span>{t("settings.scheduledTasks.schedulerProcessScope")}</span>
          <span>{t("settings.scheduledTasks.schedulerTimingNote")}</span>
          <span>{t("settings.scheduledTasks.schedulerCredentialsNote")}</span>
        </div>
      </div>

      {/* Error Banner */}
      {error && (
        <div style={styles.errorBanner} role="alert">
          {Icons.x}
          <span style={{ flex: 1 }}>{error}</span>
          <button
            type="button"
            aria-label={t("settings.scheduledTasks.dismissError")}
            onClick={() => setError(null)}
            style={{
              background: "none",
              border: "none",
              color: "inherit",
              cursor: "pointer",
              padding: "4px",
            }}
          >
            {Icons.x}
          </button>
        </div>
      )}

      {/* Stats Cards */}
      <div style={styles.statsGrid}>
        <div style={styles.statCard}>
          <span style={styles.statLabel}>{t("settings.scheduledTasks.scheduledStat")}</span>
          <span style={styles.statValue}>{status?.jobCount || 0}</span>
          <span style={styles.statHint}>
            {t("settings.scheduledTasks.activeCount", { count: status?.enabledJobCount || 0 })}
          </span>
        </div>
        <div style={styles.statCard}>
          <span style={styles.statLabel}>{t("settings.scheduledTasks.runSuccessStat")}</span>
          <span style={{ ...styles.statValue, color: "var(--color-success)" }}>
            {aggregateSuccess.ratePercent === null ? "-" : `${aggregateSuccess.ratePercent}%`}
          </span>
          <span style={styles.statHint}>{describeRunSuccess(aggregateSuccess, t)}</span>
        </div>
        <div style={styles.statCard}>
          <span style={styles.statLabel}>{t("settings.scheduledTasks.scheduledForStat")}</span>
          <span style={{ ...styles.statValue, fontSize: "16px" }}>
            {status?.nextWakeAtMs
              ? status.nextWakeReason === "task_recovery_check"
                ? t("settings.scheduledTasks.checkingRecoveredTask", {
                    time: formatRelativeTime(status.nextWakeAtMs, t),
                  })
                : status.nextWakeReason === "run_timeout_check"
                  ? t("settings.scheduledTasks.checkingRecoveredRun", {
                      time: formatRelativeTime(status.nextWakeAtMs, t),
                    })
                  : status.nextWakeAtMs <= Date.now()
                    ? t("settings.scheduledTasks.dueWhenSchedulerAvailable")
                    : status.nextWakeScheduleKind === "every"
                      ? formatRelativeTime(status.nextWakeAtMs, t)
                      : `${formatScheduledTime(status.nextWakeAtMs, nextWakeTimeZone)} · ${nextWakeTimeZone}`
              : "-"}
          </span>
          <span style={styles.statHint}>
            {status?.runningJobCount
              ? t("settings.scheduledTasks.runningNow", { count: status.runningJobCount })
              : t("settings.scheduledTasks.noActiveRun")}
          </span>
        </div>
        <div style={styles.statCard}>
          <span style={styles.statLabel}>{t("settings.scheduledTasks.attentionStat")}</span>
          <span
            style={{
              ...styles.statValue,
              color: runStats.needsAttention ? "var(--color-warning)" : "var(--color-text-primary)",
            }}
          >
            {runStats.needsAttention}
          </span>
          <span style={styles.statHint}>
            {lastRunJob?.state.lastRunAtMs
              ? t("settings.scheduledTasks.lastRunWithTime", {
                  time: formatRelativeTime(lastRunJob.state.lastRunAtMs, t),
                })
              : t("settings.scheduledTasks.noRunsYet")}
          </span>
        </div>
      </div>

      {/* Add Button */}
      <button
        className="button-primary button-with-icon scheduled-tasks-add"
        onClick={() => {
          setEditingJob(null);
          setShowCreateModal(true);
        }}
      >
        {Icons.plus}
        <span>{t("settings.scheduledTasks.newScheduledTask")}</span>
      </button>

      {/* Jobs List */}
      {jobs.length === 0 ? (
        <div style={styles.emptyState}>
          <div style={styles.emptyIcon}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
              <circle cx="12" cy="12" r="10" />
              <polyline points="12 6 12 12 16 14" />
            </svg>
          </div>
          <div style={styles.emptyTitle}>{t("settings.scheduledTasks.noScheduledTasksTitle")}</div>
          <div style={styles.emptyDesc}>
            {t("settings.scheduledTasks.noScheduledTasksDescription")}
          </div>
        </div>
      ) : (
        <div>
          {jobs.map((job) => {
            const isExpanded = expandedJobId === job.id;
            const workspace = workspaces.find((w) => w.id === job.workspaceId);
            const lastStatus = job.state.lastStatus;
            const isInboxAutomation = Boolean(job.description?.includes("mailbox-automation:"));
            const threadMatch = job.description?.match(/thread:([^·]+)/i);
            const threadId = threadMatch?.[1]?.trim();
            const runHistory = runHistoryByJobId[job.id] ?? {
              jobId: job.id,
              jobName: job.name,
              entries: job.state.runHistory ?? [],
              totalRuns: job.state.totalRuns ?? 0,
            };
            const latestRun = runHistory.entries[0];
            const runSuccess = summarizeCronRunSuccess(jobOutcomeCounts(job.state));
            const jobTimeZone = getJobScheduleTimeZone(job, status?.scheduler);
            const latestTone = getStatusTone(latestRun?.status ?? lastStatus);
            const latestToneColors = getToneColors(latestTone);
            const deliveryToneColors = getToneColors(getDeliveryTone(job, latestRun));

            return (
              <div
                key={job.id}
                style={{
                  ...styles.jobCard,
                  borderColor: job.enabled ? "var(--color-border-subtle)" : "transparent",
                  opacity: job.enabled ? 1 : 0.6,
                }}
              >
                {/* Job Header */}
                <div style={styles.jobHeader}>
                  {/* Status Indicator */}
                  <div
                    style={{
                      ...styles.statusDot,
                      backgroundColor: !job.enabled
                        ? "var(--color-text-muted)"
                        : job.state.runningAtMs
                          ? "var(--color-warning)"
                          : lastStatus === "error"
                            ? "var(--color-error)"
                            : isWarningLikeLastStatus(lastStatus)
                              ? "var(--color-warning)"
                              : "var(--color-success)",
                      boxShadow:
                        job.enabled && !job.state.runningAtMs
                          ? `0 0 8px ${
                              lastStatus === "error"
                                ? "var(--color-error)"
                                : isWarningLikeLastStatus(lastStatus)
                                  ? "var(--color-warning)"
                                  : "var(--color-success)"
                            }`
                          : "none",
                    }}
                  />

                  {/* Job Info */}
                  <div style={styles.jobInfo}>
                    <div style={styles.jobName}>
                      <span>{job.name}</span>
                      {lastStatus && (
                        <span
                          style={{
                            ...styles.lastRunBadge,
                            backgroundColor:
                              lastStatus === "ok"
                                ? "var(--color-success-subtle)"
                                : isWarningLikeLastStatus(lastStatus)
                                  ? "var(--color-warning-subtle)"
                                  : "var(--color-error-subtle)",
                            color:
                              lastStatus === "ok"
                                ? "var(--color-success)"
                                : isWarningLikeLastStatus(lastStatus)
                                  ? "var(--color-warning)"
                                  : "var(--color-error)",
                          }}
                        >
                          {lastStatus === "ok"
                            ? Icons.check
                            : isWarningLikeLastStatus(lastStatus)
                              ? Icons.clock
                              : Icons.x}
                          {formatStatusLabel(lastStatus, t)}
                        </span>
                      )}
                    </div>
                    <div style={styles.jobMeta}>
                      <span style={styles.scheduleTag}>
                        {getScheduleIcon(job.schedule)}
                        {describeSchedule(job.schedule, schedulerTimeZone, t)}
                        {job.schedule.kind === "cron" && (
                          <span>
                            {job.schedule.tz
                              ? ` · ${job.schedule.tz}`
                              : ` · ${t("settings.scheduledTasks.schedulerTimeLabel", { timeZone: jobTimeZone || t("settings.scheduledTasks.unknownTimezone") })}`}
                          </span>
                        )}
                      </span>
                      {isInboxAutomation && (
                        <span
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "4px",
                            padding: "2px 8px",
                            borderRadius: "999px",
                            backgroundColor: "var(--color-accent-subtle)",
                            color: "var(--color-accent)",
                            fontSize: "12px",
                            fontWeight: 600,
                          }}
                        >
                          {t("settings.scheduledTasks.inboxBadge")}
                        </span>
                      )}
                      {workspace && <span style={{ opacity: 0.7 }}>{workspace.name}</span>}
                    </div>
                  </div>

                  {/* Next Run */}
                  {job.enabled && job.state.nextRunAtMs && (
                    <div style={styles.nextRun}>
                      {Icons.zap}
                      <span>
                        {job.state.nextRunAtMs <= Date.now()
                          ? status?.scheduler?.state === "running"
                            ? t("settings.scheduledTasks.dueMayRunOnce")
                            : t("settings.scheduledTasks.dueWhenSchedulerAvailable")
                          : jobTimeZone
                            ? t("settings.scheduledTasks.scheduledForAt", {
                                time: formatScheduledTime(job.state.nextRunAtMs, jobTimeZone),
                                timeZone: jobTimeZone,
                              })
                            : t("settings.scheduledTasks.scheduledForInterval", {
                                time: formatRelativeTime(job.state.nextRunAtMs, t),
                              })}
                      </span>
                    </div>
                  )}

                  {/* Actions */}
                  <div style={styles.actions}>
                    <button
                      style={{
                        ...styles.actionBtn,
                        backgroundColor: job.enabled
                          ? "var(--color-success-subtle)"
                          : "transparent",
                        color: job.enabled ? "var(--color-success)" : "var(--color-text-muted)",
                      }}
                      onClick={(e) => handleToggleJob(job, e)}
                      title={
                        job.enabled
                          ? t("settings.scheduledTasks.disable")
                          : t("settings.scheduledTasks.enable")
                      }
                      aria-label={
                        job.enabled
                          ? t("settings.scheduledTasks.disable")
                          : t("settings.scheduledTasks.enable")
                      }
                    >
                      {job.enabled ? Icons.pause : Icons.play}
                    </button>
                    <button
                      style={styles.actionBtn}
                      onClick={(e) => handleRunNow(job, e)}
                      title={t("settings.scheduledTasks.runNow")}
                      aria-label={t("settings.scheduledTasks.runNow")}
                    >
                      {Icons.play}
                    </button>
                    <button
                      style={styles.actionBtn}
                      onClick={(e) => handleEditJob(job, e)}
                      title={t("settings.scheduledTasks.edit")}
                      aria-label={t("settings.scheduledTasks.edit")}
                    >
                      {Icons.edit}
                    </button>
                    <button
                      style={{
                        ...styles.actionBtn,
                        color: "var(--color-error)",
                      }}
                      onClick={(e) => handleDeleteJob(job, e)}
                      title={channelsCommon.delete}
                      aria-label={channelsCommon.delete}
                    >
                      {Icons.trash}
                    </button>
                  </div>

                  {/* Expand Arrow */}
                  <button
                    type="button"
                    className="scheduled-job-expand"
                    aria-label={`${isExpanded ? t("settings.scheduledTasks.collapse") : t("settings.scheduledTasks.expand")} ${job.name}`}
                    aria-expanded={isExpanded}
                    aria-controls={`scheduled-job-details-${job.id}`}
                    onClick={() => handleExpandJob(job)}
                    style={{
                      color: "var(--color-text-muted)",
                      transform: isExpanded ? "rotate(180deg)" : "rotate(0)",
                      transition: "transform 200ms var(--ease-out)",
                    }}
                  >
                    {Icons.chevronDown}
                  </button>
                </div>

                {/* Expanded Content */}
                {isExpanded && (
                  <div id={`scheduled-job-details-${job.id}`} style={styles.expandedContent}>
                    <div style={styles.runResults}>
                      <div style={styles.latestRunPanel}>
                        <div style={styles.latestRunTitle}>
                          <span style={styles.panelEyebrow}>
                            {t("settings.scheduledTasks.latestResult")}
                          </span>
                          <span
                            style={{
                              ...styles.resultBadge,
                              backgroundColor: latestToneColors.bg,
                              color: latestToneColors.fg,
                              borderColor: latestToneColors.border,
                            }}
                          >
                            {latestTone === "success"
                              ? Icons.check
                              : latestTone === "warning"
                                ? Icons.clock
                                : latestTone === "error"
                                  ? Icons.x
                                  : Icons.activity}
                            {formatStatusLabel(latestRun?.status ?? lastStatus, t)}
                          </span>
                        </div>
                        <div style={styles.resultMetrics}>
                          <div style={styles.resultMetric}>
                            <span style={styles.resultMetricValue}>
                              {runHistory.totalRuns || 0}
                            </span>
                            <span style={styles.resultMetricLabel}>
                              {t("settings.scheduledTasks.totalRuns")}
                            </span>
                          </div>
                          <div style={styles.resultMetric}>
                            <span style={styles.resultMetricValue}>
                              {runSuccess.ratePercent === null ? "-" : `${runSuccess.ratePercent}%`}
                            </span>
                            <span
                              style={styles.resultMetricLabel}
                              title={t("settings.scheduledTasks.runSuccessMetricTitle")}
                            >
                              {t("settings.scheduledTasks.runSuccessMetric")}
                            </span>
                          </div>
                          <div style={styles.resultMetric}>
                            <span style={styles.resultMetricValue}>
                              {latestRun?.durationMs
                                ? formatDuration(latestRun.durationMs)
                                : job.state.lastDurationMs
                                  ? formatDuration(job.state.lastDurationMs)
                                  : "-"}
                            </span>
                            <span style={styles.resultMetricLabel}>
                              {t("settings.scheduledTasks.lastDuration")}
                            </span>
                          </div>
                        </div>
                        <div
                          style={{
                            display: "flex",
                            flexWrap: "wrap",
                            gap: "8px",
                            alignItems: "center",
                          }}
                        >
                          <span
                            style={{
                              ...styles.resultBadge,
                              backgroundColor: deliveryToneColors.bg,
                              color: deliveryToneColors.fg,
                              borderColor: deliveryToneColors.border,
                            }}
                          >
                            {Icons.send}
                            {getDeliveryLabel(job, latestRun, t)}
                          </span>
                          {latestRun?.runWorkspacePath && (
                            <span
                              title={latestRun.runWorkspacePath}
                              style={{
                                ...styles.resultBadge,
                                backgroundColor: "var(--color-bg-secondary)",
                                color: "var(--color-text-secondary)",
                                borderColor: "var(--color-border-subtle)",
                                maxWidth: "100%",
                              }}
                            >
                              {t("settings.scheduledTasks.runFolderSaved")}
                            </span>
                          )}
                        </div>
                        {(latestRun?.error || job.state.lastError) && (
                          <div
                            style={{
                              padding: "10px",
                              borderRadius: "8px",
                              backgroundColor: "var(--color-error-subtle)",
                              color: "var(--color-error)",
                              fontSize: "12px",
                              lineHeight: 1.45,
                            }}
                          >
                            {latestRun?.error || job.state.lastError}
                          </div>
                        )}
                        {onOpenTask && (latestRun?.taskId || job.state.lastTaskId) && (
                          <button
                            type="button"
                            style={{
                              ...styles.inlineTextButton,
                              alignSelf: "flex-start",
                              color: "var(--color-accent)",
                              borderColor:
                                "color-mix(in srgb, var(--color-accent) 35%, transparent)",
                            }}
                            onClick={(event) => {
                              event.stopPropagation();
                              onOpenTask?.((latestRun?.taskId || job.state.lastTaskId) as string);
                            }}
                          >
                            {t("settings.scheduledTasks.openGeneratedTask")}
                          </button>
                        )}
                      </div>

                      <div style={styles.runHistoryPanel}>
                        <div style={styles.runHistoryHeader}>
                          <div>
                            <span style={styles.panelEyebrow}>
                              {t("settings.scheduledTasks.runHistory")}
                            </span>
                            <div
                              style={{
                                marginTop: "4px",
                                color: "var(--color-text-muted)",
                                fontSize: "12px",
                              }}
                            >
                              {describeRunSuccess(runSuccess, t)}
                            </div>
                          </div>
                          <div style={{ display: "flex", gap: "8px" }}>
                            <button
                              type="button"
                              style={styles.inlineTextButton}
                              onClick={(event) => {
                                event.stopPropagation();
                                void loadRunHistory(job, true);
                              }}
                            >
                              {t("settings.scheduledTasks.refresh")}
                            </button>
                            {runHistory.entries.length > 0 && (
                              <button
                                type="button"
                                style={styles.inlineTextButton}
                                onClick={(event) => {
                                  event.stopPropagation();
                                  void handleClearRunHistory(job);
                                }}
                              >
                                {t("settings.scheduledTasks.clear")}
                              </button>
                            )}
                          </div>
                        </div>
                        <div style={styles.runHistoryList}>
                          {historyLoadingJobId === job.id && runHistory.entries.length === 0 ? (
                            <div
                              style={{
                                padding: "18px 14px",
                                color: "var(--color-text-muted)",
                                fontSize: "13px",
                              }}
                            >
                              {t("settings.scheduledTasks.loadingRunHistory")}
                            </div>
                          ) : runHistory.entries.length === 0 ? (
                            <div
                              style={{
                                padding: "18px 14px",
                                color: "var(--color-text-muted)",
                                fontSize: "13px",
                              }}
                            >
                              {t("settings.scheduledTasks.noAutomatedRuns")}
                            </div>
                          ) : (
                            runHistory.entries.slice(0, 8).map((entry) => {
                              const rowToneColors = getToneColors(getStatusTone(entry.status));
                              const rowDeliveryColors = getToneColors(getDeliveryTone(job, entry));
                              return (
                                <div
                                  key={`${entry.runAtMs}-${entry.taskId || entry.status}`}
                                  style={styles.runHistoryRow}
                                >
                                  <span style={styles.runHistoryCell}>
                                    {formatRelativeTime(entry.runAtMs, t)}
                                  </span>
                                  <span
                                    style={{
                                      ...styles.resultBadge,
                                      backgroundColor: rowToneColors.bg,
                                      color: rowToneColors.fg,
                                      borderColor: rowToneColors.border,
                                    }}
                                  >
                                    {formatStatusLabel(entry.status, t)}
                                  </span>
                                  <span style={styles.runHistoryCell}>
                                    {formatDuration(entry.durationMs)}
                                  </span>
                                  <span
                                    style={{
                                      ...styles.resultBadge,
                                      backgroundColor: rowDeliveryColors.bg,
                                      color: rowDeliveryColors.fg,
                                      borderColor: rowDeliveryColors.border,
                                    }}
                                    title={entry.deliveryError}
                                  >
                                    {getDeliveryLabel(job, entry, t)}
                                  </span>
                                  {entry.taskId && onOpenTask ? (
                                    <button
                                      type="button"
                                      style={styles.inlineTextButton}
                                      onClick={(event) => {
                                        event.stopPropagation();
                                        onOpenTask?.(entry.taskId as string);
                                      }}
                                    >
                                      {t("settings.scheduledTasks.open")}
                                    </button>
                                  ) : (
                                    <span
                                      style={{
                                        ...styles.runHistoryCell,
                                        color: "var(--color-text-muted)",
                                      }}
                                    >
                                      {t("settings.scheduledTasks.noTask")}
                                    </span>
                                  )}
                                </div>
                              );
                            })
                          )}
                        </div>
                      </div>
                    </div>

                    {isInboxAutomation && (
                      <div
                        style={{
                          marginBottom: "16px",
                          padding: "12px",
                          backgroundColor: "var(--color-accent-subtle)",
                          borderRadius: "6px",
                          fontSize: "13px",
                          color: "var(--color-text-secondary)",
                        }}
                      >
                        {t("settings.scheduledTasks.inboxAutomation")}
                        {threadId ? t("settings.scheduledTasks.threadSuffix", { threadId }) : ""}
                      </div>
                    )}
                    {job.runMode === "thread_follow_up" && (
                      <div
                        style={{
                          marginBottom: "16px",
                          padding: "12px",
                          backgroundColor: "var(--color-accent-subtle)",
                          borderRadius: "6px",
                          fontSize: "13px",
                          color: "var(--color-text-secondary)",
                        }}
                      >
                        {t("settings.scheduledTasks.threadAutomation")}
                        {job.targetTaskId
                          ? t("settings.scheduledTasks.continuesTaskSuffix", {
                              taskId: job.targetTaskId,
                            })
                          : ""}
                      </div>
                    )}
                    {job.description && (
                      <div
                        style={{
                          marginBottom: "16px",
                          padding: "12px",
                          backgroundColor: "var(--color-bg-glass)",
                          borderRadius: "6px",
                          fontSize: "13px",
                          color: "var(--color-text-secondary)",
                        }}
                      >
                        {job.description}
                      </div>
                    )}

                    <div style={styles.detailGrid}>
                      <span style={styles.detailLabel}>
                        {t("settings.scheduledTasks.workspaceLabel")}
                      </span>
                      <span style={styles.detailValue}>{workspace?.name || job.workspaceId}</span>

                      <span style={styles.detailLabel}>
                        {t("settings.scheduledTasks.promptLabel")}
                      </span>
                      <span
                        style={{
                          ...styles.detailValue,
                          fontFamily: "monospace",
                          fontSize: "12px",
                          backgroundColor: "var(--color-bg-glass)",
                          padding: "8px",
                          borderRadius: "4px",
                        }}
                      >
                        {job.taskPrompt}
                      </span>

                      {job.schedule.kind === "cron" && (
                        <>
                          <span style={styles.detailLabel}>
                            {t("settings.scheduledTasks.cronExpressionLabel")}
                          </span>
                          <span style={{ ...styles.detailValue, fontFamily: "monospace" }}>
                            {job.schedule.expr}
                          </span>
                        </>
                      )}

                      <span style={styles.detailLabel}>
                        {t("settings.scheduledTasks.createdLabel")}
                      </span>
                      <span style={styles.detailValue}>
                        {new Date(job.createdAtMs).toLocaleString()}
                      </span>

                      {job.state.totalRuns !== undefined && job.state.totalRuns > 0 && (
                        <>
                          <span style={styles.detailLabel}>
                            {t("settings.scheduledTasks.totalRunsLabel")}
                          </span>
                          <span style={styles.detailValue}>{job.state.totalRuns}</span>
                        </>
                      )}

                      {job.state.lastRunAtMs && (
                        <>
                          <span style={styles.detailLabel}>
                            {t("settings.scheduledTasks.lastRunLabel")}
                          </span>
                          <span style={styles.detailValue}>
                            {new Date(job.state.lastRunAtMs).toLocaleString()}
                            {job.state.lastDurationMs && (
                              <span style={{ color: "var(--color-text-muted)", marginLeft: "8px" }}>
                                ({formatDuration(job.state.lastDurationMs)})
                              </span>
                            )}
                          </span>
                        </>
                      )}

                      {job.state.lastError && (
                        <>
                          <span style={styles.detailLabel}>
                            {t("settings.scheduledTasks.lastErrorLabel")}
                          </span>
                          <span style={{ ...styles.detailValue, color: "var(--color-error)" }}>
                            {job.state.lastError}
                          </span>
                        </>
                      )}

                      {job.delivery?.enabled && (
                        <>
                          <span style={styles.detailLabel}>
                            {t("settings.scheduledTasks.deliveryLabel")}
                          </span>
                          <span style={styles.detailValue}>
                            <span
                              style={{
                                display: "inline-flex",
                                alignItems: "center",
                                gap: "4px",
                                padding: "2px 8px",
                                backgroundColor: "var(--color-success-subtle)",
                                color: "var(--color-success)",
                                borderRadius: "4px",
                                fontSize: "12px",
                                fontWeight: 500,
                              }}
                            >
                              {Icons.send}
                              {job.delivery.channelType}
                            </span>
                            <span
                              style={{
                                marginLeft: "8px",
                                fontSize: "12px",
                                color: "var(--color-text-muted)",
                              }}
                            >
                              &rarr; {job.delivery.channelId}
                            </span>
                          </span>
                          <span style={styles.detailLabel}>
                            {t("settings.scheduledTasks.deliverWhenLabel")}
                          </span>
                          <span style={styles.detailValue}>
                            {[
                              job.delivery.deliverOnSuccess !== false
                                ? t("settings.scheduledTasks.deliverSuccess")
                                : null,
                              job.delivery.deliverOnError !== false
                                ? t("settings.scheduledTasks.deliverError")
                                : null,
                            ]
                              .filter(Boolean)
                              .join(", ")}
                            {job.delivery.summaryOnly
                              ? t("settings.scheduledTasks.summaryOnlySuffix")
                              : ""}
                            {job.delivery.deliverOnlyIfResult
                              ? t("settings.scheduledTasks.onlyIfResultSuffix")
                              : ""}
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Create/Edit Modal */}
      {showCreateModal && (
        <JobModal
          job={editingJob}
          workspaces={workspaces}
          onClose={() => {
            setShowCreateModal(false);
            setEditingJob(null);
          }}
          onSave={() => {
            setShowCreateModal(false);
            setEditingJob(null);
            void loadData();
          }}
        />
      )}
    </div>
  );
}

interface JobModalProps {
  job: CronJob | null;
  workspaces: Workspace[];
  onClose: () => void;
  onSave: () => void;
}

function JobModal({ job, workspaces, onClose, onSave }: JobModalProps) {
  const { t, language } = useTranslation();
  const common = settingsCommonCopy[language];
  const isEditing = job !== null;

  const [name, setName] = useState(job?.name || "");
  const [description, setDescription] = useState(job?.description || "");
  const [workspaceId, setWorkspaceId] = useState(job?.workspaceId || workspaces[0]?.id || "");
  const [taskPrompt, setTaskPrompt] = useState(job?.taskPrompt || "");
  const [taskTitle, setTaskTitle] = useState(job?.taskTitle || "");
  const [enabled, setEnabled] = useState(job?.enabled ?? true);
  const [accessProfileSelection, setAccessProfileSelection] = useState<AccessProfileId | "legacy">(
    job?.accessProfileId ?? (job ? "legacy" : BUILTIN_ACCESS_PROFILE_IDS.askForApproval),
  );
  const [accessProfiles, setAccessProfiles] = useState<AccessProfileDefinition[]>([]);
  const [allowUserInput, setAllowUserInput] = useState(job?.allowUserInput ?? false);
  const [deleteAfterRun, setDeleteAfterRun] = useState(job?.deleteAfterRun ?? false);
  const [notify, setNotify] = useState<"all" | "attention" | "none">(job?.notify ?? "all");

  // Delivery config
  const [deliveryEnabled, setDeliveryEnabled] = useState(job?.delivery?.enabled ?? false);
  const [deliveryChannelDbId, setDeliveryChannelDbId] = useState(job?.delivery?.channelDbId || "");
  const [deliveryChannelType, setDeliveryChannelType] = useState(job?.delivery?.channelType || "");
  const [deliveryChatId, setDeliveryChatId] = useState(job?.delivery?.channelId || "");
  const [deliverOnSuccess, setDeliverOnSuccess] = useState(job?.delivery?.deliverOnSuccess ?? true);
  const [deliverOnError, setDeliverOnError] = useState(job?.delivery?.deliverOnError ?? true);
  const [summaryOnly, setSummaryOnly] = useState(job?.delivery?.summaryOnly ?? false);
  const [deliverOnlyIfResult, setDeliverOnlyIfResult] = useState(
    job?.delivery?.deliverOnlyIfResult ?? false,
  );
  const [deliveryExpanded, setDeliveryExpanded] = useState(job?.delivery?.enabled ?? false);
  const [connectedChannels, setConnectedChannels] = useState<
    Array<{ id: string; type: string; name: string; enabled: boolean; status: string }>
  >([]);
  const [knownChatIds, setKnownChatIds] = useState<
    Array<{ chatId: string; lastTimestamp: number }>
  >([]);
  const [testingDelivery, setTestingDelivery] = useState(false);
  const [testDeliveryResult, setTestDeliveryResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    void window.electronAPI
      .getPermissionSettings()
      .then((settings) => {
        if (!cancelled && Array.isArray(settings?.accessProfiles)) {
          setAccessProfiles(settings.accessProfiles);
        }
      })
      .catch(() => {
        if (!cancelled) setAccessProfiles([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const loadChannels = async () => {
      try {
        const channels = await window.electronAPI.getGatewayChannels();
        // Show all enabled channels (including disconnected ones) so editing works
        // even when a channel is temporarily offline
        setConnectedChannels(channels.filter((c: { enabled: boolean }) => c.enabled));
      } catch (err) {
        logger.error("Failed to load gateway channels:", err);
      }
    };
    loadChannels();
  }, []);

  // Load known chat IDs when selected channel changes
  useEffect(() => {
    if (!deliveryChannelDbId) {
      setKnownChatIds([]);
      return;
    }
    const loadChats = async () => {
      try {
        const chats = await window.electronAPI.getGatewayChats(deliveryChannelDbId);
        setKnownChatIds(chats);
      } catch {
        setKnownChatIds([]);
      }
    };
    loadChats();
  }, [deliveryChannelDbId]);

  // Schedule type and values
  const [scheduleType, setScheduleType] = useState<"every" | "cron" | "at">(
    job?.schedule.kind || "every",
  );
  const [everyMs, setEveryMs] = useState(
    job?.schedule.kind === "every" ? job.schedule.everyMs : 60 * 60 * 1000,
  );
  const [cronExpr, setCronExpr] = useState(
    job?.schedule.kind === "cron" ? job.schedule.expr : "0 9 * * *",
  );
  const previousSchedule = job?.schedule;
  const initialAtDateTime =
    previousSchedule?.kind === "at" ? formatLocalDateTimeInput(previousSchedule.atMs) : "";
  const [atDateTime, setAtDateTime] = useState(initialAtDateTime);
  // A repeating schedule's optional last day, as yyyy-mm-dd in local time.
  const initialEndDate =
    previousSchedule && previousSchedule.kind !== "at" && previousSchedule.endAtMs
      ? formatLocalDateInput(previousSchedule.endAtMs)
      : "";
  const [endDate, setEndDate] = useState(initialEndDate);

  const [saving, setSaving] = useState(false);

  // The dialog covers the page; Escape closes it like a click on the backdrop.
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || saving) return;
      event.preventDefault();
      onClose();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [onClose, saving]);
  const [error, setError] = useState<string | null>(null);

  const handleSave = async () => {
    if (!name.trim()) {
      setError(t("settings.scheduledTasks.nameRequired"));
      return;
    }
    if (!workspaceId) {
      setError(t("settings.scheduledTasks.workspaceRequired"));
      return;
    }
    if (!taskPrompt.trim()) {
      setError(t("settings.scheduledTasks.taskPromptRequired"));
      return;
    }

    if (deliveryEnabled) {
      if (!deliveryChannelDbId) {
        setError(t("settings.scheduledTasks.selectChannelForDelivery"));
        return;
      }
      if (!deliveryChatId.trim()) {
        setError(t("settings.scheduledTasks.enterChatIdForDelivery"));
        return;
      }
    }

    let schedule: CronSchedule;
    if (scheduleType === "every") {
      schedule =
        previousSchedule?.kind === "every" && previousSchedule.everyMs === everyMs
          ? previousSchedule
          : { kind: "every", everyMs, anchorMs: Date.now() };
    } else if (scheduleType === "cron") {
      if (previousSchedule?.kind === "cron") {
        schedule =
          previousSchedule.expr === cronExpr
            ? previousSchedule
            : { ...previousSchedule, expr: cronExpr };
      } else {
        schedule = { kind: "cron", expr: cronExpr };
      }
    } else if (previousSchedule?.kind === "at" && atDateTime === initialAtDateTime) {
      schedule = previousSchedule;
    } else {
      const atMs = new Date(atDateTime).getTime();
      if (isNaN(atMs) || atMs < Date.now()) {
        setError(t("settings.scheduledTasks.futureDateTimeRequired"));
        return;
      }
      schedule = { kind: "at", atMs };
    }
    // The end date applies to repeating schedules: no run starts after that day ends.
    if (schedule.kind !== "at" && endDate !== initialEndDate) {
      const endAtMs = endOfLocalDay(endDate);
      if (endDate && (endAtMs === null || endAtMs < Date.now())) {
        setError(t("settings.scheduledTasks.endDateNotPast"));
        return;
      }
      const { endAtMs: _previousEnd, ...rest } = schedule;
      schedule = endAtMs === null ? rest : { ...rest, endAtMs };
    }

    const delivery = deliveryEnabled
      ? {
          enabled: true as const,
          channelType: (deliveryChannelType || undefined) as Any,
          channelDbId: deliveryChannelDbId || undefined,
          channelId: deliveryChatId.trim() || undefined,
          deliverOnSuccess,
          deliverOnError,
          summaryOnly,
          deliverOnlyIfResult,
        }
      : { enabled: false as const };

    try {
      setSaving(true);
      setError(null);

      if (isEditing && job) {
        const result = await window.electronAPI.updateCronJob(job.id, {
          name: name.trim(),
          description: description.trim() || undefined,
          workspaceId,
          taskPrompt: taskPrompt.trim(),
          taskTitle: taskTitle.trim() || undefined,
          enabled,
          ...(accessProfileSelection === "legacy"
            ? { shellAccess: job.shellAccess ?? false }
            : { accessProfileId: accessProfileSelection }),
          allowUserInput,
          deleteAfterRun,
          notify,
          // Sending an unchanged schedule would recalculate the next run.
          ...(schedule !== previousSchedule ? { schedule } : {}),
          delivery,
        });
        if (!result.ok) {
          setError(result.error);
          return;
        }
      } else {
        const result = await window.electronAPI.addCronJob({
          name: name.trim(),
          description: description.trim() || undefined,
          workspaceId,
          taskPrompt: taskPrompt.trim(),
          taskTitle: taskTitle.trim() || undefined,
          enabled,
          ...(accessProfileSelection === "legacy"
            ? { shellAccess: false }
            : { accessProfileId: accessProfileSelection }),
          allowUserInput,
          deleteAfterRun,
          notify,
          schedule,
          delivery,
        });
        if (!result.ok) {
          setError(result.error);
          return;
        }
      }

      onSave();
    } catch (err: Any) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const modalStyles = {
    overlay: {
      position: "fixed" as const,
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      backgroundColor: "rgba(0, 0, 0, 0.6)",
      backdropFilter: "blur(4px)",
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      zIndex: 1000,
    },
    content: {
      backgroundColor: "var(--color-bg-elevated)",
      border: "1px solid var(--color-border)",
      borderRadius: "var(--radius-lg)",
      padding: "24px",
      width: "560px",
      maxWidth: "90vw",
      maxHeight: "85vh",
      overflow: "auto",
      boxShadow: "var(--shadow-lg)",
    },
    title: {
      fontSize: "20px",
      fontWeight: 600,
      color: "var(--color-text-primary)",
      marginBottom: "20px",
      display: "flex",
      alignItems: "center",
      gap: "10px",
    },
    field: {
      marginBottom: "20px",
    },
    label: {
      display: "block",
      marginBottom: "6px",
      fontSize: "13px",
      fontWeight: 500,
      color: "var(--color-text-secondary)",
    },
    input: {
      width: "100%",
      padding: "10px 12px",
      backgroundColor: "var(--color-bg-input)",
      border: "1px solid var(--color-border)",
      borderRadius: "var(--radius-sm)",
      color: "var(--color-text-primary)",
      fontSize: "14px",
      outline: "none",
      transition: "border-color 0.2s",
    },
    textarea: {
      width: "100%",
      padding: "10px 12px",
      backgroundColor: "var(--color-bg-input)",
      border: "1px solid var(--color-border)",
      borderRadius: "var(--radius-sm)",
      color: "var(--color-text-primary)",
      fontSize: "14px",
      outline: "none",
      resize: "vertical" as const,
      minHeight: "100px",
      fontFamily: "inherit",
    },
    select: {
      width: "100%",
      padding: "10px 12px",
      backgroundColor: "var(--color-bg-input)",
      border: "1px solid var(--color-border)",
      borderRadius: "var(--radius-sm)",
      color: "var(--color-text-primary)",
      fontSize: "14px",
      outline: "none",
    },
    hint: {
      fontSize: "12px",
      lineHeight: 1.45,
      color: "var(--color-text-muted)",
    },
    scheduleToggle: {
      display: "flex",
      gap: "8px",
      marginBottom: "12px",
    },
    toggleBtn: (active: boolean) => ({
      flex: 1,
      padding: "10px",
      backgroundColor: active ? "var(--color-accent-subtle)" : "var(--color-bg-glass)",
      border: `1px solid ${active ? "var(--color-accent)" : "var(--color-border-subtle)"}`,
      borderRadius: "var(--radius-sm)",
      color: active ? "var(--color-accent)" : "var(--color-text-secondary)",
      fontSize: "13px",
      fontWeight: 500,
      cursor: "pointer",
      transition: "color 0.15s ease, background-color 0.15s ease, border-color 0.15s ease",
    }),
    checkbox: {
      display: "flex",
      alignItems: "center",
      gap: "8px",
      cursor: "pointer",
      fontSize: "14px",
      color: "var(--color-text-secondary)",
    },
    actions: {
      display: "flex",
      gap: "12px",
      justifyContent: "flex-end",
      marginTop: "24px",
      paddingTop: "20px",
      borderTop: "1px solid var(--color-border-subtle)",
    },
    cancelBtn: {
      padding: "10px 20px",
      backgroundColor: "transparent",
      border: "1px solid var(--color-border)",
      borderRadius: "var(--radius-sm)",
      color: "var(--color-text-secondary)",
      fontSize: "14px",
      fontWeight: 500,
      cursor: "pointer",
    },
    saveBtn: {
      padding: "10px 24px",
      backgroundColor: "var(--color-accent)",
      border: "none",
      borderRadius: "var(--radius-sm)",
      color: "#000",
      fontSize: "14px",
      fontWeight: 600,
      cursor: "pointer",
    },
    error: {
      padding: "10px 12px",
      backgroundColor: "var(--color-error-subtle)",
      border: "1px solid var(--color-error)",
      borderRadius: "var(--radius-sm)",
      color: "var(--color-error)",
      fontSize: "13px",
      marginBottom: "16px",
    },
  };

  const resolveAccessProfileLabel = (id: AccessProfileId, label?: string) => {
    if (Object.hasOwn(ACCESS_PROFILE_LABEL_KEYS, id)) {
      return t(ACCESS_PROFILE_LABEL_KEYS[id as BuiltinAccessProfileLabelId]);
    }
    if (label) return label;
    const fallback = getAccessProfileLabel(id);
    return fallback === "Custom profile" ? t("settings.scheduledTasks.customProfile") : fallback;
  };

  return (
    <div
      style={modalStyles.overlay}
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving) onClose();
      }}
    >
      <div
        style={modalStyles.content}
        lang={language}
        role="dialog"
        aria-modal="true"
        aria-label={
          isEditing
            ? t("settings.scheduledTasks.editScheduledTask")
            : t("settings.scheduledTasks.newScheduledTask")
        }
      >
        <div style={modalStyles.title}>
          {Icons.clock}
          {isEditing
            ? t("settings.scheduledTasks.editScheduledTask")
            : t("settings.scheduledTasks.newScheduledTask")}
        </div>

        {error && (
          <div style={modalStyles.error} role="alert">
            {error}
          </div>
        )}

        {/* Name */}
        <div style={modalStyles.field}>
          <label style={modalStyles.label}>{t("settings.scheduledTasks.nameLabel")}</label>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t("settings.scheduledTasks.namePlaceholder")}
            style={modalStyles.input}
          />
        </div>

        {/* Description */}
        <div style={modalStyles.field}>
          <label style={modalStyles.label}>{t("settings.scheduledTasks.descriptionLabel")}</label>
          <input
            type="text"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder={t("settings.scheduledTasks.descriptionPlaceholder")}
            style={modalStyles.input}
          />
        </div>

        {/* Workspace */}
        <div style={modalStyles.field}>
          <label style={modalStyles.label}>
            {t("settings.scheduledTasks.workspaceRequiredLabel")}
          </label>
          <select
            value={workspaceId}
            onChange={(e) => setWorkspaceId(e.target.value)}
            style={modalStyles.select}
          >
            {workspaces.length === 0 && (
              <option value="">{t("settings.scheduledTasks.noWorkspaces")}</option>
            )}
            {workspaces.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </select>
        </div>

        {/* Task Prompt */}
        <div style={modalStyles.field}>
          <label style={modalStyles.label}>{t("settings.scheduledTasks.taskPromptLabel")}</label>
          <textarea
            value={taskPrompt}
            onChange={(e) => setTaskPrompt(e.target.value)}
            placeholder={t("settings.scheduledTasks.taskPromptPlaceholder")}
            style={modalStyles.textarea}
          />
        </div>

        {/* Task Title */}
        <div style={modalStyles.field}>
          <label style={modalStyles.label}>{t("settings.scheduledTasks.taskTitleLabel")}</label>
          <input
            type="text"
            value={taskTitle}
            onChange={(e) => setTaskTitle(e.target.value)}
            placeholder={t("settings.scheduledTasks.taskTitlePlaceholder")}
            style={modalStyles.input}
          />
        </div>

        {/* Schedule Type */}
        <div style={modalStyles.field}>
          <label style={modalStyles.label}>{t("settings.scheduledTasks.scheduleLabel")}</label>
          <div style={modalStyles.scheduleToggle}>
            <button
              type="button"
              style={modalStyles.toggleBtn(scheduleType === "every")}
              onClick={() => setScheduleType("every")}
            >
              {Icons.repeat}
              <span style={{ marginLeft: "6px" }}>
                {t("settings.scheduledTasks.scheduleInterval")}
              </span>
            </button>
            <button
              type="button"
              style={modalStyles.toggleBtn(scheduleType === "cron")}
              onClick={() => setScheduleType("cron")}
            >
              {Icons.activity}
              <span style={{ marginLeft: "6px" }}>{t("settings.scheduledTasks.scheduleCron")}</span>
            </button>
            <button
              type="button"
              style={modalStyles.toggleBtn(scheduleType === "at")}
              onClick={() => setScheduleType("at")}
            >
              {Icons.calendar}
              <span style={{ marginLeft: "6px" }}>
                {t("settings.scheduledTasks.scheduleOneTime")}
              </span>
            </button>
          </div>

          {/* Interval Schedule */}
          {scheduleType === "every" && (
            <select
              value={everyMs}
              onChange={(e) => setEveryMs(Number(e.target.value))}
              style={modalStyles.select}
            >
              {SCHEDULE_PRESETS.map((preset) => (
                <option key={preset.labelKey} value={preset.schedule.everyMs}>
                  {t(`settings.scheduledTasks.schedulePresets.${preset.labelKey}`)}
                </option>
              ))}
            </select>
          )}

          {/* Cron Schedule */}
          {scheduleType === "cron" && (
            <div>
              <select
                value={CRON_PRESETS.find((p) => p.value === cronExpr)?.value || "custom"}
                onChange={(e) => {
                  if (e.target.value !== "custom") {
                    setCronExpr(e.target.value);
                  }
                }}
                style={{ ...modalStyles.select, marginBottom: "8px" }}
              >
                {CRON_PRESETS.map((preset) => (
                  <option key={preset.value} value={preset.value}>
                    {t(`settings.scheduledTasks.cronPresets.${preset.key}.label`)} -{" "}
                    {t(`settings.scheduledTasks.cronPresets.${preset.key}.desc`)}
                  </option>
                ))}
                <option value="custom">{t("settings.scheduledTasks.customExpression")}</option>
              </select>
              <input
                type="text"
                value={cronExpr}
                onChange={(e) => setCronExpr(e.target.value)}
                placeholder={t("settings.scheduledTasks.cronExpressionPlaceholder")}
                style={{ ...modalStyles.input, fontFamily: "monospace" }}
              />
              <div
                style={{
                  marginTop: "6px",
                  fontSize: "12px",
                  color: "var(--color-text-muted)",
                }}
              >
                {t("settings.scheduledTasks.cronFormatHint")}
              </div>
            </div>
          )}

          {scheduleType !== "at" && (
            <label className="scheduled-task-end">
              <span>{t("settings.scheduledTasks.endsOn")}</span>
              <input
                type="date"
                aria-label={t("settings.scheduledTasks.lastScheduleDayAriaLabel")}
                value={endDate}
                min={formatLocalDateInput(Date.now())}
                onChange={(e) => setEndDate(e.target.value)}
              />
              {endDate ? (
                <button
                  type="button"
                  className="scheduled-task-end-clear"
                  onClick={() => setEndDate("")}
                >
                  {t("settings.scheduledTasks.never")}
                </button>
              ) : (
                <span className="scheduled-task-end-hint">
                  {t("settings.scheduledTasks.neverOptional")}
                </span>
              )}
            </label>
          )}

          {/* One-time Schedule */}
          {scheduleType === "at" && (
            <>
              <input
                type="datetime-local"
                aria-label={t("settings.scheduledTasks.oneTimeRunAriaLabel")}
                value={atDateTime}
                onChange={(e) => setAtDateTime(e.target.value)}
                style={modalStyles.input}
              />
              <p style={{ ...modalStyles.hint, marginTop: "6px" }}>
                {t("settings.scheduledTasks.localTime", { timeZone: getLocalTimeZone() })}
              </p>
            </>
          )}
        </div>

        {/* Options */}
        <div style={modalStyles.field}>
          <label style={modalStyles.label}>{t("settings.scheduledTasks.accessProfileLabel")}</label>
          <select
            value={accessProfileSelection}
            onChange={(e) =>
              setAccessProfileSelection(e.target.value as AccessProfileId | "legacy")
            }
            style={modalStyles.select}
          >
            {job && !job.accessProfileId && (
              <option value="legacy">{t("settings.scheduledTasks.legacyAccess")}</option>
            )}
            {BUILTIN_ACCESS_PROFILES.map((profile) => (
              <option key={profile.id} value={profile.id}>
                {resolveAccessProfileLabel(profile.id, profile.label)}
              </option>
            ))}
            {accessProfiles.map((profile) => (
              <option key={profile.id} value={profile.id}>
                {resolveAccessProfileLabel(profile.id, profile.label)}
              </option>
            ))}
          </select>
          <p style={{ ...modalStyles.hint, marginTop: "6px" }}>
            {t("settings.scheduledTasks.accessProfileHint")}
          </p>
          <label style={modalStyles.checkbox}>
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
            />
            {t("settings.scheduledTasks.enableAfterSaving")}
          </label>
          <label style={{ ...modalStyles.checkbox, marginTop: "8px" }}>
            <input
              type="checkbox"
              checked={allowUserInput}
              onChange={(e) => setAllowUserInput(e.target.checked)}
            />
            {t("settings.scheduledTasks.allowInteractivePauses")}
          </label>
          <label className="scheduled-task-notify">
            <span>{t("settings.scheduledTasks.notifyMe")}</span>
            <select
              className="settings-select"
              value={notify}
              onChange={(e) => setNotify(e.target.value as "all" | "attention" | "none")}
            >
              <option value="all">{t("settings.scheduledTasks.notifyAll")}</option>
              <option value="attention">{t("settings.scheduledTasks.notifyAttention")}</option>
              <option value="none">{t("settings.scheduledTasks.notifyNever")}</option>
            </select>
          </label>
          {scheduleType === "at" && (
            <label style={{ ...modalStyles.checkbox, marginTop: "8px" }}>
              <input
                type="checkbox"
                checked={deleteAfterRun}
                onChange={(e) => setDeleteAfterRun(e.target.checked)}
              />
              {t("settings.scheduledTasks.deleteAfterExecution")}
            </label>
          )}
        </div>

        {/* Delivery Configuration */}
        <div
          style={{
            marginBottom: "20px",
            border: "1px solid var(--color-border-subtle)",
            borderRadius: "var(--radius-sm)",
            overflow: "hidden",
          }}
        >
          <button
            type="button"
            aria-expanded={deliveryExpanded}
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              width: "100%",
              padding: "12px 14px",
              backgroundColor: "var(--color-bg-glass)",
              border: 0,
              fontFamily: "inherit",
              color: "inherit",
              cursor: "pointer",
              gap: "10px",
            }}
            onClick={() => setDeliveryExpanded((expanded) => !expanded)}
          >
            <span style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              {Icons.send}
              <span
                style={{
                  fontSize: "14px",
                  fontWeight: 500,
                  color: "var(--color-text-primary)",
                }}
              >
                {t("settings.scheduledTasks.deliveryTitle")}
              </span>
              {deliveryEnabled && (
                <span
                  style={{
                    fontSize: "11px",
                    padding: "2px 6px",
                    borderRadius: "4px",
                    backgroundColor: "var(--color-success-subtle)",
                    color: "var(--color-success)",
                    fontWeight: 500,
                  }}
                >
                  {t("settings.scheduledTasks.enabledBadge")}
                </span>
              )}
            </span>
            <span
              style={{
                color: "var(--color-text-muted)",
                transform: deliveryExpanded ? "rotate(180deg)" : "rotate(0)",
                transition: "transform 200ms var(--ease-out)",
              }}
            >
              {Icons.chevronDown}
            </span>
          </button>

          {deliveryExpanded && (
            <div style={{ padding: "14px", borderTop: "1px solid var(--color-border-subtle)" }}>
              <label style={modalStyles.checkbox}>
                <input
                  type="checkbox"
                  checked={deliveryEnabled}
                  onChange={(e) => setDeliveryEnabled(e.target.checked)}
                />
                {t("settings.scheduledTasks.sendToChannel")}
              </label>

              {deliveryEnabled && (
                <div
                  style={{
                    marginTop: "14px",
                    display: "flex",
                    flexDirection: "column",
                    gap: "14px",
                  }}
                >
                  {/* Channel dropdown */}
                  <div>
                    <label style={modalStyles.label}>
                      {t("settings.scheduledTasks.channelLabel")}
                    </label>
                    {connectedChannels.length > 0 ? (
                      <select
                        value={deliveryChannelDbId}
                        onChange={(e) => {
                          const selectedId = e.target.value;
                          setDeliveryChannelDbId(selectedId);
                          const ch = connectedChannels.find((c) => c.id === selectedId);
                          setDeliveryChannelType(ch?.type || "");
                        }}
                        style={modalStyles.select}
                      >
                        <option value="">{t("settings.scheduledTasks.selectChannel")}</option>
                        {connectedChannels.map((ch) => (
                          <option key={ch.id} value={ch.id}>
                            {ch.name} ({ch.type})
                          </option>
                        ))}
                      </select>
                    ) : (
                      <div
                        style={{
                          padding: "10px 12px",
                          backgroundColor: "var(--color-bg-input)",
                          border: "1px solid var(--color-border)",
                          borderRadius: "var(--radius-sm)",
                          fontSize: "13px",
                          color: "var(--color-text-muted)",
                        }}
                      >
                        {t("settings.scheduledTasks.noChannelsConfigured")}
                      </div>
                    )}
                  </div>

                  {/* Chat ID */}
                  <div>
                    <label style={modalStyles.label}>
                      {t("settings.scheduledTasks.chatIdLabel")}
                    </label>
                    <input
                      type="text"
                      value={deliveryChatId}
                      onChange={(e) => setDeliveryChatId(e.target.value)}
                      placeholder={t("settings.scheduledTasks.chatIdPlaceholder")}
                      list="delivery-chat-ids"
                      style={modalStyles.input}
                    />
                    {knownChatIds.length > 0 && (
                      <datalist id="delivery-chat-ids">
                        {knownChatIds.map((c) => (
                          <option key={c.chatId} value={c.chatId}>
                            {c.chatId}
                            {t("settings.scheduledTasks.lastMessageSuffix", {
                              date: new Date(c.lastTimestamp).toLocaleDateString(),
                            })}
                          </option>
                        ))}
                      </datalist>
                    )}
                    <div
                      style={{
                        marginTop: "4px",
                        fontSize: "12px",
                        color: "var(--color-text-muted)",
                      }}
                    >
                      {knownChatIds.length > 0
                        ? t("settings.scheduledTasks.knownChatsHint")
                        : t("settings.scheduledTasks.targetChatHint")}
                    </div>
                  </div>

                  {/* Delivery options */}
                  <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                    <label style={modalStyles.checkbox}>
                      <input
                        type="checkbox"
                        checked={deliverOnSuccess}
                        onChange={(e) => setDeliverOnSuccess(e.target.checked)}
                      />
                      {t("settings.scheduledTasks.deliverOnSuccess")}
                    </label>
                    <label style={modalStyles.checkbox}>
                      <input
                        type="checkbox"
                        checked={deliverOnError}
                        onChange={(e) => setDeliverOnError(e.target.checked)}
                      />
                      {t("settings.scheduledTasks.deliverOnError")}
                    </label>
                    <label style={modalStyles.checkbox}>
                      <input
                        type="checkbox"
                        checked={summaryOnly}
                        onChange={(e) => setSummaryOnly(e.target.checked)}
                      />
                      {t("settings.scheduledTasks.summaryOnly")}
                    </label>
                    <label style={modalStyles.checkbox}>
                      <input
                        type="checkbox"
                        checked={deliverOnlyIfResult}
                        onChange={(e) => setDeliverOnlyIfResult(e.target.checked)}
                      />
                      {t("settings.scheduledTasks.onlyIfResult")}
                    </label>
                  </div>

                  {/* Test Delivery */}
                  {deliveryChannelDbId && deliveryChatId.trim() && (
                    <div
                      style={{
                        paddingTop: "10px",
                        borderTop: "1px solid var(--color-border-subtle)",
                      }}
                    >
                      <button
                        style={{
                          padding: "8px 14px",
                          fontSize: "13px",
                          fontWeight: 500,
                          color: testingDelivery
                            ? "var(--color-text-muted)"
                            : "var(--color-text-primary)",
                          backgroundColor: "var(--color-bg-input)",
                          border: "1px solid var(--color-border)",
                          borderRadius: "var(--radius-sm)",
                          cursor: testingDelivery ? "not-allowed" : "pointer",
                          display: "inline-flex",
                          alignItems: "center",
                          gap: "6px",
                        }}
                        disabled={testingDelivery}
                        onClick={async () => {
                          setTestingDelivery(true);
                          setTestDeliveryResult(null);
                          try {
                            await window.electronAPI.sendGatewayTestMessage({
                              channelType: deliveryChannelType,
                              channelDbId: deliveryChannelDbId,
                              chatId: deliveryChatId.trim(),
                            });
                            setTestDeliveryResult({
                              ok: true,
                              message: translate(
                                getLanguage(),
                                "settings.scheduledTasks.testMessageSent",
                              ),
                            });
                          } catch (err: Any) {
                            setTestDeliveryResult({
                              ok: false,
                              message:
                                err.message ||
                                translate(getLanguage(), "settings.scheduledTasks.sendTestFailed"),
                            });
                          } finally {
                            setTestingDelivery(false);
                          }
                        }}
                      >
                        {Icons.send}
                        {testingDelivery
                          ? t("settings.scheduledTasks.sending")
                          : t("settings.scheduledTasks.sendTestMessage")}
                      </button>
                      {testDeliveryResult && (
                        <div
                          role={testDeliveryResult.ok ? "status" : "alert"}
                          style={{
                            marginTop: "8px",
                            fontSize: "12px",
                            color: testDeliveryResult.ok
                              ? "var(--color-success)"
                              : "var(--color-error)",
                          }}
                        >
                          {testDeliveryResult.message}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Actions */}
        <div style={modalStyles.actions}>
          <button style={modalStyles.cancelBtn} onClick={onClose} disabled={saving}>
            {t("settings.scheduledTasks.cancel")}
          </button>
          <button style={modalStyles.saveBtn} onClick={handleSave} disabled={saving}>
            {saving
              ? common.saving
              : isEditing
                ? t("settings.scheduledTasks.saveChanges")
                : t("settings.scheduledTasks.createTask")}
          </button>
        </div>
      </div>
    </div>
  );
}
