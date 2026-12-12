import type Database from "better-sqlite3";
import { getTaskEventStatus } from "../../shared/task-event-status-map";
import { taskRunSummaryFields } from "../../shared/run-outcome-presentation";
import type { Task, TaskEvent } from "../../shared/types";
import { invalidateTaskRowReads } from "../database/repositories";
import { TaskRepository } from "../database/repository-facades";
import { controlPlaneStatements } from "./control-plane-statement-port";

/** Only task.get, task.list or an acknowledged task.create can supply a shadow. */
export async function upsertRemoteShadowTask(
  db: Database.Database,
  workspaceId: string,
  nodeId: string,
  task: Partial<Task>,
) {
  if (!task?.id) return "unrelated";
  const saved = await controlPlaneStatements(db).unit("controlPlane_syncRemoteShadow", [
    workspaceId,
    nodeId,
    {
      id: task.id,
      title: task.title,
      prompt: task.prompt,
      status: task.status,
      ...taskRunSummaryFields(task),
      error: task.error,
      completedAt: task.completedAt,
      createdAt: task.createdAt,
      updatedAt: task.updatedAt,
    },
    Date.now(),
  ]);
  if (saved === "stored") invalidateTaskRowReads(db);
  return saved;
}

const LIFECYCLE_EVENTS = new Set([
  "task_created",
  "task_status",
  "task_queued",
  "task_dequeued",
  "task_resumed",
  "task_completed",
  "task_failed",
  "task_paused",
  "task_cancelled",
  "task_interrupted",
  "follow_up_completed",
]);

/** Timeline events also carry statuses for steps, tools and approvals. A real
 * lifecycle event wakes a snapshot read, and even it cannot replace a newer run. */
export async function readRemoteTaskEvent(
  db: Database.Database,
  nodeId: string,
  event: TaskEvent,
  loadTask: (taskId: string) => Promise<Task | undefined>,
): Promise<TaskEvent | undefined> {
  if (!event?.taskId || typeof event.type !== "string") return;
  const repo = new TaskRepository(db);
  const existing = await repo.findById(event.taskId);
  if (!existing || existing.targetNodeId !== nodeId) return;
  const legacy = event.legacyType ?? event.payload?.legacyType;
  const type =
    event.type.startsWith("timeline_") && typeof legacy === "string" ? legacy : event.type;
  if (!LIFECYCLE_EVENTS.has(type)) return event;
  const task = await loadTask(event.taskId);
  if (!task || task.id !== event.taskId) return;
  const stored = await upsertRemoteShadowTask(db, existing.workspaceId, nodeId, task);
  if (stored !== "stored") return;
  const run = { status: task.status, ...taskRunSummaryFields(task), completedAt: task.completedAt };
  if (
    getTaskEventStatus(type, event.payload) !== task.status ||
    (event.payload?.runId && event.payload.runId !== task.runId) ||
    (event.payload?.runRevision !== undefined && event.payload.runRevision !== task.runRevision)
  ) {
    return {
      id: event.id,
      taskId: task.id,
      type: "task_status",
      timestamp: task.updatedAt,
      schemaVersion: 2,
      payload: run,
    };
  }
  return {
    ...event,
    payload: {
      ...event.payload,
      ...run,
      terminalStatus: task.terminalStatus,
      outcomeReason: task.outcomeReason,
      verificationVerdict: task.verificationVerdict,
      failureClass: task.failureClass,
      providerStop: task.providerStop,
    },
  };
}
