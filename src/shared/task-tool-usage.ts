import type { TaskEvent, TaskTimelinePageCursor } from "./types";

export interface ToolUsage {
  name: string;
  count: number;
  lastUsed: number;
}

/** What a session did before the part of its history that the window holds. */
export interface EarlierToolUsage {
  tools: ToolUsage[];
  /** The newest first. */
  readFiles: string[];
}

export interface EarlierToolUsageRequest {
  taskId: string;
  /** The oldest event of the loaded history. */
  before: TaskTimelinePageCursor;
}

type ToolEvent = Pick<TaskEvent, "taskId" | "timestamp" | "payload">;

/** The event types the counts below look at. */
export const TOOL_USAGE_EVENT_TYPES = [
  "tool_call",
  "tool_result",
  "tool_error",
  "task_completed",
  "task_cancelled",
  "error",
] as const;

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/** How often each tool was called, the last used first. */
export function countToolUsage<T extends ToolEvent>(
  events: readonly T[],
  typeOf: (event: T) => string,
): ToolUsage[] {
  const toolMap = new Map<string, ToolUsage>();
  const seenCalls = new Set<string>();
  const pendingCommands = new Map<string, { taskId: string; command: string; cwd?: string }>();
  // Other tools that log their own copy of a call (canvas tools, for one) do it without the
  // executor's call id while that call is still open; pair the copy with it, as for commands.
  const pendingToolCalls = new Map<string, { taskId: string; tool: string }>();

  for (const event of events) {
    const payload = asObject(event.payload);
    const type = typeOf(event);
    const callId = [payload.toolUseId, payload.callId, payload.id].find(
      (value): value is string => typeof value === "string" && value.length > 0,
    );
    const callKey = callId ? `${event.taskId}:${callId}` : undefined;
    if (type === "tool_result" || type === "tool_error") {
      if (callKey) {
        pendingCommands.delete(callKey);
        pendingToolCalls.delete(callKey);
      }
      continue;
    }
    if (type === "task_completed" || type === "task_cancelled" || type === "error") {
      for (const [key, command] of pendingCommands) {
        if (command.taskId === event.taskId) pendingCommands.delete(key);
      }
      for (const [key, call] of pendingToolCalls) {
        if (call.taskId === event.taskId) pendingToolCalls.delete(key);
      }
    }
    if (type !== "tool_call" || typeof payload.tool !== "string") {
      continue;
    }
    if (callKey) {
      if (seenCalls.has(callKey)) continue;
      seenCalls.add(callKey);
    }
    const input = asObject(payload.input);
    if (payload.tool !== "run_command") {
      if (callKey) {
        pendingToolCalls.set(callKey, { taskId: event.taskId, tool: payload.tool });
      } else {
        const pairedCall = [...pendingToolCalls].find(
          ([, call]) => call.taskId === event.taskId && call.tool === payload.tool,
        );
        if (pairedCall) {
          pendingToolCalls.delete(pairedCall[0]);
          continue;
        }
      }
    }
    if (payload.tool === "run_command") {
      if (callKey && typeof input.command === "string") {
        pendingCommands.set(callKey, {
          taskId: event.taskId,
          command: input.command,
          ...(typeof input.cwd === "string" ? { cwd: input.cwd } : {}),
        });
      } else if (!callKey && typeof payload.command === "string") {
        // Shell tools also emit a command-detail event for the executor's
        // correlated call. Count the operation once, preserving standalone
        // legacy calls and separate executions of the same command.
        const pairedCall = [...pendingCommands].find(
          ([, command]) =>
            command.taskId === event.taskId &&
            command.command === payload.command &&
            (command.cwd === undefined || command.cwd === payload.cwd),
        );
        if (pairedCall) {
          pendingCommands.delete(pairedCall[0]);
          continue;
        }
      }
    }
    const existing = toolMap.get(payload.tool);
    if (existing) {
      existing.count += 1;
      existing.lastUsed = Math.max(existing.lastUsed, event.timestamp);
    } else {
      toolMap.set(payload.tool, {
        name: payload.tool,
        count: 1,
        lastUsed: event.timestamp,
      });
    }
  }

  return [...toolMap.values()].sort((a, b) => b.lastUsed - a.lastUsed);
}

/** The files that were read, the newest first. */
export function collectReadFiles<T extends ToolEvent>(
  events: readonly T[],
  typeOf: (event: T) => string,
): string[] {
  const files = new Set<string>();
  const add = (file: string) => {
    files.delete(file);
    files.add(file);
  };
  for (const event of events) {
    const payload = asObject(event.payload);
    const input = asObject(payload.input);
    if (typeOf(event) !== "tool_call") continue;
    if (payload.tool === "read_file" && typeof input.path === "string") {
      add(input.path);
    }
    if (payload.tool === "search_files" && typeof input.path === "string") {
      add(input.path);
    }
  }
  return [...files].reverse();
}

/** The counts of two parts of one session together. */
export function mergeToolUsage(first: ToolUsage[], second: ToolUsage[]): ToolUsage[] {
  const merged = new Map(first.map((tool) => [tool.name, tool]));
  for (const tool of second) {
    const other = merged.get(tool.name);
    merged.set(
      tool.name,
      other
        ? {
            name: tool.name,
            count: other.count + tool.count,
            lastUsed: Math.max(other.lastUsed, tool.lastUsed),
          }
        : tool,
    );
  }
  return [...merged.values()].sort((a, b) => b.lastUsed - a.lastUsed);
}
