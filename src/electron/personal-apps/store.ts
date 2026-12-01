import { PERSONAL_APP_GMAIL_SCHEMA } from "./gmail-store";
import { PERSONAL_APP_REMINDER_SCHEMA } from "./reminder-store";
import { createHash, randomUUID } from "node:crypto";
import type Database from "better-sqlite3";
import {
  migrationOriginals,
  migrationSchemaBlockers,
  projectMigrationRow,
  type MigrationRowRecovery,
} from "./migration";
import {
  collectionKey,
  queryStoredAppRows,
  rowCollectionJoin,
  rowsWithSource,
  type StoredAppRow as StoredRow,
} from "./query";
import {
  assertCompatiblePersonalAppRevision,
  normalizePersonalAppSourceText,
  personalAppCollection,
  personalAppCollections,
  personalAppFieldChanges,
  personalAppTitleField,
  personalAppFold,
  PRIMARY_PERSONAL_APP_COLLECTION,
  PERSONAL_APP_ATTACHMENT_MAX_BYTES,
  PERSONAL_APP_ATTACHMENT_MAX_PER_RECORD,
  parsePersonalAppDefinition,
  validatePersonalAppValues,
  type InstalledPersonalApp,
  type PersonalAppDefinition,
  type PersonalAppCollection,
  type PersonalAppAttachment,
  type PersonalAppLinkedRecord,
  type PersonalAppMigrationPreview,
  type PersonalAppDataExport,
  type PersonalAppRow,
  type PersonalAppScope,
  type PersonalAppValues,
  type PersonalAppsAPI,
} from "../../shared/personal-apps";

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

type Input<K extends keyof PersonalAppsAPI> = Parameters<PersonalAppsAPI[K]>[0];
interface StoredApp {
  id: string;
  workspace_id: string;
  pinned: number;
  archived: number;
  revision: number;
  definition: string;
}

function appFromRow(row: StoredApp): InstalledPersonalApp {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    pinned: Boolean(row.pinned),
    archived: Boolean(row.archived),
    revision: row.revision,
    definition: JSON.parse(row.definition) as PersonalAppDefinition,
  };
}

/** A restored layout can hide fields whose values belong to later revisions. */
function visibleValues(
  definition: Pick<PersonalAppCollection, "fields">,
  stored: PersonalAppValues,
): PersonalAppValues {
  return Object.fromEntries(
    definition.fields
      .filter((field) => Object.hasOwn(stored, field.id))
      .map((field) => [field.id, stored[field.id]]),
  );
}

const appWithDefinition = `SELECT a.id, a.workspace_id, a.pinned, r.revision, r.definition,
  EXISTS(SELECT 1 FROM personal_app_archives x WHERE x.app_id = a.id) AS archived
  FROM personal_apps a JOIN personal_app_revisions r ON r.app_id = a.id`;

function fromStoredRow(row: StoredRow, collection?: PersonalAppCollection): PersonalAppRow {
  const values = JSON.parse(row.values_json) as PersonalAppValues;
  return {
    id: row.id,
    revision: row.revision,
    values: collection ? visibleValues(collection, values) : values,
    ...(row.collection_id ? { collectionId: row.collection_id } : {}),
    ...(row.source_name ? { sourceName: row.source_name } : {}),
    ...(row.has_source ? { hasSource: true } : {}),
  };
}

function sourceDigest(text: string, collectionId: string): string {
  const hash = createHash("sha256").update(normalizePersonalAppSourceText(text)).digest("hex");
  return collectionId === PRIMARY_PERSONAL_APP_COLLECTION ? hash : collectionId + ":" + hash;
}

/** Methods execute inside services-domain transaction units on the profile database. */
export class PersonalAppStore {
  constructor(private readonly db: Database.Database) {}

  private displayRow(app: InstalledPersonalApp, row: StoredRow): PersonalAppRow {
    const collection = personalAppCollection(app.definition, row.collection_id ?? undefined);
    const result = fromStoredRow(row, collection);
    const labels: Record<string, string> = {};
    for (const field of collection.fields) {
      const target = result.values[field.id];
      if (!field.targetCollectionId || typeof target !== "string") continue;
      const title = personalAppTitleField(
        personalAppCollection(app.definition, field.targetCollectionId),
      );
      const match = title
        ? (this.db
            .prepare(`SELECT json_extract(values_json,?) AS label
        FROM personal_app_rows WHERE app_id=? AND id=?`)
            .get("$." + title, app.id, target) as { label?: string } | undefined)
        : undefined;
      labels[field.id] = match?.label || target;
    }
    return Object.keys(labels).length ? { ...result, relationLabels: labels } : result;
  }

