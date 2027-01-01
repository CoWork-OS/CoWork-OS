/**
 * Task Queue Manager
 *
 * Manages parallel task execution with configurable concurrency limits.
 * Provides queue management, status tracking, and settings persistence.
 * Settings are stored encrypted in the database using SecureSettingsRepository.
 */

import * as fs from "fs";
import * as path from "path";
import {
  Task,
  TaskStatus,
  QueueSettings,
  QueueStatus,
  DEFAULT_QUEUE_SETTINGS,
  MAX_QUEUE_TASK_TIMEOUT_MINUTES,
  MIN_QUEUE_TASK_TIMEOUT_MINUTES,
} from "../../shared/types";
import { SecureSettingsRepository } from "../database/SecureSettingsRepository";
import { sameRunState } from "../database/run-state-sql";
import { APPROVAL_WAIT_MAX_PAUSE_MS } from "./approval-timeouts";
import { queuedEditHolds } from "./queued-edit-holds";
import { getUserDataDir } from "../utils/user-data-dir";

const LEGACY_SETTINGS_FILE = "queue-settings.json";

// Previous default values — used to detect users who never changed the setting
// so we can transparently upgrade them to the new defaults.
const PREVIOUS_DEFAULTS = {
  maxConcurrentTasks: 5,
  taskTimeoutMinutes: 30,
};

// The old in-app default was 60 minutes, which is too short for long-running
// interactive sessions. Upgrade it to the new 24h watchdog unless the user
// explicitly chose something else.
const PRE_CLAUDE_STYLE_TIMEOUT_DEFAULT_MINUTES = 60;

// Hard ceiling for total running tasks (top-level + sub-agents) to prevent
// runaway resource consumption. Set to 2× the max configurable concurrency.
const ABSOLUTE_MAX_RUNNING = 40;

// Forward declaration - will be set by daemon
type DaemonCallbacks = {
  startTaskImmediate: (task: Task) => Promise<boolean | void>;
  emitQueueUpdate: (status: QueueStatus) => void;
  getTaskById: (taskId: string) => Task | undefined;
  updateTaskStatus: (taskId: string, status: TaskStatus, expected: Task) => boolean | void;
  onTaskTimeout: (taskId: string) => Promise<void>; // Called when a task times out
  /** True while the task is paused on a person's decision; that time does not count. */
  isWaitingForUser?: (taskId: string) => boolean;
};

// Do not retain prompts or attachments while waiting for a slot. The task id alone
// is insufficient because a later run can reuse the same row.
type QueueEntry = Pick<Task, "id" | "workspaceId" | "createdAt" | "runId"> & {
  queuedRevision?: number;
  timingOut?: boolean;
};
function entryFor({ id, workspaceId, createdAt, runId, status, runRevision }: Task): QueueEntry {
  return {
    id,
    workspaceId,
    createdAt,
    runId,
    ...(status === "queued" ? { queuedRevision: runRevision ?? 0 } : {}),
  };
}
function sameOwner(entry: QueueEntry, task: Task) {
  return (
    entry.id === task.id &&
    entry.workspaceId === task.workspaceId &&
    (task.status !== "queued" ||
      entry.queuedRevision === undefined ||
      entry.queuedRevision === (task.runRevision ?? 0)) &&
    (entry.runId ?? entry.id) === (task.runId ?? task.id)
  );
}

export class TaskQueueManager {
  private queued: QueueEntry[] = [];
  private running = new Map<string, QueueEntry>();
  private taskStartTimes: Map<string, number> = new Map(); // Track when each task started
  private settings: QueueSettings;
  private legacySettingsPath: string;
  private callbacks: DaemonCallbacks;
  private initialized: boolean = false;
  private timeoutCheckInterval?: ReturnType<typeof setInterval>;
  private lastTimeoutCheckAt?: number;
  /** Waiting time already excused per task, capped at the approval answer window. */
  private waitCreditMs: Map<string, number> = new Map();
  private static migrationCompleted = false;

