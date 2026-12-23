import { createHash } from "node:crypto";
import type Database from "better-sqlite3";
import type { Task } from "../../shared/types";
import { TaskStore } from "./repositories";

/** Only a digest of the submission is retained. Ignore property ordering on IPC retries. */
function fingerprint(task: unknown, attachments: unknown): string {
  const serialized = JSON.stringify([task, attachments], (_, value) => {
    if (!value || Array.isArray(value) || typeof value !== "object") return value;
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, value[key]]),
    );
  });
  return createHash("sha256").update(serialized).digest("hex");
}

/** Worker unit. An IPC retry can observe the admitted task but cannot start a second run. */
export class TaskSubmissionStore {
  constructor(private readonly db: Database.Database) {}

  createOnce(
    requestId: string,
    task: Omit<Task, "id" | "createdAt" | "updatedAt">,
    attachments?: readonly unknown[],
  ): { task: Task; created: boolean } {
    const hash = fingerprint(task, attachments ?? []);
    const tasks = new TaskStore(this.db);
    return this.db
      .transaction(() => {
        const row = this.db
          .prepare(
            "SELECT task_id, request_hash FROM task_submission_requests WHERE request_id = ?",
          )
          .get(requestId) as { task_id: string; request_hash: string } | undefined;
        if (row) {
          const previous = tasks.findById(row.task_id);
          if (!previous || row.request_hash !== hash)
            throw new Error("This submission belongs to a different request.");
          return { task: previous, created: false };
        }
        const created = tasks.create(task);
        const inserted = this.db
          .prepare(
            "INSERT INTO task_submission_requests(request_id, request_hash, task_id) VALUES (?,?,?)",
          )
          .run(requestId, hash, created.id);
        if (inserted.changes !== 1) throw new Error("Could not record the submission ID.");
        return { task: created, created: true };
      })
      .immediate();
  }
}
