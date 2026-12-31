import type Database from "better-sqlite3";

/** What a session says about the pull request or issue it works on. */
export interface GitHubSessionRow {
  id: string;
  title: string;
  workspaceId: string;
  prompt: string;
  result: string;
  branch?: string;
}

/**
 * Sessions that name something on GitHub or GitLab or have a branch of their own, the last used first.
 * Archived ones are left out: their work was put away. Runs inside the task_findGitHubSessions
 * read unit (TaskStore.findGitHubSessions behind the async TaskRepository).
 */
export function listGitHubSessions(db: Database.Database, limit: number): GitHubSessionRow[] {
  const rows = db
    .prepare(
      `SELECT id, title, workspace_id, substr(prompt, 1, 20000) AS prompt,
         substr(COALESCE(result_summary, ''), 1, 20000) AS result, worktree_branch
       FROM tasks
       WHERE parent_task_id IS NULL
         AND COALESCE(source, 'manual') != 'side_chat'
         AND (NULLIF(worktree_branch, '') IS NOT NULL
           OR prompt LIKE '%https://github.com/%'
           OR prompt LIKE '%https://gitlab.com/%'
           OR result_summary LIKE '%https://github.com/%'
           OR result_summary LIKE '%https://gitlab.com/%')
         AND NOT EXISTS (
           SELECT 1 FROM task_session_metadata
           WHERE task_session_metadata.session_id = COALESCE(NULLIF(tasks.session_id, ''), tasks.id)
             AND task_session_metadata.archived_at IS NOT NULL
         )
       ORDER BY updated_at DESC
       LIMIT ?`,
    )
    .all(limit) as Array<Record<string, string | null>>;
  return rows.map((row) => ({
    id: String(row.id),
    title: String(row.title ?? ""),
    workspaceId: String(row.workspace_id),
    prompt: String(row.prompt ?? ""),
    result: String(row.result ?? ""),
    branch: row.worktree_branch || undefined,
  }));
}