  constructor(callbacks: DaemonCallbacks) {
    this.callbacks = callbacks;
    const userDataPath = getUserDataDir();
    this.legacySettingsPath = path.join(userDataPath, LEGACY_SETTINGS_FILE);

    // Migrate from legacy file if needed
    this.migrateFromLegacyFile();

    this.settings = this.loadSettings();

    // Start periodic timeout check (every minute)
    this.timeoutCheckInterval = setInterval(
      () =>
        void this.checkForTimedOutTasks().catch((error: unknown) =>
          console.error("[TaskQueueManager] Timeout check failed:", error),
        ),
      60 * 1000,
    );
  }

  /**
   * Migrate settings from legacy JSON file to encrypted database
   */
  private migrateFromLegacyFile(): void {
    if (TaskQueueManager.migrationCompleted) return;

    try {
      if (!SecureSettingsRepository.isInitialized()) {
        return;
      }

      const repository = SecureSettingsRepository.getInstance();

      if (repository.exists("queue")) {
        TaskQueueManager.migrationCompleted = true;
        return;
      }

      if (!fs.existsSync(this.legacySettingsPath)) {
        TaskQueueManager.migrationCompleted = true;
        return;
      }

      console.log(
        "[TaskQueueManager] Migrating settings from legacy JSON file to encrypted database...",
      );

      // Create backup before migration
      const backupPath = this.legacySettingsPath + ".migration-backup";
      fs.copyFileSync(this.legacySettingsPath, backupPath);

      try {
        const data = fs.readFileSync(this.legacySettingsPath, "utf-8");
        const parsed = JSON.parse(data);
        const merged = this.upgradeLegacyQueueDefaults({ ...DEFAULT_QUEUE_SETTINGS, ...parsed });

        repository.save("queue", merged);
        console.log("[TaskQueueManager] Settings migrated to encrypted database");

        // Migration successful - delete backup and original
        fs.unlinkSync(backupPath);
        fs.unlinkSync(this.legacySettingsPath);
        console.log("[TaskQueueManager] Migration complete, cleaned up legacy files");

        TaskQueueManager.migrationCompleted = true;
      } catch (migrationError) {
        console.error("[TaskQueueManager] Migration failed, backup preserved at:", backupPath);
        throw migrationError;
      }
    } catch (error) {
      console.error("[TaskQueueManager] Migration failed:", error);
    }
  }

  /**
   * Apply a one-time defaults migration only when loading from legacy settings.
   * This avoids accidentally overriding explicit user-defined values already stored
   * in the encrypted settings repository.
   */
  private upgradeLegacyQueueDefaults(settings: QueueSettings): QueueSettings {
    let upgraded = false;
    if (settings.maxConcurrentTasks === PREVIOUS_DEFAULTS.maxConcurrentTasks) {
      settings.maxConcurrentTasks = DEFAULT_QUEUE_SETTINGS.maxConcurrentTasks;
      upgraded = true;
    }
    if (settings.taskTimeoutMinutes === PREVIOUS_DEFAULTS.taskTimeoutMinutes) {
      settings.taskTimeoutMinutes = DEFAULT_QUEUE_SETTINGS.taskTimeoutMinutes;
      upgraded = true;
    }

    if (upgraded) {
      console.log(
        "[TaskQueueManager] Upgraded legacy queue settings from old defaults to new defaults",
        settings,
      );
    }

    return settings;
  }

  private upgradeStoredQueueDefaults(settings: QueueSettings): QueueSettings {
    if (settings.taskTimeoutMinutes === PRE_CLAUDE_STYLE_TIMEOUT_DEFAULT_MINUTES) {
      settings.taskTimeoutMinutes = DEFAULT_QUEUE_SETTINGS.taskTimeoutMinutes;
      console.log(
        "[TaskQueueManager] Upgraded stored queue timeout from legacy 60-minute default to 24-hour watchdog",
        settings,
      );
    }

    return settings;
  }

  /**
   * Cleanup resources (call on shutdown)
   */
  destroy(): void {
    if (this.timeoutCheckInterval) {
      clearInterval(this.timeoutCheckInterval);
      this.timeoutCheckInterval = undefined;
    }
  }

