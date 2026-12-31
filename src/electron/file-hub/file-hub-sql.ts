import type Database from "better-sqlite3";
import { setMaintenanceStateValue } from "../database/post-startup-maintenance";
import { getMaintenanceStateValue } from "../database/profile-lifecycle";

const OUTPUTS_RECORDED_KEY = "library_outputs_recorded_until";

export interface FileHubRecentInput {
  key: string;
  source: string;
  sourceFileId: string;
  name: string;
  path: string | undefined;
  mimeType: string | undefined;
  size: number | undefined;
  accessedAt: number;
  metadataJson: string | null;
}

/**
 * The file hub's recent-files table (async SQLite migration plan, DB6). As services-domain
 * units these run in the database worker when the domain is routed there; schema setup
 * stays in `FileHubService` on the host.
 */
export class FileHubStore {
  constructor(private readonly db: Database.Database) {}

  // oxlint-disable-next-line typescript/no-explicit-any -- rows are mapped by FileHubService
  recentRows(limit: number): any[] {
    return this.db
      .prepare("SELECT * FROM file_hub_recent ORDER BY accessed_at DESC LIMIT ?")
      .all(limit);
  }

  trackRecent(input: FileHubRecentInput): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO file_hub_recent
       (id, source, source_file_id, name, path, mime_type, size, accessed_at, metadata)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.key,
        input.source,
        input.sourceFileId,
        input.name,
        input.path ?? null,
        input.mimeType ?? null,
        input.size ?? null,
        input.accessedAt,
        input.metadataJson,
      );
  }
  /** Tasks that wrote files after `since`, with the time of the first such file. */
  tasksWithFilesSince(since: number): { taskId: string; first: number }[] {
    return this.db
      .prepare(
        `SELECT task_id AS taskId, MIN(timestamp) AS first FROM (
           SELECT task_id, timestamp FROM task_events
           WHERE legacy_type IN ('file_created', 'artifact_created') AND timestamp > @since
           UNION ALL
           SELECT task_id, timestamp FROM task_events
           WHERE type IN ('file_created', 'artifact_created') AND legacy_type IS NULL
             AND timestamp > @since
         ) GROUP BY task_id ORDER BY first`,
      )
      .all({ since }) as { taskId: string; first: number }[];
  }

  /** Up to when the files of finished sessions have been recorded for the Library. */
  outputsRecordedUntil(): number {
    return Number(getMaintenanceStateValue(this.db, OUTPUTS_RECORDED_KEY)) || 0;
  }

  setOutputsRecordedUntil(until: number): void {
    setMaintenanceStateValue(this.db, OUTPUTS_RECORDED_KEY, String(until));
  }
}
