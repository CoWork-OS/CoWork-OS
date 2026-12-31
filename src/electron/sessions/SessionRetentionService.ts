import type { Task, TaskEvent, Workspace } from "../../shared/types";
import { classifyRunOutcome, type RunOutcome } from "../../shared/run-outcome";
import { isActiveTaskStatus, isIdleFork, isTerminalTaskStatus } from "../../shared/task-status";
import {
  TaskEventRepository,
  TaskStore,
  TaskSessionMetadataStore,
  type TaskSessionMetadata,
  type SessionSummaryTask,
  type SessionUsageEvent,
  WorkspaceStore,
} from "../database/repositories";
import {
  QueuedAttachmentStore,
  type QueuedAttachmentRecord,
  type QueuedAttachmentRef,
} from "../agent/runtime/queued-attachment-store";
import { isLocalTaskNode } from "../../shared/attention";
import { createLogger } from "../utils/logger";

type SessionPayload = Record<string, unknown>;
const logger = createLogger("SessionRetentionService");

const QUEUED_ATTACHMENT_ORPHAN_GRACE_MS = 24 * 60 * 60 * 1000;
/**
 * Archiving hides a session from every list but does not stop it, so a session with running work
 * would keep working (and could ask for approval) where nobody sees it. A fork waiting for its next
 * message is pending but idle.
 */
function hasRunningWork(rows: readonly Pick<Task, "status" | "branchFromTaskId">[]): boolean {
  return rows.some((task) => isActiveTaskStatus(task.status) && !isIdleFork(task));
}

const MAX_SESSION_LIMIT = 10_000;

export interface TaskSessionSummary {
  id: string;
  title: string;
  count: number;
  latestStatus: Task["status"];
  latestOutcome: RunOutcome;
  createdAt: number;
  updatedAt: number;
  terminal: boolean;
  pinned: boolean;
  archivedAt?: number;
  sources: string[];
  workspaces: string[];
  cwdValues: string[];
  providers: string[];
  models: string[];
  endReasons: string[];
  toolCallCount: number;
  totalTokens: number;
  totalCost: number;
}

type SessionDetails = Omit<TaskSessionSummary, keyof ReturnType<typeof summarizeEvents>>;

export interface SessionRetentionFilters {
  limit?: number;
  includeArchived?: boolean;
  all?: boolean;
  olderThanMs?: number;
  newerThanMs?: number;
  afterMs?: number;
  beforeMs?: number;
  title?: string;
  source?: string;
  cwd?: string;
  provider?: string;
  model?: string;
  endReason?: string;
  minTokens?: number;
  maxTokens?: number;
  minCost?: number;
  maxCost?: number;
  /** Only archived sessions, archived before this long ago (cleanup of old archived sessions). */
  archivedOlderThanMs?: number;
}

export interface SessionPruneResult {
  dryRun: boolean;
  deleted: boolean;
  sessions: TaskSessionSummary[];
  sessionCount: number;
  taskCount: number;
  skippedActive: number;
  skippedPinned: number;
  deletedTaskIds: string[];
  /** Tasks whose deletion failed; they are left in place for the next run. */
  failedTaskIds: string[];
}

/** Sessions automatic archiving leaves alone: a panel's own session and side chats. */
const AUTO_ARCHIVE_SKIPPED_SOURCES = new Set(["managed_agent_panel", "side_chat"]);

export class SessionRetentionService {
  constructor(
    private readonly taskRepo: TaskStore,
    private readonly eventRepo: TaskEventRepository,
    private readonly metadataRepo: TaskSessionMetadataStore,
    private readonly workspaceRepo?: WorkspaceStore,
    private queuedAttachmentStore?: QueuedAttachmentStore,
  ) {}