  linkedRecords(input: Input<"linkedRecords">): PersonalAppLinkedRecord[] {
    const app = this.get(input);
    this.getRow(input);
    const collections = new Map(
      personalAppCollections(app.definition).map((collection) => [collection.id, collection]),
    );
    const rows = this.db
      .prepare(`SELECT r.id,r.values_json,c.collection_id,l.field_id
      FROM personal_app_row_relations l JOIN personal_app_rows r ON r.app_id=l.app_id AND r.id=l.source_id
      ${rowCollectionJoin} WHERE l.app_id=@appId AND l.target_id=@targetId
      AND EXISTS (SELECT 1 FROM json_each(@visible) keys WHERE keys.value=${collectionKey} || ':' || l.field_id)
      ORDER BY r.rowid,l.field_id LIMIT 100`)
      .all({
        appId: app.id,
        targetId: input.rowId,
        visible: JSON.stringify(
          Array.from(collections.values()).flatMap((collection) =>
            collection.fields
              .filter((field) => field.type === "relation")
              .map((field) => collection.id + ":" + field.id),
          ),
        ),
      }) as Array<StoredRow & { field_id: string }>;
    return rows.map((row) => {
      const collection = collections.get(row.collection_id ?? PRIMARY_PERSONAL_APP_COLLECTION)!;
      const field = collection.fields.find((item) => item.id === row.field_id)!;
      const title = personalAppTitleField(collection);
      const values = JSON.parse(row.values_json) as PersonalAppValues;
      return {
        id: row.id,
        label: String((title && values[title]) || "Untitled record"),
        collectionName: collection.name,
        fieldName: field.label,
        fieldId: field.id,
      };
    });
  }

  relationOptions(input: Input<"relationOptions">): Array<{ id: string; label: string }> {
    const app = this.get(input);
    const collection = personalAppCollection(app.definition, input.collectionId);
    const title = personalAppTitleField(collection);
    const label = title ? "COALESCE(NULLIF(json_extract(r.values_json,@title),''),r.id)" : "r.id";
    // Keep relation lookups bounded and search the whole target collection.
    const pattern = personalAppFold(input.search?.trim() ?? "");
    this.db.function("personal_app_relation_fold", { deterministic: true }, personalAppFold);
    return this.db
      .prepare(`SELECT r.id,${label} AS label FROM personal_app_rows r ${rowCollectionJoin}
      WHERE r.app_id=@appId AND ${collectionKey}=@collectionId
      AND instr(personal_app_relation_fold(${label}),@search)>0 ORDER BY label COLLATE NOCASE,r.id LIMIT 40`)
      .all({
        appId: app.id,
        collectionId: collection.id,
        title: title ? "$." + title : null,
        search: pattern,
      }) as Array<{ id: string; label: string }>;
  }

  list({ workspaceId, archived = false }: Input<"list">): InstalledPersonalApp[] {
    const rows = this.db
      .prepare(`${appWithDefinition} WHERE a.workspace_id = ?
      AND r.revision = a.revision AND archived = ? ORDER BY a.pinned DESC, a.rowid DESC`)
      .all(workspaceId, archived ? 1 : 0) as StoredApp[];
    return rows.map(appFromRow);
  }

  get(scope: PersonalAppScope): InstalledPersonalApp {
    const app = this.lookup(scope);
    if (app.archived) throw new Error("Restore this archived app before opening it.");
    return app;
  }

  private lookup({ workspaceId, appId }: PersonalAppScope): InstalledPersonalApp {
    const row = this.db
      .prepare(`${appWithDefinition} WHERE a.workspace_id = ? AND a.id = ?
      AND r.revision = a.revision`)
      .get(workspaceId, appId) as StoredApp | undefined;
    if (!row) throw new Error("Personal app not found in this workspace.");
    return appFromRow(row);
  }

  history(scope: PersonalAppScope): InstalledPersonalApp[] {
    this.get(scope);
    const rows = this.db
      .prepare(`${appWithDefinition} WHERE a.workspace_id = ? AND a.id = ?
      ORDER BY r.revision DESC`)
      .all(scope.workspaceId, scope.appId) as StoredApp[];
    return rows.map(appFromRow);
  }

