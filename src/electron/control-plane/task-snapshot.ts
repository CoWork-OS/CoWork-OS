import type Database from "better-sqlite3";
import type { Task } from "../../shared/types";
import { TaskRepository, TaskSessionMetadataRepository } from "../database/repository-facades";

/** A task as task.get answers it: with whether its session is archived, as task.list has it. */
export async function readTaskSnapshot(
  db: Database.Database,
  taskId: string,
): Promise<Task | undefined> {
  const task = await new TaskRepository(db).findById(taskId);
  if (!task) return undefined;
  const session = await new TaskSessionMetadataRepository(db).findBySessionId(
    task.sessionId || task.id,
  );
  return session?.archivedAt ? { ...task, sessionArchived: true } : task;
}

/** What a paired computer needs to know whether, and where, it lists a session. */
export function taskListingFields(
  task: Pick<Task, "source" | "targetNodeId" | "sessionArchived" | "agentConfig">,
): Partial<Task> {
  const { temporary, botConversation } = task.agentConfig ?? {};
  return {
    source: task.source,
    targetNodeId: task.targetNodeId,
    sessionArchived: task.sessionArchived,
    ...(temporary || botConversation ? { agentConfig: { temporary, botConversation } } : {}),
  };
}