  listSessions(filters: SessionRetentionFilters = {}): TaskSessionSummary[] {
    const limit = normalizeLimit(filters.limit, 1000);
    const candidates = this.sessionCandidates(filters);
    const summaries: TaskSessionSummary[] = [];
    // Keep sessions intact. Usage filters may reject the entire first page, so
    // continue in bounded batches until enough sessions actually match.
    let offset = 0;
    while (offset < candidates.length) {
      // Once a filter has rejected a session, fetch at least 50 at a time
      // to avoid issuing one query per session for a small requested limit.
      const minimum = summaries.length < offset ? 50 : 1;
      const batchSize = Math.min(500, Math.max(minimum, limit - summaries.length));
      const batch = candidates.slice(offset, offset + batchSize);
      offset += batch.length;
      const eventsByTaskId = groupEventsByTaskId(
        this.eventRepo.findSessionUsageEvents(
          batch.flatMap(({ rows }) => rows.map((task) => task.id)),
        ),
      );
      for (const { details, rows } of batch) {
        const stats = summarizeEvents(rows, eventsByTaskId);
        if (!matchesSetFilter(stats.providers, filters.provider)) continue;
        if (!matchesSetFilter(stats.models, filters.model)) continue;
        if (!matchesNumberMinMax(stats.totalTokens, filters.minTokens, filters.maxTokens)) continue;
        if (!matchesNumberMinMax(stats.totalCost, filters.minCost, filters.maxCost)) continue;
        summaries.push({ ...details, ...stats });
        if (summaries.length === limit) return summaries;
      }
    }
    return summaries;
  }

  tasksForSession(sessionId: string, limit?: number): Task[] {
    const normalizedSessionId = String(sessionId || "").trim();
    if (!normalizedSessionId) return [];
    const lineage = this.taskRepo.findBySessionId(normalizedSessionId, limit);
    if (lineage.length > 0) return lineage;
    const single = this.taskRepo.findById(normalizedSessionId);
    return single ? [single] : [];
  }

  archiveSession(sessionId: string): { metadata: TaskSessionMetadata; taskCount: number } {
    const rows = this.tasksForSession(sessionId);
    if (rows.length === 0) {
      throw new Error(`Session not found: ${sessionId}`);
    }
    if (hasRunningWork(rows)) {
      throw new Error("This session is still running. Stop it or let it finish, then archive it.");
    }
    return {
      metadata: this.metadataRepo.archive(sessionId),
      taskCount: rows.length,
    };
  }

  /** Brings an archived session back to the sidebar; its tasks were never touched. */
  unarchiveSession(sessionId: string): { metadata: TaskSessionMetadata; taskCount: number } {
    const rows = this.tasksForSession(sessionId);
    if (rows.length === 0) {
      throw new Error(`Session not found: ${sessionId}`);
    }
    return {
      metadata: this.metadataRepo.unarchive(sessionId),
      taskCount: rows.length,
    };
  }

  /**
   * Archives every unarchived session in a workspace. The sidebar only holds a
   * page of a project's sessions, so archiving from its loaded rows would leave
   * the rest behind.
   */
  archiveWorkspaceSessions(
    workspaceId: string,
    options: { excludeSources?: Array<NonNullable<Task["source"]>> } = {},
  ): { sessionCount: number; skippedRunning: number } {
    const tasks = this.taskRepo.findSidebarSummaries(MAX_SESSION_LIMIT, 0, {
      workspaceId,
      includeArchivedSessions: false,
      excludeBotConversations: true,
      excludeSources: options.excludeSources,
    });
    const sessionIds = [
      ...new Set(
        tasks
          .filter((task) => !task.parentTaskId && isLocalTaskNode(task.targetNodeId))
          .map((task) => task.sessionId || task.id),
      ),
    ];
    const activity = this.taskRepo.findSessionActivityTasks(sessionIds);
    const idle = sessionIds.filter(
      (id) => !hasRunningWork(activity.get(id.trim()) ?? this.tasksForSession(id)),
    );
    return {
      sessionCount: this.metadataRepo.archiveMany(idle),
      skippedRunning: sessionIds.length - idle.length,
    };
  }