  save(input: Input<"save">): InstalledPersonalApp {
    const definition = parsePersonalAppDefinition(input.definition);
    if (input.appId) {
      const current = this.get({ workspaceId: input.workspaceId, appId: input.appId });
      this.expectRevision(current.revision, input.expectedRevision);
      assertCompatiblePersonalAppRevision(current.definition, definition);
      if (personalAppFieldChanges(current.definition, definition).some(({ before, after }) =>
        before?.formula && JSON.stringify(before.formula) !== JSON.stringify(after?.formula)))
        throw new Error("Changing a formula requires a migration preview.");
      const [blocker] = this.hiddenFieldBlockers(current, definition);
      if (blocker) throw new Error(blocker);
      return this.activate(current, definition);
    }
    if (input.expectedRevision !== undefined)
      throw new Error("New apps have no previous revision.");
    const id = randomUUID();
    this.db
      .prepare("INSERT INTO personal_apps(id, workspace_id, revision) VALUES(?, ?, 1)")
      .run(id, input.workspaceId);
    this.db
      .prepare("INSERT INTO personal_app_revisions(app_id, revision, definition) VALUES(?, 1, ?)")
      .run(id, JSON.stringify(definition));
    return this.get({ workspaceId: input.workspaceId, appId: id });
  }

  restore(input: Input<"restore">): InstalledPersonalApp {
    const current = this.get(input);
    this.expectRevision(current.revision, input.expectedRevision);
    if (current.revision === input.revision) return current;
    const definition = this.revisionDefinition(current.id, input.revision);
    const changes = personalAppFieldChanges(current.definition, definition);
    const [blocker] = this.hiddenFieldBlockers(current, definition);
    if (blocker) throw new Error(blocker);
    if (this.recoveryRevision(current, input.revision) !== undefined ||
      changes.some(({ before, after }) => before && after &&
      (before.type !== after.type || before.targetCollectionId !== after.targetCollectionId ||
        before.currency !== after.currency ||
        JSON.stringify(before.formula) !== JSON.stringify(after.formula))))
      throw new Error("Review the record changes before restoring this version.");
    return this.activate(current, definition);
  }

  private revisionDefinition(appId: string, revision: number): PersonalAppDefinition {
    const previous = this.db
      .prepare("SELECT definition FROM personal_app_revisions WHERE app_id = ? AND revision = ?")
      .get(appId, revision) as { definition: string } | undefined;
    if (!previous) throw new Error("App revision not found.");
    return parsePersonalAppDefinition(JSON.parse(previous.definition));
  }

  private hiddenFieldBlockers(current: InstalledPersonalApp, definition: PersonalAppDefinition) {
    const key = (collectionId: string, fieldId: string) => collectionId + "/" + fieldId;
    const active = new Map(personalAppCollections(current.definition).map(({ id, fields }) =>
      [id, new Set(fields.map((field) => field.id))]));
    const additions = new Map(personalAppCollections(definition).flatMap(({ id, fields }) =>
      fields.filter((field) => !active.get(id)?.has(field.id))
        .map((field) => [key(id, field.id), field] as const)));
    if (!additions.size) return [];
    const blockers: string[] = [];
    for (const previous of this.history({ workspaceId: current.workspaceId, appId: current.id })) {
      for (const collection of personalAppCollections(previous.definition)) {
        for (const field of collection.fields) {
          const fieldKey = key(collection.id, field.id);
          const after = additions.get(fieldKey);
          if (!after) continue;
          additions.delete(fieldKey);
          if (field.type !== after.type || field.currency !== after.currency ||
            field.targetCollectionId !== after.targetCollectionId)
            blockers.push(`The type, currency or relation of hidden field ${field.label} cannot change. Restore a version that uses its saved type first.`);
        }
      }
      if (!additions.size) break;
    }
    return blockers;
  }

  private *scanRows(appId: string) {
    // Keyset pages allow updates between reads without mutating an open cursor.
    const page = this.db.prepare(
      `SELECT r.id, r.revision, r.values_json, c.collection_id FROM personal_app_rows r ${rowCollectionJoin}
      WHERE r.app_id = ? AND r.id > ? ORDER BY r.id LIMIT 250`,
    );
    let cursor = "";
    for (;;) {
      const rows = page.all(appId, cursor) as StoredRow[];
      if (!rows.length) return;
      yield* rows;
      cursor = rows[rows.length - 1].id;
    }
  }

