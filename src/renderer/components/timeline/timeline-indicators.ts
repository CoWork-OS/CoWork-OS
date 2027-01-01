import type { TaskEvent } from "../../../shared/types";
import type { LucideIcon } from "lucide-react";
import {
  AlertTriangle,
  Check,
  Circle,
  CircleStop,
  FileOutput,
  FileText,
  Link2,
  ListTree,
  Loader2,
  Package,
  Play,
  RotateCcw,
  Search,
  ShieldCheck,
  SquareTerminal,
  Wrench,
} from "lucide-react";
import { BotIcon } from "../BotGlyph";
import { getEffectiveTaskEventType } from "../../utils/task-event-compat";
import { isSkillToolName } from "../../utils/timeline-tool-labels";
import { ACTIVITY_ICONS, activityIconKindForTool } from "./activity-icons";

export type TimelineIndicatorTone = "neutral" | "active" | "success" | "warning" | "error";

export interface TimelineIndicatorSpec {
  icon: LucideIcon;
  tone: TimelineIndicatorTone;
  spin?: boolean;
  label: string;
}

function asObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return value as Record<string, unknown>;
}

function resolveStage(payload: unknown): string {
  const obj = asObject(payload);
  const raw = typeof obj.stage === "string" ? obj.stage.trim().toUpperCase() : "";
  return raw;
}

function resolveGroupLabel(payload: unknown): string {
  const obj = asObject(payload);
  const raw = typeof obj.groupLabel === "string" ? obj.groupLabel.trim() : "";
  return raw;
}

function isSkillReadToolEvent(event: TaskEvent): boolean {
  const effectiveType = getEffectiveTaskEventType(event);
  if (effectiveType !== "tool_call" && effectiveType !== "tool_result") return false;

  const payload = asObject(event.payload);
  const tool = typeof payload.tool === "string" ? payload.tool.trim() : "";
  if (isSkillToolName(tool)) return true;

  if (tool !== "read_file" && tool !== "read_files") return false;
  const input = asObject(payload.input);
  const result = asObject(payload.result);
  const path =
    (typeof input.path === "string" && input.path.trim()) ||
    (typeof result.path === "string" && result.path.trim()) ||
    "";
  if (/\/?SKILL\.md$/i.test(path)) return true;

  if (Array.isArray(result.files)) {
    return result.files.some((entry) => {
      const obj = asObject(entry);
      return typeof obj.path === "string" && /\/?SKILL\.md$/i.test(obj.path.trim());
    });
  }

  return false;
}

export function resolveTimelineGroupId(event: TaskEvent): string | null {
  if (typeof event.groupId === "string" && event.groupId.trim().length > 0) {
    return event.groupId.trim();
  }
  const payload = asObject(event.payload);
  if (typeof payload.groupId === "string" && payload.groupId.trim().length > 0) {
    return payload.groupId.trim();
  }
  return null;
}

export function shouldShowTimelineBranchStub(event: TaskEvent): boolean {
  const groupId = resolveTimelineGroupId(event);
  if (!groupId) return false;
  return !groupId.toLowerCase().startsWith("stage:");
}

export interface ResolveTimelineIndicatorOptions {
  /** When true, past progress events show as completed (no spinner) instead of in-progress */
  isTaskCompleted?: boolean;
  /** When true, later activity follows the event, so a stage it started is no longer running. */
  isPast?: boolean;
  /** When true, the plan step that the event started has finished. */
  isStepDone?: boolean;
}