  /**
   * Archives sessions with no activity for `olderThanMs`: never a pinned or running one, a bot
   * conversation, or a panel's own session. With `dryRun`, only counts them.
   */
  archiveInactiveSessions(options: { olderThanMs: number; dryRun?: boolean }): {
    sessionCount: number;
    sessionIds: string[];
  } {
    const cutoff = Date.now() - options.olderThanMs;
    // Archival eligibility does not depend on usage or tool events.
    const candidates = this.sessionCandidates({})
      .slice(0, MAX_SESSION_LIMIT)
      .filter(
        ({ details: session }) =>
          !session.archivedAt &&
          !session.pinned &&
          session.terminal &&
          session.updatedAt < cutoff &&
          !session.sources.some((source) => AUTO_ARCHIVE_SKIPPED_SOURCES.has(source)),
      );
    const ids = candidates.map(({ details }) => details.id);
    const activity = this.taskRepo.findSessionActivityTasks(ids);
    const sessionIds = ids.filter((sessionId) => {
      const tasks = activity.get(sessionId.trim()) ?? this.tasksForSession(sessionId);
      return (
        tasks.length > 0 &&
        !hasRunningWork(tasks) &&
        !tasks.some((task) => task.agentConfig?.botConversation === true)
      );
    });
    if (!options.dryRun && sessionIds.length > 0) this.metadataRepo.archiveMany(sessionIds);
    return { sessionCount: sessionIds.length, sessionIds };
  }

  renameSession(sessionId: string, name: string): TaskSessionMetadata {
    const rows = this.tasksForSession(sessionId, 1);
    if (rows.length === 0) {
      throw new Error(`Session not found: ${sessionId}`);
    }
    return this.metadataRepo.rename(sessionId, name);
  }

  async pruneSessions(
    filters: SessionRetentionFilters,
    options: {
      dryRun?: boolean;
      /** Capture cleanup metadata only; must not delete files or other resources. */
      prepareTaskDeletion?: (task: Task) => Promise<void> | void;
      /** Runs after the task row is deleted, e.g. to remove its transcript files. */
      onTaskDeleted?: (task: Task) => Promise<void> | void;
    } = {},
  ): Promise<SessionPruneResult> {
    const summaries = this.listSessions({
      ...filters,
      limit: filters.limit ?? 10000,
      includeArchived: filters.includeArchived,
    });
    const candidates = summaries.filter((session) => this.isPruneCandidate(session, filters));
    const taskCount = candidates.reduce((sum, session) => sum + session.count, 0);
    const result: SessionPruneResult = {
      dryRun: options.dryRun === true,
      deleted: false,
      sessions: candidates,
      sessionCount: candidates.length,
      taskCount,
      skippedActive: summaries.filter((session) => !session.terminal).length,
      skippedPinned: summaries.filter((session) => session.pinned).length,
      deletedTaskIds: [],
      failedTaskIds: [],
    };

    if (options.dryRun === true) return result;
    if (candidates.length === 0) {
      this.cleanupOrphanedQueuedAttachments();
      return result;
    }

    const deletedSessions: TaskSessionSummary[] = [];
    for (const session of candidates) {
      const tasks = this.tasksForSession(session.id);
      if (tasks.some((task) => !isTerminalTaskStatus(task.status))) {
        result.skippedActive += 1;
        continue;
      }
      if (tasks.some((task) => task.pinned === true)) {
        result.skippedPinned += 1;
        continue;
      }
      // Bot conversations are kept when cleaning up archived sessions.
      if (
        typeof filters.archivedOlderThanMs === "number" &&
        tasks.some((task) => task.agentConfig?.botConversation === true)
      ) {
        continue;
      }
      let sessionFullyDeleted = true;
      for (const task of tasks) {
        // Resource deletion runs only after the guarded database deletion.
        // Preparation may await metadata; deleteIfSessionPrunable rechecks the
        // whole lineage under the write lock after it settles.
        // One task that cannot be deleted (a foreign key, a locked file) must not abort
        // the whole retention run; it is reported and retried on the next run.
        try {
          const queuedAttachmentRefs = this.captureQueuedAttachmentRefs(task.id);
          await options.prepareTaskDeletion?.(task);
          const outcome = this.taskRepo.deleteIfSessionPrunable(task.id, session.id);
          if (outcome !== "deleted") {
            sessionFullyDeleted = false;
            if (outcome === "active") result.skippedActive += 1;
            if (outcome === "pinned") result.skippedPinned += 1;
            break;
          }
          this.releaseQueuedAttachmentRefs(task.id, queuedAttachmentRefs);
          result.deletedTaskIds.push(task.id);
        } catch (error) {
          sessionFullyDeleted = false;
          result.failedTaskIds.push(task.id);
          logger.warn(`Session retention could not delete task ${task.id}:`, error);
          continue;
        }
        try {
          await options.onTaskDeleted?.(task);
        } catch (error) {
          logger.warn(`Session retention cleanup after deleting task ${task.id} failed:`, error);
        }
      }
      // Keep the session's metadata (pin/archive state) while any of its tasks remain.
      if (sessionFullyDeleted && this.tasksForSession(session.id).length === 0) {
        this.metadataRepo.delete(session.id);
        deletedSessions.push(session);
      }
    }

    // A process can die after persist() and before the receipt event is
    // committed. Sweep only old, complete manifests whose owner has no
    // authoritative receipt reference. Referenced records remain retained,
    // including queued and delivered receipts, even when their task is not a
    // current prune candidate.
    this.cleanupOrphanedQueuedAttachments();

    result.sessions = deletedSessions;
    result.sessionCount = deletedSessions.length;
    result.taskCount = result.deletedTaskIds.length;
    result.deleted = result.deletedTaskIds.length > 0;
    return result;
  }

