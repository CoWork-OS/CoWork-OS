/**
 * Child sessions: sessions the person asked for from inside another one ("open a new session
 * and do X"). The agent starts one with `start_session`. It is a session of its own, not a
 * sub-agent: the person can talk to it, and it keeps running when the first one ends. The link
 * back is AgentConfig.startedFrom. See docs/child-sessions.md.
 */
import { normalizeTaskProposalTitle } from "./task-proposals";

/** AgentConfig.startedFrom: the session this one was started from. */
export interface StartedFrom {
  taskId: string;
  /** "asked": the person asked for it in that chat. "suggested": started from a suggested task. */
  kind: "asked" | "suggested";
}

export const CHILD_SESSION_LIMITS = {
  titleMaxChars: 80,
  taskMinChars: 12,
  taskMaxChars: 20_000,
  contextMaxChars: 20_000,
  /** Sessions one message from the person may start. */
  perTurn: 8,
} as const;

export function isStartedFrom(value: unknown): value is StartedFrom {
  if (!value || typeof value !== "object") return false;
  const { taskId, kind } = value as Partial<StartedFrom>;
  return typeof taskId === "string" && taskId !== "" && (kind === "asked" || kind === "suggested");
}

/** The session a task was started from, or undefined. */
export function startedFromOf(
  task: { agentConfig?: { startedFrom?: unknown } | null } | null | undefined,
): StartedFrom | undefined {
  const value = task?.agentConfig?.startedFrom;
  return isStartedFrom(value) ? value : undefined;
}

const CONTEXT_HEADING = "Context from the session that started this one:";

/** The child's first prompt: what to do, then what it has to know from the first session. */
export function buildChildSessionPrompt(task: string, context?: string): string {
  const known = context?.trim();
  return known ? `${task.trim()}\n\n${CONTEXT_HEADING}\n${known}` : task.trim();
}

/** Takes a prompt from buildChildSessionPrompt apart again, to show the two parts separately. */
export function splitChildSessionPrompt(prompt: string): { task: string; context?: string } {
  const at = prompt.indexOf(`\n\n${CONTEXT_HEADING}\n`);
  if (at < 0) return { task: prompt.trim() };
  const context = prompt.slice(at + CONTEXT_HEADING.length + 3).trim();
  return { task: prompt.slice(0, at).trim(), ...(context ? { context } : {}) };
}

/** Compares titles for duplicates: case, punctuation and spacing do not count. */
export const normalizeChildSessionTitle = normalizeTaskProposalTitle;

/** Payload of the `child_session_started` event on the session that started the other one. */
export interface ChildSessionEventPayload {
  sessionTaskId: string;
  title: string;
  /** Timeline status: the event records a finished action, never a running step. */
  status: "completed";
}
