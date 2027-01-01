import type Database from "better-sqlite3";
import * as path from "node:path";
import { libraryKindOf } from "../../shared/library-kinds";
import type { LibraryArtifact, LibraryArtifactFilter } from "../file-hub/types";

/** Databases that know the two functions below. */
const filenameFunctions = new WeakSet<Database.Database>();

type LibraryArtifactRow = {
  id: string;
  task_id: string;
  path: string;
  mime_type: string;
  sha256: string;
  size: number;
  created_at: number;
  workspace_path: string;
  workspace_name: string;
  workspace_id: string;
  task_title: string;
};

/** Keeps a session's records of a file it renamed with that file. */
export function moveArtifacts(
  db: Database.Database,
  { taskId, from, to }: { taskId: string; from: string; to: string },
): void {
  db.prepare("UPDATE artifacts SET path = ? WHERE task_id = ? AND path = ?").run(to, taskId, from);
}

/**
 * The newest saved task artifacts across every workspace, one per file, with the
 * workspace folder each one belongs to, for the Library's Artifacts source.
 */
export function listRecentArtifacts(
  db: Database.Database,
  limit: number,
  filter: LibraryArtifactFilter = {},
): LibraryArtifact[] {
  const conditions = [
    // A file written again is still one file, and only its newest record matches what is on disk.
    `NOT EXISTS (
       SELECT 1 FROM artifacts AS newer
       WHERE newer.task_id = artifacts.task_id AND newer.path = artifacts.path
         AND (newer.created_at, newer.id) > (artifacts.created_at, artifacts.id)
     )`,
  ];
  const params: (number | string)[] = [];
  if (filter.visibleTaskIds) {
    if (!filter.visibleTaskIds.length) return [];
    conditions.push("artifacts.task_id IN (SELECT value FROM json_each(?))");
    params.push(JSON.stringify(filter.visibleTaskIds));
  }
  if (filter.workspaceId !== undefined) {
    conditions.push("tasks.workspace_id = ?");
    params.push(filter.workspaceId);
  }
  if (filter.cursor) {
    conditions.push("(artifacts.created_at, artifacts.id) < (?, ?)");
    params.push(filter.cursor.createdAt, filter.cursor.id);
  }
  const query = filter.query?.trim().toLowerCase();
  if ((query || filter.kind) && !filenameFunctions.has(db)) {
    db.function("cowork_artifact_filename", { deterministic: true }, (filePath: string) =>
      path.basename(filePath || "artifact").toLowerCase(),
    );
    db.function("cowork_artifact_kind", { deterministic: true }, (filePath: string) =>
      libraryKindOf(filePath || ""),
    );
    filenameFunctions.add(db);
  }
  if (filter.kind) {
    conditions.push("cowork_artifact_kind(artifacts.path) = ?");
    params.push(filter.kind);
  }
  if (query) {
    // SQLite's built-in lower() only case-folds ASCII. Match the filename exactly as
    // the desktop displays it, including Unicode and literal SQL wildcard characters.
    conditions.push("instr(cowork_artifact_filename(artifacts.path), ?) > 0");
    params.push(query);
  }
  const rows = db
    .prepare(
      `SELECT artifacts.*, tasks.title AS task_title, tasks.workspace_id, workspaces.name AS workspace_name,
              workspaces.path AS workspace_path
       FROM artifacts
       JOIN tasks ON tasks.id = artifacts.task_id
       JOIN workspaces ON workspaces.id = tasks.workspace_id
       WHERE ${conditions.join(" AND ")}
       ORDER BY artifacts.created_at DESC, artifacts.id DESC
       LIMIT ?`,
    )
    .all(...params, limit) as LibraryArtifactRow[];
  return rows.map((row) => ({
    id: row.id,
    taskId: row.task_id,
    path: row.path,
    mimeType: row.mime_type,
    sha256: row.sha256,
    size: row.size,
    createdAt: row.created_at,
    taskTitle: row.task_title,
    workspaceId: row.workspace_id,
    workspaceName: row.workspace_name,
    workspacePath: row.workspace_path,
  }));
}