  /**
   * Remove crash-left records after a conservative grace period. The event
   * repository is the authority for ownership; failures retain everything.
   */
  cleanupOrphanedQueuedAttachments(now = Date.now()): number {
    let store: QueuedAttachmentStore;
    try {
      store = this.getQueuedAttachmentStore();
      const cutoffMs = now - QUEUED_ATTACHMENT_ORPHAN_GRACE_MS;
      const authoritativeKeys = this.collectAuthoritativeAttachmentKeys();
      let removed =
        store.cleanupStaleTemporaryFiles(cutoffMs) +
        store.cleanupOrphanedContentFiles(
          cutoffMs,
          (key) => authoritativeKeys === undefined || authoritativeKeys.has(key),
        );
      const records = store.listRecords();
      for (const record of records) {
        if (record.mtimeMs >= cutoffMs) continue;
        if (this.hasAuthoritativeReceiptReference(record)) continue;
        store.release(record.taskId, record.messageId, [record.ref]);
        removed += 1;
      }
      return removed;
    } catch {
      // A malformed/symlinked record or an unavailable DB must never turn
      // maintenance into destructive best-effort deletion.
      return 0;
    }
  }

  private getQueuedAttachmentStore(): QueuedAttachmentStore {
    return (this.queuedAttachmentStore ??= new QueuedAttachmentStore());
  }

  private captureQueuedAttachmentRefs(taskId: string): Array<{
    messageId: string;
    refs: QueuedAttachmentRef[];
  }> {
    const captured: Array<{ messageId: string; refs: QueuedAttachmentRef[] }> = [];
    let events: TaskEvent[];
    try {
      events = this.eventRepo.findByTaskId(taskId);
    } catch {
      return captured;
    }
    for (const event of events) {
      const payload = event.payload as Record<string, unknown> | undefined;
      const messageId = typeof payload?.messageId === "string" ? payload.messageId.trim() : "";
      if (!messageId || !Array.isArray(payload?.queuedAttachmentRefs)) continue;
      try {
        const refs = this.getQueuedAttachmentStore().validateRefs(
          taskId,
          messageId,
          payload.queuedAttachmentRefs,
        );
        if (refs.length > 0) captured.push({ messageId, refs });
      } catch {
        // Invalid receipt metadata cannot authorize deletion. The record is
        // retained for the conservative orphan path.
      }
    }
    return captured;
  }

