import { createHash, randomUUID } from "node:crypto";
import type Database from "better-sqlite3";
import { personalAppCollection } from "../../shared/personal-apps";
import { rowCollectionJoin } from "./query";
import type {
  PersonalAppGmailDraftInput,
  PersonalAppGmailReview,
  PersonalAppScope,
} from "../../shared/personal-apps";

export const PERSONAL_APP_GMAIL_SCHEMA = `
CREATE TABLE IF NOT EXISTS personal_app_gmail_reviews (
  id TEXT PRIMARY KEY, app_id TEXT NOT NULL, row_id TEXT NOT NULL, action_id TEXT NOT NULL,
  app_revision INTEGER NOT NULL, row_revision INTEGER NOT NULL, effect_hash TEXT NOT NULL,
  binding_hash TEXT NOT NULL, account_email TEXT NOT NULL, recipient TEXT NOT NULL,
  subject TEXT NOT NULL, body TEXT NOT NULL, status TEXT NOT NULL, draft_id TEXT, owner_pid INTEGER, owner_id TEXT, resolution TEXT, issued_at INTEGER, expires_at INTEGER NOT NULL,
  FOREIGN KEY(app_id,row_id) REFERENCES personal_app_rows(app_id,id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_personal_app_gmail_effect ON personal_app_gmail_reviews(app_id,row_id,action_id,effect_hash) WHERE resolution IS NOT 'not_found';
CREATE INDEX IF NOT EXISTS idx_personal_app_gmail_issued ON personal_app_gmail_reviews(app_id,row_id,action_id,issued_at DESC);
CREATE INDEX IF NOT EXISTS idx_personal_app_gmail_expiry ON personal_app_gmail_reviews(expires_at) WHERE status='ready';
DELETE FROM personal_app_gmail_reviews WHERE status='ready' AND expires_at <= unixepoch()*1000;`;

// Including account and exact edited bytes prevents a confirmation from authorizing different contents.
function effectHash(p: PersonalAppGmailDraftInput) {
  return createHash("sha256")
    .update(JSON.stringify([p.accountEmail, p.to, p.subject, p.body]))
    .digest("hex");
}
export interface StoredGmailReview extends PersonalAppGmailReview {
  actionId: string;
  expectedRevision: number;
  rowId: string;
  rowRevision: number;
  bindingHash: string;
  expiresAt: number;
  ownerPid: number | null;
  ownerId: string | null;
}
const columns = `id AS reviewId, account_email AS accountEmail, recipient AS "to", subject, body, status, expires_at AS expiresAt, draft_id AS draftId, resolution, owner_pid AS ownerPid, owner_id AS ownerId,
  action_id AS actionId, app_revision AS expectedRevision, row_id AS rowId, row_revision AS rowRevision, binding_hash AS bindingHash`;
export class PersonalAppGmailStore {
  constructor(private readonly db: Database.Database) {}

  check(
    scope: PersonalAppScope,
    rowId: string,
    rowRevision: number,
    actionId: string,
    expectedRevision: number,
  ): void {
    const row = this.db
      .prepare(`SELECT a.revision AS appRevision, r.revision AS rowRevision, d.definition, c.collection_id
      FROM personal_apps a JOIN personal_app_rows r ON r.app_id = a.id AND r.id = ?
      ${rowCollectionJoin}
      JOIN personal_app_revisions d ON d.app_id = a.id AND d.revision = a.revision
      WHERE a.workspace_id = ? AND a.id = ? AND NOT EXISTS (SELECT 1 FROM personal_app_archives x WHERE x.app_id = a.id)`)
      .get(rowId, scope.workspaceId, scope.appId) as
      | { appRevision: number; rowRevision: number; definition: string; collection_id?: string }
      | undefined;
    if (!row || row.appRevision !== expectedRevision || row.rowRevision !== rowRevision)
      throw new Error("The app or record changed. Reopen it and review the draft again.");
    const definition = JSON.parse(
      row.definition,
    ) as import("../../shared/personal-apps").PersonalAppDefinition;
    if (
      !personalAppCollection(definition, row.collection_id ?? undefined).actions.some(
        (a) => a.id === actionId && a.type === "gmail_draft",
      )
    )
      throw new Error("This app revision does not declare that Gmail draft action.");
  }

  private unresolved(
    scope: PersonalAppScope,
    rowId: string,
    actionId: string,
  ): StoredGmailReview | undefined {
    return this.db
      .prepare(
        `SELECT ${columns} FROM personal_app_gmail_reviews WHERE app_id=? AND row_id=? AND action_id=? AND status IN ('pending','unknown') LIMIT 1`,
      )
      .get(scope.appId, rowId, actionId) as StoredGmailReview | undefined;
  }

  latest(
    scope: PersonalAppScope,
    rowId: string,
    actionId: string,
    id: string | null,
  ): StoredGmailReview | null {
    const row = this.db
      .prepare(`SELECT ${columns} FROM personal_app_gmail_reviews
      WHERE app_id=? AND row_id=? AND action_id=? AND app_id IN (SELECT id FROM personal_apps WHERE workspace_id=?)
      AND ((@id IS NOT NULL AND id=@id) OR (@id IS NULL AND issued_at IS NOT NULL AND status!='ready'))
      ORDER BY issued_at DESC,rowid DESC LIMIT 1`)
      .get(scope.appId, rowId, actionId, scope.workspaceId, { id }) as
      | StoredGmailReview
      | undefined;
    return row ?? null;
  }

