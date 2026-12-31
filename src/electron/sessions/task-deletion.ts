import { isTempWorkspaceId, type Task } from "../../shared/types";

type MaybePromise<T> = T | Promise<T>;

/** What deleting a task needs from the app; the IPC layer passes the real services. */
export interface TaskDeletionDeps<Refs> {
  tasks: {
    findById(id: string): MaybePromise<Task | undefined>;
    isInTemporarySession(id: string): MaybePromise<boolean>;
    findStartedTaskIds(id: string): MaybePromise<string[]>;
    findSideSessions(id: string): MaybePromise<Task[]>;
    findTemporaryTaskIds(): MaybePromise<string[]>;
    countByWorkspace(workspaceId: string): MaybePromise<number>;
    delete(id: string, options: { purgeDerivedMemory?: boolean }): MaybePromise<void>;
  };
  workspaces: { findById(id: string): MaybePromise<{ path?: string } | undefined> };
  daemon: {
    captureQueuedAttachmentRefsForTask(taskId: string): Refs;
    releaseCapturedQueuedAttachmentRefs(taskId: string, refs: Refs): void;
    forgetUnsavedUntrustedSources(taskId: string): void;
    cancelTask(taskId: string): Promise<void>;
    cancelOrchestrationRunsForRootTask(rootTaskId: string): Promise<void>;
    getWorktreeManager(): { cleanup(taskId: string, deleteBranch?: boolean): Promise<void> };
    getTurnChangeJournal(): { forget(taskId: string): Promise<void> };
  };
  closeBrowserTabViews(taskId: string): void;
  purgeTaskFiles(params: {
    taskId: string;
    workspacePath?: string | null;
    purgeDerivedMemory: boolean;
  }): Promise<unknown>;
  /** Deletes the files in the folder a session without a folder of its own worked in. */
  emptyTempFolder(workspacePath: string): Promise<void>;
  /** The task's record is gone. Called for every task that was deleted, also those under it. */
  onDeleted?(taskId: string): void;
  logger: { warn(message: string, error?: unknown): void };
}

/**
 * How many times the tasks under a temporary session are listed and deleted before the
 * session's own delete gives up. One pass is the normal case; a second one catches a task
 * that a call already in flight started while the first pass ran.
 */
const MAX_STARTED_TASK_PASSES = 3;

/**
 * Deleting a task for good (the TASK_DELETE path) and the startup cleanup of temporary
 * sessions.
 *
 * Deleting a session closes the orchestration runs rooted at it, which stops the sub-agents
 * those runs still have working, and deletes the runs' records with it: their nodes hold the
 * prompts and results of the work it delegated.
 *
 * Deleting an ordinary session leaves its sub-agent tasks as sessions of their own. A
 * temporary session is deleted with everything it started: its sub-agents do not carry the
 * `temporary` flag, so nothing else would ever find them once their parent row is gone.
 */
