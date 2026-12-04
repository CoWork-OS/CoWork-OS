// Keep this SQL free of runtime imports for the database bootstrap worker.
const PERSONAL_APP_GMAIL_SCHEMA = `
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

const PERSONAL_APP_REMINDER_SCHEMA = `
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

export const PERSONAL_APP_SCHEMA = `
CREATE TABLE IF NOT EXISTS personal_apps (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  pinned INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_personal_apps_workspace ON personal_apps(workspace_id);
CREATE TABLE IF NOT EXISTS personal_app_revisions (
  app_id TEXT NOT NULL REFERENCES personal_apps(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL, definition TEXT NOT NULL,
  PRIMARY KEY(app_id, revision)
);
CREATE TABLE IF NOT EXISTS personal_app_rows (
  app_id TEXT NOT NULL REFERENCES personal_apps(id) ON DELETE CASCADE,
  id TEXT NOT NULL, revision INTEGER NOT NULL, values_json TEXT NOT NULL,
  PRIMARY KEY(app_id, id)
);
CREATE TABLE IF NOT EXISTS personal_app_migration_recovery (
  app_id TEXT NOT NULL, row_id TEXT NOT NULL, source_revision INTEGER NOT NULL,
  migration_revision INTEGER NOT NULL, originals_json TEXT NOT NULL,
  PRIMARY KEY(app_id, row_id, migration_revision),
  FOREIGN KEY(app_id, row_id) REFERENCES personal_app_rows(app_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_personal_app_migration_recovery_source
  ON personal_app_migration_recovery(app_id, source_revision, migration_revision);
CREATE TABLE IF NOT EXISTS personal_app_row_collections (
  app_id TEXT NOT NULL, row_id TEXT NOT NULL, collection_id TEXT NOT NULL,
  PRIMARY KEY(app_id, row_id),
  FOREIGN KEY(app_id, row_id) REFERENCES personal_app_rows(app_id,id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_personal_app_row_collections ON personal_app_row_collections(app_id,collection_id,row_id);
CREATE TABLE IF NOT EXISTS personal_app_row_relations (
  app_id TEXT NOT NULL, source_id TEXT NOT NULL, field_id TEXT NOT NULL, target_id TEXT NOT NULL,
  PRIMARY KEY(app_id,source_id,field_id),
  FOREIGN KEY(app_id, source_id) REFERENCES personal_app_rows(app_id,id) ON DELETE CASCADE,
  FOREIGN KEY(app_id, target_id) REFERENCES personal_app_rows(app_id,id)
);
CREATE INDEX IF NOT EXISTS idx_personal_app_row_relations_target ON personal_app_row_relations(app_id,target_id);
CREATE TABLE IF NOT EXISTS personal_app_attachments (
  id TEXT PRIMARY KEY, app_id TEXT NOT NULL, row_id TEXT NOT NULL,
  name TEXT NOT NULL, size INTEGER NOT NULL, created_at INTEGER NOT NULL,
  digest TEXT NOT NULL, bytes BLOB NOT NULL,
  UNIQUE(app_id,row_id,name,digest),
  FOREIGN KEY(app_id,row_id) REFERENCES personal_app_rows(app_id,id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS personal_app_source_receipts (
  app_id TEXT NOT NULL, digest TEXT NOT NULL, row_id TEXT NOT NULL, name TEXT,
  PRIMARY KEY(app_id, digest), UNIQUE(app_id, row_id),
  FOREIGN KEY(app_id, row_id) REFERENCES personal_app_rows(app_id, id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS personal_app_previous_sources (
  app_id TEXT NOT NULL, digest TEXT NOT NULL, row_id TEXT NOT NULL,
  PRIMARY KEY(app_id, digest),
  FOREIGN KEY(app_id, row_id) REFERENCES personal_app_rows(app_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_personal_app_previous_sources_row ON personal_app_previous_sources(app_id, row_id);
CREATE TABLE IF NOT EXISTS personal_app_archives (
  app_id TEXT PRIMARY KEY REFERENCES personal_apps(id) ON DELETE CASCADE
);
${PERSONAL_APP_GMAIL_SCHEMA}
${PERSONAL_APP_REMINDER_SCHEMA}`;