  resolve(
    scope: PersonalAppScope,
    rowId: string,
    actionId: string,
    id: string,
    expectedStatus: "pending" | "unknown",
    owner: string | null,
    outcome: "found" | "not_found",
  ): StoredGmailReview {
    const row = this.latest(scope, rowId, actionId, id);
    if (!row || row.status !== expectedStatus || row.ownerId !== owner)
      throw new Error("The draft status changed. Check its current status.");
    this.db
      .prepare("UPDATE personal_app_gmail_reviews SET status='resolved', resolution=? WHERE id=?")
      .run(outcome, id);
    return this.review(scope, id);
  }

  discard(scope: PersonalAppScope, rowId: string, actionId: string, id: string): void {
    const row = this.latest(scope, rowId, actionId, id);
    if (!row) return;
    if (row.status !== "ready")
      throw new Error("An issued Gmail draft has a receipt and cannot be discarded.");
    this.db.prepare("DELETE FROM personal_app_gmail_reviews WHERE id=? AND status='ready'").run(id);
  }

  prepare(input: PersonalAppGmailDraftInput, bindingHash: string): StoredGmailReview {
    this.check(input, input.rowId, input.rowRevision, input.actionId, input.expectedRevision);
    const pending = this.unresolved(input, input.rowId, input.actionId);
    if (pending) return pending;
    this.db
      .prepare("DELETE FROM personal_app_gmail_reviews WHERE status='ready' AND expires_at<=?")
      .run(Date.now());
    const hash = effectHash(input);
    const prior = this.db
      .prepare(`SELECT ${columns} FROM personal_app_gmail_reviews
      WHERE app_id=? AND row_id=? AND action_id=? AND effect_hash=? AND resolution IS NOT 'not_found'`)
      .get(input.appId, input.rowId, input.actionId, hash) as StoredGmailReview | undefined;
    if (
      prior?.status === "ready" &&
      prior.bindingHash === bindingHash &&
      prior.expectedRevision === input.expectedRevision &&
      prior.rowRevision === input.rowRevision
    )
      return prior;
    // Preparing different edited contents supersedes the earlier unconfirmed review, including its body.
    this.db
      .prepare(
        "DELETE FROM personal_app_gmail_reviews WHERE app_id=? AND row_id=? AND action_id=? AND status='ready'",
      )
      .run(input.appId, input.rowId, input.actionId);
    if (prior && prior.status !== "ready") return prior;
    const id = randomUUID();
    this.db
      .prepare(`INSERT INTO personal_app_gmail_reviews (id,app_id,row_id,action_id,app_revision,row_revision,effect_hash,binding_hash,account_email,recipient,subject,body,expires_at,status)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,'ready')`)
      .run(
        id,
        input.appId,
        input.rowId,
        input.actionId,
        input.expectedRevision,
        input.rowRevision,
        hash,
        bindingHash,
        input.accountEmail,
        input.to,
        input.subject,
        input.body,
        Date.now() + 60 * 60 * 1000,
      );
    return this.review(input, id);
  }

  review(scope: PersonalAppScope, id: string): StoredGmailReview {
    const row = this.db
      .prepare(`SELECT ${columns} FROM personal_app_gmail_reviews WHERE id=? AND app_id=? AND app_id IN
      (SELECT id FROM personal_apps WHERE workspace_id=?)`)
      .get(id, scope.appId, scope.workspaceId) as StoredGmailReview | undefined;
    if (!row) throw new Error("Reviewed Gmail draft not found in this app.");
    return row;
  }

  claim(scope: PersonalAppScope, id: string, ownerPid: number, ownerId: string): boolean {
    const row = this.review(scope, id);
    if (row.status !== "ready") return false;
    if (row.expiresAt <= Date.now())
      throw new Error("The unconfirmed draft review expired. Review it again.");
    if (this.unresolved(scope, row.rowId, row.actionId))
      throw new Error("Check the existing draft receipt before starting another draft.");
    this.check(scope, row.rowId, row.rowRevision, row.actionId, row.expectedRevision);
    return (
      this.db
        .prepare(
          "UPDATE personal_app_gmail_reviews SET status='pending', owner_pid=?, owner_id=?, issued_at=? WHERE id=? AND status='ready'",
        )
        .run(ownerPid, ownerId, Date.now(), id).changes === 1
    );
  }
  finish(
    scope: PersonalAppScope,
    id: string,
    status: "created" | "unknown" | "ready",
    draftId: string | null,
  ): void {
    this.review(scope, id);
    const update = this.db
      .prepare(
        "UPDATE personal_app_gmail_reviews SET status=?, draft_id=? WHERE id=? AND status='pending'",
      )
      .run(status, draftId, id);
    if (update.changes !== 1) throw new Error("Draft receipt changed. Check its current status.");
  }
}
