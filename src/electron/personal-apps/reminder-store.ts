import { randomUUID } from "node:crypto";
import type Database from "better-sqlite3";
import { personalAppCollection } from "../../shared/personal-apps";
import { rowCollectionJoin } from "./query";
import type {
  PersonalAppDefinition,
  PersonalAppRecordScope,
  PersonalAppReminder,
  SavePersonalAppReminder,
} from "../../shared/personal-apps";
import type { AppNotification } from "../../shared/types";
import { NotificationInboxStore } from "../notifications/NotificationInboxStore";

export const PERSONAL_APP_REMINDER_SCHEMA = `
CREATE TABLE IF NOT EXISTS personal_app_reminders (
  id TEXT PRIMARY KEY, app_id TEXT NOT NULL, row_id TEXT NOT NULL,
  revision INTEGER NOT NULL, due_at INTEGER NOT NULL, message TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('scheduled','delivered','cancelled')),
  action_id TEXT, notification_id TEXT NOT NULL UNIQUE,
  FOREIGN KEY(app_id,row_id) REFERENCES personal_app_rows(app_id,id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_personal_app_reminders_due
  ON personal_app_reminders(due_at) WHERE status='scheduled';
CREATE INDEX IF NOT EXISTS idx_personal_app_reminders_row ON personal_app_reminders(app_id,row_id);
`;

const reminders = `SELECT m.id,m.app_id AS appId,m.row_id AS rowId,a.workspace_id AS workspaceId,
  m.revision,m.due_at AS dueAt,m.message,m.status,m.action_id AS actionId
  FROM personal_app_reminders m JOIN personal_apps a ON a.id=m.app_id`;

export class PersonalAppReminderStore {
  constructor(private readonly db: Database.Database) {}

  private record(scope: PersonalAppRecordScope) {
    const row = this.db
      .prepare(`SELECT a.revision AS appRevision,r.revision AS rowRevision,d.definition,c.collection_id
      FROM personal_apps a JOIN personal_app_rows r ON r.app_id=a.id
      ${rowCollectionJoin}
      JOIN personal_app_revisions d ON d.app_id=a.id AND d.revision=a.revision
      WHERE a.workspace_id=? AND a.id=? AND r.id=?
      AND NOT EXISTS (SELECT 1 FROM personal_app_archives x WHERE x.app_id=a.id)`)
      .get(scope.workspaceId, scope.appId, scope.rowId) as
      | { appRevision: number; rowRevision: number; definition: string; collection_id?: string }
      | undefined;
    if (!row) throw new Error("This record is unavailable. Open an active app and record.");
    return {
      ...row,
      collection: personalAppCollection(
        JSON.parse(row.definition) as PersonalAppDefinition,
        row.collection_id ?? undefined,
      ),
    };
  }

  private lookup(scope: PersonalAppRecordScope, id: string): PersonalAppReminder | undefined {
    return this.db
      .prepare(`${reminders} WHERE a.workspace_id=? AND m.app_id=? AND m.row_id=? AND m.id=?`)
      .get(scope.workspaceId, scope.appId, scope.rowId, id) as PersonalAppReminder | undefined;
  }

  list(scope: PersonalAppRecordScope): PersonalAppReminder[] {
    this.record(scope);
    return this.db
      .prepare(`${reminders} WHERE a.workspace_id=? AND m.app_id=? AND m.row_id=? ORDER BY
      CASE WHEN status='scheduled' THEN 0 ELSE 1 END,
      CASE WHEN status='scheduled' THEN due_at END ASC,due_at DESC LIMIT 200`)
      .all(scope.workspaceId, scope.appId, scope.rowId) as PersonalAppReminder[];
  }