  private migrationTarget(input: Input<"previewMigration">) {
    const current = this.get(input);
    this.expectRevision(current.revision, input.expectedRevision);
    const definition = input.restoreRevision === undefined
      ? parsePersonalAppDefinition(input.definition)
      : this.revisionDefinition(current.id, input.restoreRevision);
    const recoveryRevision = input.restoreRevision === undefined
      ? undefined
      : this.recoveryRevision(current, input.restoreRevision);
    return {
      current, definition, recoveryRevision,
      recover: input.skipRecovery ? undefined : recoveryRevision,
    };
  }

  private recoveryRevision(current: InstalledPersonalApp, sourceRevision: number) {
    const { revision } = this.db.prepare(
      `SELECT MAX(migration_revision) AS revision FROM personal_app_migration_recovery
       WHERE app_id = ? AND source_revision = ?`,
    ).get(current.id, sourceRevision) as { revision: number | null };
    if (revision === null) return undefined;
    // View and action edits can follow a migration. A different field schema needs its own review.
    const applied = this.revisionDefinition(current.id, revision);
    if (personalAppFieldChanges(applied, current.definition).length) return undefined;
    return revision;
  }

  private recoveryRows(appId: string, revision?: number) {
    if (revision === undefined) return undefined;
    const lookup = this.db.prepare(
      `SELECT originals_json FROM personal_app_migration_recovery
       WHERE app_id = ? AND row_id = ? AND migration_revision = ?`,
    );
    return (rowId: string): MigrationRowRecovery | undefined => {
      const saved = lookup.get(appId, rowId, revision) as { originals_json: string } | undefined;
      return saved ? JSON.parse(saved.originals_json) as MigrationRowRecovery : undefined;
    };
  }

  previewMigration(input: Input<"previewMigration">): PersonalAppMigrationPreview {
    return this.migrationPreview(this.migrationTarget(input), input.restoreRevision);
  }

  applyMigration(input: Input<"applyMigration">, mayDelete: boolean): InstalledPersonalApp {
    const target = this.migrationTarget(input);
    const preview = this.migrationPreview(target, input.restoreRevision);
    if (preview.fingerprint !== input.fingerprint)
      throw new Error("Records or the proposed changes changed. Review the migration again.");
    if (preview.blockers.length || preview.recordsBlocked || preview.recordsConflicted)
      throw new Error("Resolve the issues in the migration preview before applying.");
    if (!mayDelete && preview.fields.some(({ after, counts }) => !after || counts.cleared || counts.replaced))
      throw new Error("Delete access is disabled for this workspace.");
    return this.activate(target.current, target.definition, { recover: target.recover });
  }