export function resolveTimelineIndicator(
  event: TaskEvent,
  options?: ResolveTimelineIndicatorOptions,
): TimelineIndicatorSpec {
  const effectiveType = getEffectiveTaskEventType(event);
  const isTaskCompleted = options?.isTaskCompleted ?? false;

  if (event.type === "timeline_group_started") {
    if (isTaskCompleted || options?.isPast) {
      return { icon: Check, tone: "success", label: "Stage completed" };
    }
    const stage = resolveStage(event.payload);
    const groupLabel = resolveGroupLabel(event.payload);
    const isSubStage = groupLabel && groupLabel.toUpperCase() !== stage;
    const subStageLabel = isSubStage ? groupLabel : null;
    switch (stage) {
      case "DISCOVER":
        return { icon: Search, tone: "active", label: subStageLabel ?? "Discover stage started" };
      case "BUILD":
        return {
          icon: SquareTerminal,
          tone: "active",
          label: subStageLabel ?? "Build stage started",
        };
      case "VERIFY":
        return {
          icon: ShieldCheck,
          tone: "active",
          label: subStageLabel ?? "Verify stage started",
        };
      case "FIX":
        return { icon: Wrench, tone: "active", label: subStageLabel ?? "Fix stage started" };
      case "DELIVER":
        return { icon: Package, tone: "active", label: subStageLabel ?? "Deliver stage started" };
      default:
        return {
          icon: Loader2,
          tone: "active",
          spin: true,
          label: subStageLabel ?? "Group started",
        };
    }
  }

  if (event.type === "timeline_group_finished") {
    const payload = asObject(event.payload);
    const status = event.status ?? payload.status;
    if (status === "cancelled") {
      return { icon: AlertTriangle, tone: "error", label: "Group cancelled" };
    }
    if (status === "failed" || status === "blocked") {
      return { icon: AlertTriangle, tone: "error", label: "Group failed" };
    }
    return { icon: Check, tone: "success", label: "Group finished" };
  }

  if (event.type === "timeline_error") {
    const payload = asObject(event.payload);
    const legacyType =
      typeof event.legacyType === "string"
        ? event.legacyType
        : typeof payload.legacyType === "string"
          ? payload.legacyType
          : "";
    // A write that timed out or lost its connection may have taken effect: not a plain failure.
    if (legacyType === "tool_error" && payload.outcome === "unknown") {
      return { icon: AlertTriangle, tone: "warning", label: "Outcome unknown" };
    }
    return {
      icon: AlertTriangle,
      tone: "error",
      label: legacyType === "tool_error" ? "Tool error" : "Error",
    };
  }

  if (effectiveType === "verification_started") {
    return { icon: ShieldCheck, tone: "active", label: "Verification started" };
  }

  if (effectiveType === "verification_passed") {
    return { icon: ShieldCheck, tone: "success", label: "Verification passed" };
  }

  if (
    effectiveType === "verification_failed" ||
    effectiveType === "verification_pending_user_action"
  ) {
    return { icon: ShieldCheck, tone: "warning", label: "Verification requires attention" };
  }

  if (effectiveType === "approval_requested") {
    return { icon: ShieldCheck, tone: "warning", label: "Approval requested" };
  }

  if (effectiveType === "approval_granted") {
    return { icon: ACTIVITY_ICONS.approval.icon, tone: "neutral", label: "Approved" };
  }

  if (effectiveType === "input_request_created") {
    return { icon: ACTIVITY_ICONS.wait.icon, tone: "neutral", label: "Waiting for input" };
  }

  if (effectiveType === "retry_started") {
    return { icon: RotateCcw, tone: "active", label: "Retry started" };
  }

  if (effectiveType === "task_interrupted") {
    return { icon: CircleStop, tone: "warning", label: "Stopped" };
  }

  if (effectiveType === "task_resumed") {
    return { icon: Play, tone: "neutral", label: "Resumed" };
  }

  if (effectiveType === "context_compaction_started") {
    return {
      icon: ListTree,
      tone: "active",
      spin: true,
      label: "Context automatically compacting",
    };
  }

  if (effectiveType === "context_compaction_completed" || effectiveType === "context_summarized") {
    return { icon: ListTree, tone: "success", label: "Context automatically compacted" };
  }

  if (effectiveType === "context_compaction_failed") {
    return { icon: ListTree, tone: "error", label: "Context compaction failed" };
  }

  if (isSkillReadToolEvent(event)) {
    const completed = effectiveType === "tool_result" || isTaskCompleted;
    return {
      icon: Package,
      tone: completed ? "success" : "active",
      label: completed ? "Skill read" : "Reading skill",
    };
  }

  if (
    event.type === "timeline_step_finished" &&
    (event.status === "failed" || event.status === "blocked")
  ) {
    return { icon: AlertTriangle, tone: "error", label: "Step failed" };
  }

  if (event.type === "timeline_step_finished" && event.status === "cancelled") {
    return { icon: AlertTriangle, tone: "error", label: "Step cancelled" };
  }

  if (effectiveType === "step_failed" || effectiveType === "error") {
    return { icon: AlertTriangle, tone: "error", label: "Error" };
  }

  if (
    event.type === "timeline_step_finished" &&
    (event.status === "completed" || event.status === "skipped")
  ) {
    return { icon: Check, tone: "success", label: "Step completed" };
  }

  if (effectiveType === "step_completed" || effectiveType === "task_completed") {
    return { icon: Check, tone: "success", label: "Completed" };
  }

  if (
    // A tool's result is the end of that tool, whatever carries it, and a follow-up that was
    // queued or started is a note of what happened, not work that goes on.
    (event.type === "timeline_step_updated" &&
      effectiveType !== "tool_result" &&
      effectiveType !== "agent_follow_up_scheduled" &&
      effectiveType !== "agent_follow_up_started") ||
    effectiveType === "progress_update" ||
    effectiveType === "executing"
  ) {
    if (isTaskCompleted) {
      return { icon: Check, tone: "success", label: "Completed" };
    }
    return { icon: Loader2, tone: "active", spin: true, label: "In progress" };
  }

  if (event.type === "timeline_step_started" || effectiveType === "step_started") {
    if (isTaskCompleted || options?.isStepDone) {
      return { icon: Check, tone: "success", label: "Step completed" };
    }
    return options?.isPast
      ? { icon: Circle, tone: "neutral", label: "Step started" }
      : { icon: Loader2, tone: "active", spin: true, label: "Step started" };
  }

  if (event.type === "timeline_evidence_attached" || effectiveType === "citations_collected") {
    return { icon: Link2, tone: "neutral", label: "Evidence attached" };
  }

  if (effectiveType === "artifact_created") {
    return { icon: FileOutput, tone: "neutral", label: "File created" };
  }

  if (
    effectiveType === "file_created" ||
    effectiveType === "file_modified" ||
    effectiveType === "file_deleted"
  ) {
    return { icon: FileText, tone: "neutral", label: "File change" };
  }

  if (effectiveType === "agent_spawn_requested") {
    return { icon: BotIcon, tone: "active", label: "Creating an agent" };
  }

  if (effectiveType === "agent_spawned") {
    return { icon: BotIcon, tone: "neutral", label: "Created an agent" };
  }

  if (effectiveType === "agent_failed") {
    return { icon: BotIcon, tone: "error", label: "Agent failed" };
  }

  if (effectiveType === "agent_completed") {
    return { icon: BotIcon, tone: "success", label: "Agent finished" };
  }

  if (
    effectiveType === "agent_message" ||
    effectiveType === "agent_follow_up_scheduled" ||
    effectiveType === "agent_follow_up_started"
  ) {
    return { icon: BotIcon, tone: "neutral", label: "Agent message" };
  }

  if (
    effectiveType === "agent_interrupt_requested" ||
    effectiveType === "agent_interrupt_confirmed"
  ) {
    return { icon: BotIcon, tone: "warning", label: "Agent interruption" };
  }

  if (effectiveType === "tool_call" || effectiveType === "tool_result") {
    const tool = asObject(event.payload).tool;
    const { icon, label } =
      ACTIVITY_ICONS[activityIconKindForTool(typeof tool === "string" ? tool.trim() : "")];
    return { icon, tone: "neutral", label };
  }

  return { icon: Circle, tone: "neutral", label: "Event" };
}
