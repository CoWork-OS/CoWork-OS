import type Database from "better-sqlite3";
import { getTaskEventStatus } from "../../shared/task-event-status-map";
import { taskRunSummaryFields } from "../../shared/run-outcome-presentation";
import type { Task, TaskEvent } from "../../shared/types";
import { invalidateTaskRowReads } from "../database/repositories";
import { controlPlaneStatements } from "./control-plane-statement-port";
import type { RemoteShadowResult } from "./control-plane-sql";

/**
 * Store sessions as the computer they run on reports them. Only task.get, task.list or an
 * acknowledged task.create can supply one. Results come back in the order of the sessions.
 */
export async function storeRemoteSessions(
  db: Database.Database,
  nodeId: string,
  sessions: Array<{ workspaceId: string; task: Partial<Task> }>,
): Promise<RemoteShadowResult[]> {
  if (sessions.length === 0) return [];
  const results = (await controlPlaneStatements(db).unit("controlPlane_syncRemoteShadows", [
    nodeId,
    sessions.map(({ workspaceId, task }) => ({
      workspaceId,
      task: {
        id: task.id,
        title: task.title,
        prompt: task.prompt,
        status: task.status,
        ...taskRunSummaryFields(task),
        error: task.error,
        completedAt: task.completedAt,
        createdAt: task.createdAt,
        updatedAt: task.updatedAt,
        parentTaskId: task.parentTaskId,
        source: task.source,
        // The rest of its settings only mean something on that computer.
        ...(task.agentConfig?.botConversation ? { agentConfig: { botConversation: true } } : {}),
      },
    })),
    Date.now(),
  ])) as RemoteShadowResult[];
  if (results.some(({ result }) => result === "stored")) invalidateTaskRowReads(db);
  return results;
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

/** The type an event had before it was put into a timeline envelope. */
export function remoteEventType(event: TaskEvent): string {
  const legacy = event.legacyType ?? event.payload?.legacyType;
  return event.type.startsWith("timeline_") && typeof legacy === "string" ? legacy : event.type;
}

/** Timeline events also carry statuses for steps, tools and approvals; only these tell of the run. */
export function isRemoteLifecycleEvent(event: TaskEvent): boolean {
  return LIFECYCLE_EVENTS.has(remoteEventType(event));
}

/** A lifecycle event with the state its session really has, which can be a newer run already. */
export function withCurrentRun(event: TaskEvent, task: Task): TaskEvent {
  const run = { status: task.status, ...taskRunSummaryFields(task), completedAt: task.completedAt };
  if (
    getTaskEventStatus(remoteEventType(event), event.payload) !== task.status ||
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
