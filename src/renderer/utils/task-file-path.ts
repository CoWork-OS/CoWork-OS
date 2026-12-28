import { createContext } from "react";
import type { Task } from "../../shared/types";
import { normalizeWorkspacePathKey } from "./artifact-revisions";

export const UNAVAILABLE_TASK_FILE =
  "This file is outside the task’s current checkout. Restore the worktree or select the task that owns the file.";

/**
 * Keep the registered workspace as the IPC authority. File paths in task events
 * may be task-relative, workspace-relative, or already absolute.
 * Empty prefix = ordinary workspace. Null = no usable checkout.
 */
export const TaskFilePrefixContext = createContext<string | null>("");

function workspaceKey(workspacePath: string | undefined, candidate: string): string {
  // Git reports the real path under /private on macOS, while the folder picker
  // and temporary profiles often report /var or /tmp. IPC checks the real paths.
  const normalize = (value: string) => value.replace(/^\/private\/(var|tmp)\//, "/$1/");
  return normalizeWorkspacePathKey(workspacePath && normalize(workspacePath), normalize(candidate));
}

export function taskFilePrefix(
  workspacePath: string | undefined,
  task?: Pick<Task, "worktreePath" | "worktreeStatus" | "worktreeBranch" | "agentConfig">,
): string | null {
  if (!task?.worktreePath) {
    return task?.worktreeStatus ||
      task?.worktreeBranch ||
      task?.agentConfig?.requireWorktree ||
      task?.agentConfig?.worktreeMode === "worktree"
      ? null
      : "";
  }
  if (!workspacePath || task.worktreeStatus !== "active") return null;
  const path = workspaceKey(workspacePath, task.worktreePath).replace(/\/+$/, "");
  return path.startsWith(".cowork-worktrees/") && !path.split("/").includes("..")
    ? path + "/"
    : null;
}

export function taskFilePath(
  prefix: string | null,
  workspacePath: string | undefined,
  requestedPath: string,
): string | null {
  if (prefix === "") return requestedPath;
  if (!prefix) return null;
  const key = workspaceKey(workspacePath, requestedPath);
  if (!key || /^(?:\/|[A-Za-z]:|~\/)/.test(key) || key.split("/").includes("..")) return null;
  if (key.startsWith(prefix)) return key;
  if (key.startsWith(".cowork-worktrees/")) return null;
  return prefix + key;
}
