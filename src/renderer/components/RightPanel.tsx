import { hasHostMethod } from "../host/browser-capabilities";
import {
  Fragment,
  memo,
  useState,
  useEffect,
  useMemo,
  useRef,
  useCallback,
  useDeferredValue,
  type ComponentType,
} from "react";
import {
  Task,
  Workspace,
  TaskEvent,
  PlanStep,
  SessionChecklistItem,
  SessionChecklistState,
} from "../../shared/types";
import { DocumentAwareFileModal } from "./DocumentAwareFileModal";
import { InFlightSection } from "./InFlightSection";
import { EMPTY_IN_FLIGHT, type InFlightModel } from "../utils/in-flight";
import { useAgentContext } from "../hooks/useAgentContext";
import { useThrottledValue } from "../hooks/useThrottledValue";
import {
  deriveTaskOutputSummaryFromEvents,
  getUndoneFilePaths,
  hasTaskOutputs,
  resolvePreferredTaskOutputSummary,
} from "../utils/task-outputs";
import { normalizeEventsForTimelineUi } from "../utils/timeline-projection";
import { getEffectiveTaskEventType } from "../utils/task-event-compat";
import { deriveRevisionAwarePlanSteps } from "../utils/task-status-projection";
import {
  deriveToolUsage,
  type FileInfo,
  type SharedTaskEventUiState,
  type ToolUsage,
} from "../utils/task-event-derived";
import { openPreviewableFileInSidebar } from "../utils/open-file-in-panel";
import { useFileActionMenu } from "./FileActionMenu";
import {
  getProgressSectionMaterialSignature,
  getPlanStepsSignature,
  getVisibleProgressSteps,
} from "../utils/right-panel-progress";
import {
  Cloud,
  Database,
  MessageCircle,
  Wrench,
  ClipboardList,
  KeyRound,
  Mail,
  Hash,
  Gamepad2,
  FileEdit,
  GitBranch,
  FolderOpen,
  CreditCard,
  Phone,
  BarChart3,
  BookOpen,
  Calendar,
  Palette,
  Shield,
  Zap,
  Search,
  Plug,
  PenLine,
  Flame,
  Bell,
  Archive,
  Braces,
  File as FileIcon,
  FileCode2,
  type LucideProps,
  FileImage,
  FileSpreadsheet,
  FileText,
  Film,
  Music,
  Presentation,
  ChevronDown,
  MoreHorizontal,
} from "lucide-react";
import { getEmojiIcon } from "../utils/emoji-icon-map";
import { measureRendererPerf, recordRendererRender } from "../utils/renderer-perf";
import {
  isLlmUsageEvent,
  readLlmUsageTotals,
  type TaskUsageTotals,
  type TaskUsageTotalsByTaskId,
} from "../utils/task-usage-totals";
import { SessionProgressCard } from "./SessionProgressCard";
import { SessionDashboardCard } from "./SessionDashboardCard";
import { SessionMembersCard } from "./SessionMembersCard";
import { ComputerUseLiveCard } from "./ComputerUseLiveCard";
import {
  getRecoveredSynthesisTaskIds,
  isSynthesisChildTask,
} from "../../shared/synthesis-agent-detection";
import { AgentGlyph, type AgentGlyphState } from "./AgentGlyph";
import { assignAgentGlyphs, getAgentGlyphForSeed } from "../utils/agent-glyphs";
import { resolveAgentDisplayName } from "../utils/agent-lifecycle-rows";
import { scrollBehavior } from "../utils/motion";
import { buildWorkspaceScope, type WorkspaceScope } from "../../shared/workspace-scope";
import { withConnectorOff } from "../../shared/connectors-off";
import "./right-panel.css";

/**
 * Map connector name patterns to Lucide icon components.
 * Matched against the lowercase connector name/ID.
 */
const CONNECTOR_LUCIDE_MAP: Record<string, ComponentType<LucideProps>> = {
  salesforce: Cloud,
  jira: ClipboardList,
  hubspot: MessageCircle,
  zendesk: MessageCircle,
  servicenow: Wrench,
  linear: PenLine,
  asana: ClipboardList,
  okta: KeyRound,
  resend: Mail,
  slack: Hash,
  discord: Gamepad2,
  notion: FileEdit,
  github: GitBranch,
  gitlab: GitBranch,
  "google-drive": FolderOpen,
  "google drive": FolderOpen,
  gmail: Mail,
  bigquery: Database,
  intercom: MessageCircle,
  docusign: PenLine,
  stripe: CreditCard,
  twilio: Phone,
  sendgrid: Mail,
  datadog: BarChart3,
  pagerduty: Bell,
  confluence: BookOpen,
  trello: ClipboardList,
  monday: Calendar,
  airtable: Database,
  figma: Palette,
  sentry: Shield,
  supabase: Zap,
  firebase: Flame,
  postgres: Database,
  mongodb: Database,
  redis: Database,
  elasticsearch: Search,
};

/** Resolve a Lucide icon component for a connector by name, falling back to emoji map then Plug. */
function resolveConnectorLucideIcon(name: string, emoji: string): ComponentType<LucideProps> {
  const lower = name.toLowerCase();
  for (const [key, Icon] of Object.entries(CONNECTOR_LUCIDE_MAP)) {
    if (lower.includes(key)) return Icon;
  }
  return getEmojiIcon(emoji) || Plug;
}

const TOOL_FRIENDLY_LABELS: Record<string, string> = {
  glob: "Search for files",
  grep: "Search code",
  read: "Read file",
  edit: "Edit file",
  write: "Write file",
  bash: "Run command",
  agent: "Delegate to sub-agent",
  web_fetch: "Fetch web page",
  web_search: "Search the web",
  todo_write: "Update task list",
  skill: "Run skill",
  request_user_input: "Collect details from you",
};

const CODE_FILE_EXTENSIONS = new Set([
  "c",
  "cc",
  "cpp",
  "cs",
  "css",
  "go",
  "h",
  "hpp",
  "html",
  "java",
  "js",
  "jsx",
  "kt",
  "mjs",
  "php",
  "py",
  "rb",
  "rs",
  "sh",
  "sql",
  "swift",
  "toml",
  "ts",
  "tsx",
  "vue",
  "xml",
  "yaml",
  "yml",
]);
const TEXT_FILE_EXTENSIONS = new Set([
  "csv",
  "doc",
  "docx",
  "log",
  "md",
  "mdx",
  "pdf",
  "rtf",
  "txt",
]);
const SPREADSHEET_FILE_EXTENSIONS = new Set(["numbers", "ods", "tsv", "xls", "xlsm", "xlsx"]);
const IMAGE_FILE_EXTENSIONS = new Set([
  "avif",
  "bmp",
  "gif",
  "heic",
  "ico",
  "jpg",
  "jpeg",
  "png",
  "svg",
  "webp",
]);
const PRESENTATION_FILE_EXTENSIONS = new Set(["key", "odp", "potx", "ppsx", "ppt", "pptm", "pptx"]);
const VIDEO_FILE_EXTENSIONS = new Set(["avi", "m4v", "mov", "mp4", "mpeg", "mpg", "webm"]);
const AUDIO_FILE_EXTENSIONS = new Set(["aac", "flac", "m4a", "mp3", "ogg", "wav"]);
const ARCHIVE_FILE_EXTENSIONS = new Set(["7z", "bz2", "dmg", "gz", "rar", "tar", "tgz", "zip"]);

function getFileExtension(path: string): string {
  const fileName = path.split(/[\\/]/).pop() || path;
  const dotIndex = fileName.lastIndexOf(".");
  if (dotIndex <= 0 || dotIndex === fileName.length - 1) return "";
  return fileName.slice(dotIndex + 1).toLowerCase();
}

function getFileTypeIcon(path: string): { Icon: ComponentType<LucideProps>; label: string } {
  if (path.endsWith("/") || path.endsWith("\\")) return { Icon: FolderOpen, label: "Folder" };
  const extension = getFileExtension(path);
  if (extension === "json" || extension === "jsonl") return { Icon: Braces, label: "JSON file" };
  if (SPREADSHEET_FILE_EXTENSIONS.has(extension))
    return { Icon: FileSpreadsheet, label: "Spreadsheet file" };
  if (IMAGE_FILE_EXTENSIONS.has(extension)) return { Icon: FileImage, label: "Image file" };
  if (PRESENTATION_FILE_EXTENSIONS.has(extension))
    return { Icon: Presentation, label: "Presentation file" };
  if (VIDEO_FILE_EXTENSIONS.has(extension)) return { Icon: Film, label: "Video file" };
  if (AUDIO_FILE_EXTENSIONS.has(extension)) return { Icon: Music, label: "Audio file" };
  if (ARCHIVE_FILE_EXTENSIONS.has(extension)) return { Icon: Archive, label: "Archive file" };
  if (CODE_FILE_EXTENSIONS.has(extension)) return { Icon: FileCode2, label: "Code file" };
  if (TEXT_FILE_EXTENSIONS.has(extension)) return { Icon: FileText, label: "Text file" };
  return { Icon: FileIcon, label: "File" };
}

/**
 * Strips technical tool-call language from LLM-generated plan step descriptions.
 * Converts e.g. "Use the `Skill` tool with skill ID `novelist`..." into
 * "Run the Novelist skill" so the Progress panel stays readable.
 */