  private migrationPreview(
    { current, definition, recover, recoveryRevision }: ReturnType<PersonalAppStore["migrationTarget"]>,
    restoreRevision?: number,
  ): PersonalAppMigrationPreview {
    const hash = createHash("sha256")
      .update(JSON.stringify([current.id, current.revision, restoreRevision, recover, definition]));
    const recovery = this.recoveryRows(current.id, recover);
    const prior = new Map(personalAppCollections(current.definition).map((item) => [item.id, item]));
    const next = new Map(personalAppCollections(definition).map((item) => [item.id, item]));
    const blockers = [
      ...this.hiddenFieldBlockers(current, definition),
      ...migrationSchemaBlockers(current.definition, definition, restoreRevision !== undefined),
    ];
    const fields = new Map<string, PersonalAppMigrationPreview["fields"][number]>();
    for (const change of personalAppFieldChanges(current.definition, definition)) {
      fields.set(change.collectionId + "/" + (change.after ?? change.before)!.id, {
        ...change, counts: {}, examples: [],
      });
    }
    let recordsScanned = 0;
    let recordsAffected = 0;
    let recordsBlocked = 0;
    let recordsConflicted = 0;
    for (const row of this.scanRows(current.id)) {
      const collectionId = row.collection_id ?? PRIMARY_PERSONAL_APP_COLLECTION;
      const before = prior.get(collectionId);
      const after = next.get(collectionId);
      if (!before && !after) continue;
      hash.update(JSON.stringify([row.id, row.revision, collectionId]));
      recordsScanned++;
      if (blockers.length) continue;
      const stored = JSON.parse(row.values_json) as PersonalAppValues;
      const originals = recovery?.(row.id);
      const { values, effects } = projectMigrationRow(before, after, stored, originals);
      if (!effects.size && !!before === !!after) continue;
      recordsAffected++;
      const outcomes = new Set(effects.values());
      if (outcomes.has("blocked")) recordsBlocked++;
      if (outcomes.has("conflict")) recordsConflicted++;
      for (const [id, effect] of effects) {
        const key = collectionId + "/" + id;
        let report = fields.get(key);
        if (!report) {
          report = {
            collectionId, collectionName: (after ?? before)!.name,
            before: before?.fields.find((field) => field.id === id),
            after: after?.fields.find((field) => field.id === id),
            counts: {}, examples: [],
          };
          fields.set(key, report);
        }
        report.counts[effect] = (report.counts[effect] ?? 0) + 1;
        // Keep the response bounded even when the fields contain long source text.
        if (report.examples.some((example) => example.effect === effect)) continue;
        const label = personalAppTitleField(before ?? after!);
        const sample = (value: PersonalAppValues[string] | undefined) =>
          typeof value === "string" && value.length > 120 ? value.slice(0, 119) + "…" : (value ?? null);
        report.examples.push({
          record: String(sample(label && Object.hasOwn(stored, label) ? stored[label] : null) ?? row.id),
          effect, before: report.before && Object.hasOwn(stored, id) ? sample(stored[id]) : null,
          after: effect === "conflict" ? sample(originals?.[id]?.original)
            : effect === "blocked" || !report.after ? null : sample(values[id]),
        });
      }
    }
    return { fingerprint: hash.digest("hex"), recordsScanned, recordsAffected,
      recordsBlocked, recordsConflicted, recoveryAvailable: recoveryRevision !== undefined,
      blockers, fields: [...fields.values()] };
  }

  private expectRevision(actual: number, expected?: number): void {
    if (actual !== expected) throw new Error("This item changed. Reload it before saving.");
  }

  private activate(
    current: InstalledPersonalApp,
    definition: PersonalAppDefinition,
    migration?: { recover?: number },
  ): InstalledPersonalApp {
    const revision = current.revision + 1;
    const collections = new Map(
      personalAppCollections(definition).map((collection) => [collection.id, collection]),
    );
    const prior = new Map(personalAppCollections(current.definition).map((item) => [item.id, item]));
    const recovery = this.recoveryRows(current.id, migration?.recover);
    const saveOriginals = migration && this.db.prepare(
      `INSERT INTO personal_app_migration_recovery
       (app_id, row_id, source_revision, migration_revision, originals_json) VALUES (?, ?, ?, ?, ?)`,
    );
    const update = this.db.prepare(
      "UPDATE personal_app_rows SET values_json = ?, revision = revision + 1 WHERE app_id = ? AND id = ?",
    );
    for (const row of this.scanRows(current.id)) {
      const id = row.collection_id ?? PRIMARY_PERSONAL_APP_COLLECTION;
      const collection = collections.get(id);
      if (!collection) continue;
      const stored = JSON.parse(row.values_json) as PersonalAppValues;
      const projected = migration && projectMigrationRow(prior.get(id), collection, stored, recovery?.(row.id));
      const visible = projected ? projected.values
        : validatePersonalAppValues(collection, visibleValues(collection, stored));
      if (projected && saveOriginals) {
        const originals = migrationOriginals(prior.get(id), stored, visible, projected.effects);
        if (Object.keys(originals).length)
          saveOriginals.run(current.id, row.id, current.revision, revision, JSON.stringify(originals));
      }
      if (Object.entries(visible).some(([key, value]) => stored[key] !== value))
        update.run(JSON.stringify({ ...stored, ...visible }), current.id, row.id);
    }
    this.db
      .prepare("INSERT INTO personal_app_revisions(app_id, revision, definition) VALUES(?, ?, ?)")
      .run(current.id, revision, JSON.stringify(definition));
    this.db.prepare("UPDATE personal_apps SET revision = ? WHERE id = ?").run(revision, current.id);
    return { ...current, revision, definition };
  }

  queryRows(input: Input<"queryRows">) {
    const app = this.get(input);
    const page = queryStoredAppRows(this.db, app.id, app.definition, input);
    return { ...page, rows: page.rows.map((row) => this.displayRow(app, row)) };
  }