  private releaseQueuedAttachmentRefs(
    taskId: string,
    captured: Array<{ messageId: string; refs: QueuedAttachmentRef[] }>,
  ): void {
    for (const entry of captured) {
      try {
        this.getQueuedAttachmentStore().release(taskId, entry.messageId, entry.refs);
      } catch {
        // Task deletion is already durable; orphan cleanup can retry safely.
      }
    }
  }

  private hasAuthoritativeReceiptReference(record: QueuedAttachmentRecord): boolean {
    let events: TaskEvent[];
    try {
      events = this.eventRepo.findByTaskId(record.taskId);
    } catch {
      return true;
    }
    return events.some((event) => {
      const payload = event.payload as Record<string, unknown> | undefined;
      if (!Array.isArray(payload?.queuedAttachmentRefs)) return false;
      return payload.queuedAttachmentRefs.some(
        (entry) =>
          Boolean(entry && typeof entry === "object" && !Array.isArray(entry)) &&
          (entry as Record<string, unknown>).key === record.ref.key,
      );
    });
  }

  /**
   * Content-only crash leftovers have no manifest owner, so consult every
   * current task's authoritative user-message receipts before removing one.
   * A repository failure returns undefined, which makes the content sweep
   * retain everything.
   */
  private collectAuthoritativeAttachmentKeys(): Set<string> | undefined {
    try {
      // Read the owner set in one repository query. SQLite LIMIT -1 means
      // "all rows"; offset pagination here can skip a referenced task if task
      // ordering changes between pages.
      const taskIds = this.taskRepo
        .findAll(-1, 0, { includeArchivedSessions: true })
        .map((task) => task.id);
      const events = this.eventRepo.findByTaskIds(taskIds, ["user_message", "task_created"]);
      const keys = new Set<string>();
      for (const event of events) {
        const payload = event.payload as Record<string, unknown> | undefined;
        if (!Array.isArray(payload?.queuedAttachmentRefs)) continue;
        for (const entry of payload.queuedAttachmentRefs) {
          if (entry && typeof entry === "object" && !Array.isArray(entry)) {
            const key = (entry as Record<string, unknown>).key;
            if (typeof key === "string") keys.add(key);
          }
        }
      }
      return keys;
    } catch {
      return undefined;
    }
  }

  private sessionCandidates(filters: SessionRetentionFilters) {
    const tasks = this.taskRepo.findSessionSummaryTasks();
    const groups = new Map<string, SessionSummaryTask[]>();
    for (const task of tasks) {
      const sessionId = getTaskSessionId(task);
      const existing = groups.get(sessionId) || [];
      existing.push(task);
      groups.set(sessionId, existing);
    }

    const metadata = this.metadataRepo.findBySessionIds([...groups.keys()]);
    const workspaces = this.workspaceRepo ? this.workspaceRepo.findAll() : [];
    const workspacesById = new Map(workspaces.map((workspace) => [workspace.id, workspace]));
    const candidates: Array<{ details: SessionDetails; rows: SessionSummaryTask[] }> = [];
    for (const [id, rows] of groups) {
      const meta = metadata.get(id);
      if (filters.includeArchived !== true && meta?.archivedAt) continue;
      const details = this.buildSessionDetails({ id, rows, metadata: meta, workspacesById });
      if (!matchesStringFilter(details.title, filters.title)) continue;
      if (!matchesSetFilter(details.sources, filters.source)) continue;
      if (!matchesSetFilter(details.cwdValues, filters.cwd)) continue;
      if (!matchesSetFilter(details.endReasons, filters.endReason)) continue;
      if (!matchesTimeWindow(details.updatedAt, filters)) continue;
      candidates.push({ details, rows });
    }
    return candidates.sort((a, b) => b.details.updatedAt - a.details.updatedAt);
  }

