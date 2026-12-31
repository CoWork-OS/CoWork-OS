import { messageMenuRef } from "./message-menu-source";
import { generatedPlanStepLabel } from "../../../shared/generated-plan-steps";
import { classifyRunOutcome } from "../../../shared/run-outcome";
import { describeOutcomeFollowUp } from "../../../shared/run-outcome-presentation";
import React from "react";
import { failureReasonForDisplay } from "../../../shared/error-diagnosis";
import { ErrorDiagnosisStrip } from "../ErrorDiagnosis/ErrorDiagnosisStrip";
import { NoticeMessage, TaskNotice } from "../TaskNotice/TaskNotice";
import type { Components } from "react-markdown";
import { buildApprovalCommandPreview } from "../../../shared/approval-command-preview";
import { approvalReplyDisplayText } from "../../../shared/approval-reply-message";
import { isEventWaitMessage } from "../../../shared/event-wait-message";
import type { ApprovalReceipt } from "../../utils/approval-receipts";
import { isVerificationStepDescription } from "../../../shared/plan-utils";
import { formatProviderErrorForDisplay } from "../../../shared/provider-error-format";
import {
  buildSpawnInstructionsPreview,
  formatSpawnRecapLine,
  formatSpawnedAgentLabel,
} from "../../../shared/subagent-presentation";
import {
  parseRuntimeNoticeMessage,
  type RuntimeNoticeView,
} from "../../../shared/runtime-notice-message";
import { parseCodeBlockRunMessage } from "../../../shared/terminal-output-text";
import { formatTimelineActivityLabel } from "../../../shared/timeline-v2";
import { sanitizeToolCallTextFromAssistant } from "../../../shared/tool-call-text-sanitizer";
import type { Task, TaskEvent } from "../../../shared/types";
import { DEFAULT_QUIRKS } from "../../../shared/types";
import type { AgentContext } from "../../hooks/useAgentContext";
import { getAgentMessageReceipt } from "../../utils/agent-message-receipt";
import { getMessage } from "../../utils/agentMessages";
import { findLatexPdfPair } from "../../utils/latex-artifacts";
import { formatDuration } from "../../hooks/useTaskDuration";
import { runStopLabel } from "../../utils/run-stops";
import { getStepCompletionPreviewPath } from "../../utils/step-document-preview";
import { getEffectiveTaskEventType, getTimelineErrorText } from "../../utils/task-event-compat";
import type { CommandOutputSession } from "../../utils/task-event-derived";
import { friendlyToolCallTitle, friendlyToolResultTitle } from "../../utils/timeline-tool-labels";
import {
  AssistantMessageContent,
  OsascriptCommandExcerpt,
  isLongOsascriptCommandText,
} from "../AssistantMessageContent";
import { useFileActionMenu } from "../FileActionMenu";
import { AnnotationUndoButton } from "./AnnotationUndoButton";
import { InlineDocumentPreview } from "../InlineDocumentPreview";
import { InlineImagePreview } from "../InlineImagePreview";
import { InlineVideoPreview } from "../InlineVideoPreview";

// three.js is large: load the 3D card only when a step saved a model.
const LazyModelCard = React.lazy(() =>
  import("../Model3D/ModelCard").then((module) => ({ default: module.ModelCard })),
);
import { JsonlPreview, parseJsonlPreview } from "../JsonlPreview";
import { LatexArtifactWorkbench } from "../LatexArtifactWorkbench";
import { MermaidDiagram, normalizeCodeBlockTextForDisplay } from "../markdown-components";
import { getInlinePreviewKindForGeneratedFile } from "./artifact-logic";
import { formatFileSize } from "./attachments";
import { DOCUMENT_PREVIEW_EXT_RE } from "./main-content-constants";
import {
  cleanAssistantMessageForDisplay,
  normalizeMarkdownForDisplay,
  stripHtmlTags,
} from "./markdown-normalization";
import {
  DeferredMarkdown,
  HighlightedCodePreview,
  MessageCopyButton,
  MessageForkButton,
  MessageSpeakButton,
} from "./message-ui";
import { condenseStepText, humanizeTimelineMessage } from "./task-event-presentation";
import {
  type Payload,
  extractApprovalCommand,
  getApprovalDescription,
  getApprovalPayload,
  isRunCommandApproval,
  payloadRecord,
} from "./timeline-event-classification";
export {
  describeLoopRisk,
  extractApprovalCommand,
  formatSignedScore,
  getApprovalDescription,
  getApprovalPayload,
  isRunCommandApproval,
  shouldHideApprovalEventInStepFeed,
} from "./timeline-event-classification";

function getEvidenceSiteLabel(hostname: string): string {
  const normalized = hostname.replace(/^www\./i, "");
  const parts = normalized.split(".").filter(Boolean);
  if (parts.length === 0) return normalized;
  if (parts.at(-1) === "google") return "google";
  if (parts.length <= 2) return normalized;
  return parts.slice(-2).join(".");
}

function getWebEvidenceDisplay(
  source: string,
  snippet: string,
): {
  siteLabel: string;
  label: string;
} | null {
  try {
    const url = new URL(source);
    const siteLabel = getEvidenceSiteLabel(url.hostname);
    const label = snippet || siteLabel || source;
    return {
      siteLabel,
      label,
    };
  } catch {
    return null;
  }
}

export function ClickableFilePath({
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
  const { openFileActionMenu, menu: fileActionMenu } = useFileActionMenu({
    workspacePath,
    onOpenInPanel: workspacePath ? onOpenViewer : undefined,
  });
  const handleClick = async (e: React.MouseEvent | React.KeyboardEvent) => {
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

  const handleContextMenu = (e: React.MouseEvent) => openFileActionMenu(e, path);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" || e.key === " ") void handleClick(e);
  };

  // Extract filename for display
  const fileName = path.split("/").pop() || path;

  return (
    <>
      <span
        className={`clickable-file-path ${className}`}
        role="link"
        tabIndex={0}
        aria-label={`Open ${fileName}`}
        onClick={handleClick}
        onKeyDown={handleKeyDown}
        onContextMenu={handleContextMenu}
        title={`${path}\n\nClick to open • Right-click for more options`}
      >
        {fileName}
      </span>
      {fileActionMenu}
    </>
  );
}

/**
 * Truncate long text for display, with expand option handled via CSS
 */
export function truncateForDisplay(text: string, maxLength: number = 2000): string {
  if (!text || text.length <= maxLength) return text;
  return text.slice(0, maxLength) + "\n\n... [content truncated for display]";
}

export function coerceStepFailureText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function normalizeStepFailureTextForComparison(value: string): string {
  return value
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/[.。]+$/g, "")
    .trim();
}

export function unwrapTaskFailureText(reason: string): string {
  return reason
    .trim()
    .replace(/^Task execution failed:\s*/i, "")
    .replace(/^Error:\s*/i, "")
    .trim();
}

export function formatCompletionGuardFailureTitle(reason: string): string | null {
  const unwrapped = unwrapTaskFailureText(reason);
  if (/^Task missing verification evidence\b/i.test(unwrapped))
    return "Verification evidence missing";
  if (/^Task missing direct answer\b/i.test(unwrapped)) return "Direct answer missing";
  if (/^Task missing artifact evidence\b/i.test(unwrapped)) return "Output artifact missing";
  if (/^Task missing execution evidence\b/i.test(unwrapped)) return "Execution evidence missing";
  if (/^Task missing required tool evidence\b/i.test(unwrapped))
    return "Required tool evidence missing";
  return null;
}

export function formatTimelineErrorTitleForDisplay(message: string): string {
  return formatCompletionGuardFailureTitle(message) || message;
}

export function formatStepFailedTitleForDisplay(payload: Payload): string {
  const step = payload?.step && typeof payload.step === "object" ? payload.step : {};
  const description = coerceStepFailureText((step as Payload).description);
  const reason =
    coerceStepFailureText(payload?.reason) ||
    coerceStepFailureText((step as Payload).error) ||
    coerceStepFailureText(payload?.error);
  const guardTitle = formatCompletionGuardFailureTitle(reason || description);
  if (guardTitle) return guardTitle;

  if (
    description &&
    reason &&
    normalizeStepFailureTextForComparison(description) ===
      normalizeStepFailureTextForComparison(reason)
  ) {
    return "Step failed";
  }

  return `Step failed: ${condenseStepText(description || reason || "Unknown step")}`;
}

export function formatStepContractEscalatedMessage(reason: string): string {
  const r = reason.trim().toLowerCase();
  switch (r) {
    case "end_turn_before_required_mutation":
      return "Still working on this step — waiting for the first file write";
    case "loop_warning_threshold_reached":
      return "Trying a different approach";
    case "mutation_starvation_guard":
      return "Waiting for file activity to begin";
    case "first_write_checkpoint_no_attempt":
      return "Nudging agent to begin writing";
    case "first_write_checkpoint_failed":
      return "Retrying the file write";
    default:
      return "Adjusting approach";
  }
}

export function getSummaryStageLabel(stage: string): string | null {
  switch (stage.trim().toUpperCase()) {
    case "DISCOVER":
      return "Planning the approach";
    case "BUILD":
      return "Working on your request";
    case "VERIFY":
      return "Checking results";
    case "FIX":
      return "Applying fixes";
    case "DELIVER":
      return "Preparing final response";
    default:
      return null;
  }
}