  listRows(input: Input<"listRows">): PersonalAppRow[] {
    const app = this.get(input);
    const collection = personalAppCollection(app.definition, input.collectionId);
    const rows = this.db
      .prepare(
        `${rowsWithSource} WHERE r.app_id = ? AND ${collectionKey}=? ORDER BY r.rowid LIMIT ? OFFSET ?`,
      )
      .all(app.id, collection.id, input.limit ?? 1000, input.offset ?? 0) as StoredRow[];
    return rows.map((row) => this.displayRow(app, row));
  }

  getRow(input: Input<"getRow">): PersonalAppRow {
    const app = this.get(input);
    const row = this.db
      .prepare(`${rowsWithSource} WHERE r.app_id = ? AND r.id = ?`)
      .get(app.id, input.rowId) as StoredRow | undefined;
    if (!row) throw new Error("This record is no longer available.");
    return this.displayRow(app, row);
  }

  listAttachments(input: Input<"listAttachments">): PersonalAppAttachment[] {
    this.getRow(input);
    return this.db
      .prepare(`SELECT id,name,size,created_at AS createdAt
      FROM personal_app_attachments WHERE app_id=? AND row_id=? ORDER BY created_at,id`)
      .all(input.appId, input.rowId) as PersonalAppAttachment[];
  }

  addAttachment(input: Input<"addAttachment">, now: number): PersonalAppAttachment {
    const existing = this.listAttachments(input);
    if (input.content.length > Math.ceil(PERSONAL_APP_ATTACHMENT_MAX_BYTES / 3) * 4)
      throw new Error("Choose a file of 2 MiB or less.");
    const bytes = Buffer.from(input.content, "base64");
    if (
      bytes.length > PERSONAL_APP_ATTACHMENT_MAX_BYTES ||
      bytes.toString("base64") !== input.content
    )
      throw new Error("The attachment data is invalid or too large.");
    const digest = createHash("sha256").update(bytes).digest("hex");
    const same = this.db
      .prepare(`SELECT id,name,size,created_at AS createdAt FROM personal_app_attachments
      WHERE app_id=? AND row_id=? AND name=? AND digest=?`)
      .get(input.appId, input.rowId, input.name, digest) as PersonalAppAttachment | undefined;
    if (same) return same;
    if (existing.length >= PERSONAL_APP_ATTACHMENT_MAX_PER_RECORD)
      throw new Error("This record already has 10 attachments.");
    const attachment = { id: randomUUID(), name: input.name, size: bytes.length, createdAt: now };
    this.db
      .prepare(`INSERT INTO personal_app_attachments(id,app_id,row_id,name,size,created_at,digest,bytes)
      VALUES(?,?,?,?,?,?,?,?)`)
      .run(
        attachment.id,
        input.appId,
        input.rowId,
        attachment.name,
        attachment.size,
        now,
        digest,
        bytes,
      );
    return attachment;
  }

  getAttachment(input: Input<"getAttachment">): PersonalAppAttachment & { content: string } {
    this.getRow(input);
    const match = this.db
      .prepare(`SELECT id,name,size,created_at AS createdAt,bytes
      FROM personal_app_attachments WHERE app_id=? AND row_id=? AND id=?`)
      .get(input.appId, input.rowId, input.attachmentId) as
      | (PersonalAppAttachment & { bytes: Buffer })
      | undefined;
    if (!match) throw new Error("This attachment is no longer available.");
    const { bytes, ...metadata } = match;
    return { ...metadata, content: bytes.toString("base64") };
  }

  removeAttachment(input: Input<"removeAttachment">): void {
    this.getRow(input);
    this.db
      .prepare("DELETE FROM personal_app_attachments WHERE app_id=? AND row_id=? AND id=?")
      .run(input.appId, input.rowId, input.attachmentId);
  }

  private importedRow(app: InstalledPersonalApp, digest: string): PersonalAppRow | null {
    const match = this.db
      .prepare(`${rowsWithSource} WHERE r.app_id = @appId AND r.id IN (
        SELECT row_id FROM personal_app_source_receipts WHERE app_id = @appId AND digest = @digest
        UNION SELECT row_id FROM personal_app_previous_sources WHERE app_id = @appId AND digest = @digest
      )`)
      .get({ appId: app.id, digest }) as StoredRow | undefined;
    return match ? { ...this.displayRow(app, match), alreadyImported: true } : null;
  }