  private buildSessionDetails(params: {
    id: string;
    rows: SessionSummaryTask[];
    metadata?: TaskSessionMetadata;
    workspacesById: Map<string, Workspace>;
  }): SessionDetails {
    const sorted = [...params.rows].sort(
      (a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0),
    );
    const latest = sorted[0];
    const sources = uniqueSorted(params.rows.map((task) => task.source || "manual"));
    const workspaces = uniqueSorted(params.rows.map((task) => task.workspaceId).filter(Boolean));
    const cwdValues = uniqueSorted(
      params.rows.flatMap((task) => {
        const values: string[] = [];
        const cliCwd = task.agentConfig?.cli?.cwd;
        if (typeof cliCwd === "string" && cliCwd.trim()) values.push(cliCwd.trim());
        if (task.worktreePath) values.push(task.worktreePath);
        const workspacePath = params.workspacesById.get(task.workspaceId)?.path;
        if (workspacePath) values.push(workspacePath);
        return values;
      }),
    );
    const endReasons = uniqueSorted(
      params.rows.flatMap((task) =>
        [task.status, task.terminalStatus, task.failureClass, task.verificationVerdict].flatMap(
          (value) => (typeof value === "string" && value.length > 0 ? [value] : []),
        ),
      ),
    );

    return {
      id: params.id,
      title: params.metadata?.name || latest?.title || "Untitled",
      count: params.rows.length,
      latestStatus: latest?.status || "pending",
      latestOutcome: classifyRunOutcome(latest ?? { status: "pending" }),
      createdAt: Math.min(...params.rows.map((task) => task.createdAt || 0)),
      updatedAt: latest?.updatedAt || latest?.createdAt || 0,
      terminal: params.rows.every((task) => isTerminalTaskStatus(task.status)),
      pinned: params.rows.some((task) => task.pinned === true),
      archivedAt: params.metadata?.archivedAt,
      sources,
      workspaces,
      cwdValues,
      endReasons,
    };
  }

  private isPruneCandidate(session: TaskSessionSummary, filters: SessionRetentionFilters): boolean {
    if (!session.terminal) return false;
    if (session.pinned) return false;
    if (
      typeof filters.archivedOlderThanMs === "number" &&
      Number.isFinite(filters.archivedOlderThanMs)
    ) {
      // Archived long enough ago and untouched since (a follow-up in an archived session keeps
      // it), and never a panel's own session or a side chat.
      const cutoff = Date.now() - filters.archivedOlderThanMs;
      return (
        typeof session.archivedAt === "number" &&
        session.archivedAt < cutoff &&
        session.updatedAt < cutoff &&
        !session.sources.some((source) => AUTO_ARCHIVE_SKIPPED_SOURCES.has(source))
      );
    }
    if (filters.includeArchived !== true && session.archivedAt) return false;
    if (filters.all === true) return true;
    if (typeof filters.olderThanMs === "number" && Number.isFinite(filters.olderThanMs)) {
      return session.updatedAt < Date.now() - filters.olderThanMs;
    }
    return hasExplicitSelectionFilter(filters);
  }
}

export function getTaskSessionId(task: Pick<Task, "id" | "sessionId">): string {
  return task.sessionId || task.id;
}