  /**
   * Initialize the queue manager - recover queue from database on startup
   * Should be called after database is ready
   */
  async initialize(queuedTasks: Task[], runningTasks: Task[]): Promise<void> {
    if (this.initialized) {
      console.log("[TaskQueueManager] Already initialized, skipping");
      return;
    }

    console.log("[TaskQueueManager] Initializing queue manager");
    console.log(
      `[TaskQueueManager] Found ${queuedTasks.length} queued tasks, ${runningTasks.length} running tasks`,
    );

    // A live IPC request can reach admission between the startup read and this
    // call. Keep its ownership and any queue entries missing from the snapshot.
    for (const task of runningTasks) {
      if (!this.running.has(task.id)) this.running.set(task.id, entryFor(task));
    }
    const pending = new Map(queuedTasks.map((task) => [task.id, entryFor(task)]));
    for (const entry of this.queued) pending.set(entry.id, entry);
    this.queued = Array.from(pending.values())
      .filter((entry) => !this.running.has(entry.id))
      .sort((a, b) => a.createdAt - b.createdAt);

    this.initialized = true;

    // Start processing queue if there are slots available
    await this.processQueue();

    // Emit initial queue status
    this.emitQueueUpdate();
  }

  /**
   * Enqueue a new task - either start immediately or add to queue
   *
   * Sub-agents (tasks with parentTaskId) bypass the concurrency limit to prevent
   * deadlocks where a parent task waits for sub-agents that are stuck in the queue.
   */
  async enqueue(task: Task): Promise<void> {
    if (this.running.has(task.id)) return;
    if (task.status === "queued") {
      // Recovered work may already have finished, moved or been cancelled while
      // its original caller was still preparing the live dispatch.
      const current = this.callbacks.getTaskById(task.id);
      if (!current || !sameRunState(current, task) || current.workspaceId !== task.workspaceId)
        return;
      task = current;
    }
    const existing = this.queued.find((entry) => entry.id === task.id);
    if (existing) {
      if (sameOwner(existing, task)) return;
      const current = this.callbacks.getTaskById(task.id);
      if (!current || !sameOwner(task, current) || current.status !== task.status) return;
      this.queued.splice(this.queued.indexOf(existing), 1);
    }
    console.log(`[TaskQueueManager] Enqueueing task ${task.id}: ${task.title}`);

    // Sub-agents bypass concurrency limits to prevent deadlock
    // (parent would wait forever for sub-agents stuck in queue)
    const isSubAgent = !!task.parentTaskId;
    const bypassQueue = task.agentConfig?.bypassQueue;
    const shouldBypassQueue = isSubAgent && bypassQueue !== false;

    if (shouldBypassQueue) {
      // Safety cap: even sub-agents are queued if total running tasks hit the absolute ceiling
      if (this.running.size >= ABSOLUTE_MAX_RUNNING) {
        console.warn(
          `[TaskQueueManager] Absolute running cap (${ABSOLUTE_MAX_RUNNING}) reached — queuing sub-agent`,
        );
        this.queueTask(task);
        this.emitQueueUpdate();
        return;
      }
      console.log(`[TaskQueueManager] Starting sub-agent immediately (bypasses concurrency limit)`);
      await this.startTask(task);
      if (!this.running.has(task.id)) await this.processQueue();
    } else if (this.canStartImmediately()) {
      console.log(
        `[TaskQueueManager] Starting task immediately (${this.running.size}/${this.settings.maxConcurrentTasks} slots used)`,
      );
      await this.startTask(task);
      if (!this.running.has(task.id)) await this.processQueue();
    } else {
      console.log(
        `[TaskQueueManager] Queue full, adding task to queue (position: ${this.queued.length + 1})`,
      );
      this.queueTask(task);
      this.emitQueueUpdate();
    }
  }