  findImportedSource(input: Input<"findImportedSource">): PersonalAppRow | null {
    const app = this.get(input);
    this.expectRevision(app.revision, input.expectedRevision);
    const collection = personalAppCollection(app.definition, input.collectionId);
    return this.importedRow(app, sourceDigest(input.sourceText, collection.id));
  }

  private inspectRefresh(input: Input<"inspectSourceRefresh">) {
    const app = this.get(input);
    this.expectRevision(app.revision, input.expectedAppRevision);
    const source = this.db
      .prepare(`SELECT r.revision, s.digest, s.name, c.collection_id
      FROM personal_app_rows r JOIN personal_app_source_receipts s
      ON s.app_id=r.app_id AND s.row_id=r.id ${rowCollectionJoin} WHERE r.app_id=? AND r.id=?`)
      .get(app.id, input.rowId) as
      | { revision: number; digest: string; name: string | null; collection_id?: string }
      | undefined;
    if (!source) throw new Error("This record has no imported source to refresh.");
    this.expectRevision(source.revision, input.expectedRevision);
    const collection = personalAppCollection(app.definition, source.collection_id ?? undefined);
    const digest = sourceDigest(input.sourceText, collection.id);
    const match = this.importedRow(app, digest);
    const status =
      digest === source.digest
        ? "unchanged"
        : match && match.id !== input.rowId
          ? "already_imported"
          : "changed";
    return { app, source, digest, status } as const;
  }

  inspectSourceRefresh(input: Input<"inspectSourceRefresh">) {
    return this.inspectRefresh(input).status;
  }

  applySourceRefresh(input: Input<"applySourceRefresh">): PersonalAppRow {
    const { app, source, digest, status } = this.inspectRefresh(input);
    if (status === "unchanged") return this.getRow(input);
    if (status === "already_imported")
      throw new Error("This source belongs to another record in this app.");
    const current = this.getRow(input);
    const collection = personalAppCollection(app.definition, current.collectionId);
    if (
      !collection.fields.some(
        (field) => field.type !== "formula" && Object.hasOwn(input.changes, field.id),
      )
    )
      throw new Error("Choose at least one editable field to update.");
    this.saveRow({
      workspaceId: app.workspaceId,
      appId: app.id,
      rowId: input.rowId,
      expectedAppRevision: app.revision,
      expectedRevision: current.revision,
      values: { ...current.values, ...input.changes },
    });
    this.db
      .prepare(`INSERT OR IGNORE INTO personal_app_previous_sources(app_id,digest,row_id)
      VALUES(?,?,?)`)
      .run(app.id, source.digest, input.rowId);
    this.db
      .prepare(`UPDATE personal_app_source_receipts SET digest=?,name=?
      WHERE app_id=? AND row_id=?`)
      .run(digest, input.sourceName ?? source.name, app.id, input.rowId);
    return this.getRow(input);
  }

  saveRow(input: Input<"saveRow">): PersonalAppRow {
    const app = this.get(input);
    if (input.expectedAppRevision !== undefined)
      this.expectRevision(app.revision, input.expectedAppRevision);
    if (input.sourceName && !input.sourceText)
      throw new Error("Select source text before saving its name.");
    if (input.rowId && input.sourceText)
      throw new Error("Import reviewed source text as a new record.");
    const row = input.rowId
      ? (this.db
          .prepare(`${rowsWithSource} WHERE r.app_id = ? AND r.id = ?`)
          .get(app.id, input.rowId) as StoredRow | undefined)
      : undefined;
    if (input.rowId && !row) throw new Error("Record not found in this app.");
    const collection = personalAppCollection(
      app.definition,
      row ? (row.collection_id ?? PRIMARY_PERSONAL_APP_COLLECTION) : input.collectionId,
    );
    if (input.collectionId !== undefined && collection.id !== input.collectionId)
      throw new Error("This record belongs to a different collection.");
    const digest = input.sourceText ? sourceDigest(input.sourceText, collection.id) : null;
    // The services writer starts an IMMEDIATE transaction before looking up or creating this receipt.
    if (digest) {
      const match = this.importedRow(app, digest);
      if (match) return match;
    }
    const values = validatePersonalAppValues(collection, input.values);
    if (row) {
      this.expectRevision(row.revision, input.expectedRevision);
      const hidden = JSON.parse(row.values_json) as PersonalAppValues;
      for (const field of collection.fields) delete hidden[field.id];
      this.db
        .prepare(
          "UPDATE personal_app_rows SET revision = revision + 1, values_json = ? WHERE app_id = ? AND id = ?",
        )
        .run(JSON.stringify({ ...hidden, ...values }), app.id, row.id);
      this.saveRelations(app.id, row.id, collection, values);
      return this.getRow({ ...input, rowId: row.id });
    }
    if (input.expectedRevision !== undefined)
      throw new Error("New records have no previous revision.");
    const id = randomUUID();
    this.db
      .prepare(
        "INSERT INTO personal_app_rows(app_id, id, revision, values_json) VALUES(?, ?, 1, ?)",
      )
      .run(app.id, id, JSON.stringify(values));
    if (collection.id !== PRIMARY_PERSONAL_APP_COLLECTION)
      this.db
        .prepare(
          "INSERT INTO personal_app_row_collections(app_id,row_id,collection_id) VALUES(?,?,?)",
        )
        .run(app.id, id, collection.id);
    this.saveRelations(app.id, id, collection, values);
    if (digest)
      this.db
        .prepare(
          "INSERT INTO personal_app_source_receipts(app_id, digest, row_id, name) VALUES(?, ?, ?, ?)",
        )
        .run(app.id, digest, id, input.sourceName ?? null);
    return this.getRow({ ...input, rowId: id });
  }