function summarizeEvents(
  tasks: SessionSummaryTask[],
  eventsByTaskId: Map<string, SessionUsageEvent[]>,
): {
  providers: string[];
  models: string[];
  toolCallCount: number;
  totalTokens: number;
  totalCost: number;
} {
  const providers = new Set<string>();
  const models = new Set<string>();
  let toolCallCount = 0;
  let totalTokens = 0;
  let totalCost = 0;

  for (const task of tasks) {
    for (const event of eventsByTaskId.get(task.id) || []) {
      const effectiveType = event.legacyType || event.type;
      if (effectiveType === "tool_call") {
        toolCallCount += 1;
        continue;
      }
      if (effectiveType !== "llm_usage") continue;
      const payload = normalizePayload(event.payload);
      const provider = stringValue(
        payload.providerType ?? payload.provider ?? payload.provider_type,
      );
      if (provider) providers.add(provider);
      const model = stringValue(
        payload.modelKey ??
          payload.modelId ??
          payload.model ??
          payload.model_key ??
          payload.model_id,
      );
      if (model) models.add(model);
      const usage = normalizePayload(
        payload.totalUsage ?? payload.usage ?? payload.totals ?? payload,
      );
      const inputTokens = numberValue(usage.inputTokens ?? usage.input_tokens);
      const outputTokens = numberValue(usage.outputTokens ?? usage.output_tokens);
      const explicitTotal = numberValue(usage.totalTokens ?? usage.total_tokens);
      totalTokens += explicitTotal ?? (inputTokens ?? 0) + (outputTokens ?? 0);
      totalCost +=
        numberValue(
          payload.cost ??
            payload.costUsd ??
            payload.cost_usd ??
            payload.totalCost ??
            payload.total_cost,
        ) ?? 0;
    }
  }

  return {
    providers: [...providers].sort(),
    models: [...models].sort(),
    toolCallCount,
    totalTokens,
    totalCost,
  };
}

function groupEventsByTaskId(events: SessionUsageEvent[]): Map<string, SessionUsageEvent[]> {
  const out = new Map<string, SessionUsageEvent[]>();
  for (const event of events) {
    const existing = out.get(event.taskId) || [];
    existing.push(event);
    out.set(event.taskId, existing);
  }
  return out;
}

function normalizePayload(payload: unknown): SessionPayload {
  if (!payload) return {};
  if (typeof payload === "object") return payload as SessionPayload;
  if (typeof payload !== "string") return {};
  try {
    const parsed = JSON.parse(payload) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as SessionPayload) : {};
  } catch {
    return {};
  }
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function numberValue(value: unknown): number | undefined {
  const number = Number(value);
  return Number.isFinite(number) ? number : undefined;
}

function uniqueSorted(values: Array<string | undefined | null>): string[] {
  return Array.from(
    new Set(
      values.filter((value): value is string => typeof value === "string" && value.length > 0),
    ),
  ).sort();
}

function normalizeLimit(value: unknown, fallback: number): number {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.max(1, Math.min(MAX_SESSION_LIMIT, Math.floor(number)));
}

function matchesStringFilter(value: string, filter: string | undefined): boolean {
  if (!filter) return true;
  return value.toLowerCase().includes(filter.toLowerCase());
}

function matchesSetFilter(values: string[], filter: string | undefined): boolean {
  if (!filter) return true;
  const normalized = filter.toLowerCase();
  return values.some((value) => value.toLowerCase().includes(normalized));
}

function matchesNumberMinMax(value: number, min?: number, max?: number): boolean {
  if (typeof min === "number" && Number.isFinite(min) && value < min) return false;
  if (typeof max === "number" && Number.isFinite(max) && value > max) return false;
  return true;
}

function matchesTimeWindow(value: number, filters: SessionRetentionFilters): boolean {
  if (typeof filters.newerThanMs === "number" && Number.isFinite(filters.newerThanMs)) {
    if (value < Date.now() - filters.newerThanMs) return false;
  }
  if (typeof filters.afterMs === "number" && Number.isFinite(filters.afterMs)) {
    if (value < filters.afterMs) return false;
  }
  if (typeof filters.beforeMs === "number" && Number.isFinite(filters.beforeMs)) {
    if (value >= filters.beforeMs) return false;
  }
  return true;
}

function hasExplicitSelectionFilter(filters: SessionRetentionFilters): boolean {
  return Boolean(
    filters.newerThanMs ||
    filters.afterMs ||
    filters.beforeMs ||
    filters.title ||
    filters.source ||
    filters.cwd ||
    filters.provider ||
    filters.model ||
    filters.endReason ||
    typeof filters.minTokens === "number" ||
    typeof filters.maxTokens === "number" ||
    typeof filters.minCost === "number" ||
    typeof filters.maxCost === "number",
  );
}
