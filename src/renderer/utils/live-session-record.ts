import type { Task } from "../../shared/types";

/**
 * A live session's task record. Its controller alone runs it, so the main window never
 * resumes it: the daemon would refuse with "This is a live session record".
 */
export function isLiveSessionRecord(task: Pick<Task, "agentConfig"> | null | undefined): boolean {
  return task?.agentConfig?.liveSession === true;
}