  private queueTask(task: Task) {
    if (task.status !== "queued") {
      // A cancellation (or a new turn) may already own the persisted row.
      if (this.callbacks.updateTaskStatus(task.id, "queued", task) === false) return;
      const current = this.callbacks.getTaskById(task.id);
      if (!current || current.status !== "queued" || !sameOwner(task, current)) return;
      task = current;
    }
    if (!this.isQueued(task.id) && !this.running.has(task.id)) this.queued.push(entryFor(task));
  }

  /**
   * Register an externally-started task (e.g. resumed after interruption) so it
   * is tracked for concurrency limits and timeout enforcement.
   *
   * Returns `true` if the task was registered as running, or `false` if the
   * concurrency limit was reached and the task should be re-queued instead.
   */
  registerResumedTask(taskId: string): boolean {
    if (this.running.has(taskId)) return true;
    if (this.isQueued(taskId)) return false;
    const current = this.callbacks.getTaskById(taskId);
    const entry = current
      ? entryFor(current)
      : { id: taskId, createdAt: Date.now(), workspaceId: "" };
    if (this.running.size >= this.settings.maxConcurrentTasks) {
      console.log(
        `[TaskQueueManager] Concurrency limit reached (${this.running.size}/${this.settings.maxConcurrentTasks}), cannot resume task ${taskId} — re-queuing`,
      );
      // Place at front of queue so resumed tasks take priority
      this.queued.unshift(entry);
      this.emitQueueUpdate();
      return false;
    }
    this.running.set(taskId, entry);
    this.taskStartTimes.set(taskId, Date.now());
    this.emitQueueUpdate();
    return true;
  }

  /**
   * The host was suspended (laptop sleep) for `ms`. No task ran during that time, so it does not
   * count toward the session timeout: every tracked start moves forward by the suspended time.
   */
  creditSuspendedTime(ms: number): void {
    if (!Number.isFinite(ms) || ms <= 0) return;
    for (const [taskId, startTime] of this.taskStartTimes) {
      this.taskStartTimes.set(taskId, startTime + ms);
    }
  }

  /**
   * Called when a task finishes (completed, failed, or cancelled)
   */
  async onTaskFinished(taskId: string): Promise<void> {
    console.log(`[TaskQueueManager] Task ${taskId} finished`);

    // Remove from running set and clear start time
    this.releaseSlot(taskId);

    // Process next task in queue
    await this.processQueue();

    // Emit updated status
    this.emitQueueUpdate();
  }

  /**
   * The daemon moved a task it is starting to another workspace. The task keeps its place: its
   * entry follows the move, so the slot is not mistaken for one held by a replaced run.
   */
  followWorkspaceMove(taskId: string, fromWorkspaceId: string, toWorkspaceId: string): void {
    const entry =
      this.running.get(taskId) ?? this.queued.find((candidate) => candidate.id === taskId);
    if (entry?.workspaceId === fromWorkspaceId) entry.workspaceId = toWorkspaceId;
  }

  private releaseSlot(taskId: string) {
    this.running.delete(taskId);
    this.taskStartTimes.delete(taskId);
    this.waitCreditMs.delete(taskId);
  }

  /**
   * Cancel a queued task (remove from queue without starting)
   * Returns true if task was in queue and removed
   */
  cancelQueuedTask(taskId: string): boolean {
    const index = this.queued.findIndex((entry) => entry.id === taskId);
    if (index !== -1) {
      console.log(`[TaskQueueManager] Removing task ${taskId} from queue`);
      this.queued.splice(index, 1);
      this.emitQueueUpdate();
      return true;
    }
    return false;
  }

  /**
   * Check if a task is currently in the queue
   */
  isQueued(taskId: string): boolean {
    return this.queued.some((entry) => entry.id === taskId);
  }

  /**
   * Check if a task is currently running
   */
  isRunning(taskId: string): boolean {
    return this.running.has(taskId);
  }

  /**
   * Clear all stuck tasks from the running set
   * This should be used to recover from stuck state when tasks fail to clean up
   * Returns the number of tasks cleared
   */
  clearStuckTasks(): { clearedRunning: number; clearedQueued: number } {
    const clearedRunning = this.running.size;
    const clearedQueued = this.queued.length;

    console.log(
      `[TaskQueueManager] Clearing ${clearedRunning} running tasks and ${clearedQueued} queued tasks`,
    );

    // Clear running tasks and their start times
    this.running.clear();
    this.taskStartTimes.clear();
    this.waitCreditMs.clear();

    // Clear queued tasks
    this.queued = [];

    // Emit update
    this.emitQueueUpdate();

    return { clearedRunning, clearedQueued };
  }