export function createTaskDeleter<Refs>(deps: TaskDeletionDeps<Refs>) {
  const { tasks, daemon, logger } = deps;

  /** Remove a task that was already stopped: its worktree, database rows, then its files. */
  const removeStoppedTask = async (
    id: string,
    task: Task | undefined,
    queuedAttachmentRefs: Refs,
  ): Promise<void> => {
    // Its in-app browser pages (native tab views stay alive while hidden) go with it.
    deps.closeBrowserTabViews(id);

    // Best-effort cleanup of on-disk worktree resources before metadata deletion.
    if (task?.worktreePath || task?.worktreeBranch) {
      try {
        await daemon.getWorktreeManager().cleanup(id, true);
      } catch (error) {
        logger.warn(`[TASK_DELETE] Worktree cleanup failed for ${id}:`, error);
      }
    }

    // Delete from database. An explicit user delete also removes the memory derived from
    // the task (archive memories, KG facts, Playbook evidence) in the same transaction. The
    // orchestration records of the work it delegated go with every delete.
    await tasks.delete(id, { purgeDerivedMemory: true });
    deps.onDeleted?.(id);
    // Untrusted-read marks still waiting to be written have no task to go to now.
    daemon.forgetUnsavedUntrustedSources(id);
    daemon.releaseCapturedQueuedAttachmentRefs(id, queuedAttachmentRefs);
    // Its record of file changes for Undo (the kept copies expire on their own).
    await daemon
      .getTurnChangeJournal()
      .forget(id)
      .catch(() => {});

    // Then the task's file-side memory: transcripts and Chronicle observations.
    if (task) {
      const workspace = await deps.workspaces.findById(task.workspaceId);
      await deps.purgeTaskFiles({
        taskId: id,
        workspacePath: workspace?.path,
        purgeDerivedMemory: true,
      });
    }
  };

  /**
   * Delete every task a temporary-session task started, at any depth. Each task is stopped,
   * and its orchestration runs closed, before the tasks it started are listed, so nothing
   * new starts underneath while the list is built. Rows are deleted deepest first: if the
   * app quits half way, the session row is still there for the startup cleanup to finish.
   * A task that cannot be deleted stops the session's own delete, for the same reason.
   */
  const deleteStartedTasks = async (rootId: string): Promise<void> => {
    for (let pass = 0; pass < MAX_STARTED_TASK_PASSES; pass += 1) {
      await daemon.cancelOrchestrationRunsForRootTask(rootId);
      const started: Array<{ id: string; task: Task; refs: Refs }> = [];
      const seen = new Set([rootId]);
      const queue = [rootId];
      for (let current = queue.shift(); current !== undefined; current = queue.shift()) {
        for (const id of await tasks.findStartedTaskIds(current)) {
          if (seen.has(id)) continue;
          seen.add(id);
          const task = await tasks.findById(id);
          if (!task) continue;
          const refs = daemon.captureQueuedAttachmentRefsForTask(id);
          await daemon.cancelTask(id);
          await daemon.cancelOrchestrationRunsForRootTask(id);
          started.push({ id, task, refs });
          queue.push(id);
        }
      }
      if (started.length === 0) return;
      for (const entry of started.reverse()) {
        await removeStoppedTask(entry.id, entry.task, entry.refs);
      }
    }
    if ((await tasks.findStartedTaskIds(rootId)).length > 0) {
      throw new Error(`Temporary session ${rootId} is still starting tasks; it was not deleted.`);
    }
  };

  /** The files of a temporary session go with it, unless another session works in the folder. */
  const emptyUnusedTempFolder = async (workspaceId: string): Promise<void> => {
    if (!isTempWorkspaceId(workspaceId)) return;
    try {
      if ((await tasks.countByWorkspace(workspaceId)) > 0) return;
      const folder = (await deps.workspaces.findById(workspaceId))?.path;
      if (folder) await deps.emptyTempFolder(folder);
    } catch (error) {
      logger.warn("[Temporary session] Could not delete its files:", error);
    }
  };

  /** Delete one task and everything derived from it (the TASK_DELETE path). */
  const deleteTaskCompletely = async (id: string): Promise<void> => {
    const existingTask = await tasks.findById(id);
    // Capture only validated durable refs while the receipt events still
    // exist. Release them after the DB delete succeeds so a failed delete
    // leaves the task and its attachments retryable.
    const queuedAttachmentRefs = daemon.captureQueuedAttachmentRefsForTask(id);

    // Cancel the task if it's running
    await daemon.cancelTask(id);
    // cancelTask leaves a finished task's orchestration runs alone, and one can still be
    // going (a background sub-agent). Close them, as it does for a task that is still
    // working: nothing is left to receive the result, and a run must not outlive its root.
    await daemon.cancelOrchestrationRunsForRootTask(id);

    const inTemporarySession = existingTask ? await tasks.isInTemporarySession(id) : false;
    if (inTemporarySession) await deleteStartedTasks(id);

    // Its second opinions repeat its work and are reached only through it, so they go too.
    for (const side of await tasks.findSideSessions(id)) {
      if (side.agentConfig?.secondOpinion) await deleteTaskCompletely(side.id);
    }

    await removeStoppedTask(id, existingTask, queuedAttachmentRefs);
    if (inTemporarySession && existingTask) await emptyUnusedTempFolder(existingTask.workspaceId);
  };

  /**
   * Temporary sessions left over from the last run (the app quit before you left them) are
   * deleted for good; one that was resumed is stopped with it.
   */
  const deleteLeftoverTemporarySessions = async (): Promise<void> => {
    for (const id of await tasks.findTemporaryTaskIds()) {
      try {
        // One that an earlier session in this list started is already gone with it.
        if (!(await tasks.findById(id))) continue;
        await deleteTaskCompletely(id);
      } catch (error) {
        logger.warn(`[Temporary session] Could not delete ${id}:`, error);
      }
    }
  };

  return { deleteTaskCompletely, deleteLeftoverTemporarySessions };
}