function humanizeStepDescription(description: string): string {
  if (!description) return description;

  // "Use the `Skill` tool with skill ID `<id>`..." → "Run the <Id> skill"
  const useSkillMatch = description.match(
    /use\s+the\s+`?Skill`?\s+tool\s+with\s+skill\s+(?:ID\s+)?`?([a-z0-9_-]+)`?/i,
  );
  if (useSkillMatch) {
    const skillId = useSkillMatch[1];
    const skillName = skillId.replace(/[-_]/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
    // Append any meaningful context after the skill ID match
    const rest = description
      .slice(description.indexOf(useSkillMatch[0]) + useSkillMatch[0].length)
      .trim();
    const suffix = rest
      .replace(/^[^a-zA-Z]*/, "")
      .split(/[.]/)[0]
      .trim();
    const humanized =
      suffix.length > 4 ? `Run the ${skillName} skill — ${suffix}` : `Run the ${skillName} skill`;
    return stripInlineMarkdownFormatting(humanized);
  }

  // "Use request_user_input to collect..." → "Collect details from you"
  if (/use\s+request_user_input\b/i.test(description)) {
    const rest = description.replace(/use\s+request_user_input\s+(to\s+)?/i, "").trim();
    const clean = rest.replace(/`[^`]+`/g, "").trim();
    const humanized = clean.length > 4 ? capitalize(clean) : "Collect details from you";
    return stripInlineMarkdownFormatting(humanized);
  }

  // Detect raw tool-call text leaking into descriptions: "to=glob 】【..." or "assistant to=read ..."
  const rawToolCallMatch = description.match(/^\s*(?:assistant\s+)?to=([a-z_][\w-]*)\b/i);
  if (rawToolCallMatch) {
    const toolName = rawToolCallMatch[1].toLowerCase();
    const humanized = TOOL_FRIENDLY_LABELS[toolName] ?? capitalize(toolName.replace(/_/g, " "));
    return stripInlineMarkdownFormatting(humanized);
  }

  return stripInlineMarkdownFormatting(description);
}

function capitalize(str: string): string {
  return str.charAt(0).toUpperCase() + str.slice(1);
}

function stripInlineMarkdownFormatting(text: string): string {
  return text
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, "$1$2")
    .replace(/(^|[^_])_([^_\n]+)_(?!_)/g, "$1$2")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

type CollaborativeAgentStatusKind = "completed" | "warning" | "failed" | "running" | "pending";

type CollaborativeAgentUsage = {
  inputTokens: number;
  outputTokens: number;
  cost: number;
  /** False when a model had no known price, so `cost` is a lower bound. */
  costKnown: boolean;
};

type CollaborativeAgentRow = {
  task: Task;
  statusKind: CollaborativeAgentStatusKind;
  statusLabel: string;
  /** A failed synthesis attempt replaced by a successful retry: history, not a failure. */
  recovered: boolean;
  eventCount: number;
  toolCallCount: number;
  llmCallCount: number;
  usage: CollaborativeAgentUsage;
  durationMs: number;
};

type CollaborativeAgentTotals = {
  total: number;
  completed: number;
  warning: number;
  failed: number;
  running: number;
  pending: number;
  eventCount: number;
  toolCallCount: number;
  llmCallCount: number;
  inputTokens: number;
  outputTokens: number;
  cost: number;
  costKnown: boolean;
  /** False until any sub-agent has reported usage, so the cost reads as unknown, not $0. */
  hasUsage: boolean;
  wallDurationMs: number;
  rows: CollaborativeAgentRow[];
};

function formatCompactNumber(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(value >= 10_000_000 ? 0 : 1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(value >= 10_000 ? 0 : 1)}K`;
  return String(Math.round(value));
}

function formatRightPanelDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "0s";
  const totalSeconds = Math.max(1, Math.round(ms / 1000));
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes < 60) return seconds > 0 ? `${minutes}m ${seconds}s` : `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  return remainingMinutes > 0 ? `${hours}h ${remainingMinutes}m` : `${hours}h`;
}

function formatCost(value: number, costKnown = true): string {
  if (!costKnown) return value > 0 ? `${formatCost(value)}+` : "Unknown";
  if (!Number.isFinite(value) || value <= 0) return "$0";
  if (value < 0.01) return `$${value.toFixed(4)}`;
  if (value < 1) return `$${value.toFixed(3)}`;
  return `$${value.toFixed(2)}`;
}

function getCollaborativeAgentStatusKind(task: Task): CollaborativeAgentStatusKind {
  if (task.terminalStatus === "failed" || task.status === "failed" || task.status === "cancelled") {
    return "failed";
  }
  if (
    task.terminalStatus === "partial_success" ||
    task.terminalStatus === "needs_user_action" ||
    task.terminalStatus === "awaiting_approval" ||
    task.terminalStatus === "awaiting_verification" ||
    task.terminalStatus === "resume_available"
  ) {
    return "warning";
  }
  if (task.status === "completed") return "completed";
  if (task.status === "executing" || task.status === "planning" || task.status === "interrupted") {
    return "running";
  }
  return "pending";
}

function getCollaborativeAgentStatusLabel(kind: CollaborativeAgentStatusKind, task: Task): string {
  if (kind === "completed") return "Done";
  if (kind === "failed") return task.status === "cancelled" ? "Cancelled" : "Failed";
  if (kind === "warning") return "Needs review";
  if (kind === "running") return "Running";
  return "Pending";
}

function getLatestUsageTotals(events: TaskEvent[]): CollaborativeAgentUsage {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    if (isLlmUsageEvent(events[index])) return readLlmUsageTotals(events[index]);
  }
  return { inputTokens: 0, outputTokens: 0, cost: 0, costKnown: true };
}

/**
 * A sub-agent's usage from its retained events combined with the cumulative usage kept
 * outside the event cap. Totals are cumulative, so the higher value is the current one.
 */
function getCollaborativeAgentUsage(
  taskEvents: TaskEvent[],
  accumulated: TaskUsageTotals | undefined,
): { usage: CollaborativeAgentUsage; llmCallCount: number; hasUsage: boolean } {
  const retainedUsageEvents = taskEvents.filter(isLlmUsageEvent).length;
  const retained = getLatestUsageTotals(taskEvents);
  if (!accumulated) {
    return {
      usage: retained,
      llmCallCount: retainedUsageEvents,
      hasUsage: retainedUsageEvents > 0,
    };
  }
  return {
    usage: {
      inputTokens: Math.max(retained.inputTokens, accumulated.inputTokens),
      outputTokens: Math.max(retained.outputTokens, accumulated.outputTokens),
      cost: Math.max(retained.cost, accumulated.cost),
      costKnown: retained.costKnown && accumulated.costKnown,
    },
    llmCallCount: Math.max(retainedUsageEvents, accumulated.llmCallCount),
    hasUsage: true,
  };
}

type TaskCostSummary = {
  hasUsage: boolean;
  inputTokens: number;
  outputTokens: number;
  cost: number;
  costKnown: boolean;
  costLimit: number | null;
  costLimitSource: "task" | "global" | "none";
  modelId: string | null;
};

function getTaskCostSummary(events: TaskEvent[]): TaskCostSummary {
  const latest = [...events]
    .reverse()
    .find((event) => getEffectiveTaskEventType(event) === "llm_usage");
  const payload =
    latest?.payload && typeof latest.payload === "object" && !Array.isArray(latest.payload)
      ? (latest.payload as Record<string, unknown>)
      : {};
  const usage = getLatestUsageTotals(events);
  const totals =
    payload.totals && typeof payload.totals === "object" && !Array.isArray(payload.totals)
      ? (payload.totals as Record<string, unknown>)
      : {};
  const source = totals.costLimitSource;
  return {
    ...usage,
    hasUsage: Boolean(latest),
    costLimit:
      typeof totals.costLimit === "number" && Number.isFinite(totals.costLimit)
        ? totals.costLimit
        : null,
    costLimitSource: source === "task" || source === "global" ? source : "none",
    modelId: typeof payload.modelId === "string" ? payload.modelId : null,
  };
}

type TaskCostEstimate = { sampleSize: number; medianCost: number; p90Cost: number };

const CostSection = memo(function CostSection({
  visible,
  expanded,
  summary,
  estimate,
  finished,
  toggleSection,
}: {
  visible: boolean;
  expanded: boolean;
  summary: TaskCostSummary;
  estimate: TaskCostEstimate | null;
  finished: boolean;
  toggleSection: () => void;
}) {
  if (!visible) return null;
  const spent = formatCost(summary.cost, summary.costKnown);
  const capText =
    summary.costLimit !== null
      ? `${formatCost(summary.costLimit)} ${summary.costLimitSource === "task" ? "task budget" : "cap"}`
      : null;
  const ratio =
    summary.costLimit && summary.costLimit > 0 ? Math.min(1, summary.cost / summary.costLimit) : 0;
  return (
    <div className="right-panel-section cli-section">
      <button
        type="button"
        className="cli-section-header"
        onClick={toggleSection}
        aria-expanded={expanded}
      >
        <span className="cli-section-prompt">&gt;</span>
        <span className="cli-section-title">
          <span className="terminal-only">COST</span>
          <span className="modern-only">{finished ? "Cost receipt" : "Cost"}</span>
        </span>
        <span className="cli-active-context-badge">
          {summary.hasUsage ? spent : estimate ? `~${formatCost(estimate.medianCost)}` : "—"}
        </span>
        <span className="cli-section-toggle">
          <span className="terminal-only">{expanded ? "[-]" : "[+]"}</span>
          <span className="modern-only cli-section-chevron">
            <ChevronDown size={14} strokeWidth={2} aria-hidden="true" />
          </span>
        </span>
      </button>
      {expanded && (
        <div className="cli-section-content">
          {summary.hasUsage ? (
            <div className="collab-agents-stat-grid" aria-label="Task cost">
              <div>
                <span>{finished ? "Total" : "Spent so far"}</span>
                <strong
                  title={
                    summary.costKnown
                      ? "Estimated from the model price list."
                      : "Some models used here have no known price, so the real cost is higher."
                  }
                >
                  {spent}
                </strong>
              </div>
              <div>
                <span>Limit</span>
                <strong
                  title={
                    summary.costLimitSource === "none"
                      ? "No cost cap applies (turned off, or a subscription route)."
                      : undefined
                  }
                >
                  {capText ?? "None"}
                </strong>
              </div>
              <div>
                <span>Input</span>
                <strong>{formatCompactNumber(summary.inputTokens)}</strong>
              </div>
              <div>
                <span>Output</span>
                <strong>{formatCompactNumber(summary.outputTokens)}</strong>
              </div>
            </div>
          ) : null}
          {summary.costLimit !== null && summary.hasUsage ? (
            <div
              role="meter"
              aria-label="Share of cost cap used"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(ratio * 100)}
              style={{
                height: 4,
                borderRadius: 2,
                background: "var(--color-border-subtle)",
                marginTop: 8,
                overflow: "hidden",
              }}
            >
              <div
                style={{
                  width: `${ratio * 100}%`,
                  height: "100%",
                  background:
                    ratio >= 0.8 ? "var(--color-warning, #d97706)" : "var(--color-accent)",
                }}
              />
            </div>
          ) : null}
          {estimate && !finished ? (
            <p style={{ marginTop: 8, fontSize: 12, color: "var(--color-text-muted)" }}>
              Typical task on this model: ~{formatCost(estimate.medianCost)} (90% under{" "}
              {formatCost(estimate.p90Cost)}), based on your last {estimate.sampleSize} tasks.
            </p>
          ) : null}
          {!summary.hasUsage && !estimate ? (
            <p style={{ marginTop: 8, fontSize: 12, color: "var(--color-text-muted)" }}>
              No usage yet.
            </p>
          ) : null}
        </div>
      )}
    </div>
  );
});

const EMPTY_CHILD_USAGE: TaskUsageTotalsByTaskId = {};

function getCollaborativeAgentTotals(
  childTasks: Task[],
  childEvents: TaskEvent[],
  childUsageByTaskId: TaskUsageTotalsByTaskId = {},
): CollaborativeAgentTotals | null {
  if (childTasks.length === 0) return null;
  const eventsByTaskId = new Map<string, TaskEvent[]>();
  for (const event of childEvents) {
    const list = eventsByTaskId.get(event.taskId) || [];
    list.push(event);
    eventsByTaskId.set(event.taskId, list);
  }

  let hasUsage = false;
  const recoveredTaskIds = getRecoveredSynthesisTaskIds(childTasks);
  const rows = childTasks
    .slice()
    .sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0))
    .map((task): CollaborativeAgentRow => {
      const taskEvents = eventsByTaskId.get(task.id) || [];
      const recovered = recoveredTaskIds.has(task.id);
      const statusKind = recovered ? "warning" : getCollaborativeAgentStatusKind(task);
      const agentUsage = getCollaborativeAgentUsage(taskEvents, childUsageByTaskId[task.id]);
      hasUsage = hasUsage || agentUsage.hasUsage;
      const endMs = task.completedAt ?? task.updatedAt ?? task.createdAt;
      return {
        task,
        statusKind,
        statusLabel: recovered ? "Retried" : getCollaborativeAgentStatusLabel(statusKind, task),
        recovered,
        eventCount: taskEvents.length,
        toolCallCount: taskEvents.filter(
          (event) => getEffectiveTaskEventType(event) === "tool_call",
        ).length,
        llmCallCount: agentUsage.llmCallCount,
        usage: agentUsage.usage,
        durationMs: Math.max(0, endMs - task.createdAt),
      };
    });

  const firstStartedAt = Math.min(...rows.map((row) => row.task.createdAt));
  const lastEndedAt = Math.max(
    ...rows.map((row) => row.task.completedAt ?? row.task.updatedAt ?? row.task.createdAt),
  );
  const counts = rows.reduce(
    (acc, row) => {
      if (!row.recovered) acc[row.statusKind] += 1;
      acc.eventCount += row.eventCount;
      acc.toolCallCount += row.toolCallCount;
      acc.llmCallCount += row.llmCallCount;
      acc.inputTokens += row.usage.inputTokens;
      acc.outputTokens += row.usage.outputTokens;
      acc.cost += row.usage.cost;
      acc.costKnown = acc.costKnown && row.usage.costKnown;
      return acc;
    },
    {
      completed: 0,
      warning: 0,
      failed: 0,
      running: 0,
      pending: 0,
      eventCount: 0,
      toolCallCount: 0,
      llmCallCount: 0,
      inputTokens: 0,
      outputTokens: 0,
      cost: 0,
      costKnown: true,
    },
  );

  return {
    total: rows.length,
    ...counts,
    hasUsage,
    wallDurationMs: Math.max(0, lastEndedAt - firstStartedAt),
    rows,
  };
}

function areTaskEventListsEqual(a: TaskEvent[], b: TaskEvent[]): boolean {
  if (a.length !== b.length) return false;
  if (a.length === 0) return true;
  const lastA = a[a.length - 1];
  const lastB = b[b.length - 1];
  return lastA.id === lastB.id && lastA.timestamp === lastB.timestamp;
}

function areChildTaskStatsEqual(a: Task[], b: Task[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i].id !== b[i].id || a[i].status !== b[i].status || a[i].updatedAt !== b[i].updatedAt) {
      return false;
    }
  }
  return true;
}

function getTaskEventActivityText(event: TaskEvent | null): string | null {
  if (!event) return null;
  const effectiveType = getEffectiveTaskEventType(event);
  const payload =
    event.payload && typeof event.payload === "object" && !Array.isArray(event.payload)
      ? (event.payload as Record<string, unknown>)
      : {};

  if (
    (effectiveType === "skill_applied" || effectiveType === "skill_used") &&
    typeof payload.skillName === "string" &&
    payload.skillName.trim().length > 0
  ) {
    return `Using ${payload.skillName.trim()}`;
  }

  if (effectiveType === "tool_call" && typeof payload.tool === "string") {
    if (payload.tool === "skill") {
      const input =
        payload.input && typeof payload.input === "object" && !Array.isArray(payload.input)
          ? (payload.input as Record<string, unknown>)
          : {};
      const rawSkillName =
        typeof input.skill_name === "string"
          ? input.skill_name
          : typeof input.skillName === "string"
            ? input.skillName
            : typeof input.skill_id === "string"
              ? input.skill_id
              : typeof input.skillId === "string"
                ? input.skillId
                : typeof input.skill === "string"
                  ? input.skill
                  : "";
      if (rawSkillName.trim().length > 0) {
        return `Running ${humanizeStepDescription(`Run the ${rawSkillName.trim()} skill`)}`;
      }
    }
    return TOOL_FRIENDLY_LABELS[payload.tool] ?? `Using ${payload.tool}`;
  }

  const step =
    payload.step && typeof payload.step === "object" && !Array.isArray(payload.step)
      ? (payload.step as Record<string, unknown>)
      : null;
  if (
    (effectiveType === "step_started" ||
      effectiveType === "progress_update" ||
      effectiveType === "step_completed") &&
    typeof step?.description === "string" &&
    step.description.trim().length > 0
  ) {
    return humanizeStepDescription(step.description.trim());
  }

  if (
    (effectiveType === "step_started" || effectiveType === "progress_update") &&
    typeof payload.message === "string" &&
    payload.message.trim().length > 0
  ) {
    return stripInlineMarkdownFormatting(payload.message.trim());
  }

  if (
    (effectiveType === "file_created" ||
      effectiveType === "file_modified" ||
      effectiveType === "artifact_created") &&
    typeof payload.path === "string" &&
    payload.path.trim().length > 0
  ) {
    const name = payload.path.split("/").pop() || payload.path;
    return `${effectiveType === "file_modified" ? "Updated" : "Created"} ${name}`;
  }

  return null;
}

// Clickable file path component - opens file viewer on click, file actions on right-click
function ClickableFilePath({
  path,
  workspacePath,
  className = "",
  onOpenViewer,
}: {
  path: string;
  workspacePath?: string;
  className?: string;
  onOpenViewer?: (path: string) => void;
}) {
  const { openFileActionMenu, menu } = useFileActionMenu({
    workspacePath,
    onOpenInPanel: workspacePath ? onOpenViewer : undefined,
  });
  const handleClick = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();

    // If viewer callback is provided and we have a workspace, use the in-app viewer
    if (onOpenViewer && workspacePath) {
      onOpenViewer(path);
      return;
    }

    // Fallback to external app
    try {
      const error = await window.electronAPI.openFile(path, workspacePath);
      if (error) {
        console.error("Failed to open file:", error);
      }
    } catch (err) {
      console.error("Error opening file:", err);
    }
  };

  const fileName = path.split("/").pop() || path;

  return (
    <>
      <span
        className={`clickable-file-path ${className}`}
        onClick={handleClick}
        onContextMenu={(e) => openFileActionMenu(e, path)}
        title={`${path}\n\nClick to open • Right-click for more options`}
      >
        {fileName}
      </span>
      {menu}
    </>
  );
}

interface RightPanelProps {
  task: Task | undefined;
  workspace: Workspace | null;
  events: TaskEvent[];
  sharedTaskEventUi?: SharedTaskEventUiState | null;
  hasActiveChildren?: boolean;
  childTasks?: Task[];
  childEvents?: TaskEvent[];
  /** Cumulative usage per child task, independent of the capped childEvents. */
  childUsageByTaskId?: TaskUsageTotalsByTaskId;
  onSelectTask?: (taskId: string) => void;
  /** Opens a sub agent in the agent sidebar. */
  onOpenAgent?: (taskId: string) => void;
  onOpenSpreadsheetArtifact?: (path: string) => void;
  onOpenDocumentArtifact?: (path: string) => void;
  onOpenPresentationArtifact?: (path: string) => void;
  onOpenWebArtifact?: (path: string) => void;
  onOpenSecurityFindings?: (path: string) => void;
  rendererPerfLoggingEnabled?: boolean;
  /** Opt-in Appearance setting; the Cost section is hidden by default. */
  costReceiptEnabled?: boolean;
  /** Opt-in Appearance setting; sub-agent runtime/token/cost totals are hidden by default. */
  subAgentStatsEnabled?: boolean;
  /** Bumped to expand the Subagents section, open its list and scroll it into view. */
  subAgentsFocusRequest?: number;
  onSubAgentsFocusConsumed?: () => void;
  highlightOutputPath?: string | null;
  onHighlightConsumed?: () => void;
  /** Everything in flight across sessions, shown at the top of the panel. */
  inFlight?: InFlightModel;
  /** Strip pinned to the top of the card (the dock/float grip); pass a memoized node. */
  header?: React.ReactNode;
}

function getRightPanelTaskSignature(task: Task | undefined): string {
  if (!task) return "none";
  return [
    task.id,
    task.status,
    task.terminalStatus ?? "",
    task.updatedAt,
    task.completedAt ?? "",
    task.error ?? "",
  ].join(":");
}

function getChecklistSignature(checklistState: SessionChecklistState | null): string {
  if (!checklistState) return "none";
  return [
    checklistState.updatedAt,
    checklistState.verificationNudgeNeeded ? 1 : 0,
    checklistState.nudgeReason ?? "",
    checklistState.items
      .map((item) => `${item.id}:${item.status}:${item.kind}:${item.updatedAt}:${item.title}`)
      .join("|"),
  ].join(":");
}

function getFilesSignature(files: FileInfo[]): string {
  return files.map((file) => `${file.path}:${file.action}:${file.timestamp}`).join("|");
}

function getConnectorsSignature(
  connectors: { id: string; name: string; icon: string; status: string; tools: string[] }[],
): string {
  return connectors
    .map(
      (connector) =>
        `${connector.id}:${connector.status}:${connector.name}:${connector.tools.join(",")}`,
    )
    .join("|");
}

function getActiveContextSignature(
  activeContext:
    | {
        connectors: { id: string; name: string; icon: string; status: string; tools: string[] }[];
        skills: { id: string; name: string; icon: string }[];
      }
    | null
    | undefined,
): string {
  if (!activeContext) return "none";
  return [
    getConnectorsSignature(activeContext.connectors),
    activeContext.skills.map((skill) => `${skill.id}:${skill.name}:${skill.icon}`).join("|"),
  ].join("::");
}

function getWorkspaceScopeSignature(scope: WorkspaceScope): string {
  return [
    scope.connectors
      .map((c) => `${c.id}:${c.name}:${c.icon}:${c.used ? 1 : 0}:${c.off ? 1 : 0}`)
      .join("|"),
    scope.usedSkills.join("|"),
    String(scope.otherSkillCount),
  ].join("::");
}

function getToolUsageSignature(toolUsage: ToolUsage[]): string {
  return toolUsage.map((tool) => `${tool.name}:${tool.count}:${tool.lastUsed}`).join("|");
}

function getStringListSignature(values: string[]): string {
  return values.join("|");
}

function useStableSnapshotBySignature<T>(value: T, signature: string): T {
  const snapshotRef = useRef<{ signature: string; value: T }>({ signature, value });
  if (snapshotRef.current.signature !== signature) {
    snapshotRef.current = { signature, value };
  }
  return snapshotRef.current.value;
}

const ProgressSectionContent = memo(
  function ProgressSectionContent({
    expanded,
    planSteps,
    taskStatus,
    taskTerminalStatus,
    hasActiveChildren,
    emptyHintText,
    fallbackActivityText,
    rendererPerfLoggingEnabled,
    getStatusIndicator,
  }: {
    expanded: boolean;
    planSteps: PlanStep[];
    taskStatus?: Task["status"];
    taskTerminalStatus?: Task["terminalStatus"];
    hasActiveChildren: boolean;
    emptyHintText: string;
    fallbackActivityText: string | null;
    rendererPerfLoggingEnabled: boolean;
    getStatusIndicator: (status: string) => React.ReactNode;
  }) {
    recordRendererRender("RightPanel.section", "progress", rendererPerfLoggingEnabled);
    if (!expanded) return null;
    const visiblePlanSteps = getVisibleProgressSteps(planSteps);
    return (
      <div className="cli-section-content">
        {planSteps.length > 0 ? (
          <div className="cli-progress-list">
            {visiblePlanSteps.map((step, index) => {
              const displayDescription = step.isOverflow
                ? step.hiddenLabel || step.description
                : humanizeStepDescription(step.description) || `Step ${index + 1}`;
              return (
                <div
                  key={step.id || index}
                  className={`cli-progress-item ${step.status}${step.isOverflow ? " compact-overflow" : ""}`}
                >
                  <span className="cli-progress-num">
                    {step.isOverflow ? "…" : String(index + 1).padStart(2, "0")}
                  </span>
                  <span className={`cli-progress-status ${step.status}`}>
                    {step.isOverflow ? "…" : getStatusIndicator(step.status)}
                  </span>
                  <span className="cli-progress-text" title={displayDescription}>
                    {displayDescription}
                  </span>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="cli-empty-state">
            <div
              className={`cli-status-badge ${taskStatus === "executing" || (taskStatus === "completed" && hasActiveChildren) ? "active" : taskStatus === "paused" ? "paused" : taskStatus === "blocked" ? "blocked" : taskStatus === "completed" ? "completed" : ""}`}
            >
              <span className="terminal-only">
                {taskStatus === "executing" || (taskStatus === "completed" && hasActiveChildren)
                  ? "◉ WORKING..."
                  : taskStatus === "paused"
                    ? "⏸ WAITING"
                    : taskStatus === "blocked"
                      ? "! NEEDS YOUR GO-AHEAD"
                      : taskStatus === "completed"
                        ? taskTerminalStatus === "needs_user_action"
                          ? "⚠ ACTION REQUIRED"
                          : "✓ ALL DONE"
                        : "○ READY"}
              </span>
              <span className="modern-only">
                {taskStatus === "executing" || (taskStatus === "completed" && hasActiveChildren)
                  ? "Working..."
                  : taskStatus === "paused"
                    ? "Waiting for your cue"
                    : taskStatus === "blocked"
                      ? "Needs your go-ahead"
                      : taskStatus === "completed"
                        ? taskTerminalStatus === "needs_user_action"
                          ? "Completed - action required"
                          : "All done"
                        : "Ready"}
              </span>
            </div>
            <p className="cli-hint">
              <span className="terminal-only">{fallbackActivityText || emptyHintText}</span>
              <span className="modern-only">
                {fallbackActivityText ||
                  (hasActiveChildren
                    ? "Sub-task is still working..."
                    : "Standing by when you are ready.")}
              </span>
            </p>
          </div>
        )}
      </div>
    );
  },
  (prev, next) =>
    prev.expanded === next.expanded &&
    getPlanStepsSignature(prev.planSteps) === getPlanStepsSignature(next.planSteps) &&
    prev.taskStatus === next.taskStatus &&
    prev.taskTerminalStatus === next.taskTerminalStatus &&
    prev.hasActiveChildren === next.hasActiveChildren &&
    prev.emptyHintText === next.emptyHintText &&
    prev.fallbackActivityText === next.fallbackActivityText &&
    prev.rendererPerfLoggingEnabled === next.rendererPerfLoggingEnabled,
);

const ProgressSection = memo(
  function ProgressSection({
    expanded,
    planSteps,
    taskStatus,
    taskTerminalStatus,
    hasActiveChildren,
    progressTitleText,
    emptyHintText,
    fallbackActivityText,
    toggleSection,
    rendererPerfLoggingEnabled,
    getStatusIndicator,
  }: {
    expanded: boolean;
    planSteps: PlanStep[];
    taskStatus?: Task["status"];
    taskTerminalStatus?: Task["terminalStatus"];
    hasActiveChildren: boolean;
    progressTitleText: string;
    emptyHintText: string;
    fallbackActivityText: string | null;
    toggleSection: () => void;
    rendererPerfLoggingEnabled: boolean;
    getStatusIndicator: (status: string) => React.ReactNode;
  }) {
    return (
      <div className="right-panel-section cli-section">
        <button
          type="button"
          className="cli-section-header"
          onClick={toggleSection}
          aria-expanded={expanded}
        >
          <span className="cli-section-prompt">&gt;</span>
          <span className="cli-section-title">
            <span className="terminal-only">{progressTitleText}</span>
            <span className="modern-only">Progress</span>
          </span>
          <span className="cli-section-toggle">
            <span className="terminal-only">{expanded ? "[-]" : "[+]"}</span>
            <span className="modern-only cli-section-chevron">
              <ChevronDown size={14} strokeWidth={2} aria-hidden="true" />
            </span>
          </span>
        </button>
        <ProgressSectionContent
          expanded={expanded}
          planSteps={planSteps}
          taskStatus={taskStatus}
          taskTerminalStatus={taskTerminalStatus}
          hasActiveChildren={hasActiveChildren}
          emptyHintText={emptyHintText}
          fallbackActivityText={fallbackActivityText}
          rendererPerfLoggingEnabled={rendererPerfLoggingEnabled}
          getStatusIndicator={getStatusIndicator}
        />
      </div>
    );
  },
  (prev, next) =>
    getProgressSectionMaterialSignature({
      expanded: prev.expanded,
      planSteps: prev.planSteps,
      taskStatus: prev.taskStatus,
      taskTerminalStatus: prev.taskTerminalStatus,
      hasActiveChildren: prev.hasActiveChildren,
      emptyHintText: prev.emptyHintText,
    }) ===
      getProgressSectionMaterialSignature({
        expanded: next.expanded,
        planSteps: next.planSteps,
        taskStatus: next.taskStatus,
        taskTerminalStatus: next.taskTerminalStatus,
        hasActiveChildren: next.hasActiveChildren,
        emptyHintText: next.emptyHintText,
      }) &&
    prev.progressTitleText === next.progressTitleText &&
    prev.rendererPerfLoggingEnabled === next.rendererPerfLoggingEnabled,
);

const ChecklistSection = memo(
  function ChecklistSection({
    visible,
    expanded,
    checklistState,
    toggleSection,
    rendererPerfLoggingEnabled,
    getStatusIndicator,
    getChecklistStatusLabel,
  }: {
    visible: boolean;
    expanded: boolean;
    checklistState: SessionChecklistState | null;
    toggleSection: () => void;
    rendererPerfLoggingEnabled: boolean;
    getStatusIndicator: (status: string) => React.ReactNode;
    getChecklistStatusLabel: (status: string) => string;
  }) {
    if (!visible || !checklistState) return null;
    recordRendererRender("RightPanel.section", "checklist", rendererPerfLoggingEnabled);
    return (
      <div className="right-panel-section cli-section">
        <button
          type="button"
          className="cli-section-header"
          onClick={toggleSection}
          aria-expanded={expanded}
        >
          <span className="cli-section-prompt">&gt;</span>
          <span className="cli-section-title">
            <span className="terminal-only">CHECKLIST</span>
            <span className="modern-only">Checklist</span>
          </span>
          <span className="cli-section-toggle">
            <span className="terminal-only">{expanded ? "[-]" : "[+]"}</span>
            <span className="modern-only cli-section-chevron">
              <ChevronDown size={14} strokeWidth={2} aria-hidden="true" />
            </span>
          </span>
        </button>
        {expanded && (
          <div className="cli-section-content">
            <div className="cli-progress-list">
              {checklistState.items.map((item, index) => (
                <div key={item.id} className={`cli-progress-item ${item.status}`}>
                  <span className="cli-progress-num">{String(index + 1).padStart(2, "0")}</span>
                  <span
                    className={`cli-progress-status ${item.status === "blocked" ? "failed" : item.status}`}
                  >
                    {getStatusIndicator(item.status === "blocked" ? "failed" : item.status)}
                  </span>
                  <span className="cli-progress-text" title={item.title}>
                    {item.title}
                    {item.kind === "verification" ? " [Verification]" : ""}
                  </span>
                  <span className="cli-context-key">{getChecklistStatusLabel(item.status)}</span>
                </div>
              ))}
            </div>
            {checklistState.verificationNudgeNeeded && (
              <p className="cli-hint">
                <span className="terminal-only">
                  {checklistState.nudgeReason ||
                    "Add and run a verification checklist item before finishing."}
                </span>
                <span className="modern-only">
                  {checklistState.nudgeReason ||
                    "Add and run a verification checklist item before finishing."}
                </span>
              </p>
            )}
          </div>
        )}
      </div>
    );
  },
  (prev, next) =>
    prev.visible === next.visible &&
    prev.expanded === next.expanded &&
    getChecklistSignature(prev.checklistState) === getChecklistSignature(next.checklistState) &&
    prev.rendererPerfLoggingEnabled === next.rendererPerfLoggingEnabled,
);

const FolderSection = memo(
  function FolderSection({
    visible,
    expanded,
    files,
    outputSummary,
    highlightedOutputPath,
    workspace,
    filesTitleText,
    toggleSection,
    fileItemRefs,
    onOpenFile,
    rendererPerfLoggingEnabled,
    getFileActionSymbol,
  }: {
    visible: boolean;
    expanded: boolean;
    files: FileInfo[];
    outputSummary: ReturnType<typeof deriveTaskOutputSummaryFromEvents> | null;
    highlightedOutputPath: string | null;
    workspace: Workspace | null;
    filesTitleText: string;
    toggleSection: () => void;
    fileItemRefs: React.MutableRefObject<Map<string, HTMLDivElement | null>>;
    onOpenFile: (path: string) => void;
    rendererPerfLoggingEnabled: boolean;
    getFileActionSymbol: (action: FileInfo["action"]) => string;
  }) {
    const { openFileActionMenuAt, menu: fileActionMenu } = useFileActionMenu({
      workspacePath: workspace?.path,
      onOpenInPanel: onOpenFile,
    });
    if (!visible) return null;
    recordRendererRender("RightPanel.section", "folder", rendererPerfLoggingEnabled);
    const fileCount = files.length || outputSummary?.outputCount || 0;
    const fileCountLabel = `${fileCount} file${fileCount === 1 ? "" : "s"}`;
    return (
      <div className="right-panel-section cli-section">
        <button
          type="button"
          className="cli-section-header"
          onClick={toggleSection}
          aria-expanded={expanded}
        >
          <span className="cli-section-prompt">&gt;</span>
          <span className="cli-section-title">
            <span className="terminal-only">{filesTitleText}</span>
            <span className="modern-only">Files</span>
          </span>
          {fileCount > 0 && (
            <span
              className="cli-output-count-badge cli-file-count-badge"
              aria-label={fileCountLabel}
              title={fileCountLabel}
            >
              <span className="cli-file-count-number">{fileCount}</span>
            </span>
          )}
          <span className="cli-section-toggle">
            <span className="terminal-only">{expanded ? "[-]" : "[+]"}</span>
            <span className="modern-only cli-section-chevron">
              <ChevronDown size={14} strokeWidth={2} aria-hidden="true" />
            </span>
          </span>
        </button>
        {expanded && (
          <div className="cli-section-content">
            <div className="cli-file-list">
              {files.map((file, index) => {
                const { Icon, label } = getFileTypeIcon(file.path);
                return (
                  <div
                    key={`${file.path}-${index}`}
                    ref={(el) => {
                      fileItemRefs.current.set(file.path, el);
                    }}
                    className={`cli-file-item ${file.action} ${outputSummary?.primaryOutputPath === file.path ? "primary-output" : ""} ${highlightedOutputPath === file.path ? "highlight-output" : ""}`}
                  >
                    <span className={`cli-file-action ${file.action}`}>
                      <span className="terminal-only">{getFileActionSymbol(file.action)}</span>
                      <span
                        className="modern-only cli-file-type-icon"
                        aria-label={label}
                        title={label}
                      >
                        <Icon size={16} strokeWidth={2.15} aria-hidden="true" />
                      </span>
                    </span>
                    <ClickableFilePath
                      path={file.path}
                      workspacePath={workspace?.path}
                      className="cli-file-name"
                      onOpenViewer={onOpenFile}
                    />
                    <button
                      type="button"
                      className="cli-file-more"
                      aria-label={`More actions for ${file.path.split("/").pop() || file.path}`}
                      title="Open with another app, show in Finder…"
                      onClick={(event) => {
                        event.stopPropagation();
                        openFileActionMenuAt(event.currentTarget, file.path);
                      }}
                    >
                      <MoreHorizontal size={14} aria-hidden="true" />
                    </button>
                  </div>
                );
              })}
            </div>
            {workspace && (
              <div
                className="cli-workspace-path"
                style={{ cursor: "pointer" }}
                role="button"
                tabIndex={0}
                onClick={() => window.electronAPI.openFile(workspace.path, workspace.path)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    window.electronAPI.openFile(workspace.path, workspace.path);
                  }
                }}
                title={workspace.path}
              >
                <span className="cli-label">
                  <span className="terminal-only">PWD:</span>
                  <span className="modern-only">Workspace</span>
                </span>
                <span className="cli-path">{workspace.name}/</span>
              </div>
            )}
          </div>
        )}
        {fileActionMenu}
      </div>
    );
  },
  (prev, next) =>
    prev.visible === next.visible &&
    prev.expanded === next.expanded &&
    prev.highlightedOutputPath === next.highlightedOutputPath &&
    prev.workspace?.path === next.workspace?.path &&
    prev.workspace?.name === next.workspace?.name &&
    prev.filesTitleText === next.filesTitleText &&
    prev.outputSummary?.primaryOutputPath === next.outputSummary?.primaryOutputPath &&
    prev.outputSummary?.outputCount === next.outputSummary?.outputCount &&
    getFilesSignature(prev.files) === getFilesSignature(next.files) &&
    prev.onOpenFile === next.onOpenFile &&
    prev.rendererPerfLoggingEnabled === next.rendererPerfLoggingEnabled,
);

/**
 * What this conversation can reach, shown from the start: its folder, the connectors it may
 * call and the skills it may apply. Ones it has used so far are marked "Used".
 */
function openConnectorSettings(): void {
  window.dispatchEvent(new CustomEvent("open-settings", { detail: { tab: "connectors" } }));
}

const WorkspaceSection = memo(
  function WorkspaceSection({
    visible,
    expanded,
    scope,
    workspace,
    toggleSection,
    onToggleConnector,
    savingConnector,
    connectorSaveFailed,
    rendererPerfLoggingEnabled,
  }: {
    visible: boolean;
    expanded: boolean;
    scope: WorkspaceScope;
    workspace: Workspace | null;
    toggleSection: () => void;
    /** Turns a connector off or back on for this conversation; absent where unsupported. */
    onToggleConnector?: (connectorId: string) => void;
    savingConnector: boolean;
    connectorSaveFailed: boolean;
    rendererPerfLoggingEnabled: boolean;
  }) {
    const folder = workspace?.path && !workspace.isTemp ? workspace : null;
    const hasSkills = scope.usedSkills.length > 0 || scope.otherSkillCount > 0;
    if (!visible || (!folder && scope.connectors.length === 0 && !hasSkills)) return null;
    recordRendererRender("RightPanel.section", "workspace", rendererPerfLoggingEnabled);
    const usedConnectorCount = scope.connectors.filter((connector) => connector.used).length;
    const onCount = scope.connectors.filter((connector) => !connector.off).length;
    return (
      <div className="right-panel-section cli-section workspace-scope-section">
        <button
          type="button"
          className="cli-section-header"
          onClick={toggleSection}
          aria-expanded={expanded}
        >
          <span className="cli-section-prompt">&gt;</span>
          <span className="cli-section-title">
            <span className="terminal-only">WORKSPACE</span>
            <span className="modern-only">Workspace</span>
          </span>
          {scope.connectors.length > 0 && (
            <span
              className="cli-active-context-badge"
              title={`${onCount} of ${scope.connectors.length} connectors on, ${usedConnectorCount} used`}
            >
              {onCount}
            </span>
          )}
          <span className="cli-section-toggle">
            <span className="terminal-only">{expanded ? "[-]" : "[+]"}</span>
            <span className="modern-only cli-section-chevron">
              <ChevronDown size={14} strokeWidth={2} aria-hidden="true" />
            </span>
          </span>
        </button>
        {expanded && (
          <div className="cli-section-content">
            <div className="cli-context-list">
              {folder && (
                <div className="cli-context-group">
                  <div className="cli-context-label">
                    <span className="terminal-only"># folder:</span>
                    <span className="modern-only">Folder</span>
                  </div>
                  <button
                    type="button"
                    className="cli-context-item workspace-scope-folder workspace-scope-link"
                    title={`${folder.path}\n\nShow in Finder`}
                    onClick={() =>
                      void window.electronAPI?.showInFinder?.(folder.path, folder.path)
                    }
                  >
                    <span className="cli-active-context-icon">
                      <FolderOpen size={14} />
                    </span>
                    <span className="cli-context-key">{folder.name}</span>
                  </button>
                </div>
              )}
              {scope.connectors.length > 0 && (
                <div className="cli-context-group">
                  <div className="cli-context-label">
                    <span className="terminal-only"># connectors:</span>
                    <span className="modern-only">Connectors</span>
                  </div>
                  {savingConnector ? (
                    <div className="workspace-scope-more" role="status">
                      Saving connector change…
                    </div>
                  ) : connectorSaveFailed ? (
                    <div className="workspace-scope-error" role="status">
                      Could not save the connector change.
                    </div>
                  ) : null}
                  <div className="cli-active-context-scroll">
                    {scope.connectors.map((connector) => {
                      const ConnectorIcon = resolveConnectorLucideIcon(
                        connector.name,
                        connector.icon,
                      );
                      return (
                        <div
                          key={connector.id}
                          className={`cli-context-item workspace-scope-item workspace-scope-connector${connector.used ? " is-used" : ""}${connector.off ? " is-off" : ""}`}
                        >
                          <span className="cli-active-context-icon">
                            <ConnectorIcon size={14} />
                          </span>
                          <button
                            type="button"
                            className="cli-context-key workspace-scope-name"
                            title={`Open ${connector.name} in Connectors settings`}
                            onClick={openConnectorSettings}
                          >
                            {connector.name}
                          </button>
                          {connector.used && <span className="workspace-scope-used">Used</span>}
                          {onToggleConnector && (
                            <button
                              type="button"
                              role="switch"
                              aria-checked={!connector.off}
                              aria-disabled={savingConnector}
                              aria-label={`${connector.name} in this conversation`}
                              title={
                                connector.off
                                  ? `Turn ${connector.name} back on for this conversation`
                                  : `Turn ${connector.name} off for this conversation`
                              }
                              className="workspace-scope-switch"
                              onClick={() => onToggleConnector(connector.id)}
                            >
                              <span className="workspace-scope-switch-knob" aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
              {hasSkills && (
                <div className="cli-context-group">
                  <div className="cli-context-label">
                    <span className="terminal-only"># skills:</span>
                    <span className="modern-only">Skills</span>
                  </div>
                  {scope.usedSkills.map((skill, index) => (
                    <div
                      key={`${skill}-${index}`}
                      className="cli-context-item workspace-scope-item is-used"
                    >
                      <span className="cli-context-key">{skill}</span>
                      <span className="workspace-scope-used">Used</span>
                    </div>
                  ))}
                  {scope.otherSkillCount > 0 && (
                    <div className="workspace-scope-more">
                      {scope.usedSkills.length > 0
                        ? `${scope.otherSkillCount} more available`
                        : `${scope.otherSkillCount} ${scope.otherSkillCount === 1 ? "skill" : "skills"} available`}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    );
  },
  (prev, next) =>
    prev.visible === next.visible &&
    prev.expanded === next.expanded &&
    prev.workspace?.path === next.workspace?.path &&
    prev.workspace?.name === next.workspace?.name &&
    prev.workspace?.isTemp === next.workspace?.isTemp &&
    getWorkspaceScopeSignature(prev.scope) === getWorkspaceScopeSignature(next.scope) &&
    prev.onToggleConnector === next.onToggleConnector &&
    prev.savingConnector === next.savingConnector &&
    prev.connectorSaveFailed === next.connectorSaveFailed &&
    prev.rendererPerfLoggingEnabled === next.rendererPerfLoggingEnabled,
);

const ContextSection = memo(
  function ContextSection({
    visible,
    expanded,
    toolUsage,
    referencedFiles,
    workspace,
    contextTitleText,
    toggleSection,
    setViewerFilePath,
    rendererPerfLoggingEnabled,
  }: {
    visible: boolean;
    expanded: boolean;
    toolUsage: ToolUsage[];
    referencedFiles: string[];
    workspace: Workspace | null;
    contextTitleText: string;
    toggleSection: () => void;
    setViewerFilePath: React.Dispatch<React.SetStateAction<string | null>>;
    rendererPerfLoggingEnabled: boolean;
  }) {
    if (!visible) return null;
    recordRendererRender("RightPanel.section", "context", rendererPerfLoggingEnabled);
    return (
      <div className="right-panel-section cli-section">
        <button
          type="button"
          className="cli-section-header"
          onClick={toggleSection}
          aria-expanded={expanded}
        >
          <span className="cli-section-prompt">&gt;</span>
          <span className="cli-section-title">
            <span className="terminal-only">{contextTitleText}</span>
            <span className="modern-only">Context</span>
          </span>
          <span className="cli-section-toggle">
            <span className="terminal-only">{expanded ? "[-]" : "[+]"}</span>
            <span className="modern-only cli-section-chevron">
              <ChevronDown size={14} strokeWidth={2} aria-hidden="true" />
            </span>
          </span>
        </button>
        {expanded && (
          <div className="cli-section-content">
            <div className="cli-context-list">
              {toolUsage.length > 0 && (
                <div className="cli-context-group">
                  <div className="cli-context-label">
                    <span className="terminal-only"># tools_used:</span>
                    <span className="modern-only">Tools used</span>
                  </div>
                  <div className="cli-context-tool-usage-list">
                    {toolUsage.map((tool, index) => (
                      <div key={`${tool.name}-${index}`} className="cli-context-item">
                        <span className="cli-context-key">{tool.name}</span>
                        <span className="cli-context-sep">:</span>
                        <span className="cli-context-val">{tool.count}x</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {referencedFiles.length > 0 && (
                <div className="cli-context-group">
                  <div className="cli-context-label">
                    <span className="terminal-only"># files_read:</span>
                    <span className="modern-only">Files read</span>
                  </div>
                  {/* Same four-row window as Tools used; the rest scroll. */}
                  <div className="cli-context-file-list">
                    {referencedFiles.map((file, index) => (
                      <div key={`${file}-${index}`} className="cli-context-item">
                        <ClickableFilePath
                          path={file}
                          workspacePath={workspace?.path}
                          className="cli-context-file"
                          onOpenViewer={setViewerFilePath}
                        />
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    );
  },
  (prev, next) =>
    prev.visible === next.visible &&
    prev.expanded === next.expanded &&
    prev.workspace?.path === next.workspace?.path &&
    prev.workspace?.name === next.workspace?.name &&
    prev.contextTitleText === next.contextTitleText &&
    getToolUsageSignature(prev.toolUsage) === getToolUsageSignature(next.toolUsage) &&
    getStringListSignature(prev.referencedFiles) === getStringListSignature(next.referencedFiles) &&
    prev.rendererPerfLoggingEnabled === next.rendererPerfLoggingEnabled,
);

/** The roster line stays one row; the expanded list names every agent. */
const MAX_ROSTER_GLYPHS = 5;

const AGENT_GLYPH_STATE: Record<CollaborativeAgentStatusKind, AgentGlyphState> = {
  completed: "done",
  warning: "done",
  failed: "failed",
  running: "working",
  pending: "idle",
};

const CollaborativeAgentsSection = memo(
  function CollaborativeAgentsSection({
    visible,
    expanded,
    totals,
    toggleSection,
    onSelectTask,
    onOpenAgent,
    revealListRequest = 0,
    statsEnabled = false,
    sectionRef,
    rendererPerfLoggingEnabled,
  }: {
    visible: boolean;
    expanded: boolean;
    totals: CollaborativeAgentTotals | null;
    toggleSection: () => void;
    onSelectTask?: (taskId: string) => void;
    /** Opens an agent in the agent sidebar; preferred over navigating to it. */
    onOpenAgent?: (taskId: string) => void;
    /** Bumped when the user asked to see the sub agents, so the list opens too. */
    revealListRequest?: number;
    statsEnabled?: boolean;
    sectionRef?: React.Ref<HTMLDivElement>;
    rendererPerfLoggingEnabled?: boolean;
  }) {
    recordRendererRender(
      "CollaborativeAgentsSection",
      `visible:${visible}:expanded:${expanded}`,
      rendererPerfLoggingEnabled,
    );
    const [listOpen, setListOpen] = useState(() => revealListRequest > 0);
    useEffect(() => {
      if (revealListRequest) setListOpen(true);
    }, [revealListRequest]);
    const glyphs = useMemo(
      () => assignAgentGlyphs(totals?.rows.map((row) => row.task) ?? []),
      [totals],
    );
    if (!visible || !totals) return null;

    const openAgent = onOpenAgent ?? onSelectTask;
    const totalTokens = totals.inputTokens + totals.outputTokens;
    const rosterCounts = [
      totals.running > 0 ? `${totals.running} running` : null,
      totals.pending > 0 ? `${totals.pending} pending` : null,
      totals.completed > 0 ? `${totals.completed} done` : null,
      totals.warning > 0 ? `${totals.warning} warning` : null,
      totals.failed > 0 ? `${totals.failed} failed` : null,
    ].filter((count): count is string => Boolean(count));
    const rosterSummary = rosterCounts.length > 0 ? rosterCounts : [`${totals.total} agents`];
    const statusSummary = [
      totals.completed > 0 ? `${totals.completed} done` : null,
      totals.warning > 0 ? `${totals.warning} warning` : null,
      totals.failed > 0 ? `${totals.failed} failed` : null,
      totals.running > 0 ? `${totals.running} running` : null,
      totals.pending > 0 ? `${totals.pending} pending` : null,
    ]
      .filter(Boolean)
      .join(" · ");

    return (
      <div
        ref={sectionRef}
        className="right-panel-section cli-section collaborative-agents-section"
      >
        <button
          type="button"
          className="cli-section-header"
          onClick={toggleSection}
          aria-expanded={expanded}
        >
          <span className="cli-section-prompt">&gt;</span>
          <span className="cli-section-title">
            <span className="terminal-only">SUBAGENTS</span>
            <span className="modern-only">Subagents</span>
          </span>
          <span className="cli-section-toggle">
            <span className="terminal-only">{expanded ? "[-]" : "[+]"}</span>
            <span className="modern-only cli-section-chevron">
              <ChevronDown size={14} strokeWidth={2} aria-hidden="true" />
            </span>
          </span>
        </button>
        {expanded && (
          <div className="cli-section-content">
            {statsEnabled ? (
              <div className="collab-agents-summary-card">
                <div className="collab-agents-summary-head">
                  <strong>{totals.total} background agents</strong>
                  <span>{statusSummary || "No status yet"}</span>
                </div>
                <div className="collab-agents-stat-grid" aria-label="Sub-agent totals">
                  <div>
                    <span>Runtime</span>
                    <strong>{formatRightPanelDuration(totals.wallDurationMs)}</strong>
                  </div>
                  <div>
                    <span>Events</span>
                    <strong>{formatCompactNumber(totals.eventCount)}</strong>
                  </div>
                  <div>
                    <span>Tools</span>
                    <strong>{formatCompactNumber(totals.toolCallCount)}</strong>
                  </div>
                  <div>
                    <span>LLM calls</span>
                    <strong>{formatCompactNumber(totals.llmCallCount)}</strong>
                  </div>
                  <div>
                    <span>Tokens</span>
                    <strong>{formatCompactNumber(totalTokens)}</strong>
                  </div>
                  <div>
                    <span>Cost</span>
                    <strong
                      title={
                        totals.costKnown
                          ? undefined
                          : "Some models used here have no known price, so the real cost is higher."
                      }
                    >
                      {totals.hasUsage ? formatCost(totals.cost, totals.costKnown) : "—"}
                    </strong>
                  </div>
                </div>
              </div>
            ) : null}
            <button
              type="button"
              className="collab-agents-roster"
              onClick={() => setListOpen((open) => !open)}
              aria-expanded={listOpen}
            >
              <span className="collab-agents-roster-glyphs" aria-hidden="true">
                {totals.rows.slice(0, MAX_ROSTER_GLYPHS).map((row) => (
                  <AgentGlyph
                    key={row.task.id}
                    glyph={glyphs.get(row.task.id) ?? getAgentGlyphForSeed(row.task.id)}
                    size={16}
                    state={AGENT_GLYPH_STATE[row.statusKind]}
                  />
                ))}
              </span>
              <span className="collab-agents-roster-summary">
                {/* Each count wraps as a whole, so "1 failed" never splits across lines. */}
                {rosterSummary.map((count, index) => (
                  <Fragment key={count}>
                    {index > 0 ? " " : null}
                    <span className="collab-agents-roster-count">
                      {index < rosterSummary.length - 1 ? `${count} ·` : count}
                    </span>
                  </Fragment>
                ))}
              </span>
            </button>
            {listOpen ? (
              <div className="collab-agents-list">
                {totals.rows.map((row) => {
                  const openable = Boolean(openAgent) && !isSynthesisChildTask(row.task);
                  const content = (
                    <>
                      <AgentGlyph
                        glyph={glyphs.get(row.task.id) ?? getAgentGlyphForSeed(row.task.id)}
                        size={16}
                        state={AGENT_GLYPH_STATE[row.statusKind]}
                      />
                      <span className="collab-agent-summary-title" title={row.task.title}>
                        {resolveAgentDisplayName(
                          stripInlineMarkdownFormatting(
                            row.task.title || row.task.prompt || "Sub agent",
                          ),
                        )}
                      </span>
                      {statsEnabled ? (
                        <span className="collab-agent-summary-meta">
                          {formatRightPanelDuration(row.durationMs)} ·{" "}
                          {formatCompactNumber(row.toolCallCount)} tools ·{" "}
                          {formatCompactNumber(row.usage.inputTokens + row.usage.outputTokens)} tok
                        </span>
                      ) : null}
                      <span className={`collab-agent-summary-status ${row.statusKind}`}>
                        {row.statusLabel}
                      </span>
                    </>
                  );
                  return openable ? (
                    <button
                      key={row.task.id}
                      type="button"
                      className={`collab-agent-summary-row ${row.statusKind}`}
                      onClick={() => openAgent?.(row.task.id)}
                      title="Open this agent"
                    >
                      {content}
                    </button>
                  ) : (
                    <div key={row.task.id} className={`collab-agent-summary-row ${row.statusKind}`}>
                      {content}
                    </div>
                  );
                })}
              </div>
            ) : null}
          </div>
        )}
      </div>
    );
  },
  (prev, next) =>
    prev.visible === next.visible &&
    prev.expanded === next.expanded &&
    prev.totals === next.totals &&
    prev.onSelectTask === next.onSelectTask &&
    prev.onOpenAgent === next.onOpenAgent &&
    prev.revealListRequest === next.revealListRequest &&
    prev.statsEnabled === next.statsEnabled &&
    prev.rendererPerfLoggingEnabled === next.rendererPerfLoggingEnabled,
);

function RightPanelComponent({
  task,
  workspace,
  events: rawEvents,
  sharedTaskEventUi = null,
  hasActiveChildren = false,
  childTasks = [],
  childEvents = [],
  childUsageByTaskId = EMPTY_CHILD_USAGE,
  onSelectTask,
  onOpenAgent,
  onOpenSpreadsheetArtifact,
  onOpenDocumentArtifact,
  onOpenPresentationArtifact,
  onOpenWebArtifact,
  onOpenSecurityFindings,
  rendererPerfLoggingEnabled = false,
  costReceiptEnabled = false,
  subAgentStatsEnabled = false,
  subAgentsFocusRequest = 0,
  onSubAgentsFocusConsumed,
  highlightOutputPath = null,
  onHighlightConsumed,
  inFlight = EMPTY_IN_FLIGHT,
  header = null,
}: RightPanelProps) {
  recordRendererRender(
    "RightPanel",
    task?.id ? `task:${task.id}` : "task:none",
    rendererPerfLoggingEnabled,
  );
  const events = useMemo(() => {
    if (sharedTaskEventUi) {
      return sharedTaskEventUi.normalizedEvents;
    }
    return measureRendererPerf("RightPanel.normalizeEvents", rendererPerfLoggingEnabled, () =>
      normalizeEventsForTimelineUi(rawEvents),
    );
  }, [rawEvents, rendererPerfLoggingEnabled, sharedTaskEventUi]);
  const consolidatedTaskStatusVisible = useMemo(() => {
    if (!sharedTaskEventUi?.taskStatusStrip.visible) return false;
    try {
      return window.localStorage.getItem("task-status-strip-enabled") !== "false";
    } catch {
      return true;
    }
  }, [sharedTaskEventUi?.taskStatusStrip.visible]);
  const showSessionRecovery =
    task?.status === "paused" || task?.status === "interrupted" || task?.status === "blocked";
  const [expandedSections, setExpandedSections] = useState({
    progress: true,
    checklist: true,
    collaborativeAgents: true,
    cost: true,
    folder: true,
    workspace: true,
    context: true,
  });
  const [viewerFilePath, setViewerFilePath] = useState<string | null>(null);
  const [highlightedOutputPath, setHighlightedOutputPath] = useState<string | null>(null);
  const [highlightRequestCount, setHighlightRequestCount] = useState(0);
  const fileItemRefs = useRef<Map<string, HTMLDivElement | null>>(new Map());
  const agentContext = useAgentContext();
  const openFileFromFilesSection = useCallback(
    (filePath: string) => {
      openPreviewableFileInSidebar(
        filePath,
        {
          html: onOpenWebArtifact,
          spreadsheet: onOpenSpreadsheetArtifact,
          document: onOpenDocumentArtifact,
          presentation: onOpenPresentationArtifact,
          "security-findings": onOpenSecurityFindings,
        },
        setViewerFilePath,
      );
    },
    [
      onOpenSecurityFindings,
      onOpenDocumentArtifact,
      onOpenPresentationArtifact,
      onOpenSpreadsheetArtifact,
      onOpenWebArtifact,
    ],
  );

  // Active context: connectors + skills
  const [activeContext, setActiveContext] = useState<{
    connectors: { id: string; name: string; icon: string; status: string; tools: string[] }[];
    skills: { id: string; name: string; icon: string }[];
  } | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function loadContext() {
      if (!hasHostMethod("getActiveContext")) return;
      try {
        const data = await window.electronAPI.getActiveContext();
        if (!cancelled) {
          setActiveContext((prev) =>
            getActiveContextSignature(prev) === getActiveContextSignature(data) ? prev : data,
          );
        }
      } catch {
        // Context load failed silently
      }
    }

    loadContext();
    const interval = setInterval(loadContext, 30000);

    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, []);

  const progressTitleText = agentContext.getUiCopy("rightProgressTitle");
  const progressEmptyHintText = agentContext.getUiCopy("rightProgressEmptyHint");
  const filesTitleText = agentContext.getUiCopy("rightFilesTitle");
  const contextTitleText = agentContext.getUiCopy("rightContextTitle");

  const toggleSection = useCallback((section: keyof typeof expandedSections) => {
    setExpandedSections((prev) => ({
      ...prev,
      [section]: !prev[section],
    }));
  }, []);

  // Extract plan steps from events
  const planSteps = useMemo((): PlanStep[] => {
    if (sharedTaskEventUi) return sharedTaskEventUi.planSteps;
    return measureRendererPerf("RightPanel.planSteps", rendererPerfLoggingEnabled, () =>
      deriveRevisionAwarePlanSteps(events),
    );
  }, [events, sharedTaskEventUi, rendererPerfLoggingEnabled]);
  // A conversational turn has no execution progress to summarize. Keep the
  // session tools available, and retain real plans from a session's work turns.
  const showExecutionSummary =
    !consolidatedTaskStatusVisible &&
    (task?.agentConfig?.executionMode !== "chat" || planSteps.length > 0);
  const progressMaterialSignature = useMemo(
    () =>
      getProgressSectionMaterialSignature({
        expanded: expandedSections.progress,
        planSteps,
        taskStatus: task?.status,
        taskTerminalStatus: task?.terminalStatus,
        hasActiveChildren,
        emptyHintText: progressEmptyHintText,
      }),
    [
      expandedSections.progress,
      planSteps,
      task?.status,
      task?.terminalStatus,
      hasActiveChildren,
      progressEmptyHintText,
    ],
  );
  const deferredProgressMaterialSignature = useDeferredValue(progressMaterialSignature);
  const stableProgressPlanSteps = useStableSnapshotBySignature(
    planSteps,
    deferredProgressMaterialSignature,
  );
  // The session cards refetch progress, members, previews and credential requests
  // over IPC. Keyed to every event, a running task made several calls per event;
  // once every 1.5 s still shows changes promptly.
  const sessionCardsRefreshKey = useThrottledValue(events.length, 1500);

  const checklistState = useMemo((): SessionChecklistState | null => {
    if (sharedTaskEventUi) return sharedTaskEventUi.checklistState;
    return measureRendererPerf("RightPanel.checklistState", rendererPerfLoggingEnabled, () => {
      const normalizeChecklistState = (payload: Any): SessionChecklistState | null => {
        const checklist =
          payload?.checklist && typeof payload.checklist === "object" ? payload.checklist : null;
        if (!checklist || !Array.isArray(checklist.items)) return null;

        const items: SessionChecklistItem[] = checklist.items
          .filter((item: Any) => item && typeof item === "object")
          .map((item: Any) => ({
            id: typeof item.id === "string" ? item.id : "",
            title: typeof item.title === "string" ? item.title : "",
            kind:
              item.kind === "verification" || item.kind === "other" ? item.kind : "implementation",
            status:
              item.status === "in_progress" ||
              item.status === "completed" ||
              item.status === "blocked"
                ? item.status
                : "pending",
            createdAt: typeof item.createdAt === "number" ? item.createdAt : 0,
            updatedAt: typeof item.updatedAt === "number" ? item.updatedAt : 0,
          }))
          .filter((item: SessionChecklistItem) => Boolean(item.id && item.title));

        return {
          items,
          updatedAt: typeof checklist.updatedAt === "number" ? checklist.updatedAt : 0,
          verificationNudgeNeeded: checklist.verificationNudgeNeeded === true,
          nudgeReason:
            typeof checklist.nudgeReason === "string" && checklist.nudgeReason.trim().length > 0
              ? checklist.nudgeReason
              : null,
        };
      };

      for (const event of [...events].reverse()) {
        const effectiveType = getEffectiveTaskEventType(event);
        if (
          effectiveType === "task_list_created" ||
          effectiveType === "task_list_updated" ||
          effectiveType === "task_list_verification_nudged" ||
          event.type === "conversation_snapshot"
        ) {
          const state = normalizeChecklistState(event.payload);
          if (state) return state;
        }
      }

      return null;
    });
  }, [events, sharedTaskEventUi, rendererPerfLoggingEnabled]);

  // Extract files from events
  const files = useMemo((): FileInfo[] => {
    if (sharedTaskEventUi) return sharedTaskEventUi.files;
    const fileMap = new Map<string, FileInfo>();

    // Normalize to a consistent relative path key for deduplication.
    // Two events may emit the same file as an absolute path and a relative path.
    const normalizePathKey = (p: string): string => {
      const normalized = p.replace(/\\/g, "/");
      if (workspace?.path) {
        const base = workspace.path.replace(/\\/g, "/").replace(/\/$/, "");
        if (normalized.startsWith(base + "/")) return normalized.slice(base.length + 1);
      }
      return normalized;
    };

    // Files an undo put back drop out of the list, and the completion summary must not re-add them.
    const undoneKeys = new Set<string>();

    events.forEach((event) => {
      const effectiveType = getEffectiveTaskEventType(event);
      const undone = getUndoneFilePaths(event);
      if (undone) {
        for (const undonePath of undone.paths) {
          const key = normalizePathKey(undonePath);
          fileMap.delete(key);
          undoneKeys.add(key);
        }
        return;
      }
      if (effectiveType === "file_created" && event.payload.path) {
        if (event.payload.type === "directory") return;
        const key = normalizePathKey(event.payload.path);
        fileMap.set(key, {
          path: key,
          action: "created",
          timestamp: event.timestamp,
        });
        undoneKeys.delete(key);
      }
      if (
        effectiveType === "file_modified" &&
        (event.payload.path || event.payload.to || event.payload.from)
      ) {
        const raw = event.payload.path || event.payload.to || event.payload.from;
        if (event.payload.action === "rename" && event.payload.from) {
          fileMap.delete(normalizePathKey(event.payload.from));
        }
        const key = normalizePathKey(raw);
        fileMap.set(key, {
          path: key,
          action: "modified",
          timestamp: event.timestamp,
        });
        undoneKeys.delete(key);
      }
      if (effectiveType === "file_deleted" && event.payload.path) {
        const key = normalizePathKey(event.payload.path);
        fileMap.set(key, {
          path: key,
          action: "deleted",
          timestamp: event.timestamp,
        });
      }
      if (effectiveType === "artifact_created" && event.payload.path) {
        const key = normalizePathKey(event.payload.path);
        fileMap.set(key, {
          path: key,
          action: "created",
          timestamp: event.timestamp,
        });
      }
    });

    const latestCompletionEvent = [...events]
      .reverse()
      .find((event) => getEffectiveTaskEventType(event) === "task_completed");
    const completionOutputSummary = resolvePreferredTaskOutputSummary({
      task,
      latestCompletionEvent,
      fallbackEvents: events,
    });
    if (hasTaskOutputs(completionOutputSummary)) {
      const modifiedFallbackSet = new Set(completionOutputSummary.modifiedFallback || []);
      const completionOutputPaths =
        completionOutputSummary.created.length > 0
          ? completionOutputSummary.created
          : completionOutputSummary.modifiedFallback || [];
      completionOutputPaths.forEach((outputPath, index) => {
        const key = normalizePathKey(outputPath);
        if (fileMap.has(key) || undoneKeys.has(key)) return;
        fileMap.set(key, {
          path: key,
          action: modifiedFallbackSet.has(outputPath) ? "modified" : "created",
          timestamp: (latestCompletionEvent?.timestamp || Date.now()) - index,
        });
      });
    }

    return Array.from(fileMap.values())
      .filter((f) => !f.path.endsWith("/") && !f.path.endsWith("\\"))
      .sort((a, b) => b.timestamp - a.timestamp);
  }, [events, sharedTaskEventUi, task, workspace]);
  const outputSummary = useMemo(() => {
    if (sharedTaskEventUi) return sharedTaskEventUi.outputSummary;
    const latestCompletionEvent = [...events]
      .reverse()
      .find((event) => getEffectiveTaskEventType(event) === "task_completed");
    return (
      resolvePreferredTaskOutputSummary({
        task,
        latestCompletionEvent,
        fallbackEvents: events,
      }) || deriveTaskOutputSummaryFromEvents(events)
    );
  }, [events, sharedTaskEventUi, task]);

  useEffect(() => {
    if (!highlightOutputPath) return;

    setExpandedSections((prev) => (prev.folder ? prev : { ...prev, folder: true }));
    // File rows are keyed workspace-relative, while output paths may be absolute.
    const requested = highlightOutputPath.replace(/\\/g, "/");
    const base = workspace?.path?.replace(/\\/g, "/").replace(/\/$/, "");
    const targetPath =
      base && requested.startsWith(base + "/") ? requested.slice(base.length + 1) : requested;
    const targetEl = fileItemRefs.current.get(targetPath);
    if (!targetEl) {
      // Drop a request for a path the loaded file list doesn't contain so it can't
      // fire later; with no files yet, keep waiting for them to arrive.
      if (files.length > 0 && !files.some((file) => file.path === targetPath)) {
        onHighlightConsumed?.();
      }
      return;
    }

    targetEl.scrollIntoView({ block: "nearest", behavior: scrollBehavior() });
    setHighlightedOutputPath(targetPath);
    setHighlightRequestCount((count) => count + 1);
    onHighlightConsumed?.();
    // Re-run once the Files section expands so the row exists to be found.
  }, [highlightOutputPath, files, expandedSections.folder, workspace?.path]);

  // Clear the highlight independently of the request, which is consumed (nulled)
  // immediately and would otherwise cancel this timer. The request count restarts
  // the timer when the same file is highlighted again.
  useEffect(() => {
    if (!highlightedOutputPath) return;
    const timer = setTimeout(() => {
      setHighlightedOutputPath((prev) => (prev === highlightedOutputPath ? null : prev));
    }, 2200);
    return () => clearTimeout(timer);
  }, [highlightedOutputPath, highlightRequestCount]);

  // Extract tool usage from events
  const toolUsage = useMemo((): ToolUsage[] => {
    if (sharedTaskEventUi) return sharedTaskEventUi.toolUsage;
    return deriveToolUsage(events);
  }, [events, sharedTaskEventUi]);
  const usedSkills = useMemo((): string[] => {
    const skills = new Set<string>();

    events.forEach((event) => {
      const effectiveType = getEffectiveTaskEventType(event);
      const payload =
        event.payload && typeof event.payload === "object" && !Array.isArray(event.payload)
          ? (event.payload as Record<string, unknown>)
          : {};

      if (
        (effectiveType === "skill_applied" || effectiveType === "skill_used") &&
        typeof payload.skillName === "string" &&
        payload.skillName.trim().length > 0
      ) {
        skills.add(payload.skillName.trim());
        return;
      }

      if (effectiveType === "tool_call" && payload.tool === "skill") {
        const input =
          payload.input && typeof payload.input === "object" && !Array.isArray(payload.input)
            ? (payload.input as Record<string, unknown>)
            : {};
        const rawSkillName =
          typeof input.skill_name === "string"
            ? input.skill_name
            : typeof input.skillName === "string"
              ? input.skillName
              : typeof input.skill_id === "string"
                ? input.skill_id
                : typeof input.skillId === "string"
                  ? input.skillId
                  : typeof input.skill === "string"
                    ? input.skill
                    : "";
        if (rawSkillName.trim().length > 0) {
          skills.add(
            rawSkillName
              .trim()
              .replace(/[-_]/g, " ")
              .replace(/\b\w/g, (char) => char.toUpperCase()),
          );
        }
      }
    });

    return Array.from(skills).slice(0, 10);
  }, [events]);

  // Extract referenced files from tool results (files that were read)
  const referencedFiles = useMemo((): string[] => {
    if (sharedTaskEventUi) return sharedTaskEventUi.referencedFiles;
    const files = new Set<string>();

    events.forEach((event) => {
      if (getEffectiveTaskEventType(event) === "tool_call") {
        // Check if it's a read_file or list_directory call
        if (event.payload.tool === "read_file" && event.payload.input?.path) {
          files.add(event.payload.input.path);
        }
        if (event.payload.tool === "search_files" && event.payload.input?.path) {
          files.add(event.payload.input.path);
        }
      }
    });

    return Array.from(files).slice(0, 10); // Limit to 10 most recent
  }, [events, sharedTaskEventUi]);

  // Extract tool names used in this task/session (for connector filtering)
  const usedToolNames = useMemo((): Set<string> => {
    if (sharedTaskEventUi) return sharedTaskEventUi.usedToolNames;
    const names = new Set<string>();
    events.forEach((event) => {
      if (getEffectiveTaskEventType(event) === "tool_call" && event.payload.tool) {
        names.add(event.payload.tool);
      }
    });
    return names;
  }, [events, sharedTaskEventUi]);
  const taskAllowedTools = task?.agentConfig?.allowedTools;
  // Keep the optimistic switch tied to one save. Each response contains the entire saved list.
  const [connectorsOffDraft, setConnectorsOffDraft] = useState<{
    taskId: string;
    base: string;
    ids: string[];
    status: "saving" | "saved" | "failed";
  } | null>(null);
  const connectorSaveInFlight = useRef(false);
  const taskId = task?.id;
  const persistedConnectorsOff = task?.agentConfig?.connectorsOff;
  const persistedConnectorsKey = JSON.stringify(persistedConnectorsOff ?? []);
  const connectorsOff = useMemo(
    () =>
      connectorsOffDraft &&
      connectorsOffDraft.taskId === taskId &&
      (connectorsOffDraft.status === "saving" || connectorsOffDraft.base === persistedConnectorsKey)
        ? connectorsOffDraft.ids
        : persistedConnectorsOff || [],
    [connectorsOffDraft, taskId, persistedConnectorsKey, persistedConnectorsOff],
  );
  const connectorsOffRef = useRef(connectorsOff);
  connectorsOffRef.current = connectorsOff;
  const canToggleConnectors =
    Boolean(taskId) && !task?.agentConfig?.botConversation && hasHostMethod("setTaskConnectorOff");
  const toggleConnector = useCallback(
    async (connectorId: string) => {
      if (!taskId || connectorSaveInFlight.current) return;
      const current = connectorsOffRef.current;
      const off = !current.includes(connectorId);
      const base = persistedConnectorsKey;
      connectorSaveInFlight.current = true;
      setConnectorsOffDraft({
        taskId,
        base,
        ids: withConnectorOff(current, connectorId, off),
        status: "saving",
      });
      try {
        const updated = await window.electronAPI.setTaskConnectorOff?.({
          taskId,
          connectorId,
          off,
        });
        if (!updated || updated.id !== taskId) throw new Error("Connector change was not saved");
        setConnectorsOffDraft({
          taskId,
          base,
          ids: updated.agentConfig?.connectorsOff ?? [],
          status: "saved",
        });
      } catch {
        setConnectorsOffDraft({ taskId, base, ids: current, status: "failed" });
      } finally {
        connectorSaveInFlight.current = false;
      }
    },
    [taskId, persistedConnectorsKey],
  );
  const workspaceScope = useMemo(
    () =>
      buildWorkspaceScope({
        connectors: activeContext?.connectors || [],
        skills: activeContext?.skills || [],
        usedToolNames,
        usedSkills,
        allowedTools: taskAllowedTools,
        connectorsOff,
      }),
    [activeContext, usedToolNames, usedSkills, taskAllowedTools, connectorsOff],
  );
  const isLiveExecutionMode =
    task?.status === "executing" || (task?.status === "completed" && hasActiveChildren);
  const checklistSignature = useMemo(() => getChecklistSignature(checklistState), [checklistState]);
  const deferredChecklistSignature = useDeferredValue(checklistSignature);
  const stableChecklistState = useStableSnapshotBySignature(
    checklistState,
    isLiveExecutionMode ? deferredChecklistSignature : checklistSignature,
  );
  const filesSignature = useMemo(() => getFilesSignature(files), [files]);
  const deferredFilesSignature = useDeferredValue(filesSignature);
  const stableFiles = useStableSnapshotBySignature(
    files,
    isLiveExecutionMode ? deferredFilesSignature : filesSignature,
  );
  const workspaceScopeSignature = useMemo(
    () => getWorkspaceScopeSignature(workspaceScope),
    [workspaceScope],
  );
  const deferredWorkspaceScopeSignature = useDeferredValue(workspaceScopeSignature);
  const stableWorkspaceScope = useStableSnapshotBySignature(
    workspaceScope,
    isLiveExecutionMode ? deferredWorkspaceScopeSignature : workspaceScopeSignature,
  );
  const toolUsageSignature = useMemo(() => getToolUsageSignature(toolUsage), [toolUsage]);
  const deferredToolUsageSignature = useDeferredValue(toolUsageSignature);
  const stableToolUsage = useStableSnapshotBySignature(
    toolUsage,
    isLiveExecutionMode ? deferredToolUsageSignature : toolUsageSignature,
  );
  const referencedFilesSignature = useMemo(
    () => getStringListSignature(referencedFiles),
    [referencedFiles],
  );
  const deferredReferencedFilesSignature = useDeferredValue(referencedFilesSignature);
  const stableReferencedFiles = useStableSnapshotBySignature(
    referencedFiles,
    isLiveExecutionMode ? deferredReferencedFilesSignature : referencedFilesSignature,
  );
  const showChecklistSection = !!stableChecklistState && stableChecklistState.items.length > 0;
  const collaborativeAgentTotals = useMemo(
    () => getCollaborativeAgentTotals(childTasks, childEvents, childUsageByTaskId),
    [childTasks, childEvents, childUsageByTaskId],
  );
  const showCollaborativeAgentsSection = Boolean(
    collaborativeAgentTotals && (childTasks.length > 0 || task?.agentConfig?.collaborativeMode),
  );
  const collaborativeAgentsSectionRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!subAgentsFocusRequest) return;
    if (showCollaborativeAgentsSection) {
      setExpandedSections((prev) =>
        prev.collaborativeAgents ? prev : { ...prev, collaborativeAgents: true },
      );
      requestAnimationFrame(() => {
        collaborativeAgentsSectionRef.current?.scrollIntoView({
          block: "start",
          behavior: scrollBehavior(),
        });
      });
    }
    // Consume either way so reopening the panel later doesn't jump here again.
    onSubAgentsFocusConsumed?.();
  }, [onSubAgentsFocusConsumed, showCollaborativeAgentsSection, subAgentsFocusRequest]);
  const taskCostSummary = useMemo(() => getTaskCostSummary(events), [events]);
  const [taskCostEstimate, setTaskCostEstimate] = useState<TaskCostEstimate | null>(null);
  const taskIdForCost = task?.id;
  const taskModelKeyForCost = task?.agentConfig?.modelKey;
  useEffect(() => {
    let cancelled = false;
    setTaskCostEstimate(null);
    if (
      !costReceiptEnabled ||
      !taskIdForCost ||
      typeof window === "undefined" ||
      !hasHostMethod("getTaskCostEstimate")
    ) {
      return;
    }
    void (async () => {
      try {
        const modelKey =
          taskModelKeyForCost || (await window.electronAPI.getLLMConfigStatus())?.currentModel;
        if (!modelKey) return;
        const estimate = await window.electronAPI.getTaskCostEstimate(modelKey);
        if (!cancelled) setTaskCostEstimate(estimate);
      } catch {
        // No estimate is fine; the section still shows actual spend.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [costReceiptEnabled, taskIdForCost, taskModelKeyForCost]);
  const showCostSection =
    costReceiptEnabled && Boolean(task) && (taskCostSummary.hasUsage || taskCostEstimate !== null);
  const showFolderSection = stableFiles.length > 0;
  const showWorkspaceSection = Boolean(task);
  const showContextSection = stableToolUsage.length > 0 || stableReferencedFiles.length > 0;
  const fallbackProgressText = useMemo(() => {
    const activeChecklistItem = stableChecklistState?.items.find(
      (item) => item.status === "in_progress",
    );
    if (activeChecklistItem) return activeChecklistItem.title;

    const latestActivityText = getTaskEventActivityText(
      sharedTaskEventUi?.latestVisibleTaskEvent ?? null,
    );
    if (latestActivityText) return latestActivityText;

    const pendingChecklistItem = stableChecklistState?.items.find(
      (item) => item.status === "pending",
    );
    if (pendingChecklistItem) return `Up next: ${pendingChecklistItem.title}`;

    return null;
  }, [sharedTaskEventUi?.latestVisibleTaskEvent, stableChecklistState]);

  // Get status indicator (terminal vs modern)
  const getStatusIndicator = (status: string) => {
    switch (status) {
      case "completed":
        return (
          <>
            <span className="terminal-only">[✓]</span>
            <span className="modern-only">
              <svg
                width="12"
                height="12"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="3"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <polyline points="20 6 9 17 4 12" />
              </svg>
            </span>
          </>
        );
      case "in_progress":
        return (
          <>
            <span className="terminal-only">[~]</span>
            <span className="modern-only">
              <svg
                width="12"
                height="12"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="3"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <circle cx="12" cy="12" r="10" />
              </svg>
            </span>
          </>
        );
      case "failed":
        return (
          <>
            <span className="terminal-only">[✗]</span>
            <span className="modern-only">
              <svg
                width="12"
                height="12"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="3"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </span>
          </>
        );
      case "skipped":
        return (
          <>
            <span className="terminal-only">[→]</span>
            <span className="modern-only">
              <svg
                width="12"
                height="12"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="3"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <polyline points="5 4 15 12 5 20" />
                <line x1="19" y1="4" x2="19" y2="20" />
              </svg>
            </span>
          </>
        );
      default:
        return (
          <>
            <span className="terminal-only">[ ]</span>
            <span className="modern-only">
              <svg
                width="12"
                height="12"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="3"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <circle cx="12" cy="12" r="10" opacity="0.3" />
              </svg>
            </span>
          </>
        );
    }
  };

  const getFileActionSymbol = (action: FileInfo["action"]) => {
    switch (action) {
      case "created":
        return "+";
      case "modified":
        return "~";
      case "deleted":
        return "-";
    }
  };

  const getChecklistStatusLabel = (status: string) => {
    switch (status) {
      case "in_progress":
        return "In progress";
      case "completed":
        return "Completed";
      case "blocked":
        return "Blocked";
      default:
        return "Pending";
    }
  };

  const preservedOutputsTooltip =
    "Completed with preserved outputs. CoWork kept the files and summary it produced, even though some checks or steps did not fully finish.";

  return (
    <div className="right-panel cli-panel">
      {header}
      {onSelectTask ? (
        <InFlightSection model={inFlight} currentTaskId={task?.id} onSelectTask={onSelectTask} />
      ) : null}
      {showSessionRecovery && task?.status !== "interrupted" ? (
        <SessionProgressCard
          task={task}
          onSelectTask={onSelectTask}
          refreshKey={sessionCardsRefreshKey}
        />
      ) : null}
      <SessionDashboardCard
        task={task}
        events={events}
        refreshKey={sessionCardsRefreshKey}
        showSummary={showExecutionSummary}
        onSelectTask={onSelectTask}
        onOpenFile={openFileFromFilesSection}
        workspacePath={workspace?.path}
      />
      <SessionMembersCard task={task} refreshKey={sessionCardsRefreshKey} />
      {showExecutionSummary ? (
        <ProgressSection
          expanded={expandedSections.progress}
          planSteps={stableProgressPlanSteps}
          taskStatus={task?.status}
          taskTerminalStatus={task?.terminalStatus}
          hasActiveChildren={hasActiveChildren}
          progressTitleText={progressTitleText}
          emptyHintText={progressEmptyHintText}
          fallbackActivityText={fallbackProgressText}
          toggleSection={() => toggleSection("progress")}
          rendererPerfLoggingEnabled={rendererPerfLoggingEnabled}
          getStatusIndicator={getStatusIndicator}
        />
      ) : null}

      <ChecklistSection
        visible={showChecklistSection}
        expanded={expandedSections.checklist}
        checklistState={stableChecklistState}
        toggleSection={() => toggleSection("checklist")}
        rendererPerfLoggingEnabled={rendererPerfLoggingEnabled}
        getStatusIndicator={getStatusIndicator}
        getChecklistStatusLabel={getChecklistStatusLabel}
      />

      <CollaborativeAgentsSection
        visible={showCollaborativeAgentsSection}
        expanded={expandedSections.collaborativeAgents}
        totals={collaborativeAgentTotals}
        toggleSection={() => toggleSection("collaborativeAgents")}
        onSelectTask={onSelectTask}
        onOpenAgent={onOpenAgent}
        revealListRequest={subAgentsFocusRequest}
        statsEnabled={subAgentStatsEnabled}
        sectionRef={collaborativeAgentsSectionRef}
        rendererPerfLoggingEnabled={rendererPerfLoggingEnabled}
      />

      <CostSection
        visible={showCostSection}
        expanded={expandedSections.cost}
        summary={taskCostSummary}
        estimate={taskCostEstimate}
        finished={
          task?.status === "completed" || task?.status === "failed" || task?.status === "cancelled"
        }
        toggleSection={() => toggleSection("cost")}
      />

      {/* Working Folder Section — only shown when files were touched */}
      <FolderSection
        visible={showFolderSection}
        expanded={expandedSections.folder}
        files={stableFiles}
        outputSummary={outputSummary}
        highlightedOutputPath={highlightedOutputPath}
        workspace={workspace}
        filesTitleText={filesTitleText}
        toggleSection={() => toggleSection("folder")}
        fileItemRefs={fileItemRefs}
        onOpenFile={openFileFromFilesSection}
        rendererPerfLoggingEnabled={rendererPerfLoggingEnabled}
        getFileActionSymbol={getFileActionSymbol}
      />

      <WorkspaceSection
        visible={showWorkspaceSection}
        expanded={expandedSections.workspace}
        scope={stableWorkspaceScope}
        workspace={workspace}
        toggleSection={() => toggleSection("workspace")}
        onToggleConnector={canToggleConnectors ? toggleConnector : undefined}
        savingConnector={connectorsOffDraft?.status === "saving"}
        connectorSaveFailed={
          connectorsOffDraft?.taskId === taskId && connectorsOffDraft?.status === "failed"
        }
        rendererPerfLoggingEnabled={rendererPerfLoggingEnabled}
      />

      <ContextSection
        visible={showContextSection}
        expanded={expandedSections.context}
        toolUsage={stableToolUsage}
        referencedFiles={stableReferencedFiles}
        workspace={workspace}
        contextTitleText={contextTitleText}
        toggleSection={() => toggleSection("context")}
        setViewerFilePath={setViewerFilePath}
        rendererPerfLoggingEnabled={rendererPerfLoggingEnabled}
      />

      {task?.status === "completed" &&
        !hasActiveChildren &&
        task?.terminalStatus === "partial_success" && (
          <div className="right-panel-preserved-line" title={preservedOutputsTooltip}>
            Completed with preserved outputs
          </div>
        )}
      {task?.status === "failed" && outputSummary && outputSummary.outputCount > 0 && (
        <div className="right-panel-preserved-line" title={preservedOutputsTooltip}>
          Output created, final verification failed
        </div>
      )}

      {/* Below the other sections, in the panel's free space. */}
      {task ? (
        <ComputerUseLiveCard taskId={task.id} agentName={agentContext.agentName || "CoWork"} />
      ) : null}

      {/* Footer note */}
      <div className="cli-panel-footer">
        <span className="cli-footer-prompt">
          <span className="terminal-only">$</span>
          <span className="modern-only">•</span>
        </span>
        <span className="cli-footer-text">
          <span className="terminal-only">{agentContext.getUiCopy("rightFooterText")}</span>
          <span className="modern-only">Local work only</span>
        </span>
      </div>

      {/* File Viewer Modal */}
      {viewerFilePath && workspace?.path && (
        <DocumentAwareFileModal
          filePath={viewerFilePath}
          workspacePath={workspace.path}
          onClose={() => setViewerFilePath(null)}
        />
      )}
    </div>
  );
}

function areRightPanelPropsEqual(prev: RightPanelProps, next: RightPanelProps): boolean {
  const sharedEventsEqual =
    prev.sharedTaskEventUi || next.sharedTaskEventUi
      ? prev.sharedTaskEventUi === next.sharedTaskEventUi
      : prev.events === next.events;

  return (
    getRightPanelTaskSignature(prev.task) === getRightPanelTaskSignature(next.task) &&
    prev.workspace?.path === next.workspace?.path &&
    prev.workspace?.name === next.workspace?.name &&
    sharedEventsEqual &&
    prev.hasActiveChildren === next.hasActiveChildren &&
    areChildTaskStatsEqual(prev.childTasks || [], next.childTasks || []) &&
    areTaskEventListsEqual(prev.childEvents || [], next.childEvents || []) &&
    prev.childUsageByTaskId === next.childUsageByTaskId &&
    prev.onOpenSpreadsheetArtifact === next.onOpenSpreadsheetArtifact &&
    prev.onOpenDocumentArtifact === next.onOpenDocumentArtifact &&
    prev.onOpenPresentationArtifact === next.onOpenPresentationArtifact &&
    prev.onOpenWebArtifact === next.onOpenWebArtifact &&
    prev.onOpenSecurityFindings === next.onOpenSecurityFindings &&
    prev.rendererPerfLoggingEnabled === next.rendererPerfLoggingEnabled &&
    prev.costReceiptEnabled === next.costReceiptEnabled &&
    prev.subAgentStatsEnabled === next.subAgentStatsEnabled &&
    prev.subAgentsFocusRequest === next.subAgentsFocusRequest &&
    prev.onSubAgentsFocusConsumed === next.onSubAgentsFocusConsumed &&
    prev.highlightOutputPath === next.highlightOutputPath &&
    prev.onSelectTask === next.onSelectTask &&
    prev.onOpenAgent === next.onOpenAgent &&
    prev.onHighlightConsumed === next.onHighlightConsumed &&
    prev.inFlight === next.inFlight &&
    prev.header === next.header
  );
}

export const RightPanel = memo(RightPanelComponent, areRightPanelPropsEqual);