  /**
   * Get current queue status for UI
   */
  getStatus(): QueueStatus {
    return {
      runningCount: this.running.size,
      queuedCount: this.queued.length,
      runningTaskIds: Array.from(this.running.keys()),
      queuedTaskIds: this.queued.map((entry) => entry.id),
      maxConcurrent: this.settings.maxConcurrentTasks,
    };
  }

  /**
   * Get current settings
   */
  getSettings(): QueueSettings {
    return { ...this.settings };
  }

  /**
   * Update settings
   */
  saveSettings(newSettings: Partial<QueueSettings>): void {
    const candidate = { ...this.settings, ...newSettings };

    // Validate maxConcurrentTasks without mutating caller input or live settings.
    if (newSettings.maxConcurrentTasks !== undefined) {
      candidate.maxConcurrentTasks = Math.max(1, Math.min(20, newSettings.maxConcurrentTasks));
    }

    // Validate taskTimeoutMinutes (5 min to 24 hours)
    if (newSettings.taskTimeoutMinutes !== undefined) {
      candidate.taskTimeoutMinutes = Math.max(
        MIN_QUEUE_TASK_TIMEOUT_MINUTES,
        Math.min(MAX_QUEUE_TASK_TIMEOUT_MINUTES, newSettings.taskTimeoutMinutes),
      );
    }

    if (!SecureSettingsRepository.isInitialized()) {
      throw new Error("Queue settings cannot be saved before secure settings are initialized.");
    }

    const repository = SecureSettingsRepository.getInstance();
    if (!repository.save("queue", candidate)) {
      throw new Error(
        "Queue settings were not persisted because secure storage refused the write.",
      );
    }

    // Publish the new limits only after encrypted storage confirms the write.
    this.settings = candidate;
    console.log("[TaskQueueManager] Settings saved to encrypted database");

    // Process queue in case we increased concurrency
    this.startWaitingTasks();
    this.emitQueueUpdate();
  }

  /** Start waiting tasks if there are free slots, such as after an edit has closed. */
  startWaitingTasks(): void {
    void this.processQueue().catch((error: unknown) =>
      console.error("[TaskQueueManager] Failed to process the queue:", error),
    );
  }

  // ===== Private Methods =====

  /**
   * Process the queue - start tasks if slots are available
   */
  private async processQueue(): Promise<void> {
    while (this.canStartImmediately()) {
      // A first message that is being edited keeps its place; the tasks behind it go ahead.
      const next = this.queued.findIndex(({ id }) => !queuedEditHolds.isHeld(id, id));
      if (next < 0) break;
      const [entry] = this.queued.splice(next, 1);
      const nextTaskId = entry.id;
      const task = this.callbacks.getTaskById(nextTaskId);

      if (
        task &&
        task.status === "queued" &&
        sameOwner(entry, task) &&
        !this.running.has(nextTaskId)
      ) {
        console.log(`[TaskQueueManager] Dequeuing task ${nextTaskId}`);
        await this.startTask(task);
      } else {
        console.log(`[TaskQueueManager] Skipping task ${nextTaskId} (not found or status changed)`);
      }
    }
  }

  /**
   * Check if we can start a task immediately
   */
  private canStartImmediately(): boolean {
    return this.running.size < this.settings.maxConcurrentTasks;
  }