  save(input: SavePersonalAppReminder, now: number): PersonalAppReminder {
    const row = this.record(input);
    const previous = this.lookup(input, input.id);
    const expected = input.expectedRevision;
    const actionId = input.actionId ?? null;
    if (previous && (previous.actionId ?? null) !== actionId)
      throw new Error("This reminder belongs to a different action.");
    if (
      previous &&
      previous.revision === (expected ?? 0) + 1 &&
      previous.status === "scheduled" &&
      previous.dueAt === input.dueAt &&
      previous.message === input.message
    )
      return previous;
    if (row.appRevision !== input.expectedAppRevision || row.rowRevision !== input.rowRevision)
      throw new Error("The app or record changed. Reopen the record before scheduling.");
    if (input.dueAt <= now) throw new Error("Choose a reminder time in the future.");
    if (previous) {
      if (previous.status !== "scheduled" || expected !== previous.revision)
        throw new Error("This reminder changed. Reload the record and try again.");
      this.db
        .prepare(
          `UPDATE personal_app_reminders SET revision=revision+1,due_at=?,message=? WHERE id=?`,
        )
        .run(input.dueAt, input.message, input.id);
    } else {
      if (expected !== undefined) throw new Error("This reminder is unavailable.");
      if (actionId) {
        if (
          !row.collection.actions.some(
            (action) => action.type === "reminder" && action.id === actionId,
          )
        )
          throw new Error("This reminder action is no longer in the app.");
      }
      const count = this.db
        .prepare(`SELECT count(*) AS total FROM personal_app_reminders
        WHERE app_id=? AND row_id=? AND status='scheduled'`)
        .get(input.appId, input.rowId) as { total: number };
      if (count.total >= 100) throw new Error("This record already has 100 scheduled reminders.");
      this.db
        .prepare(`INSERT INTO personal_app_reminders
        (id,app_id,row_id,revision,due_at,message,status,action_id,notification_id)
        VALUES (?,?,?,1,?,?,'scheduled',?,?)`)
        .run(
          input.id,
          input.appId,
          input.rowId,
          input.dueAt,
          input.message,
          actionId,
          randomUUID(),
        );
    }
    return this.lookup(input, input.id)!;
  }

  cancel(
    input: PersonalAppRecordScope & { id: string; expectedRevision: number },
  ): PersonalAppReminder {
    this.record(input);
    const previous = this.lookup(input, input.id);
    if (previous?.status === "cancelled" && previous.revision === input.expectedRevision + 1)
      return previous;
    if (
      !previous ||
      previous.status !== "scheduled" ||
      previous.revision !== input.expectedRevision
    )
      throw new Error("This reminder changed. Reload the record and try again.");
    this.db
      .prepare(
        "UPDATE personal_app_reminders SET status='cancelled', revision=revision+1 WHERE id=?",
      )
      .run(input.id);
    return this.lookup(input, input.id)!;
  }

  due(now: number, afterTime: number, afterId: string): PersonalAppReminder[] {
    return this.db
      .prepare(`${reminders} WHERE m.status='scheduled' AND m.due_at<=?
      AND (m.due_at,m.id)>(?,?)
      AND NOT EXISTS (SELECT 1 FROM personal_app_archives x WHERE x.app_id=a.id)
      ORDER BY m.due_at,m.id LIMIT 50`)
      .all(now, afterTime, afterId) as PersonalAppReminder[];
  }

  /** The worker's enclosing write transaction commits the inbox item and reminder together. */
  deliver(input: PersonalAppReminder, now: number): AppNotification | null {
    const reminder = this.lookup(input, input.id);
    if (
      !reminder ||
      reminder.revision !== input.revision ||
      reminder.dueAt > now ||
      reminder.status !== "scheduled"
    )
      return null;
    const info = this.db
      .prepare(`SELECT json_extract(d.definition,'$.name') AS title,
      m.notification_id AS notificationId
      FROM personal_app_reminders m JOIN personal_apps a ON a.id=m.app_id
      JOIN personal_app_revisions d ON d.app_id=a.id AND d.revision=a.revision
      LEFT JOIN personal_app_row_collections c ON c.app_id=m.app_id AND c.row_id=m.row_id
      WHERE m.id=? AND NOT EXISTS (SELECT 1 FROM personal_app_archives x WHERE x.app_id=a.id)
      AND (c.collection_id IS NULL OR EXISTS (SELECT 1 FROM json_each(d.definition,'$.collections') j
        WHERE json_extract(j.value,'$.id')=c.collection_id))`)
      .get(reminder.id) as { title: string; notificationId: string } | undefined;
    if (!info) return null;
    const result = new NotificationInboxStore(this.db).add(
      {
        type: "info",
        id: info.notificationId,
        title: info.title,
        message: reminder.message,
        read: false,
        createdAt: now,
        workspaceId: reminder.workspaceId,
        openTarget: "personal_app_record",
        personalAppId: reminder.appId,
        personalAppRowId: reminder.rowId,
      },
      null,
    );
    this.db
      .prepare(
        "UPDATE personal_app_reminders SET status='delivered', revision=revision+1 WHERE id=?",
      )
      .run(reminder.id);
    return result.added ? result.notification : null;
  }
}