export interface CompactionDetailsPayload {
  compactionId?: string;
  trigger?: string;
  phase?: string;
  reason?: string;
  error?: string;
  summary?: string;
  tokensBefore?: number;
  tokensAfter?: number;
  inputTokens?: number;
  replacementTokens?: number;
  removedMessages?: number;
  summarizedMessages?: number;
  inputMessageCount?: number;
  replacementMessageCount?: number;
  contextRatio?: number;
  thresholdRatio?: number;
  targetRatio?: number;
  durationMs?: number;
  fallbackUsed?: boolean;
}

function readFiniteNumber(payload: Record<string, unknown>, keys: string[]): number | undefined {
  for (const key of keys) {
    const value = payload[key];
    if (typeof value === "number" && Number.isFinite(value)) return value;
  }
  return undefined;
}

function readTrimmedString(payload: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = payload[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return undefined;
}

function readBoolean(payload: Record<string, unknown>, keys: string[]): boolean | undefined {
  for (const key of keys) {
    const value = payload[key];
    if (typeof value === "boolean") return value;
  }
  return undefined;
}

export function getCompactionDetailsPayload(event: TaskEvent): CompactionDetailsPayload {
  const payload = event.payload && typeof event.payload === "object" ? event.payload : {};
  const value = payload as Record<string, unknown>;
  return {
    compactionId: readTrimmedString(value, ["compactionId", "compaction_id"]),
    trigger: readTrimmedString(value, ["trigger", "reasonType"]),
    phase: readTrimmedString(value, ["phase"]),
    reason: readTrimmedString(value, ["reason", "compactionReason"]),
    error: readTrimmedString(value, ["error", "message", "failureReason"]),
    summary: readTrimmedString(value, ["summary", "summaryText", "summaryPreview"]),
    tokensBefore: readFiniteNumber(value, ["tokensBefore", "inputTokens"]),
    tokensAfter: readFiniteNumber(value, ["tokensAfter", "replacementTokens"]),
    inputTokens: readFiniteNumber(value, ["inputTokens", "tokensBefore"]),
    replacementTokens: readFiniteNumber(value, ["replacementTokens", "tokensAfter"]),
    removedMessages: readFiniteNumber(value, [
      "removedMessages",
      "removedCount",
      "removedMessageCount",
    ]),
    summarizedMessages: readFiniteNumber(value, ["summarizedMessages", "summarizedMessageCount"]),
    inputMessageCount: readFiniteNumber(value, ["inputMessageCount"]),
    replacementMessageCount: readFiniteNumber(value, ["replacementMessageCount"]),
    contextRatio: readFiniteNumber(value, ["contextRatio", "usageRatio"]),
    thresholdRatio: readFiniteNumber(value, ["thresholdRatio"]),
    targetRatio: readFiniteNumber(value, ["targetRatio"]),
    durationMs: readFiniteNumber(value, ["durationMs", "duration"]),
    fallbackUsed: readBoolean(value, ["fallbackUsed", "usedFallback"]),
  };
}

function formatCompactionTokenCount(value: number): string {
  return `${Math.max(0, Math.round(value)).toLocaleString("en-US")} tokens`;
}

function formatCompactionRatio(value: number): string {
  const ratio = value > 1 ? value / 100 : value;
  return `${Math.round(Math.max(0, Math.min(1, ratio)) * 100)}%`;
}

function formatCompactionDuration(value: number): string {
  if (value < 1000) return `${Math.max(0, Math.round(value))}ms`;
  return `${(value / 1000).toFixed(value >= 10_000 ? 0 : 1)}s`;
}

function renderCompactionDetails(event: TaskEvent): React.ReactNode {
  const details = getCompactionDetailsPayload(event);
  const effectiveType = getEffectiveTaskEventType(event);
  const isFailure = effectiveType === "context_compaction_failed";
  const summary = details.summary ? truncateForDisplay(details.summary, 6000) : "";
  const messageCount = details.summarizedMessages ?? details.removedMessages;
  const hasStats =
    details.tokensBefore !== undefined ||
    details.tokensAfter !== undefined ||
    messageCount !== undefined ||
    details.inputMessageCount !== undefined ||
    details.replacementMessageCount !== undefined ||
    details.contextRatio !== undefined ||
    details.durationMs !== undefined;

  return (
    <div className={`event-details context-summary${isFailure ? " event-details-failure" : ""}`}>
      {details.reason ? <div>Reason: {details.reason}</div> : null}
      {details.trigger ? <div>Trigger: {details.trigger}</div> : null}
      {details.phase ? <div>Phase: {details.phase}</div> : null}
      {hasStats ? (
        <div className="context-summary-stats">
          {details.tokensBefore !== undefined && details.tokensAfter !== undefined ? (
            <div>
              Context: {formatCompactionTokenCount(details.tokensBefore)} →{" "}
              {formatCompactionTokenCount(details.tokensAfter)}
            </div>
          ) : details.tokensBefore !== undefined ? (
            <div>Context before: {formatCompactionTokenCount(details.tokensBefore)}</div>
          ) : details.tokensAfter !== undefined ? (
            <div>Context after: {formatCompactionTokenCount(details.tokensAfter)}</div>
          ) : null}
          {messageCount !== undefined ? (
            <div>Messages summarized: {Math.max(0, Math.round(messageCount))}</div>
          ) : null}
          {details.inputMessageCount !== undefined ||
          details.replacementMessageCount !== undefined ? (
            <div>
              Messages: {details.inputMessageCount ?? "—"} →{" "}
              {details.replacementMessageCount ?? "—"}
            </div>
          ) : null}
          {details.contextRatio !== undefined ? (
            <div>Context usage: {formatCompactionRatio(details.contextRatio)}</div>
          ) : null}
          {details.thresholdRatio !== undefined ? (
            <div>Automatic threshold: {formatCompactionRatio(details.thresholdRatio)}</div>
          ) : null}
          {details.targetRatio !== undefined ? (
            <div>Compaction target: {formatCompactionRatio(details.targetRatio)}</div>
          ) : null}
          {details.durationMs !== undefined ? (
            <div>Duration: {formatCompactionDuration(details.durationMs)}</div>
          ) : null}
        </div>
      ) : null}
      {details.fallbackUsed ? <div>Fallback summary used</div> : null}
      {summary ? (
        <>
          <div className="context-summary-header">Summary</div>
          <div className="context-summary-body">{summary}</div>
        </>
      ) : null}
      {isFailure ? (
        <div className="event-details-failure">
          {details.error || "Context compaction did not complete."}
        </div>
      ) : null}
    </div>
  );
}

export function getTimelineEventStepId(event: TaskEvent): string | null {
  if (typeof event.stepId === "string" && event.stepId.trim().length > 0) {
    return event.stepId.trim();
  }
  const payload =
    event.payload && typeof event.payload === "object"
      ? (event.payload as Record<string, unknown>)
      : {};
  if (typeof payload.stepId === "string" && payload.stepId.trim().length > 0) {
    return payload.stepId.trim();
  }
  const step =
    payload.step && typeof payload.step === "object"
      ? (payload.step as Record<string, unknown>)
      : {};
  if (typeof step.id === "string" && step.id.trim().length > 0) {
    return step.id.trim();
  }
  return null;
}

export function getParallelGroupOwnerStepId(groupId: string | null | undefined): string | null {
  if (typeof groupId !== "string") return null;
  const parts = groupId.split(":");
  if (parts.length < 5 || parts[0] !== "tools") return null;
  if (parts[1] !== "step" && parts[1] !== "follow_up") return null;
  const stepId = parts.slice(2, -2).join(":").trim();
  return stepId.length > 0 ? stepId : null;
}

export function canStepEventOwnParallelChildren(event: TaskEvent): boolean {
  const effectiveType = getEffectiveTaskEventType(event);
  return (
    effectiveType === "step_started" ||
    (event.type === "timeline_step_updated" && effectiveType === "progress_update")
  );
}

const SPAWN_RECAP_EVENT_TYPES = new Set(["agent_spawn_requested", "agent_spawned"]);

/** Lifecycle rows keep a fixed headline and push the specifics into the recap. */
export const AGENT_LIFECYCLE_EVENT_TYPES = new Set([
  "agent_spawn_requested",
  "agent_spawned",
  "agent_completed",
  "agent_failed",
  "agent_message",
  "agent_follow_up_scheduled",
  "agent_follow_up_started",
]);

/** Recap detail is one line, so long summaries and errors get clipped. */
const LIFECYCLE_RECAP_DETAIL_LIMIT = 200;

function readPayloadText(payload: Record<string, unknown>, key: string): string {
  const value = payload[key];
  return typeof value === "string" ? value.trim() : "";
}

function getSpawnAgentLabel(event: TaskEvent, fallback?: string): string {
  const payload = (event.payload || {}) as Record<string, unknown>;
  const explicit = readPayloadText(payload, "childAgentLabel");
  if (explicit) return explicit;
  return formatSpawnedAgentLabel({
    title: payload.childTaskTitle,
    workerRole: payload.workerRole,
    fallback,
  });
}

function getSpawnInstructions(event: TaskEvent): string {
  const payload = (event.payload || {}) as Record<string, unknown>;
  const preview = readPayloadText(payload, "instructionsPreview");
  if (preview) return preview;
  return buildSpawnInstructionsPreview(payload.prompt);
}

function isDispatchFailureEvent(event: TaskEvent): boolean {
  const payload = (event.payload || {}) as Record<string, unknown>;
  return readPayloadText(payload, "phase") === "dispatch";
}

function getAgentRecipientLabel(event: TaskEvent): string {
  const payload = (event.payload || {}) as Record<string, unknown>;
  return readPayloadText(payload, "recipientLabel") || "the agent";
}

/** Append ": detail" only when there is a detail worth showing. */
function withRecapDetail(lead: string, detail: string): string {
  const trimmed = buildSpawnInstructionsPreview(detail, LIFECYCLE_RECAP_DETAIL_LIMIT);
  return trimmed ? `${lead}: ${trimmed}` : lead;
}

/**
 * Muted single line under an agent lifecycle headline: which agent it was, and
 * the brief, result, error, or message body behind the row. Returns null for
 * every other event type, and for rows where it would only repeat the headline.
 */
export function getAgentLifecycleRecapLine(event: TaskEvent): string | null {
  const effectiveType = getEffectiveTaskEventType(event);
  if (!AGENT_LIFECYCLE_EVENT_TYPES.has(effectiveType)) return null;
  const payload = (event.payload || {}) as Record<string, unknown>;

  if (SPAWN_RECAP_EVENT_TYPES.has(effectiveType)) {
    const label = getSpawnAgentLabel(event);
    const instructions = getSpawnInstructions(event);
    if (label === "an agent" && !instructions) return null;
    return formatSpawnRecapLine({
      label,
      instructions,
      pending: effectiveType === "agent_spawn_requested",
    });
  }

  if (effectiveType === "agent_failed") {
    const label = getSpawnAgentLabel(event, "the agent");
    const error = readPayloadText(payload, "error");
    if (label === "the agent" && !error) return null;
    const lead = isDispatchFailureEvent(event) ? `Could not create ${label}` : `${label} failed`;
    return withRecapDetail(lead, error);
  }

  if (effectiveType === "agent_completed") {
    const label = getSpawnAgentLabel(event, "the agent");
    const summary = readPayloadText(payload, "resultSummary");
    if (label === "the agent" && !summary) return null;
    return withRecapDetail(`${label} finished`, summary);
  }

  const recipient = getAgentRecipientLabel(event);
  const message = approvalReplyDisplayText(readPayloadText(payload, "message"));
  const error = readPayloadText(payload, "error");

  if (effectiveType === "agent_message") {
    const failed = readPayloadText(payload, "status") === "failed";
    if (recipient === "the agent" && !message && !error) return null;
    return withRecapDetail(
      failed ? `Couldn't message ${recipient}` : `Messaged ${recipient}`,
      failed ? error || message : message,
    );
  }

  if (recipient === "the agent" && !message) return null;
  const lead =
    effectiveType === "agent_follow_up_started"
      ? `Started follow-up for ${recipient}`
      : `Queued follow-up for ${recipient}`;
  return withRecapDetail(lead, message);
}

/** "1 line", "3 lines", "-1 line". */
function countLines(count: number): string {
  return `${count} line${Math.abs(count) === 1 ? "" : "s"}`;
}

const RUNTIME_NOTICE_TURN_TITLE: Record<RuntimeNoticeView["source"], string> = {
  agent: "Continued after a sub-agent's report",
  process: "Continued after a background command",
  pull_request: "Continued for the pull request",
  usage_limit: "Continued after the usage limit",
  studio: "Continued after a message from the crew",
};

export function renderEventTitle(
  event: TaskEvent,
  workspacePath?: string,
  onOpenViewer?: (path: string) => void,
  agentCtx?: AgentContext,
  options?: {
    summaryMode?: boolean;
    /** The answered approval this outcome row belongs to, so the row can name it. */
    approvalReceipt?: ApprovalReceipt;
  },
): React.ReactNode {
  const summaryMode = options?.summaryMode === true;
  // Build message context for personalized messages
  const msgCtx = agentCtx
    ? {
        agentName: agentCtx.agentName,
        userName: agentCtx.userName,
        personality: agentCtx.personality,
        persona: agentCtx.persona,
        emojiUsage: agentCtx.emojiUsage,
        quirks: agentCtx.quirks,
      }
    : {
        agentName: "CoWork OS",
        userName: undefined,
        personality: "professional" as const,
        persona: undefined,
        emojiUsage: "minimal" as const,
        quirks: DEFAULT_QUIRKS,
      };
  const effectiveType = getEffectiveTaskEventType(event);

  const getStepStartedDetail = (): string => {
    const rawStepDescription =
      typeof event.payload?.step?.description === "string" ? event.payload.step.description : "";
    if (rawStepDescription.trim().length > 0) {
      return rawStepDescription;
    }

    const rawGroupLabel =
      typeof event.payload?.groupLabel === "string" ? event.payload.groupLabel : "";
    if (rawGroupLabel.trim().length > 0) {
      return rawGroupLabel;
    }

    const rawMessage = typeof event.payload?.message === "string" ? event.payload.message : "";
    const normalizedMessage = rawMessage.replace(/^Starting\s+/i, "").trim();
    if (normalizedMessage.length > 0) {
      return normalizedMessage;
    }

    const rawStage = typeof event.payload?.stage === "string" ? event.payload.stage : "";
    if (rawStage.trim().length > 0) {
      return rawStage.trim();
    }

    return "Getting started...";
  };

  if (event.type === "timeline_group_started" || event.type === "timeline_group_finished") {
    const stage =
      typeof event.payload?.stage === "string" ? event.payload.stage.trim().toUpperCase() : "";
    const groupLabel =
      (typeof event.payload?.groupLabel === "string" && event.payload.groupLabel.trim()) || "";
    const label = groupLabel || stage || "Group";
    const summaryStageLabel = stage ? getSummaryStageLabel(stage) : null;
    const isSubStage = Boolean(groupLabel && groupLabel.toUpperCase() !== stage);
    if (summaryMode) {
      // Prefer sub-stage label (e.g. "Preparing workspace") over generic stage label (e.g. "Applying fixes")
      if (isSubStage) return groupLabel;
      if (summaryStageLabel) return summaryStageLabel;
    }

    if (isSubStage) {
      return event.type === "timeline_group_finished" ? `${groupLabel} complete` : groupLabel;
    }
    if (summaryStageLabel) {
      return event.type === "timeline_group_finished"
        ? `${summaryStageLabel} complete`
        : summaryStageLabel;
    }

    const maxParallel =
      typeof event.payload?.maxParallel === "number" && Number.isFinite(event.payload.maxParallel)
        ? Math.max(1, Math.floor(event.payload.maxParallel))
        : null;
    const base =
      event.type === "timeline_group_started" ? `Starting ${label}` : `Completed ${label}`;
    return !summaryMode && maxParallel && event.type === "timeline_group_started"
      ? `${base} (${maxParallel} parallel)`
      : base;
  }

  if (event.type === "timeline_evidence_attached") {
    const refs = Array.isArray(event.payload?.evidenceRefs) ? event.payload.evidenceRefs : [];
    const count = refs.length;
    return count > 0
      ? `Attached ${count} evidence link${count === 1 ? "" : "s"}`
      : "Attached evidence";
  }

  if (effectiveType === "artifact_created") {
    const path = typeof event.payload?.path === "string" ? event.payload.path : "";
    const label =
      typeof event.payload?.label === "string" && event.payload.label.trim().length > 0
        ? event.payload.label
        : path;
    return path ? (
      <span>
        Created:{" "}
        <ClickableFilePath path={path} workspacePath={workspacePath} onOpenViewer={onOpenViewer} />
        {label && label !== path && <span className="event-title-meta"> ({label})</span>}
      </span>
    ) : (
      "Created a file"
    );
  }

  if (event.type === "timeline_error") {
    const message = getTimelineErrorText(event);
    if (isLongOsascriptCommandText(message)) return "Command failed: osascript";
    return message ? formatTimelineErrorTitleForDisplay(message) : getMessage("error", msgCtx);
  }

  if (event.type === "timeline_step_updated" && effectiveType === "progress_update") {
    const rawMsg =
      typeof event.payload?.message === "string" ? event.payload.message : "Progress update";
    if (rawMsg === "Thinking...") {
      return (
        <span className="thinking-title">
          Thinking
          <span className="thinking-ellipsis">
            <span>.</span>
            <span>.</span>
            <span>.</span>
          </span>
        </span>
      );
    }
    return humanizeTimelineMessage(rawMsg);
  }

  switch (effectiveType) {
    // Every agent lifecycle row keeps a fixed headline; the agent's name and the
    // brief, result, error, or message body live in the muted recap line
    // underneath (see getAgentLifecycleRecapLine).
    case "agent_spawn_requested":
      return "Creating an agent";
    case "agent_spawned":
      return "Created an agent";
    case "agent_message":
      return String(event.payload?.status || "") === "failed"
        ? "Couldn't message an agent"
        : "Messaged an agent";
    case "agent_follow_up_scheduled":
      return "Queued a follow-up";
    case "agent_follow_up_started":
      return "Started a follow-up";
    case "agent_interrupt_requested":
      return "Interruption requested";
    case "agent_interrupt_confirmed": {
      const inFlight = Array.isArray(event.payload?.inFlight) ? event.payload.inFlight : [];
      const unverified = inFlight.filter(
        (call: unknown) => (call as { outcome?: unknown } | null)?.outcome === "unknown",
      ).length;
      if (unverified === 0) return "Interruption confirmed";
      return unverified === 1
        ? "Stopped. 1 call was in flight; its result was not verified"
        : `Stopped. ${unverified} calls were in flight; their results were not verified`;
    }
    case "agent_completed":
      return "Closed an agent";
    case "agent_failed":
      return isDispatchFailureEvent(event) ? "Failed to create an agent" : "An agent failed";
    case "task_created":
      return getMessage("taskStart", msgCtx);
    case "task_completed": {
      const outcome = classifyRunOutcome({ ...event.payload, status: "completed" });
      return outcome.successful ? getMessage("taskComplete", msgCtx) : outcome.label;
    }
    case "follow_up_completed": {
      const followUpMessage =
        typeof event.payload?.followUpMessage === "string"
          ? event.payload.followUpMessage.trim()
          : "";
      if (isEventWaitMessage(followUpMessage)) return "Continued after the wait";
      // CoWork's own notice has its row in the conversation; its text is written for the model.
      const notice = parseRuntimeNoticeMessage(followUpMessage);
      if (notice) return RUNTIME_NOTICE_TURN_TITLE[notice.source];
      // A code block run's output reads as the command it came from, not the whole output.
      const codeBlockRun = parseCodeBlockRunMessage(followUpMessage);
      if (codeBlockRun) {
        const command = codeBlockRun.command.split("\n")[0];
        return command.includes("`")
          ? `Follow-up: terminal output of ${command}`
          : `Follow-up: terminal output of \`${command}\``;
      }
      return followUpMessage
        ? `Follow-up: ${approvalReplyDisplayText(followUpMessage)}`
        : "Follow-up received";
    }
    case "plan_created":
      return getMessage("planCreated", msgCtx);
    case "step_started":
      return (
        formatTimelineActivityLabel(
          sanitizeToolCallTextFromAssistant(getStepStartedDetail()).text || "Getting started...",
        ) || "Getting started"
      );
    case "step_completed":
      return getMessage(
        "stepCompleted",
        msgCtx,
        sanitizeToolCallTextFromAssistant(
          generatedPlanStepLabel(String(event.payload.step?.description ?? "")) ||
            event.payload.step?.description ||
            event.payload.message ||
            "",
        ).text,
      );
    case "step_failed":
      if (
        isLongOsascriptCommandText(
          event.payload.step?.description || event.payload.reason || event.payload.error || "",
        )
      ) {
        return "Command failed: osascript";
      }
      return formatStepFailedTitleForDisplay(event.payload);
    case "task_interrupted":
      return runStopLabel(event);
    case "task_resumed": {
      const stoppedForMs = Number(event.payload?.stoppedForMs);
      return stoppedForMs >= 1000 ? `Resumed after ${formatDuration(stoppedForMs)}` : "Resumed";
    }
    case "continuation_decision":
      return "Deciding next steps";
    case "auto_continuation_started":
      return "Continuing";
    case "auto_continuation_blocked":
      return "Paused before continuing";
    case "context_compaction_started":
      return "Context automatically compacting";
    case "context_compaction_completed":
      return "Context automatically compacted";
    case "context_summarized":
      return "Context automatically compacted";
    case "context_compaction_failed":
      return "Context compaction failed";
    case "step_contract_escalated":
      return typeof event.payload?.reason === "string"
        ? formatStepContractEscalatedMessage(event.payload.reason)
        : "Adjusting approach";
    case "no_progress_circuit_breaker":
      return "Paused to avoid getting stuck";
    case "tool_call": {
      const tcTool = event.payload.tool;
      const tcInput = event.payload.input;
      return friendlyToolCallTitle(
        typeof tcTool === "string" ? tcTool : undefined,
        tcInput && typeof tcInput === "object" ? (tcInput as Record<string, unknown>) : undefined,
      );
    }
    case "tool_result": {
      const result = event.payload.result;
      const success = result?.success !== false && !result?.error;

      // schedule_task is user-facing; surface a compact summary in the title.
      if (event.payload.tool === "schedule_task") {
        const status = success ? "done" : "issue";
        const describeEvery = (ms: number): string => {
          if (!Number.isFinite(ms) || ms <= 0) return `${ms}ms`;
          const day = 24 * 60 * 60 * 1000;
          const hour = 60 * 60 * 1000;
          const minute = 60 * 1000;
          const second = 1000;

          if (ms >= day && ms % day === 0) {
            const days = ms / day;
            return `Every ${days} day${days === 1 ? "" : "s"}`;
          }
          if (ms >= hour && ms % hour === 0) {
            const hours = ms / hour;
            return `Every ${hours} hour${hours === 1 ? "" : "s"}`;
          }
          if (ms >= minute && ms % minute === 0) {
            const minutes = ms / minute;
            return `Every ${minutes} minute${minutes === 1 ? "" : "s"}`;
          }
          if (ms >= second && ms % second === 0) {
            const seconds = ms / second;
            return `Every ${seconds} second${seconds === 1 ? "" : "s"}`;
          }
          return `Every ${Math.round(ms / 1000)}s`;
        };

        const describeScheduleShort = (schedule: Payload): string | null => {
          if (!schedule || typeof schedule !== "object") return null;
          if (schedule.kind === "every" && typeof schedule.everyMs === "number") {
            return describeEvery(schedule.everyMs);
          }
          if (schedule.kind === "cron" && typeof schedule.expr === "string") {
            return `Cron: ${schedule.expr}`;
          }
          if (schedule.kind === "at" && typeof schedule.atMs === "number") {
            return `Once at ${new Date(schedule.atMs).toLocaleString()}`;
          }
          return null;
        };

        // Error-first title for schedule failures.
        if (!success && result?.error) {
          const errorMsg = typeof result.error === "string" ? result.error : "Unknown error";
          const clipped = errorMsg.slice(0, 80) + (errorMsg.length > 80 ? "..." : "");
          return `schedule_task issue: ${clipped}`;
        }

        // "create"/"update" responses include { success, job }.
        const job = result?.job;
        if (job && typeof job === "object") {
          const jobName = String((job as Payload).name || "").trim() || "Scheduled task";
          const scheduleDesc = describeScheduleShort(payloadRecord(payloadRecord(job).schedule));
          const nextRunAtMs = payloadRecord(payloadRecord(job).state).nextRunAtMs;
          const next =
            typeof nextRunAtMs === "number" ? new Date(nextRunAtMs).toLocaleString() : null;
          const parts = [scheduleDesc, next ? `Next: ${next}` : null].filter(Boolean) as string[];
          return parts.length > 0 ? `${jobName} → ${parts.join(" • ")}` : jobName;
        }

        // "list" returns an array of jobs.
        if (Array.isArray(result)) {
          const n = result.length;
          return `schedule_task ${status} → ${n} task${n === 1 ? "" : "s"}`;
        }
      }

      return friendlyToolResultTitle(
        typeof event.payload.tool === "string" ? event.payload.tool : undefined,
        result && typeof result === "object" ? (result as Record<string, unknown>) : undefined,
        success,
      );
    }
    case "assistant_message":
      return msgCtx.agentName;
    case "gpu_preview_shown":
      return `Preview from ${String(event.payload?.machine || "the GPU machine")}`;
    case "file_created": {
      const fcp = event.payload;
      let fcSuffix = "";
      if (fcp.type === "directory") {
        fcSuffix = " (directory)";
      } else if (fcp.type === "screenshot") {
        fcSuffix = " (screenshot)";
      } else if (fcp.copiedFrom) {
        fcSuffix = " (copy)";
      } else if (fcp.lineCount && fcp.size) {
        fcSuffix = ` (${countLines(fcp.lineCount)}, ${formatFileSize(fcp.size)})`;
      } else if (fcp.size) {
        fcSuffix = ` (${formatFileSize(fcp.size)})`;
      }
      return (
        <span>
          Created:{" "}
          <ClickableFilePath
            path={fcp.path}
            workspacePath={workspacePath}
            onOpenViewer={onOpenViewer}
          />
          {fcSuffix && <span className="event-title-meta">{fcSuffix}</span>}
        </span>
      );
    }
    case "file_modified": {
      const fmp = event.payload;
      const fmPath = fmp.path || fmp.from;
      let fmSuffix = "";
      if (fmp.action === "rename" && fmp.to) {
        const toName = fmp.to.split("/").pop();
        fmSuffix = ` → ${toName}`;
      } else if (fmp.type === "edit" && fmp.replacements) {
        const netStr =
          fmp.netLines != null
            ? fmp.netLines > 0
              ? `, +${countLines(fmp.netLines)}`
              : fmp.netLines < 0
                ? `, ${countLines(fmp.netLines)}`
                : ""
            : "";
        fmSuffix = ` (${fmp.replacements} edit${fmp.replacements > 1 ? "s" : ""}${netStr})`;
      }
      return (
        <span>
          Updated:{" "}
          <ClickableFilePath
            path={fmPath}
            workspacePath={workspacePath}
            onOpenViewer={onOpenViewer}
          />
          {fmSuffix && <span className="event-title-meta">{fmSuffix}</span>}
        </span>
      );
    }
    case "file_deleted":
      return `Removed: ${event.payload.path}`;
    case "annotation_addressed": {
      const aap = event.payload || {};
      const anchor =
        typeof aap.anchor === "string" && aap.anchor ? aap.anchor : "the place you pointed to";
      return (
        <span>
          {aap.changed ? "Changed" : "Addressed"} <span className="event-title-meta">{anchor}</span>
          {typeof aap.annotationId === "string" && typeof aap.undoToken === "string" ? (
            <AnnotationUndoButton annotationId={aap.annotationId} undoToken={aap.undoToken} />
          ) : null}
        </span>
      );
    }
    case "turn_changes_undone": {
      const undoneFiles: unknown[] = Array.isArray(event.payload?.files) ? event.payload.files : [];
      const count = undoneFiles.length;
      return (
        <span>
          Undid this turn's changes to{" "}
          <span className="event-title-meta">
            {count === 1 && typeof undoneFiles[0] === "string"
              ? undoneFiles[0]
              : `${count} ${count === 1 ? "file" : "files"}`}
          </span>
        </span>
      );
    }
    case "annotation_change_undone": {
      const anchor =
        typeof event.payload?.anchor === "string" && event.payload.anchor
          ? event.payload.anchor
          : "the file";
      return (
        <span>
          Undid the change to <span className="event-title-meta">{anchor}</span>
        </span>
      );
    }
    case "artifact_created": {
      const acp = event.payload || {};
      const acPath = typeof acp.path === "string" ? acp.path : "";
      const acType = typeof acp.type === "string" ? acp.type : "artifact";
      return acPath ? (
        <span>
          Created:{" "}
          <ClickableFilePath
            path={acPath}
            workspacePath={workspacePath}
            onOpenViewer={onOpenViewer}
          />
          <span className="event-title-meta"> ({acType})</span>
        </span>
      ) : (
        `Created ${acType}`
      );
    }
    case "diagram_created": {
      const title = typeof event.payload?.title === "string" ? event.payload.title : "Diagram";
      return (
        <span>
          Diagram: <span className="event-title-meta">{title}</span>
        </span>
      );
    }
    case "error":
      return getMessage("error", msgCtx);
    case "approval_requested": {
      const approval = getApprovalPayload(event);
      if (isRunCommandApproval(approval)) {
        return "Running command:";
      }
      const description = getApprovalDescription(approval);
      return description
        ? `${getMessage("approval", msgCtx)} ${description}`
        : getMessage("approval", msgCtx);
    }
    case "approval_granted":
    case "approval_denied": {
      const receipt = options?.approvalReceipt;
      if (!receipt) {
        return effectiveType === "approval_granted" ? "Approval granted" : "Approval denied";
      }
      // A node, not a string: string titles are parsed as markdown and a command is not.
      return (
        <span>
          {receipt.label}
          <span className="event-title-meta">· {receipt.subject}</span>
        </span>
      );
    }
    case "pact_business_discovered":
      return `Found ${String(event.payload?.displayName ?? "business")}'s agent${event.payload?.supported === false ? " (not supported)" : ""}`;
    case "pact_authorization_requested":
      return `Waiting for sign-in with ${String(event.payload?.businessName ?? "the business")}`;
    case "pact_authorization_resolved":
      return `Business sign-in ${String(event.payload?.state ?? "finished")}`;
    case "pact_message_sent":
      return event.payload?.outcome === "replied"
        ? "Message sent to the business"
        : `Message to the business: ${String(event.payload?.outcome ?? "sent").replace(/_/g, " ")}`;
    case "pact_step_up_required":
      return "The business asked for more permissions";
    case "pact_outcome_unknown":
      return "Business request outcome unknown";
    case "pact_operation_blocked":
      return `Business request not sent: ${String(event.payload?.message ?? event.payload?.reason ?? "blocked")}`;
    case "pact_receipt_verified":
      return "Verified business receipt";
    case "pact_evidence_issue":
      return `Business evidence needs review: ${String(event.payload?.issue ?? event.payload?.reason ?? event.payload?.verification ?? "issue").replace(/_/g, " ")}`;
    // Question and approval cards; "structured input" is the internal name.
    case "input_request_created":
      return "Asked for your input";
    case "input_request_resolved":
      return "You answered";
    case "input_request_dismissed":
      return "You dismissed the question";
    case "log": {
      const logMsg = event.payload?.message;
      return typeof logMsg === "string" ? humanizeTimelineMessage(logMsg) : "Log";
    }
    case "verification_started":
      return getMessage("verifying", msgCtx);
    case "verification_passed":
      return `${getMessage("verifyPassed", msgCtx)} (attempt ${event.payload.attempt})`;
    case "verification_failed": {
      const attempt = event.payload?.attempt;
      const maxAttempts = event.payload?.maxAttempts;
      if (typeof attempt === "number" && typeof maxAttempts === "number") {
        return `${getMessage("verifyFailed", msgCtx)} (attempt ${attempt}/${maxAttempts})`;
      }
      return getMessage("verifyFailed", msgCtx);
    }
    case "verification_pending_user_action":
      return "Verification requires user action";
    case "retry_started":
      return getMessage("retrying", msgCtx, String(event.payload.attempt));
    default: {
      const friendly = humanizeTimelineMessage(event.type);
      return friendly !== event.type ? friendly : event.type;
    }
  }
}

export function renderEventDetails(
  event: TaskEvent,
  voiceEnabled: boolean,
  markdownComponents: Components,
  options?: {
    workspacePath?: string;
    onOpenViewer?: (path: string) => void;
    onForkTaskSession?: (event: TaskEvent) => void;
    isLastAssistantMessage?: boolean;
    hideVerificationSteps?: boolean;
    summaryMode?: boolean;
    task?: Task | null;
    childTasks?: Task[];
    onOpenAgent?: (taskId: string) => void;
    commandOutputSessions?: CommandOutputSession[];
    renderCommandOutput?: (
      sessions: CommandOutputSession[],
      options?: { defaultOpen?: boolean },
    ) => React.ReactNode;
  },
) {
  const workspacePath = options?.workspacePath;
  const onOpenViewer = options?.onOpenViewer;
  const onForkTaskSession = options?.onForkTaskSession;
  const summaryMode = options?.summaryMode === true;
  const taskForEvent =
    options?.task?.id === event.taskId
      ? options.task
      : (options?.childTasks?.find((t) => t.id === event.taskId) ?? options?.task);
  // "Try again" under an error: only on this session's own errors while it isn't working.
  const canRetryAfterError =
    options?.task?.id === event.taskId &&
    !["pending", "queued", "planning", "executing"].includes(options.task.status);
  const linkedAgentTaskId =
    typeof event.payload?.childTaskId === "string"
      ? event.payload.childTaskId
      : typeof event.payload?.targetTaskId === "string"
        ? event.payload.targetTaskId
        : "";
  const canOpenLinkedAgent =
    Boolean(linkedAgentTaskId) &&
    Boolean(options?.onOpenAgent) &&
    Boolean(options?.childTasks?.some((child) => child.id === linkedAgentTaskId));
  const renderOpenLinkedAgent = () =>
    canOpenLinkedAgent ? (
      <button
        type="button"
        className="timeline-agent-open-button"
        onClick={() => options?.onOpenAgent?.(linkedAgentTaskId)}
      >
        Open agent
      </button>
    ) : null;
  const effectiveType = getEffectiveTaskEventType(event);
  const stepCompletionPreviewPath = getStepCompletionPreviewPath(event);
  if (
    effectiveType === "context_compaction_started" ||
    effectiveType === "context_compaction_completed" ||
    effectiveType === "context_compaction_failed" ||
    effectiveType === "context_summarized"
  ) {
    return renderCompactionDetails(event);
  }

  if (
    effectiveType === "agent_spawn_requested" ||
    effectiveType === "agent_spawned" ||
    effectiveType === "agent_completed" ||
    effectiveType === "agent_failed" ||
    effectiveType === "agent_interrupt_requested" ||
    effectiveType === "agent_interrupt_confirmed"
  ) {
    const error = typeof event.payload?.error === "string" ? event.payload.error.trim() : "";
    const isSpawnEvent = SPAWN_RECAP_EVENT_TYPES.has(effectiveType);
    // Spawn rows expand to the brief they were handed; result rows to the
    // summary they came back with. The recap line only shows a clipped version.
    const briefBody = isSpawnEvent
      ? getSpawnInstructions(event)
      : effectiveType === "agent_completed"
        ? typeof event.payload?.resultSummary === "string"
          ? event.payload.resultSummary.trim()
          : ""
        : "";
    return (
      <div className="event-details agent-lifecycle-event-details">
        {briefBody ? (
          <div className="agent-spawn-brief">
            <div className="agent-spawn-brief-label">
              {getSpawnAgentLabel(event, isSpawnEvent ? undefined : "The agent")}
            </div>
            <div className="agent-spawn-brief-instructions">{briefBody}</div>
          </div>
        ) : null}
        {error ? <div className="event-details-failure">{error}</div> : null}
        {renderOpenLinkedAgent()}
      </div>
    );
  }

  if (
    effectiveType === "agent_message" ||
    effectiveType === "agent_follow_up_scheduled" ||
    effectiveType === "agent_follow_up_started"
  ) {
    const message = typeof event.payload?.message === "string" ? event.payload.message.trim() : "";
    const receipt = getAgentMessageReceipt(event.payload as Record<string, unknown>);
    const { status, messageId, senderTaskId, targetTaskId } = receipt;
    const sender =
      event.payload?.senderType === "agent"
        ? typeof event.payload?.senderLabel === "string"
          ? `Agent ${event.payload.senderLabel}`
          : "Agent"
        : "You";
    return (
      <div
        className="event-details agent-message-event-details"
        data-message-id={messageId || undefined}
        data-delivery-state={status}
        data-sender-task-id={senderTaskId || undefined}
        data-target-task-id={targetTaskId || undefined}
      >
        <div>
          {sender} → {event.payload?.recipientLabel || "agent"}
        </div>
        {message ? <div className="agent-message-preview">{message}</div> : null}
        <div className={`agent-message-delivery agent-message-delivery-${status}`}>
          {receipt.label}
          {receipt.messageId ? (
            <span className="agent-message-receipt-id" title={`Message ID ${receipt.messageId}`}>
              {` · ${receipt.shortMessageId}`}
            </span>
          ) : null}
        </div>
        {receipt.error ? <div className="event-details-failure">{receipt.error}</div> : null}
        {renderOpenLinkedAgent()}
      </div>
    );
  }

  if (event.type === "timeline_group_started" || event.type === "timeline_group_finished") {
    if (summaryMode) return null;
    const stage =
      typeof event.payload?.stage === "string" && event.payload.stage.trim().length > 0
        ? event.payload.stage.trim()
        : "";
    const groupLabel =
      (typeof event.payload?.groupLabel === "string" && event.payload.groupLabel.trim()) || "";
    const maxParallel =
      typeof event.payload?.maxParallel === "number" && Number.isFinite(event.payload.maxParallel)
        ? Math.max(1, Math.floor(event.payload.maxParallel))
        : undefined;
    const phaseLabel = stage ? getSummaryStageLabel(stage) || stage : null;
    const isSubStage = groupLabel && groupLabel.toUpperCase() !== stage;
    return (
      <div className="event-details">
        {phaseLabel ? <div>Phase: {phaseLabel}</div> : null}
        {isSubStage ? <div>Step: {groupLabel}</div> : null}
        {typeof maxParallel === "number" && maxParallel > 1 ? (
          <div>{maxParallel} tasks in parallel</div>
        ) : null}
      </div>
    );
  }

  if (event.type === "timeline_evidence_attached") {
    const refs = Array.isArray(event.payload?.evidenceRefs) ? event.payload.evidenceRefs : [];
    if (!refs.length) return null;
    return (
      <div className="event-details evidence-event-details">
        <div className="evidence-event-details-title">Evidence</div>
        <div className="evidence-event-details-scroll">
          <ul className="evidence-event-details-list">
            {refs.map((entry: Payload, index: number) => {
              const source =
                typeof entry?.sourceUrlOrPath === "string" ? entry.sourceUrlOrPath.trim() : "";
              if (!source) return null;
              const snippet =
                typeof entry?.snippet === "string"
                  ? stripHtmlTags(entry.snippet).replace(/\s+/g, " ").trim()
                  : "";
              const isWeb = /^https?:\/\//i.test(source);
              const webDisplay = isWeb ? getWebEvidenceDisplay(source, snippet) : null;
              return (
                <li key={`${source}-${index}`} className="evidence-event-details-item">
                  {webDisplay ? (
                    <a
                      className="evidence-event-link"
                      href={source}
                      target="_blank"
                      rel="noreferrer"
                      title={snippet ? `${webDisplay.label}\n${source}` : source}
                    >
                      <span className="evidence-event-favicon" aria-hidden="true">
                        {webDisplay.siteLabel.charAt(0).toUpperCase()}
                      </span>
                      <span className="evidence-event-domain">{webDisplay.siteLabel}</span>
                      {snippet ? (
                        <span className="evidence-event-link-title">{webDisplay.label}</span>
                      ) : null}
                    </a>
                  ) : (
                    <span className="evidence-event-link evidence-event-link-static" title={source}>
                      <span className="evidence-event-link-title">{snippet || source}</span>
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      </div>
    );
  }

  if (event.type === "timeline_error") {
    const message = getTimelineErrorText(event);
    if (isLongOsascriptCommandText(message)) {
      return (
        <div className="event-details event-details-command-error">
          <OsascriptCommandExcerpt text={message} />
        </div>
      );
    }
    return (
      <div className="event-details event-details-failure">
        <TaskNotice tone="danger">
          <ErrorDiagnosisStrip
            facts={{ message, ...errorFactsOf(event.payload) }}
            taskId={event.taskId}
            canRetry={canRetryAfterError}
            reason={failureReasonForDisplay(message)}
          />
        </TaskNotice>
      </div>
    );
  }

  if (effectiveType === "diagram_created") {
    const diagram = typeof event.payload?.diagram === "string" ? event.payload.diagram : "";
    if (!diagram.trim()) return null;
    return (
      <div className="diagram-event-details">
        <MermaidDiagram chart={diagram} />
      </div>
    );
  }

  switch (effectiveType) {
    case "task_completed": {
      const snapshot = { ...event.payload, status: "completed" };
      const outcome = classifyRunOutcome(snapshot);
      if (outcome.successful || outcome.exitCode === null) return null;
      const pendingChecklist: string[] = Array.isArray(event.payload?.pendingChecklist)
        ? event.payload.pendingChecklist.filter(
            (item: unknown): item is string => typeof item === "string",
          )
        : [];
      return (
        <div className="event-details completion-output-card">
          <TaskNotice tone={outcome.kind === "failed" ? "danger" : "warning"}>
            <NoticeMessage
              title={outcome.label}
              detail={describeOutcomeFollowUp(snapshot, outcome)}
            >
              {pendingChecklist.length > 0 && (
                <ul className="notice-list">
                  {pendingChecklist.map((item, idx) => (
                    <li key={`${idx}-${item}`}>{item}</li>
                  ))}
                </ul>
              )}
            </NoticeMessage>
          </TaskNotice>
        </div>
      );
    }
    case "follow_up_completed": {
      const followUpMessage =
        typeof event.payload?.followUpMessage === "string"
          ? event.payload.followUpMessage.trim()
          : "";
      if (isEventWaitMessage(followUpMessage) || parseRuntimeNoticeMessage(followUpMessage))
        return null;
      return (
        <div className="event-details follow-up-completed-details">
          <div className="follow-up-completed-title">Follow-up received</div>
          {followUpMessage && (
            <div className="markdown-content">
              <DeferredMarkdown withBreaks components={markdownComponents}>
                {normalizeMarkdownForDisplay(followUpMessage)}
              </DeferredMarkdown>
            </div>
          )}
        </div>
      );
    }
    case "plan_created": {
      const inlinePlanMarkdownComponents: Components = {
        ...markdownComponents,
        // Keep each list item inline; avoid wrapping with extra <p> inside <li>.
        p: ({ children }) => <>{children}</>,
      };
      const planSteps = Array.isArray(event.payload.plan?.steps) ? event.payload.plan.steps : [];
      const visiblePlanSteps = options?.hideVerificationSteps
        ? planSteps.filter(
            (step: Payload) =>
              !isVerificationStepDescription(
                typeof step?.description === "string" ? step.description : "",
              ),
          )
        : planSteps;
      return (
        <div className="event-details markdown-content">
          <div style={{ marginBottom: 8, fontWeight: 500 }}>
            <DeferredMarkdown components={markdownComponents}>
              {normalizeMarkdownForDisplay(String(event.payload.plan?.description || ""))}
            </DeferredMarkdown>
          </div>
          {visiblePlanSteps.length > 0 && (
            <div className="plan-checklist">
              {visiblePlanSteps.map((step: Payload, i: number) => (
                <div key={i} className="plan-checklist-item">
                  <span className="plan-checklist-circle" />
                  <span className="plan-checklist-text">
                    <DeferredMarkdown components={inlinePlanMarkdownComponents}>
                      {normalizeMarkdownForDisplay(String(step?.description || ""))}
                    </DeferredMarkdown>
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      );
    }
    case "tool_call": {
      const tcToolName = event.payload.tool;
      const tcInput = event.payload.input;

      // run_command: embed CLI output inside tool call frame when available
      if (tcToolName === "run_command" && tcInput?.command) {
        const cmdSessions = options?.commandOutputSessions ?? [];
        const renderCmd = options?.renderCommandOutput;
        if (cmdSessions.length > 0 && renderCmd) {
          return (
            <div className="event-details event-details-run-command event-details-scrollable">
              {renderCmd(cmdSessions, { defaultOpen: true })}
            </div>
          );
        }
        return (
          <div className="event-details event-details-scrollable">
            <pre>{truncateForDisplay(JSON.stringify(tcInput, null, 2))}</pre>
          </div>
        );
      }

      // write_file: show path + code preview
      if (tcToolName === "write_file" && tcInput?.path && tcInput?.content) {
        const tcLines = tcInput.content.split("\n");
        const tcPreview = tcLines.slice(0, 20).join("\n");
        const tcExt = (tcInput.path.split(".").pop() || "text").toLowerCase();
        return (
          <div className="event-details event-details-scrollable event-details-code-preview">
            <div className="code-preview-header">
              <span className="code-preview-path">{tcInput.path}</span>
              <span className="code-preview-language">{tcExt}</span>
            </div>
            <pre className="code-preview-content">
              <code>{truncateForDisplay(tcPreview, 1500)}</code>
            </pre>
            {tcLines.length > 20 && (
              <div className="code-preview-truncated">... {tcLines.length - 20} more lines</div>
            )}
          </div>
        );
      }

      // edit_file: show diff-like view
      if (tcToolName === "edit_file" && tcInput?.file_path) {
        const oldDiffPreview =
          typeof tcInput.old_string === "string"
            ? normalizeCodeBlockTextForDisplay(truncateForDisplay(tcInput.old_string, 500), "diff")
            : "";
        const newDiffPreview =
          typeof tcInput.new_string === "string"
            ? normalizeCodeBlockTextForDisplay(truncateForDisplay(tcInput.new_string, 500), "diff")
            : "";
        return (
          <div className="event-details event-details-scrollable event-details-code-preview">
            <div className="code-preview-header">
              <span className="code-preview-path">{tcInput.file_path}</span>
            </div>
            <div className="edit-diff-preview">
              {oldDiffPreview && (
                <div className="diff-line diff-removed">
                  <span className="diff-marker">-</span>
                  <pre>
                    <code>{oldDiffPreview}</code>
                  </pre>
                </div>
              )}
              {newDiffPreview && (
                <div className="diff-line diff-added">
                  <span className="diff-marker">+</span>
                  <pre>
                    <code>{newDiffPreview}</code>
                  </pre>
                </div>
              )}
            </div>
          </div>
        );
      }

      // Default: formatted JSON
      return (
        <div className="event-details event-details-scrollable">
          <pre>{truncateForDisplay(JSON.stringify(tcInput, null, 2))}</pre>
        </div>
      );
    }
    case "tool_result":
      return (
        <div className="event-details event-details-scrollable">
          <pre>{truncateForDisplay(JSON.stringify(event.payload.result, null, 2))}</pre>
        </div>
      );
    case "assistant_message": {
      const linkedMessage = cleanAssistantMessageForDisplay(event.payload.message);
      return (
        <div
          className="event-details assistant-message event-details-scrollable"
          data-reply-source="assistant"
          data-reply-event-id={event.id || undefined}
          data-reply-task-id={event.taskId || undefined}
        >
          <div
            className="markdown-content"
            ref={messageMenuRef({
              markdown: linkedMessage,
              event,
              bookmarkId: event.id,
              assistant: true,
            })}
          >
            <AssistantMessageContent
              message={linkedMessage}
              markdownComponents={markdownComponents}
              workspacePath={workspacePath}
              onOpenViewer={onOpenViewer}
              taskId={event.taskId}
            />
          </div>
          <div className="message-actions">
            <MessageCopyButton text={linkedMessage} />
            <MessageSpeakButton text={event.payload.message} voiceEnabled={voiceEnabled} />
            {event.id && onForkTaskSession && options?.isLastAssistantMessage && (
              <MessageForkButton onFork={() => onForkTaskSession(event)} />
            )}
          </div>
        </div>
      );
    }
    case "step_completed": {
      if (stepCompletionPreviewPath && workspacePath) {
        return (
          <div className="event-details event-details-file-preview">
            <InlineDocumentPreview
              filePath={stepCompletionPreviewPath}
              workspacePath={workspacePath}
              onOpenViewer={onOpenViewer}
            />
          </div>
        );
      }
      return null;
    }
    case "step_failed": {
      const rawReason =
        event.payload?.reason ||
        event.payload?.step?.error ||
        event.payload?.error ||
        "Step failed.";
      const displayReason = formatProviderErrorForDisplay(String(rawReason), {
        task: taskForEvent,
      });
      if (isLongOsascriptCommandText(displayReason)) {
        return (
          <div className="event-details event-details-command-error">
            <OsascriptCommandExcerpt text={displayReason} />
          </div>
        );
      }
      return <div className="event-details event-details-failure">{displayReason}</div>;
    }
    case "verification_pending_user_action": {
      const checklist: string[] = Array.isArray(event.payload?.pendingChecklist)
        ? event.payload.pendingChecklist.filter(
            (item: unknown): item is string => typeof item === "string",
          )
        : [];
      return (
        <div className="event-details">
          <div style={{ fontWeight: 600, marginBottom: 6 }}>Verification pending user action</div>
          {typeof event.payload?.message === "string" &&
            event.payload.message.trim().length > 0 && (
              <div style={{ marginBottom: checklist.length > 0 ? 6 : 0 }}>
                {event.payload.message}
              </div>
            )}
          {checklist.length > 0 && (
            <ul style={{ margin: 0, paddingLeft: 18 }}>
              {checklist.map((item, idx) => (
                <li key={`${idx}-${item}`}>{item}</li>
              ))}
            </ul>
          )}
        </div>
      );
    }
    case "approval_requested": {
      const approval = getApprovalPayload(event);
      if (!approval) return null;

      const description = getApprovalDescription(approval);
      const command = extractApprovalCommand(approval);
      const details = payloadRecord(approval.details);
      const cwd = typeof details.cwd === "string" ? details.cwd : "";
      const timeoutMs =
        typeof details.timeout === "number" && Number.isFinite(details.timeout)
          ? details.timeout
          : null;
      const timeoutLabel =
        typeof timeoutMs === "number" ? `${Math.max(1, Math.round(timeoutMs / 1000))}s` : null;

      if (command) {
        const commandPreview = buildApprovalCommandPreview(command);
        return (
          <div className="event-details">
            <div style={{ marginBottom: 6, fontWeight: 600 }}>Running command:</div>
            <div className="session-approval-code-scroll" role="region" aria-label="Command">
              <code className="session-approval-code session-approval-code--multiline">
                {commandPreview.text}
              </code>
            </div>
            {commandPreview.truncated ? (
              <div className="session-approval-preview-note">
                Preview condensed for readability. Approval still applies to the full command.
              </div>
            ) : null}
            {(cwd || timeoutLabel) && (
              <div style={{ marginTop: 8 }}>
                {cwd && <div>CWD: {cwd}</div>}
                {timeoutLabel && <div>Timeout: {timeoutLabel}</div>}
              </div>
            )}
          </div>
        );
      }

      return (
        <div className="event-details event-details-scrollable">
          {description ? (
            <div style={{ marginBottom: approval.details ? 8 : 0 }}>{description}</div>
          ) : null}
          {Boolean(approval.details) && (
            <pre>{truncateForDisplay(JSON.stringify(approval.details, null, 2), 4000)}</pre>
          )}
        </div>
      );
    }
    case "pact_receipt_verified":
    case "pact_evidence_issue": {
      const actions: unknown[] = Array.isArray(event.payload?.actions) ? event.payload.actions : [];
      const scopes: unknown[] = Array.isArray(event.payload?.scopesUsed)
        ? event.payload.scopesUsed
        : [];
      if (actions.length === 0 && scopes.length === 0 && !event.payload?.reason) return null;
      return (
        <div className="event-details">
          {actions.length > 0 && <div>{`Business actions: ${actions.map(String).join(", ")}`}</div>}
          {scopes.length > 0 && <div>{`Permissions used: ${scopes.map(String).join(", ")}`}</div>}
          {event.payload?.reason && <div>{`Note: ${String(event.payload.reason)}`}</div>}
          <div className="pact-evidence-note">
            A signed receipt proves what the business reported, not that it settled.
          </div>
        </div>
      );
    }
    case "pact_authorization_requested": {
      const scopes: Array<{ description?: unknown }> = Array.isArray(event.payload?.scopes)
        ? event.payload.scopes
        : [];
      if (scopes.length === 0) return null;
      return (
        <div className="event-details">
          <ul className="pact-event-scopes">
            {scopes.map((scope, idx) => (
              <li key={idx}>{String(scope?.description ?? "")}</li>
            ))}
          </ul>
        </div>
      );
    }
    case "input_request_created": {
      const request = event.payload?.request;
      const questions: Array<{ question?: string; options?: Array<{ label?: string }> }> =
        Array.isArray(request?.questions) ? request.questions : [];
      if (questions.length === 0) return null;
      return (
        <div className="event-details event-details-scrollable">
          <div style={{ marginBottom: 8, fontWeight: 600 }}>Pending structured prompt</div>
          <ol style={{ margin: 0, paddingLeft: 18 }}>
            {questions.map((question, idx) => (
              <li key={`${idx}-${question?.question || "q"}`}>
                <div>{question?.question || "Question"}</div>
                {Array.isArray(question?.options) && question.options.length > 0 && (
                  <div style={{ color: "var(--color-text-muted)", fontSize: 12 }}>
                    {question.options
                      .map((option) => (typeof option?.label === "string" ? option.label : ""))
                      .filter(Boolean)
                      .join(" · ")}
                  </div>
                )}
              </li>
            ))}
          </ol>
        </div>
      );
    }
    case "file_created": {
      const fcPayload = event.payload;
      const fcPath = fcPayload?.path;
      // MCP-saved images (source "mcp") are previewed inline even in summary mode.
      const fcIsScreenshot = fcPayload?.type === "screenshot" && fcPayload?.source !== "mcp";
      const fcPreviewKind = getInlinePreviewKindForGeneratedFile({
        path: fcPath,
        mimeType: fcPayload?.mimeType,
        type: fcPayload?.type,
      });

      if (fcPreviewKind === "image" && fcPath && workspacePath) {
        if (summaryMode && fcIsScreenshot) {
          return (
            <div className="event-details">
              <div style={{ fontWeight: 600, marginBottom: 4 }}>Screenshot output</div>
              <ClickableFilePath
                path={fcPath}
                workspacePath={workspacePath}
                onOpenViewer={onOpenViewer}
              />
            </div>
          );
        }
        return (
          <div className="event-details event-details-file-preview">
            <InlineImagePreview
              filePath={fcPath}
              workspacePath={workspacePath}
              onOpenViewer={onOpenViewer}
            />
          </div>
        );
      }

      if (fcPreviewKind === "model" && fcPath && workspacePath) {
        return (
          <div className="event-details event-details-file-preview">
            <React.Suspense
              fallback={<div className="model-card model-card-line">Loading 3D viewer…</div>}
            >
              <LazyModelCard path={fcPath} workspacePath={workspacePath} />
            </React.Suspense>
          </div>
        );
      }

      if (fcPreviewKind === "video" && fcPath && workspacePath) {
        return (
          <div className="event-details event-details-file-preview">
            <InlineVideoPreview
              filePath={fcPath}
              workspacePath={workspacePath}
              onOpenViewer={onOpenViewer}
            />
          </div>
        );
      }

      const fcMimeType =
        typeof fcPayload?.mimeType === "string" ? fcPayload.mimeType.toLowerCase() : "";
      const fcIsMarkdown =
        fcPayload?.type === "markdown" ||
        fcMimeType === "text/markdown" ||
        /\.md(?:own)?$/i.test(String(fcPath || "")) ||
        String(fcPayload?.language || "").toLowerCase() === "md" ||
        String(fcPayload?.language || "").toLowerCase() === "markdown";
      const fcIsDocument =
        fcPayload?.type === "pdf" ||
        fcPayload?.type === "docx" ||
        fcPayload?.type === "markdown" ||
        fcPayload?.type === "text" ||
        fcPayload?.type === "code" ||
        fcMimeType === "application/pdf" ||
        fcMimeType === "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
        fcMimeType === "text/markdown" ||
        DOCUMENT_PREVIEW_EXT_RE.test(String(fcPath || ""));

      // For markdown outputs, prefer rendered markdown over raw contentPreview syntax.
      if (fcIsMarkdown && fcPath && workspacePath) {
        return (
          <div className="event-details event-details-file-preview">
            <InlineDocumentPreview
              filePath={fcPath}
              workspacePath={workspacePath}
              onOpenViewer={onOpenViewer}
            />
          </div>
        );
      }

      // Content preview for text file writes
      if (fcPayload?.contentPreview) {
        const previewLineCount = fcPayload.contentPreview.split("\n").length;
        const fcPathString = typeof fcPath === "string" ? fcPath : "";
        const fcLanguage = String(fcPayload.language || "").toLowerCase();
        const isJsonlPreview = fcLanguage === "jsonl" || /\.jsonl$/i.test(fcPathString);
        const canRenderJsonlPreview =
          isJsonlPreview && parseJsonlPreview(fcPayload.contentPreview) !== null;
        return (
          <div className="event-details event-details-scrollable event-details-code-preview">
            <div className="code-preview-header">
              <span className="code-preview-language">{fcPayload.language || "text"}</span>
              {fcPayload.previewTruncated && (
                <span className="code-preview-truncated">
                  showing first {previewLineCount} of {fcPayload.lineCount} lines
                </span>
              )}
            </div>
            {canRenderJsonlPreview ? (
              <JsonlPreview
                content={fcPayload.contentPreview}
                truncated={Boolean(fcPayload.previewTruncated)}
              />
            ) : (
              <HighlightedCodePreview
                code={fcPayload.contentPreview}
                language={fcPayload.language}
              />
            )}
          </div>
        );
      }

      if (fcIsDocument && fcPath && workspacePath) {
        return (
          <div className="event-details event-details-file-preview">
            <InlineDocumentPreview
              filePath={fcPath}
              workspacePath={workspacePath}
              onOpenViewer={onOpenViewer}
            />
          </div>
        );
      }

      // Copy source info
      if (fcPayload?.copiedFrom) {
        return (
          <div className="event-details">
            Copied from:{" "}
            <ClickableFilePath
              path={fcPayload.copiedFrom}
              workspacePath={workspacePath}
              onOpenViewer={onOpenViewer}
            />
          </div>
        );
      }

      return null;
    }
    case "file_modified": {
      const fmPayload = event.payload;
      const fmPath = fmPayload?.path || fmPayload?.from;
      // MCP-saved images (source "mcp") are previewed inline even in summary mode.
      const fmIsScreenshot = fmPayload?.type === "screenshot" && fmPayload?.source !== "mcp";
      const fmPreviewKind = getInlinePreviewKindForGeneratedFile({
        path: fmPath,
        mimeType: fmPayload?.mimeType,
        type: fmPayload?.type,
      });

      if (fmPreviewKind === "image" && fmPath && workspacePath) {
        if (summaryMode && fmIsScreenshot) {
          return (
            <div className="event-details">
              <div style={{ fontWeight: 600, marginBottom: 4 }}>Screenshot output</div>
              <ClickableFilePath
                path={fmPath}
                workspacePath={workspacePath}
                onOpenViewer={onOpenViewer}
              />
            </div>
          );
        }
        return (
          <div className="event-details event-details-file-preview">
            <InlineImagePreview
              filePath={fmPath}
              workspacePath={workspacePath}
              onOpenViewer={onOpenViewer}
            />
          </div>
        );
      }

      if (fmPreviewKind === "video" && fmPath && workspacePath) {
        return (
          <div className="event-details event-details-file-preview">
            <InlineVideoPreview
              filePath={fmPath}
              workspacePath={workspacePath}
              onOpenViewer={onOpenViewer}
            />
          </div>
        );
      }

      // Edit diff preview
      if (fmPayload?.type === "edit" && (fmPayload?.oldPreview || fmPayload?.newPreview)) {
        const oldDiffPreview =
          typeof fmPayload.oldPreview === "string"
            ? normalizeCodeBlockTextForDisplay(fmPayload.oldPreview, "diff")
            : "";
        const newDiffPreview =
          typeof fmPayload.newPreview === "string"
            ? normalizeCodeBlockTextForDisplay(fmPayload.newPreview, "diff")
            : "";
        return (
          <div className="event-details event-details-scrollable event-details-code-preview">
            <div className="edit-diff-preview">
              {oldDiffPreview && (
                <div className="diff-line diff-removed">
                  <span className="diff-marker">-</span>
                  <pre>
                    <code>{oldDiffPreview}</code>
                  </pre>
                </div>
              )}
              {newDiffPreview && (
                <div className="diff-line diff-added">
                  <span className="diff-marker">+</span>
                  <pre>
                    <code>{newDiffPreview}</code>
                  </pre>
                </div>
              )}
            </div>
          </div>
        );
      }

      // Rename info
      if (fmPayload?.action === "rename" && fmPayload?.from && fmPayload?.to) {
        return (
          <div className="event-details">
            <ClickableFilePath
              path={fmPayload.from}
              workspacePath={workspacePath}
              onOpenViewer={onOpenViewer}
            />
            {" → "}
            <ClickableFilePath
              path={fmPayload.to}
              workspacePath={workspacePath}
              onOpenViewer={onOpenViewer}
            />
          </div>
        );
      }

      return null;
    }
    case "artifact_created": {
      const artifactPath = event.payload?.path;
      if (typeof artifactPath === "string" && artifactPath.trim().length > 0) {
        const artifactContentPreview =
          typeof event.payload?.contentPreview === "string" ? event.payload.contentPreview : "";
        if (
          artifactContentPreview &&
          /\.jsonl$/i.test(artifactPath) &&
          parseJsonlPreview(artifactContentPreview)
        ) {
          return (
            <div className="event-details event-details-scrollable event-details-code-preview">
              <div className="code-preview-header">
                <span className="code-preview-language">jsonl</span>
                {event.payload?.previewTruncated ? (
                  <span className="code-preview-truncated">preview truncated</span>
                ) : null}
              </div>
              <JsonlPreview
                content={artifactContentPreview}
                truncated={Boolean(event.payload?.previewTruncated)}
              />
            </div>
          );
        }

        const latexPair = findLatexPdfPair([event]);
        const artifactPreviewKind = getInlinePreviewKindForGeneratedFile({
          path: artifactPath,
          mimeType: event.payload?.mimeType,
          type: event.payload?.type,
        });
        const artifactMimeType =
          typeof event.payload?.mimeType === "string" ? event.payload.mimeType.toLowerCase() : "";
        const artifactIsDocument =
          artifactMimeType === "application/pdf" ||
          artifactMimeType ===
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
          artifactMimeType === "text/markdown" ||
          artifactMimeType.startsWith("text/") ||
          DOCUMENT_PREVIEW_EXT_RE.test(String(artifactPath || ""));

        if (latexPair && workspacePath) {
          return (
            <div className="event-details event-details-file-preview">
              <LatexArtifactWorkbench
                sourcePath={latexPair.sourcePath}
                pdfPath={latexPair.pdfPath}
                workspacePath={workspacePath}
                onOpenViewer={onOpenViewer}
              />
            </div>
          );
        }

        if (artifactPreviewKind === "image" && workspacePath) {
          return (
            <div className="event-details event-details-file-preview">
              <InlineImagePreview
                filePath={artifactPath}
                workspacePath={workspacePath}
                onOpenViewer={onOpenViewer}
              />
            </div>
          );
        }

        if (artifactPreviewKind === "video" && workspacePath) {
          return (
            <div className="event-details event-details-file-preview">
              <InlineVideoPreview
                filePath={artifactPath}
                workspacePath={workspacePath}
                onOpenViewer={onOpenViewer}
              />
            </div>
          );
        }

        if (artifactIsDocument && workspacePath) {
          return (
            <div className="event-details event-details-file-preview">
              <InlineDocumentPreview
                filePath={artifactPath}
                workspacePath={workspacePath}
                onOpenViewer={onOpenViewer}
              />
            </div>
          );
        }

        return (
          <div className="event-details">
            Saved artifact:{" "}
            <ClickableFilePath
              path={artifactPath}
              workspacePath={workspacePath}
              onOpenViewer={onOpenViewer}
            />
          </div>
        );
      }
      return null;
    }
    case "error":
      return (
        <div className="event-details event-details-failure">
          <TaskNotice tone="danger">
            <ErrorDiagnosisStrip
              facts={{
                message: String(event.payload.error || event.payload.message || ""),
                ...errorFactsOf(event.payload),
                providerType:
                  event.payload?.providerType ?? taskForEvent?.agentConfig?.providerType,
              }}
              taskId={event.taskId}
              canRetry={canRetryAfterError}
              reason={failureReasonForDisplay(
                formatProviderErrorForDisplay(
                  String(event.payload.error || event.payload.message || ""),
                  { task: taskForEvent },
                ),
              )}
            />
          </TaskNotice>
        </div>
      );
    default:
      return null;
  }
}

/** The facts the main process attached to an error event, for its diagnosis. */
function errorFactsOf(payload: unknown): {
  failureClass?: unknown;
  providerReason?: unknown;
  providerStatus?: unknown;
  providerType?: unknown;
} {
  const record = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
  return {
    failureClass: record.failureClass,
    providerReason: record.providerReason,
    providerStatus: record.providerStatus,
    providerType: record.providerType,
  };
}