  private saveRelations(
    appId: string,
    rowId: string,
    collection: PersonalAppCollection,
    values: PersonalAppValues,
  ) {
    for (const field of collection.fields) {
      if (!field.targetCollectionId) continue;
      const target = values[field.id];
      if (target === null) {
        this.db
          .prepare(
            "DELETE FROM personal_app_row_relations WHERE app_id=? AND source_id=? AND field_id=?",
          )
          .run(appId, rowId, field.id);
        continue;
      }
      const valid = this.db
        .prepare(`SELECT 1 FROM personal_app_rows r ${rowCollectionJoin}
        WHERE r.app_id=? AND r.id=? AND ${collectionKey}=?`)
        .get(appId, target, field.targetCollectionId);
      if (!valid) throw new Error(`${field.label} must link to a record in its target collection.`);
      this.db
        .prepare(`INSERT INTO personal_app_row_relations(app_id,source_id,field_id,target_id)
        VALUES(?,?,?,?) ON CONFLICT(app_id,source_id,field_id) DO UPDATE SET target_id=excluded.target_id`)
        .run(appId, rowId, field.id, target);
    }
  }

  deleteRow(input: Input<"deleteRow">): void {
    const app = this.get(input);
    this.getRow(input);
    if (
      this.db
        .prepare(
          "SELECT 1 FROM personal_app_row_relations WHERE app_id=? AND target_id=? AND source_id<>? LIMIT 1",
        )
        .get(app.id, input.rowId, input.rowId)
    )
      throw new Error("Other records link to this record. Remove those links before deleting it.");
    const result = this.db
      .prepare("DELETE FROM personal_app_rows WHERE app_id = ? AND id = ? AND revision = ?")
      .run(app.id, input.rowId, input.expectedRevision);
    if (result.changes !== 1) throw new Error("Record changed or is unavailable. Reload the app.");
  }

  setArchived(input: Input<"setArchived">): void {
    this.lookup(input);
    if (input.archived)
      this.db
        .prepare("INSERT OR IGNORE INTO personal_app_archives(app_id) VALUES(?)")
        .run(input.appId);
    else this.db.prepare("DELETE FROM personal_app_archives WHERE app_id = ?").run(input.appId);
  }

  exportData(input: PersonalAppScope): PersonalAppDataExport {
    const app = this.lookup(input);
    const rows = this.db
      .prepare(`${rowsWithSource} WHERE r.app_id = ? ORDER BY r.rowid`)
      .iterate(app.id) as Iterable<StoredRow>;
    // Export all saved field IDs, including values hidden by a revision restore.
    return {
      formatVersion: 1,
      definition: app.definition,
      records: Array.from(rows, (row) => fromStoredRow(row)),
    };
  }

  setPinned(input: Input<"setPinned">): void {
    this.get(input);
    this.db
      .prepare("UPDATE personal_apps SET pinned = ? WHERE id = ? AND workspace_id = ?")
      .run(input.pinned ? 1 : 0, input.appId, input.workspaceId);
  }
}
