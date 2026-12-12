import { createHash } from "node:crypto";
import { classifyRunOutcome, type RunSnapshot } from "../shared/run-outcome";
import type { ControlPlaneFrame } from "./control-plane-client";
import { toPlainAnswerText } from "../shared/answer-surfaces/blocks";

export interface WorkspaceLike {
  id?: string;
  name?: string;
  path?: string;
}

export interface TaskLike extends Partial<RunSnapshot> {
  id?: string;
  title?: string;
  workspaceId?: string;
}

export interface ApprovalLike {
  id?: string;
  taskId?: string;
  taskTitle?: string;
  type?: string;
  description?: string;
  requestedAt?: number;
  revisionHash?: string;
  details?: unknown;
}

export function printJson(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

export function printJsonLine(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value)}\n`);
}

export function formatWorkspace(workspace: WorkspaceLike): string {
  const id = workspace.id || "unknown";
  const name = workspace.name || "Workspace";
  const workspacePath = workspace.path ? `  ${workspace.path}` : "";
  return `${id}  ${name}${workspacePath}`;
}

export function formatTask(task: TaskLike): string {
  const id = task.id || "unknown";
  const status = task.status || "unknown";
  const outcome = classifyRunOutcome({ ...task, status });
  const label = outcome.kind === "active" ? status : outcome.label;
  const title = task.title || "Untitled task";
  return `${id}  [${label}]  ${title}`;
}

export function formatApproval(approval: ApprovalLike): string {
  const id = approval.id || "unknown";
  const type = approval.type || "approval";
  const task = approval.taskTitle || approval.taskId || "unknown task";
  const description = approval.description ? `  ${approval.description}` : "";
  const details =
    approval.details === undefined
      ? ""
      : `\n  Details: ${JSON.stringify(approval.details, null, 2)}`;
  const revision =
    typeof approval.revisionHash === "string" && /^[0-9a-f]{64}$/.test(approval.revisionHash)
      ? `\n  --revision-hash ${approval.revisionHash}`
      : "\n  Revision unavailable; review this request in the app.";
  return `${id}  [${type}]  ${task}${description}${details}${revision}`;
}

export function buildTaskTitle(prompt: string): string {
  const compact = prompt.replace(/\s+/g, " ").trim();
  if (!compact) return "CLI task";
  return compact.length > 80 ? `${compact.slice(0, 77)}...` : compact;
}

export function extractArrayPayload<T>(payload: unknown, key: string): T[] {
  if (Array.isArray(payload)) return payload as T[];
  if (!payload || typeof payload !== "object") return [];
  const value = (payload as Record<string, unknown>)[key];
  return Array.isArray(value) ? (value as T[]) : [];
}

/** One follower owns one display. Suppress only the echo of the latest answer in the
 * same run. A new assistant turn, an earlier run and JSON event records stay distinct. */
export class CliAnswerDisplay {
  private lastAnswer?: { run: string; text: string };
  private lastSummary?: { run: string; text: string };
  private preview?: { run: string; digest: string; text: string; assistant: boolean };

  constructor(
    private readonly taskId: string,
    private readonly printDeferred?: (message: string, restored: boolean, runId: string) => void,
  ) {}

  static forAttachment(
    taskId: string,
    json: boolean,
    write: (
      event: { type: "result_summary"; taskId: string; runId: string; message: string },
      text: string,
    ) => void,
  ): CliAnswerDisplay {
    return new CliAnswerDisplay(taskId, (message, restored, runId) => {
      // JSON history retains every original frame, including a clipped preview.
      if (!json || restored) write({ type: "result_summary", taskId, runId, message }, message);
    });
  }

  /** Defer at most one clipped answer. History can contain both the answer
   * and the completion echo before the task snapshot arrives. */
  deferPreview(data: Record<string, unknown>, text: string, assistant: boolean): boolean {
    const digest = data.__coworkAnswerSha256;
    if (!this.printDeferred || typeof digest !== "string" || !/^[a-f0-9]{64}$/.test(digest))
      return false;
    const run = stringValue(data.taskRunId ?? data.runId) ?? this.taskId;
    if (!assistant && this.preview?.run === run && this.preview.digest === digest) return true;
    this.flushPreview();
    this.preview = { run, digest, text, assistant };
    return true;
  }

  flushPreview(summary?: unknown, runId?: unknown): void {
    const preview = this.preview;
    if (!preview) return;
    this.preview = undefined;
    const restored =
      typeof summary === "string" &&
      preview.run === (stringValue(runId) ?? this.taskId) &&
      createHash("sha256").update(summary).digest("hex") === preview.digest;
    const text = toPlainAnswerText(restored ? summary : preview.text);
    const visible = preview.assistant
      ? this.assistant(text, preview.run)
      : this.summary(text, preview.run);
    if (visible) this.printDeferred?.(visible, restored, preview.run);
  }

  /** A small history page or a reconnect may omit the final answer entirely. */
  finishAttachment(summary: unknown, runId: unknown): void {
    this.flushPreview(summary, runId);
    if (typeof summary !== "string") return;
    const text = this.summary(toPlainAnswerText(summary), runId);
    if (text) this.printDeferred?.(text, true, stringValue(runId) ?? this.taskId);
  }

  assistant(text: string, runId?: unknown): string {
    if (text.trim()) {
      this.lastAnswer = { run: stringValue(runId) ?? this.taskId, text: text.trim() };
      this.lastSummary = undefined;
    }
    return text;
  }

  summary(text: string, runId?: unknown): string | null {
    const run = stringValue(runId) ?? this.taskId;
    const visible = text.trim();
    if (!visible) return null;
    if (
      [this.lastAnswer, this.lastSummary].some(
        (entry) => entry?.run === run && entry.text === visible,
      )
    )
      return null;
    this.lastSummary = { run, text: visible };
    return text;
  }

  /** Undefined falls through to the normal progress formatter. Null skips an echoed summary. */
  event(kind: string | undefined, data: Record<string, unknown>): string | null | undefined {
    if (kind === "user_message" || kind === "task_resumed") {
      this.flushPreview();
      this.lastAnswer = undefined;
      this.lastSummary = undefined;
    }
    const runId = data.taskRunId ?? data.runId;
    if (kind === "assistant_message") {
      const message =
        stringValue(data.message) ?? stringValue(data.text) ?? stringValue(data.content);
      if (message) {
        if (this.deferPreview(data, message, true)) return null;
        this.flushPreview();
        return this.assistant(toPlainAnswerText(message), runId);
      }
    }
    if (
      kind === "task_completed" ||
      kind === "follow_up_completed" ||
      kind === "result_summary" ||
      kind === "task_status"
    ) {
      const summary = stringValue(data.resultSummary);
      if (!summary && kind === "task_status") return;
      const message = stringValue(data.message);
      if (!summary && !message) return;
      // Some transports include both a completion note and the answer in one event.
      const note = message && this.summary(toPlainAnswerText(message), runId);
      if (summary && this.deferPreview(data, summary, false)) return note || null;
      if (summary) this.flushPreview(data.resultSummary, runId);
      const result = summary && this.summary(toPlainAnswerText(summary), runId);
      return [note, result].filter(Boolean).join("\n") || null;
    }
  }
}

export function formatTaskEventFrame(
  frame: ControlPlaneFrame,
  answers?: CliAnswerDisplay,
): string | null {
  if (frame.type !== "event") return null;
  const payload =
    frame.payload && typeof frame.payload === "object"
      ? (frame.payload as Record<string, unknown>)
      : {};
  const inner =
    payload.event && typeof payload.event === "object"
      ? (payload.event as Record<string, unknown>)
      : {};
  const eventName = frame.event || "event";
  const kind =
    stringValue(payload.kind) ||
    stringValue(payload.type) ||
    stringValue(inner.kind) ||
    stringValue(inner.type);
  const eventData = asRecord(inner.payload ?? payload.payload ?? payload.event ?? payload);
  const answer = answers?.event(
    stringValue(eventData.legacyType) ??
      stringValue(inner.legacyType) ??
      stringValue(payload.legacyType) ??
      kind ??
      (eventName === "task.completed" ? "task_completed" : undefined),
    eventData,
  );
  if (answer === null) return null;
  const rawMessage =
    stringValue(payload.message) ||
    stringValue(payload.text) ||
    stringValue(payload.summary) ||
    stringValue(inner.message) ||
    stringValue(inner.text) ||
    stringValue(inner.summary) ||
    stringValue(eventData.message) ||
    stringValue(eventData.text) ||
    stringValue(eventData.resultSummary) ||
    stringValue(eventData.summary);
  // Interactive answer components print as their text version.
  const message = answer ?? (rawMessage ? toPlainAnswerText(rawMessage) : rawMessage);
  const status = stringValue(payload.status) || stringValue(inner.status);
  const taskId = stringValue(payload.taskId) || stringValue(inner.taskId);

  if (message) {
    return taskId ? `${eventName} ${taskId}: ${message}` : `${eventName}: ${message}`;
  }
  if (kind || status) {
    const label = [kind, status].filter(Boolean).join("/");
    return taskId ? `${eventName} ${taskId}: ${label}` : `${eventName}: ${label}`;
  }
  if (eventName === "heartbeat") return null;
  return taskId ? `${eventName} ${taskId}` : eventName;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

// Timeline steps, tools and groups have independent statuses. Only a task lifecycle
// event is a hint to reconcile task.get, and even that hint can belong to an old run.
function taskStatusHint(frame: ControlPlaneFrame, taskId?: string): string | undefined {
  if (frame.type !== "event" || !matchesTask(frame, taskId)) return;
  if (
    frame.event?.startsWith("task.") &&
    frame.event !== "task.event" &&
    frame.event !== "task.status"
  )
    return frame.event.slice(5);
  if (frame.event !== "task.event" && frame.event !== "task.status") return;
  const outer = asRecord(frame.payload);
  const event = asRecord(outer.event ?? outer);
  const data = asRecord(event.payload);
  const kind =
    stringValue(data.legacyType) ||
    stringValue(event.legacyType) ||
    stringValue(event.type) ||
    stringValue(event.kind);
  if (kind && kind !== "task_status") {
    if (kind.startsWith("task_")) return kind.slice(5);
    return;
  }
  if (event.stepId || event.toolCallId) return;
  return stringValue(data.status) || stringValue(event.status);
}

export function isTerminalTaskFrame(frame: ControlPlaneFrame, taskId?: string): boolean {
  const hint = taskStatusHint(frame, taskId);
  return (
    hint === "completed" || hint === "failed" || hint === "cancelled" || hint === "interrupted"
  );
}

export function isTaskStatusFrame(frame: ControlPlaneFrame, taskId?: string): boolean {
  const hint = taskStatusHint(frame, taskId);
  return (
    !!hint &&
    [
      "pending",
      "queued",
      "planning",
      "executing",
      "paused",
      "blocked",
      "resumed",
      "started",
      "completed",
      "failed",
      "cancelled",
      "interrupted",
    ].includes(hint)
  );
}

export function matchesTask(frame: ControlPlaneFrame, taskId?: string): boolean {
  if (!taskId) return true;
  const payload = asRecord(frame.payload);
  const inner = asRecord(payload.event);
  return (stringValue(payload.taskId) ?? stringValue(inner.taskId)) === taskId;
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}
