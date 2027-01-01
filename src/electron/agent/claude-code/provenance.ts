/**
 * Who started a Claude Code turn. Only the desktop app's own window can issue a permit, one per
 * task or message the person sends or resumes, and each turn uses one up. Every other way into the daemon
 * (schedules, channels, bots, heartbeat, remote and web clients, the headless daemon, automatic
 * retries, resuming after a restart) has no permit, so its turn is refused.
 *
 * One exception, which the person switches on in that window for one Studio project and which is off
 * by default: messages of the crew may start its agents. The Studio then issues a permit for exactly
 * the turn that its limits let through (`permitProjectTask`, `permitProjectMessage`).
 *
 * Kept in memory on purpose: a permit must not outlive the app that the person was sitting at.
 */
import { createHash } from "node:crypto";

const MAX_PERMITS = 500;
const PERMIT_LIFETIME_MS = 24 * 60 * 60 * 1000;

interface Permit {
  /** A message is known by its text and by its id; using either uses up the permit. */
  keys: string[];
  expiresAt: number;
  /** The Studio project whose switch allows this start. */
  projectId?: string;
}

const digest = (text: string) => createHash("sha256").update(text.trim()).digest("hex");

const startKey = (taskId: string) => JSON.stringify(["start", taskId]);
const resumeKey = (taskId: string) => JSON.stringify(["resume", taskId]);
const messageKey = (taskId: string, text: string) =>
  JSON.stringify(["message", taskId, digest(text)]);
const messageIdKey = (taskId: string, messageId: string) =>
  JSON.stringify(["message-id", taskId, messageId]);
const projectTaskKey = (taskId: string) => JSON.stringify(["project-start", taskId]);
const projectMessageKey = (taskId: string, messageId: string) =>
  JSON.stringify(["project-message", taskId, messageId]);
const briefKey = (parentTaskId: string, brief: string) =>
  JSON.stringify(["brief", parentTaskId, digest(brief)]);

export class ClaudeCodeTurnPermits {
  private permits: Permit[] = [];
  private readonly personStarted = new Set<string>();

  constructor(private readonly now: () => number = Date.now) {}

  private issue(...keys: string[]): void {
    this.add({ keys });
  }

  private add(permit: Omit<Permit, "expiresAt">): void {
    this.permits.push({ ...permit, expiresAt: this.now() + PERMIT_LIFETIME_MS });
    if (this.permits.length > MAX_PERMITS) this.permits = this.permits.slice(-MAX_PERMITS);
  }

  private take(...keys: string[]): boolean {
    const now = this.now();
    this.permits = this.permits.filter((permit) => permit.expiresAt > now);
    const index = this.permits.findIndex((permit) => permit.keys.some((key) => keys.includes(key)));
    if (index < 0) return false;
    this.permits.splice(index, 1);
    return true;
  }

  /** The person created this task in the desktop window. */
  permitTask(taskId: string): void {
    this.personStarted.add(taskId);
    this.issue(startKey(taskId));
  }

  /** The person sent this message to this task from the desktop window. */
  permitMessage(taskId: string, message: string, messageId?: string): void {
    this.personStarted.add(taskId);
    this.issue(
      messageKey(taskId, message),
      ...(messageId ? [messageIdKey(taskId, messageId)] : []),
    );
  }

  /** Whether this message may still start a turn because the person sent it from the window. */
  hasMessage(taskId: string, message: string, messageId?: string): boolean {
    const now = this.now();
    const wanted = [
      messageKey(taskId, message),
      ...(messageId ? [messageIdKey(taskId, messageId)] : []),
    ];
    return this.permits.some(
      (permit) => permit.expiresAt > now && permit.keys.some((key) => wanted.includes(key)),
    );
  }

  /** The person pressed Resume on this task in the desktop window. */
  permitResume(taskId: string): void {
    this.personStarted.add(taskId);
    this.issue(resumeKey(taskId));
  }

  /** Whether the person's Resume is still waiting to be carried out. */
  hasResume(taskId: string): boolean {
    const now = this.now();
    const key = resumeKey(taskId);
    return this.permits.some((permit) => permit.expiresAt > now && permit.keys.includes(key));
  }

  takeResume(taskId: string): boolean {
    return this.take(resumeKey(taskId));
  }

  /** The person started this task, or wrote in it, in the desktop window since it opened. */
  isPersonStarted(taskId: string): boolean {
    return this.personStarted.has(taskId);
  }

  /** The person approved this exact brief on a card in a task they started here. */
  permitBrief(parentTaskId: string, brief: string): boolean {
    if (!this.personStarted.has(parentTaskId)) return false;
    this.issue(briefKey(parentTaskId, brief));
    return true;
  }

  takeTask(task: { id: string; parentTaskId?: string; prompt: string }): boolean {
    return task.parentTaskId
      ? this.take(briefKey(task.parentTaskId, task.prompt))
      : this.take(startKey(task.id));
  }

  /**
   * A message of the crew starts this task, in a project where the person allowed that. Such a task
   * does not count as started by the person, so an agent in it can't hand on a brief.
   */
  permitProjectTask(taskId: string, projectId: string): void {
    this.add({ keys: [projectTaskKey(taskId)], projectId });
  }

  /** Whether the project still lets this task start. */
  hasProjectTask(taskId: string): boolean {
    const now = this.now();
    const key = projectTaskKey(taskId);
    return this.permits.some((permit) => permit.expiresAt > now && permit.keys.includes(key));
  }

  takeProjectTask(taskId: string): boolean {
    return this.take(projectTaskKey(taskId));
  }

  /** As `permitProjectTask`, for messages handed to a task that exists. Known only by the id. */
  permitProjectMessage(taskId: string, messageId: string, projectId: string): void {
    this.add({ keys: [projectMessageKey(taskId, messageId)], projectId });
  }

  takeProjectMessage(taskId: string, messageId: string): boolean {
    return this.take(projectMessageKey(taskId, messageId));
  }

  /** The person switched it off: starts of this project that still wait in a queue are refused. */
  revokeProject(projectId: string): void {
    this.permits = this.permits.filter((permit) => permit.projectId !== projectId);
  }

  /** Deleting a queued message must leave other permits for identical text intact. */
  revokeMessage(taskId: string, messageId: string): void {
    this.take(messageIdKey(taskId, messageId));
  }

  takeMessage(taskId: string, message: string, messageId?: string): boolean {
    return this.take(
      messageKey(taskId, message),
      ...(messageId ? [messageIdKey(taskId, messageId)] : []),
    );
  }
}

export const claudeCodeTurnPermits = new ClaudeCodeTurnPermits();

/** Only a message the person sent from the window may join a running turn. */
export function canAddToClaudeCodeTurn(
  taskId: string,
  followUp: {
    message: string;
    messageId?: string;
    messageSource?: string;
    surfaceOrigin?: unknown;
    agentConfigOverride?: unknown;
  },
  permits: Pick<ClaudeCodeTurnPermits, "hasMessage"> = claudeCodeTurnPermits,
): boolean {
  return (
    followUp.messageSource !== "agent" &&
    !followUp.surfaceOrigin &&
    !followUp.agentConfigOverride &&
    permits.hasMessage(taskId, followUp.message, followUp.messageId)
  );
}