  /**
   * Start a task
   */
  private async startTask(task: Task): Promise<void> {
    const entry = entryFor(task);
    this.running.set(task.id, entry);
    this.taskStartTimes.set(task.id, Date.now());
    this.emitQueueUpdate();

    try {
      const admitted = await this.callbacks.startTaskImmediate(task);
      if (this.running.get(task.id) !== entry) return;
      const current = this.callbacks.getTaskById(task.id);
      if (
        admitted !== false &&
        current &&
        sameOwner(entry, current) &&
        !["completed", "failed", "cancelled", "interrupted"].includes(current.status)
      )
        return;
    } catch (error) {
      console.error(`[TaskQueueManager] Failed to start task ${task.id}:`, error);
    }
    if (this.running.get(task.id) !== entry) return;
    this.releaseSlot(task.id);
    this.emitQueueUpdate();
  }

  /**
   * Emit queue status update
   */
  private emitQueueUpdate(): void {
    this.callbacks.emitQueueUpdate(this.getStatus());
  }

  /**
   * Check for tasks that have exceeded the timeout and clear them
   */
  private async checkForTimedOutTasks(): Promise<void> {
    const now = Date.now();
    const timeoutMs = this.settings.taskTimeoutMinutes * 60 * 1000;
    const timedOutTasks: QueueEntry[] = [];
    const sinceLastCheck =
      this.lastTimeoutCheckAt === undefined ? 0 : now - this.lastTimeoutCheckAt;
    this.lastTimeoutCheckAt = now;

    // Find tasks that have exceeded the timeout
    for (const [taskId, startTime] of this.taskStartTimes) {
      let waiting = false;
      try {
        waiting = this.callbacks.isWaitingForUser?.(taskId) === true;
      } catch {
        waiting = false;
      }
      const credited = this.waitCreditMs.get(taskId) ?? 0;
      if (waiting && credited < APPROVAL_WAIT_MAX_PAUSE_MS) {
        // A task waiting on a person is not stuck: move its start forward by the waited
        // time, up to the approval answer window, so a never-answered card still frees
        // its slot eventually.
        const credit = Math.min(sinceLastCheck, APPROVAL_WAIT_MAX_PAUSE_MS - credited);
        this.waitCreditMs.set(taskId, credited + credit);
        this.taskStartTimes.set(taskId, startTime + credit);
        continue;
      }
      const elapsed = now - startTime;
      if (elapsed > timeoutMs) {
        const elapsedMinutes = Math.round(elapsed / 60000);
        console.log(
          `[TaskQueueManager] Task ${taskId} has timed out (running for ${elapsedMinutes} minutes, timeout: ${this.settings.taskTimeoutMinutes} minutes)`,
        );
        const owner = this.running.get(taskId);
        if (owner) timedOutTasks.push(owner);
      }
    }

    // Process timed out tasks
    for (const owner of timedOutTasks) {
      const taskId = owner.id;
      if (this.running.get(taskId) !== owner || owner.timingOut) continue;
      owner.timingOut = true;
      try {
        // Notify daemon to handle the timeout (cancel task, cleanup resources)
        await this.callbacks.onTaskTimeout(taskId);
      } catch (error) {
        console.error(`[TaskQueueManager] Error handling timeout for task ${taskId}:`, error);
      } finally {
        // The daemon may already have released this slot and admitted a follow-up.
        if (this.running.get(taskId) === owner) this.releaseSlot(taskId);
      }
    }

    // If any tasks were cleared, process the queue and emit update
    if (timedOutTasks.length > 0) {
      await this.processQueue();
      this.emitQueueUpdate();
    }
  }

  /**
   * Load settings from encrypted database.
   */
  private loadSettings(): QueueSettings {
    try {
      if (SecureSettingsRepository.isInitialized()) {
        const repository = SecureSettingsRepository.getInstance();
        const stored = repository.load<QueueSettings>("queue");
        if (stored) {
          console.log("[TaskQueueManager] Loaded settings from encrypted database");
          const merged = this.upgradeStoredQueueDefaults({ ...DEFAULT_QUEUE_SETTINGS, ...stored });
          if (merged.taskTimeoutMinutes !== stored.taskTimeoutMinutes) {
            repository.save("queue", merged);
          }
          return merged;
        }
      }
    } catch (error) {
      console.error("[TaskQueueManager] Failed to load settings:", error);
    }
    return { ...DEFAULT_QUEUE_SETTINGS };
  }
}
