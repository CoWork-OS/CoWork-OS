import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  projectTrackerDefinition,
  returnsTrackerDefinition,
  workEstimatesDefinition,
} from "../../../shared/personal-app-examples";
import {
  queryPersonalAppRows,
  PERSONAL_APP_ATTACHMENT_MAX_BYTES,
  PERSONAL_APP_ATTACHMENT_MAX_PER_RECORD,
  type PersonalAppDefinition,
  type PersonalAppsAPI,
} from "../../../shared/personal-apps";
import { IPC_CHANNELS, type Workspace } from "../../../shared/types";
import { PERSONAL_APP_SCHEMA } from "../personal-app-schema";
import {
  NOTIFICATION_INBOX_SCHEMA,
  NotificationInboxStore,
} from "../../notifications/NotificationInboxStore";
import { serviceStatements } from "../../database/service-statements";
import { rateLimiter, RATE_LIMIT_CONFIGS } from "../../utils/rate-limiter";

const { register } = vi.hoisted(() => ({ register: vi.fn() }));
vi.mock("electron", () => ({ ipcMain: { handle: register }, app: { getPath: vi.fn() } }));
import { setupPersonalAppHandlers } from "../ipc";

const definition = returnsTrackerDefinition;
const temporary = { path: "" };
const space = "workspace-1";
const other = "workspace-2";
const trusted = {};
let db: Database.Database;
let dispatch: (sender: unknown, key: string, input: unknown) => Promise<unknown>;
let permissions: Workspace["permissions"];

function open() {
  db = new Database(path.join(temporary.path, "profile.sqlite"));
  db.pragma("foreign_keys = ON");
  db.exec(`CREATE TABLE IF NOT EXISTS workspaces(id TEXT PRIMARY KEY);
    INSERT OR IGNORE INTO workspaces VALUES('workspace-1'),('workspace-2');
    ${PERSONAL_APP_SCHEMA}
    ${NOTIFICATION_INBOX_SCHEMA}`);
  setupPersonalAppHandlers(
    db,
    (sender) => {
      if (sender !== trusted) throw new Error("Untrusted sender.");
    },
    async (id) =>
      [space, other].includes(id)
        ? { id, name: id, path: "", createdAt: 0, permissions }
        : undefined,
  );
  const call = register.mock.calls.at(-1)!;
  expect(call[0]).toBe(IPC_CHANNELS.PERSONAL_APPS_REQUEST);
  dispatch = call[1];
}

function invoke<K extends keyof PersonalAppsAPI>(key: K, input: Parameters<PersonalAppsAPI[K]>[0]) {
  return dispatch(trusted, key, input) as ReturnType<PersonalAppsAPI[K]>;
}

beforeEach(() => {
  temporary.path = mkdtempSync(path.join(os.tmpdir(), "cowork-app-store-"));
  permissions = { read: true, write: true, delete: true, shell: false, network: false };
  open();
});
afterEach(() => {
  db.close();
  rmSync(temporary.path, { recursive: true, force: true });
});

describe("personal apps on the profile database", () => {
  const migrationDefinition: PersonalAppDefinition = {
    formatVersion: 1,
    name: "Migration tracker",
    description: "Track numbers and notes",
    fields: [
      { id: "title", label: "Title", type: "text", required: true },
      { id: "score", label: "Score", type: "text" },
      { id: "note", label: "Note", type: "text" },
      { id: "state", label: "State", type: "enum", options: ["Open", "Closed"] },
    ],
    views: [{ id: "all", name: "All", fields: ["title", "score", "note", "state"] }],
    actions: [],
  };

  function revisedMigrationDefinition(
    required = false,
    missingDefault?: number,
  ): PersonalAppDefinition {
    return {
      ...migrationDefinition,
      fields: [
        migrationDefinition.fields[0],
        { id: "score", label: "Score", type: "number", required, default: missingDefault },
        { id: "state", label: "State", type: "enum", options: ["Open"] },
        {
          id: "double",
          label: "Double",
          type: "formula",
          formula: { op: "multiply", left: { fieldId: "score" }, right: 2 },
        },
      ],
      views: [{ id: "all", name: "All", fields: ["title", "score", "state", "double"] }],
    };
  }

  it("updates the selected installation from a template and keeps its records and attachments", async () => {
    const app = await invoke("importDefinition", {
      workspaceId: space,
      definition: migrationDefinition,
    });
    const scope = { workspaceId: space, appId: app.id };
    const row = await invoke("saveRow", {
      ...scope,
      values: { title: "Keep", score: "001.50", state: "Open" },
    });
    const record = { ...scope, rowId: row.id };
    const attachment = await invoke("addAttachment", {
      ...record,
      name: "note.txt",
      content: Buffer.from("Existing attachment").toString("base64"),
    });
    await invoke("setPinned", { ...scope, pinned: true });
    const incoming: PersonalAppDefinition = {
      ...revisedMigrationDefinition(),
      name: "Publisher's edition",
      actions: [
        {
          id: "follow",
          label: "Draft follow-up",
          type: "gmail_draft",
          subjectTemplate: "Update on {{title}}",
          template: "Score is {{score}}.",
        },
      ],
    };
    const target = {
      ...scope,
      expectedRevision: app.revision,
      definition: incoming,
      templateUpdate: true as const,
    };
    const preview = await invoke("previewMigration", target);
    expect(preview).toMatchObject({
      blockers: [],
      recordsScanned: 1,
      recordsAffected: 1,
      requiresGmailReview: true,
    });
    expect(await invoke("getRow", record)).toEqual(row);
    await expect(
      invoke("applyMigration", { ...target, fingerprint: preview.fingerprint }),
    ).rejects.toThrow("approve the Gmail draft changes");
    const { templateUpdate: _, ...ordinaryRevision } = target;
    await expect(
      invoke("applyMigration", { ...ordinaryRevision, fingerprint: preview.fingerprint }),
    ).rejects.toThrow("Review the migration again");
    const saved = await invoke("applyMigration", {
      ...target,
      fingerprint: preview.fingerprint,
      approveGmailChanges: true,
    });
    expect(saved).toMatchObject({
      id: app.id,
      pinned: true,
      revision: 2,
      definition: { name: app.definition.name },
    });
    db.close();
    open();
    expect(await invoke("getRow", record)).toMatchObject({
      id: row.id,
      values: { title: "Keep", score: 1.5, state: "Open", double: 3 },
    });
    expect(await invoke("listAttachments", record)).toEqual([attachment]);
    expect(await invoke("list", { workspaceId: space })).toHaveLength(1);
    expect((await invoke("history", scope)).map(({ revision }) => revision)).toEqual([2, 1]);
  });

  it("blocks template updates that would clear existing records' values and rejects stale previews", async () => {
    const app = await invoke("save", { workspaceId: space, definition: migrationDefinition });
    const scope = { workspaceId: space, appId: app.id };
    const row = await invoke("saveRow", {
      ...scope,
      values: { title: "Keep", score: "Pending", state: "Open" },
    });
    const target = {
      ...scope,
      expectedRevision: app.revision,
      definition: revisedMigrationDefinition(),
      templateUpdate: true as const,
    };
    const blocked = await invoke("previewMigration", target);
    expect(blocked.blockers).toEqual([expect.stringContaining("clear or replace existing values")]);
    expect(blocked.fields.find(({ after }) => after?.id === "score")?.counts).toEqual({
      cleared: 1,
    });
    await expect(
      invoke("applyMigration", { ...target, fingerprint: blocked.fingerprint }),
    ).rejects.toThrow("Resolve the issues");
    expect(await invoke("getRow", { ...scope, rowId: row.id })).toEqual(row);
    const good = await invoke("saveRow", {
      ...scope,
      rowId: row.id,
      expectedRevision: row.revision,
      values: { ...row.values, score: "42" },
    });
    const preview = await invoke("previewMigration", target);
    expect(preview).toMatchObject({ blockers: [], requiresGmailReview: false });
    await invoke("saveRow", {
      ...scope,
      rowId: row.id,
      expectedRevision: good.revision,
      values: { ...good.values, score: "43" },
    });
    await expect(
      invoke("applyMigration", { ...target, fingerprint: preview.fingerprint }),
    ).rejects.toThrow("Review the migration again");
    expect(await invoke("get", scope)).toEqual(app);
  });

  it("rejects unchanged, unrelated, and previously installed template definitions", async () => {
    const app = await invoke("save", { workspaceId: space, definition: migrationDefinition });
    const scope = { workspaceId: space, appId: app.id };
    const target = { ...scope, expectedRevision: 1, templateUpdate: true as const };
    expect(
      (
        await invoke("previewMigration", {
          ...target,
          definition: {
            ...migrationDefinition,
            name: "Identical export under a different name",
          },
        })
      ).blockers,
    ).toEqual([expect.stringContaining("already installed")]);
    expect(
      (await invoke("previewMigration", { ...target, definition: returnsTrackerDefinition }))
        .blockers,
    ).toEqual([expect.stringContaining("shares no field IDs")]);
    const update = {
      ...target,
      definition: {
        ...migrationDefinition,
        views: migrationDefinition.views.map((view) => ({ ...view, name: "New view name" })),
      },
    };
    const preview = await invoke("previewMigration", update);
    const saved = await invoke("applyMigration", { ...update, fingerprint: preview.fingerprint });
    expect(
      (
        await invoke("previewMigration", {
          ...target,
          expectedRevision: saved.revision,
          definition: migrationDefinition,
        })
      ).blockers,
    ).toEqual([expect.stringContaining("earlier installed version")]);
  });

  it("reviews every record, preserves deleted values in History, and materializes the previewed results", async () => {
    const app = await invoke("save", { workspaceId: space, definition: migrationDefinition });
    const scope = { workspaceId: space, appId: app.id };
    const target = {
      ...scope,
      expectedRevision: app.revision,
      definition: revisedMigrationDefinition(),
    };
    const first = await invoke("saveRow", {
      ...scope,
      values: { title: "First", score: "001.50", note: "Keep me", state: "Closed" },
    });
    const markers = db.prepare(
      "INSERT INTO personal_app_rows(app_id,id,revision,values_json) VALUES(?,?,1,?)",
    );
    db.transaction(() => {
      for (let index = 0; index < 251; index++)
        markers.run(
          app.id,
          "z" + index.toString().padStart(3, "0"),
          JSON.stringify({
            title: "Other",
            score: index === 250 ? "9007199254740993" : null,
            note: null,
            state: "Open",
          }),
        );
    })();
    await expect(invoke("save", target)).rejects.toThrow(/needs a migration|Removing field/);
    const preview = await invoke("previewMigration", target);
    expect(preview).toMatchObject({
      recordsScanned: 252,
      recordsAffected: 2,
      recordsBlocked: 0,
      blockers: [],
    });
    expect(preview.fields.find(({ before }) => before?.id === "score")).toMatchObject({
      counts: { converted: 1, cleared: 1 },
      examples: expect.arrayContaining([
        { record: "First", effect: "converted", before: "001.50", after: 1.5 },
        { record: "Other", effect: "cleared", before: "9007199254740993", after: null },
      ]),
    });
    expect(preview.fields.map(({ counts }) => counts)).toEqual(
      expect.arrayContaining([{ hidden: 1 }, { cleared: 1 }, { recalculated: 1 }]),
    );
    expect(await invoke("getRow", { ...scope, rowId: first.id })).toEqual(first);
    permissions.delete = false;
    await expect(
      invoke("applyMigration", { ...target, fingerprint: preview.fingerprint }),
    ).rejects.toThrow(/Delete access/);
    permissions.delete = true;
    const applied = await invoke("applyMigration", { ...target, fingerprint: preview.fingerprint });
    expect(await invoke("getRow", { ...scope, rowId: first.id })).toMatchObject({
      id: first.id,
      values: { title: "First", score: 1.5, state: null, double: 3 },
    });
    expect((await invoke("getRow", { ...scope, rowId: first.id })).values).not.toHaveProperty(
      "note",
    );
    db.close();
    open();
    const restore = { ...scope, expectedRevision: applied.revision, restoreRevision: app.revision };
    const back = await invoke("previewMigration", restore);
    expect(back).toMatchObject({ recoveryAvailable: true, recordsConflicted: 0 });
    expect(back.fields.find(({ after }) => after?.id === "score")?.counts).toEqual({
      recovered: 2,
    });
    expect(back.fields.find(({ after }) => after?.id === "note")).toMatchObject({
      counts: { revealed: 1 },
      examples: [{ record: "First", effect: "revealed", before: null, after: "Keep me" }],
    });
    await invoke("applyMigration", { ...restore, fingerprint: back.fingerprint });
    expect((await invoke("getRow", { ...scope, rowId: first.id })).values).toMatchObject({
      note: "Keep me",
      score: "001.50",
      state: "Closed",
    });
  });

  it("preserves later edits and requires a separate schema-only review when recovery conflicts", async () => {
    const app = await invoke("save", { workspaceId: space, definition: migrationDefinition });
    const scope = { workspaceId: space, appId: app.id };
    const row = await invoke("saveRow", { ...scope, values: { title: "Entry", score: "021" } });
    const second = await invoke("saveRow", { ...scope, values: { title: "Second", score: "022" } });
    const target = { ...scope, expectedRevision: 1, definition: revisedMigrationDefinition() };
    const preview = await invoke("previewMigration", target);
    const migrated = await invoke("applyMigration", {
      ...target,
      fingerprint: preview.fingerprint,
    });
    const withView = await invoke("save", {
      ...scope,
      expectedRevision: migrated.revision,
      definition: {
        ...migrated.definition,
        views: migrated.definition.views.map((view) => ({ ...view, name: "All scores" })),
      },
    });
    const restore = { ...scope, expectedRevision: withView.revision, restoreRevision: 1 };
    const review = await invoke("previewMigration", restore);
    expect(review.recoveryAvailable).toBe(true);
    const edited = await invoke("saveRow", {
      ...scope,
      rowId: row.id,
      expectedRevision: row.revision + 1,
      values: { title: "New title", score: 30 },
    });
    const otherEdit = await invoke("saveRow", {
      ...scope,
      rowId: second.id,
      expectedRevision: second.revision + 1,
      values: { title: "Second edited", score: 22 },
    });
    await expect(
      invoke("applyMigration", { ...restore, fingerprint: review.fingerprint }),
    ).rejects.toThrow("Review the migration again");
    const conflicts = await invoke("previewMigration", restore);
    expect(conflicts.recordsConflicted).toBe(1);
    expect(conflicts.fields.find(({ after }) => after?.id === "score")).toMatchObject({
      counts: { conflict: 1, recovered: 1 },
      examples: expect.arrayContaining([
        {
          record: "New title",
          before: 30,
          after: "021",
          effect: "conflict",
        },
      ]),
    });
    await expect(
      invoke("applyMigration", { ...restore, fingerprint: conflicts.fingerprint }),
    ).rejects.toThrow("Resolve the issues");
    expect(await invoke("getRow", { ...scope, rowId: row.id })).toEqual(edited);
    expect(await invoke("getRow", { ...scope, rowId: second.id })).toEqual(otherEdit);
    const schemaOnly = { ...restore, skipRecovery: true };
    await expect(
      invoke("applyMigration", { ...schemaOnly, fingerprint: conflicts.fingerprint }),
    ).rejects.toThrow("Review the migration again");
    const fresh = await invoke("previewMigration", schemaOnly);
    expect(fresh).toMatchObject({ recoveryAvailable: true, recordsConflicted: 0 });
    await invoke("applyMigration", { ...schemaOnly, fingerprint: fresh.fingerprint });
    expect((await invoke("getRow", { ...scope, rowId: row.id })).values).toMatchObject({
      title: "New title",
      score: "30",
    });
  });

  it("blocks invalid required values and rejects stale previews after record and proposal changes", async () => {
    const app = await invoke("save", { workspaceId: space, definition: migrationDefinition });
    const scope = { workspaceId: space, appId: app.id };
    const row = await invoke("saveRow", { ...scope, values: { title: "A", score: "Missing" } });
    const target = {
      ...scope,
      expectedRevision: app.revision,
      definition: revisedMigrationDefinition(true),
    };
    const blocked = await invoke("previewMigration", target);
    expect(blocked.recordsBlocked).toBe(1);
    expect(blocked.fields.find(({ after }) => after?.id === "score")?.counts).toEqual({
      blocked: 1,
    });
    await expect(
      invoke("applyMigration", { ...target, fingerprint: blocked.fingerprint }),
    ).rejects.toThrow(/Resolve the issues/);

    const repair = { ...target, definition: revisedMigrationDefinition(true, 5) };
    const preview = await invoke("previewMigration", repair);
    expect(preview.fields.find(({ after }) => after?.id === "score")?.counts).toEqual({
      replaced: 1,
    });
    await expect(
      invoke("applyMigration", {
        ...repair,
        definition: { ...repair.definition, name: "Different proposal" },
        fingerprint: preview.fingerprint,
      }),
    ).rejects.toThrow(/Review the migration again/);
    await invoke("saveRow", {
      ...scope,
      rowId: row.id,
      expectedRevision: row.revision,
      values: { title: "Updated", score: "7" },
    });
    await expect(
      invoke("applyMigration", { ...repair, fingerprint: preview.fingerprint }),
    ).rejects.toThrow(/Review the migration again/);
    const fresh = await invoke("previewMigration", repair);
    expect(fresh.fields.find(({ after }) => after?.id === "score")?.counts).toEqual({
      converted: 1,
    });
    await invoke("applyMigration", { ...repair, fingerprint: fresh.fingerprint });
    expect((await invoke("getRow", { ...scope, rowId: row.id })).values.score).toBe(7);
  });

  it("keeps the previous records and revision when writing an approved migration fails", async () => {
    const app = await invoke("save", { workspaceId: space, definition: migrationDefinition });
    const scope = { workspaceId: space, appId: app.id };
    const row = await invoke("saveRow", { ...scope, values: { title: "A", score: "21" } });
    const target = {
      ...scope,
      expectedRevision: app.revision,
      definition: revisedMigrationDefinition(),
    };
    const preview = await invoke("previewMigration", target);
    db.exec(`CREATE TRIGGER migration_test_failure BEFORE INSERT ON personal_app_revisions
      BEGIN SELECT RAISE(ABORT, 'test migration failure'); END`);
    await expect(
      invoke("applyMigration", { ...target, fingerprint: preview.fingerprint }),
    ).rejects.toThrow("test migration failure");
    expect(await invoke("get", scope)).toEqual(app);
    expect(await invoke("getRow", { ...scope, rowId: row.id })).toEqual(row);
    expect(
      db.prepare("SELECT COUNT(*) AS count FROM personal_app_migration_recovery").get(),
    ).toEqual({ count: 0 });
    db.exec("DROP TRIGGER migration_test_failure");
    await invoke("applyMigration", { ...target, fingerprint: preview.fingerprint });
    expect((await invoke("getRow", { ...scope, rowId: row.id })).values.score).toBe(21);
  });

  it("adds recovery storage to an existing profile and removes snapshots when a record is deleted", async () => {
    const app = await invoke("save", { workspaceId: space, definition: migrationDefinition });
    const scope = { workspaceId: space, appId: app.id };
    const row = await invoke("saveRow", { ...scope, values: { title: "Existing", score: "0008" } });
    db.exec("DROP TABLE personal_app_migration_recovery");
    db.close();
    open();
    expect(await invoke("getRow", { ...scope, rowId: row.id })).toEqual(row);
    const target = {
      ...scope,
      expectedRevision: app.revision,
      definition: revisedMigrationDefinition(),
    };
    const preview = await invoke("previewMigration", target);
    const migrated = await invoke("applyMigration", {
      ...target,
      fingerprint: preview.fingerprint,
    });
    const restore = {
      ...scope,
      expectedRevision: migrated.revision,
      restoreRevision: app.revision,
    };
    expect((await invoke("previewMigration", restore)).recoveryAvailable).toBe(true);
    await invoke("deleteRow", { ...scope, rowId: row.id, expectedRevision: row.revision + 1 });
    expect((await invoke("previewMigration", restore)).recoveryAvailable).toBe(false);
  });

  it("converts small decimals without changing fields with the same ID in other collections", async () => {
    const related = {
      id: "archive",
      name: "Archive",
      fields: migrationDefinition.fields,
      views: migrationDefinition.views,
      actions: [],
    };
    const app = await invoke("save", {
      workspaceId: space,
      definition: { ...migrationDefinition, collections: [related] },
    });
    const scope = { workspaceId: space, appId: app.id };
    const main = await invoke("saveRow", {
      ...scope,
      values: { title: "Main", score: "000.00000010" },
    });
    const archived = await invoke("saveRow", {
      ...scope,
      collectionId: "archive",
      values: { title: "Archive", score: "999", note: "Keep visible" },
    });
    const target = {
      ...scope,
      expectedRevision: app.revision,
      definition: { ...revisedMigrationDefinition(), collections: [related] },
    };
    const preview = await invoke("previewMigration", target);
    expect(preview).toMatchObject({ recordsScanned: 2, recordsAffected: 1 });
    expect(preview.fields.every(({ collectionId }) => collectionId === "records")).toBe(true);
    await invoke("applyMigration", { ...target, fingerprint: preview.fingerprint });
    expect((await invoke("getRow", { ...scope, rowId: main.id })).values.score).toBe(0.0000001);
    expect(await invoke("getRow", { ...scope, rowId: archived.id })).toEqual(archived);
  });

  it("calculates formula fields on the host and charts every matching record beyond the current page", async () => {
    const app = await invoke("save", { workspaceId: space, definition: workEstimatesDefinition });
    const scope = { workspaceId: space, appId: app.id };
    const first = await invoke("saveRow", {
      ...scope,
      values: { work: "Alpha", hours: 2, rate: 25, estimate: 1234 },
    });
    const second = await invoke("saveRow", {
      ...scope,
      values: { work: "Beta", hours: 4, rate: 25 },
    });
    const missing = await invoke("saveRow", {
      ...scope,
      values: { work: "Other", status: "Approved", hours: 4 },
    });
    const credit = await invoke("saveRow", {
      ...scope,
      values: { work: "Credit", status: "Complete", hours: -1, rate: 25 },
    });
    expect(first.values.estimate).toBe(50);
    expect(missing.values.estimate).toBeNull();
    const query = { ...scope, viewId: "cost", limit: 1 };
    const chart = await invoke("queryRows", query);
    expect(chart.rows).toHaveLength(1);
    expect(chart.chart).toEqual([
      { group: "Proposed", value: 150, count: 2 },
      { group: "Approved", value: null, count: 1 },
      { group: "Complete", value: -25, count: 1 },
    ]);
    expect(chart).toEqual(
      queryPersonalAppRows(workEstimatesDefinition, [first, second, missing, credit], query),
    );
    expect((await invoke("queryRows", { ...query, search: "Beta" })).chart).toEqual([
      { group: "Proposed", value: 100, count: 1 },
    ]);
    expect((await invoke("queryRows", { ...query, viewId: "volume" })).chart?.[0]).toEqual({
      group: "Proposed",
      value: 2,
      count: 2,
    });
    const next = {
      ...workEstimatesDefinition,
      fields: workEstimatesDefinition.fields.map((field) =>
        field.formula
          ? { ...field, formula: { ...field.formula, op: "divide" as const, right: 2 } }
          : field,
      ),
    };
    const target = { ...scope, definition: next, expectedRevision: app.revision };
    await expect(invoke("save", target)).rejects.toThrow("migration preview");
    const preview = await invoke("previewMigration", target);
    expect(preview.fields.find(({ after }) => after?.id === "estimate")?.counts).toEqual({
      recalculated: 4,
    });
    const revision = await invoke("applyMigration", {
      ...target,
      fingerprint: preview.fingerprint,
    });
    db.close();
    open();
    expect((await invoke("getRow", { ...scope, rowId: first.id })).values.estimate).toBe(1);
    const restore = {
      ...scope,
      restoreRevision: app.revision,
      expectedRevision: revision.revision,
    };
    const restoration = await invoke("previewMigration", restore);
    await invoke("applyMigration", { ...restore, fingerprint: restoration.fingerprint });
    expect((await invoke("getRow", { ...scope, rowId: first.id })).values.estimate).toBe(50);
  });

  it("keeps attachment copies bounded to an installed record, independent from template sharing", async () => {
    const app = await invoke("save", { workspaceId: space, definition: workEstimatesDefinition });
    const scope = { workspaceId: space, appId: app.id };
    const first = await invoke("saveRow", { ...scope, values: { work: "Estimate A" } });
    const second = await invoke("saveRow", { ...scope, values: { work: "Estimate B" } });
    const record = { ...scope, rowId: first.id };
    const content = Buffer.from([0, 5, 128, 255]).toString("base64");
    const input = { ...record, name: "quote.pdf", content };
    const saved = await invoke("addAttachment", input);
    expect(await invoke("addAttachment", input)).toEqual(saved);
    expect(await invoke("listAttachments", record)).toEqual([saved]);
    expect(saved).toMatchObject({ name: "quote.pdf", size: 4 });
    await expect(invoke("addAttachment", { ...input, name: "../quote.pdf" })).rejects.toThrow();
    await expect(invoke("addAttachment", { ...input, content: "@@@@" })).rejects.toThrow("invalid");
    await expect(
      invoke("addAttachment", {
        ...input,
        content: Buffer.alloc(PERSONAL_APP_ATTACHMENT_MAX_BYTES + 1).toString("base64"),
      }),
    ).rejects.toThrow();
    const attachment = { ...record, attachmentId: saved.id };
    await expect(invoke("getAttachment", { ...attachment, rowId: second.id })).rejects.toThrow(
      "no longer available",
    );
    await expect(invoke("getAttachment", { ...attachment, workspaceId: other })).rejects.toThrow();
    for (let i = 1; i < PERSONAL_APP_ATTACHMENT_MAX_PER_RECORD; i++)
      await invoke("addAttachment", { ...input, name: `file-${i}.txt` });
    await expect(invoke("addAttachment", { ...input, name: "extra.txt" })).rejects.toThrow(
      "10 attachments",
    );
    expect(JSON.stringify(await invoke("exportData", scope))).not.toContain("quote.pdf");
    db.close();
    open();
    expect(await invoke("getAttachment", attachment)).toEqual({ ...saved, content });
    permissions.delete = false;
    await expect(invoke("removeAttachment", attachment)).rejects.toThrow("Delete access");
    permissions.delete = true;
    await invoke("removeAttachment", attachment);
    await expect(invoke("getAttachment", attachment)).rejects.toThrow("no longer available");
    await invoke("deleteRow", { ...record, expectedRevision: first.revision });
    expect(db.prepare("SELECT count(*) AS total FROM personal_app_attachments").get()).toEqual({
      total: 0,
    });
  });
  it("isolates collections and links while board and calendar query the same durable records", async () => {
    const app = await invoke("save", { workspaceId: space, definition: projectTrackerDefinition });
    const scope = { workspaceId: space, appId: app.id };
    const taskScope = { ...scope, collectionId: "tasks" };
    const project = await invoke("saveRow", {
      ...scope,
      values: { project: "Studio Search" },
      sourceText: "Same text",
    });
    const task = await invoke("saveRow", {
      ...taskScope,
      values: { task: "Paint samples", project: project.id, due: "2027-01-05" },
      sourceText: "Same text",
    });
    const undated = await invoke("saveRow", { ...taskScope, values: { task: "Order frames" } });
    expect(await invoke("listRows", scope)).toEqual([project]);
    expect(task).toMatchObject({
      collectionId: "tasks",
      relationLabels: { project: "Studio Search" },
    });
    expect(
      await invoke("relationOptions", { ...scope, collectionId: "records", search: "studio" }),
    ).toEqual([{ id: project.id, label: "Studio Search" }]);
    expect(await invoke("linkedRecords", { ...scope, rowId: project.id })).toMatchObject([
      { id: task.id, collectionName: "Tasks", label: "Paint samples" },
    ]);
    await expect(
      invoke("deleteRow", { ...scope, rowId: project.id, expectedRevision: project.revision }),
    ).rejects.toThrow("Other records");
    const found = await invoke("queryRows", {
      ...taskScope,
      viewId: "table",
      search: "Studio Search",
    });
    expect(found.rows).toEqual([task]);
    const jan = { ...taskScope, viewId: "calendar", calendar: "2027-01" };
    expect((await invoke("queryRows", jan)).rows).toEqual([task]);
    expect((await invoke("queryRows", { ...jan, calendar: "undated" })).rows).toEqual([undated]);
    expect((await invoke("queryRows", { ...jan, calendar: "2027-02" })).rows).toEqual([]);
    await expect(
      invoke("queryRows", { ...taskScope, viewId: "board", calendar: "2027-01" }),
    ).rejects.toThrow("month");
    await expect(
      invoke("saveRow", {
        ...scope,
        collectionId: "records",
        rowId: task.id,
        expectedRevision: task.revision,
        values: task.values,
      }),
    ).rejects.toThrow("different collection");
    const another = await invoke("save", {
      workspaceId: other,
      definition: projectTrackerDefinition,
    });
    const otherProject = await invoke("saveRow", {
      workspaceId: other,
      appId: another.id,
      values: { project: "Foreign project" },
    });
    for (const id of [otherProject.id, undated.id]) {
      await expect(
        invoke("saveRow", { ...taskScope, values: { task: "Bad link", project: id } }),
      ).rejects.toThrow("target collection");
    }

    const moved = await invoke("saveRow", {
      ...taskScope,
      rowId: task.id,
      expectedRevision: task.revision,
      values: { ...task.values, status: "Done" },
    });
    db.close();
    open();
    expect((await invoke("queryRows", { ...taskScope, viewId: "board" })).rows).toContainEqual(
      moved,
    );
    expect((await invoke("queryRows", jan)).rows).toEqual([moved]);
    expect((await invoke("exportData", scope)).records).toHaveLength(3);
    const template = await invoke("exportDefinition", scope);
    expect(JSON.stringify(template)).not.toContain(project.id);
    const copy = await invoke("importDefinition", { workspaceId: other, definition: template });
    expect(
      await invoke("listRows", { workspaceId: other, appId: copy.id, collectionId: "tasks" }),
    ).toEqual([]);
    db.prepare("DELETE FROM workspaces WHERE id=?").run(space);
    expect(db.prepare("SELECT count(*) AS total FROM personal_app_row_relations").get()).toEqual({
      total: 0,
    });
  });

  it("adds related collections to an existing app and restores a previous layout without losing links", async () => {
    const { collections, ...legacy } = projectTrackerDefinition;
    const first = await invoke("save", { workspaceId: space, definition: legacy });
    const scope = { workspaceId: space, appId: first.id };
    const project = await invoke("saveRow", { ...scope, values: { project: "Existing record" } });
    const expanded = await invoke("save", {
      ...scope,
      expectedRevision: first.revision,
      definition: projectTrackerDefinition,
    });
    const task = await invoke("saveRow", {
      ...scope,
      collectionId: "tasks",
      values: { task: "Later", project: project.id },
    });
    await invoke("restore", {
      ...scope,
      expectedRevision: expanded.revision,
      revision: first.revision,
    });
    expect(await invoke("listRows", scope)).toEqual([project]);
    await expect(invoke("getRow", { ...scope, rowId: task.id })).rejects.toThrow(
      "collection is unavailable",
    );
    expect(await invoke("linkedRecords", { ...scope, rowId: project.id })).toEqual([]);
    await expect(
      invoke("save", {
        ...scope,
        expectedRevision: 3,
        definition: {
          ...legacy,
          collections: collections?.map((collection) => ({
            ...collection,
            fields: collection.fields.map((field) =>
              field.type === "relation" ? { ...field, targetCollectionId: "tasks" } : field,
            ),
          })),
        },
      }),
    ).rejects.toThrow("cannot change");
    await invoke("restore", { ...scope, expectedRevision: 3, revision: expanded.revision });
    expect(await invoke("getRow", { ...scope, rowId: task.id })).toEqual(task);
  });
  it("refreshes only selected fields and preserves duplicate receipts and app scope after restart", async () => {
    const app = await invoke("save", { workspaceId: space, definition });
    const scope = { workspaceId: space, appId: app.id };
    const original = await invoke("saveRow", {
      ...scope,
      sourceText: "Cafe\u0301\r\nReceipt 33",
      values: { item: "Mug", merchant: "My correction" },
    });
    expect(original.hasSource).toBe(true);
    const base = {
      ...scope,
      rowId: original.id,
      expectedAppRevision: 1,
      expectedRevision: original.revision,
    };
    expect(await invoke("inspectSourceRefresh", { ...base, sourceText: "Café\nReceipt 33 " })).toBe(
      "unchanged",
    );
    const otherRow = await invoke("saveRow", {
      ...scope,
      sourceText: "Receipt 34",
      values: { item: "Plate" },
    });
    expect(await invoke("inspectSourceRefresh", { ...base, sourceText: "Receipt 34" })).toBe(
      "already_imported",
    );
    await expect(
      invoke("applySourceRefresh", { ...base, sourceText: "Receipt 34", changes: { item: "Cup" } }),
    ).rejects.toThrow("another record");
    const query = { ...base, sourceText: "Receipt 33 corrected", sourceName: "amended.pdf" };
    expect(await invoke("inspectSourceRefresh", { ...base, sourceText: query.sourceText })).toBe(
      "changed",
    );

    db.exec(`CREATE TRIGGER fail_source_refresh BEFORE UPDATE ON personal_app_source_receipts
      BEGIN SELECT RAISE(ABORT, 'interrupted'); END`);
    await expect(
      invoke("applySourceRefresh", { ...query, changes: { item: "Cup" } }),
    ).rejects.toThrow("interrupted");
    expect(await invoke("getRow", { ...scope, rowId: original.id })).toEqual(original);
    db.exec("DROP TRIGGER fail_source_refresh");

    const saved = await invoke("applySourceRefresh", {
      ...query,
      changes: { item: "Cup", deadline: null },
    });
    expect(saved).toMatchObject({
      id: original.id,
      revision: original.revision + 1,
      sourceName: "amended.pdf",
      values: { item: "Cup", merchant: "My correction", deadline: null },
    });
    await expect(
      invoke("applySourceRefresh", { ...query, changes: { item: "Stale" } }),
    ).rejects.toThrow("Reload");
    db.close();
    open();
    for (const sourceText of ["Café\nReceipt 33", query.sourceText]) {
      expect(
        await invoke("findImportedSource", { ...scope, expectedRevision: 1, sourceText }),
      ).toEqual({
        ...saved,
        alreadyImported: true,
      });
    }
    expect(await invoke("getRow", { ...scope, rowId: otherRow.id })).toEqual(otherRow);
    await expect(
      invoke("inspectSourceRefresh", {
        ...base,
        workspaceId: other,
        sourceText: query.sourceText,
      }),
    ).rejects.toThrow("not found");
  });
  it("catches up after restart and atomically publishes one inbox item for the current schedule", async () => {
    const app = await invoke("save", { workspaceId: space, definition });
    const scope = { workspaceId: space, appId: app.id };
    const row = await invoke("saveRow", { ...scope, values: { item: "Reminder fixture" } });
    const record = { ...scope, rowId: row.id };
    const now = Date.now();
    const input = {
      ...record,
      id: crypto.randomUUID(),
      rowRevision: row.revision,
      expectedAppRevision: app.revision,
      dueAt: now + 30_000,
      message: "Check the fixture",
    };
    const initial = await invoke("saveReminder", input);
    expect(await invoke("saveReminder", input)).toEqual(initial);
    await expect(invoke("saveReminder", { ...input, actionId: "request" })).rejects.toThrow(
      "different action",
    );
    const cancelled = await invoke("saveReminder", { ...input, id: crypto.randomUUID() });
    const cancel = { ...record, id: cancelled.id, expectedRevision: cancelled.revision };
    await invoke("cancelReminder", cancel);
    expect(await invoke("cancelReminder", cancel)).toMatchObject({ status: "cancelled" });
    const revised = await invoke("saveReminder", {
      ...input,
      expectedRevision: initial.revision,
      dueAt: now + 60_000,
    });
    const delivery = now + 90_000;
    await invoke("setArchived", { ...scope, archived: true });
    expect(await serviceStatements(db).unit("personalApp_dueReminders", [delivery, 0, ""])).toEqual(
      [],
    );
    await invoke("setArchived", { ...scope, archived: false });
    db.close();
    open();
    const sql = serviceStatements(db);
    expect(await sql.unit("personalApp_dueReminders", [delivery, 0, ""])).toEqual([revised]);
    expect(await sql.unit("personalApp_deliverReminder", [initial, delivery])).toBeNull();
    db.exec(`CREATE TRIGGER fail_reminder_delivery BEFORE UPDATE OF status ON personal_app_reminders
      WHEN NEW.status='delivered' BEGIN SELECT RAISE(ABORT, 'interrupted'); END`);
    await expect(sql.unit("personalApp_deliverReminder", [revised, delivery])).rejects.toThrow(
      "interrupted",
    );
    expect(new NotificationInboxStore(db).list()).toEqual([]);
    db.exec("DROP TRIGGER fail_reminder_delivery");
    const results = await Promise.all([
      sql.unit("personalApp_deliverReminder", [revised, delivery]),
      sql.unit("personalApp_deliverReminder", [revised, delivery]),
    ]);
    expect(results.filter(Boolean)).toEqual([
      expect.objectContaining({
        message: input.message,
        personalAppId: app.id,
        personalAppRowId: row.id,
        openTarget: "personal_app_record",
        workspaceId: space,
      }),
    ]);
    expect(new NotificationInboxStore(db).list()).toHaveLength(1);
    expect(await invoke("getRow", record)).toEqual(row);
    await expect(invoke("getRow", { ...record, workspaceId: other })).rejects.toThrow();
    await invoke("deleteRow", { ...record, expectedRevision: row.revision });
    expect(db.prepare("SELECT count(*) AS total FROM personal_app_reminders").get()).toEqual({
      total: 0,
    });
  });
  it("reopens after restart, isolates installations and validates portable imports", async () => {
    const app = await invoke("save", { workspaceId: space, definition });
    const scope = { workspaceId: space, appId: app.id };
    const saved = await invoke("saveRow", { ...scope, values: { item: "private purchase" } });
    await invoke("setPinned", { ...scope, pinned: true });
    db.close();
    open();
    expect((await invoke("list", { workspaceId: space }))[0]).toMatchObject({
      id: app.id,
      pinned: true,
    });
    expect(await invoke("listRows", scope)).toEqual([saved]);
    const exported = await invoke("exportDefinition", scope);
    expect(exported).toEqual(definition);
    expect(JSON.stringify(exported)).not.toContain("private purchase");
    const fresh = await invoke("importDefinition", { workspaceId: other, definition: exported });
    expect(fresh.id).not.toBe(app.id);
    expect(await invoke("listRows", { workspaceId: other, appId: fresh.id })).toEqual([]);
    await expect(invoke("listRows", { workspaceId: other, appId: app.id })).rejects.toThrow(
      "not found",
    );
    await expect(
      dispatch(trusted, "importDefinition", {
        workspaceId: other,
        definition: { ...exported, rows: [saved] },
      }),
    ).rejects.toThrow();
    await expect(invoke("list", { workspaceId: "gone" })).rejects.toThrow("saved workspace");
    await expect(dispatch({}, "exportDefinition", scope)).rejects.toThrow("Untrusted");
    permissions.write = false;
    await expect(invoke("saveRow", { ...scope, values: saved.values })).rejects.toThrow(
      "Write access",
    );
    expect(await invoke("listRows", scope)).toEqual([saved]);
  });

  it("rejects stale edits and unsafe revisions, restores exact layouts without dropping newer values", async () => {
    const app = await invoke("save", { workspaceId: space, definition });
    const scope = { workspaceId: space, appId: app.id };
    const row = await invoke("saveRow", { ...scope, values: { item: "Lamp" } });
    const updated = {
      ...definition,
      fields: [
        ...definition.fields,
        {
          id: "amount",
          label: "Refund",
          type: "currency" as const,
          currency: "EUR",
          required: true,
          default: 10,
        },
      ],
    };
    const v2 = await invoke("save", { ...scope, definition: updated, expectedRevision: 1 });
    expect(v2.revision).toBe(2);
    const [migrated] = await invoke("listRows", scope);
    expect(migrated.values.amount).toBe(10);
    await expect(
      invoke("saveRow", {
        ...scope,
        expectedAppRevision: 1,
        rowId: row.id,
        expectedRevision: migrated.revision,
        values: row.values,
      }),
    ).rejects.toThrow("Reload");
    const changed = await invoke("saveRow", {
      ...scope,
      rowId: row.id,
      expectedRevision: migrated.revision,
      values: { ...migrated.values, amount: 25 },
    });
    await expect(
      invoke("deleteRow", { ...scope, rowId: row.id, expectedRevision: migrated.revision }),
    ).rejects.toThrow("changed");
    await expect(invoke("save", { ...scope, definition, expectedRevision: 2 })).rejects.toThrow(
      "Removing field",
    );
    expect((await invoke("history", scope)).map((v) => v.revision)).toEqual([2, 1]);
    await invoke("restore", { ...scope, revision: 1, expectedRevision: 2 });
    const [older] = await invoke("listRows", scope);
    expect(older.values).not.toHaveProperty("amount");
    await invoke("saveRow", {
      ...scope,
      rowId: row.id,
      expectedRevision: changed.revision,
      values: { ...older.values, item: "Lamp and shade" },
    });
    await invoke("restore", { ...scope, revision: 2, expectedRevision: 3 });
    expect((await invoke("listRows", scope))[0].values).toMatchObject({
      amount: 25,
      item: "Lamp and shade",
    });
    await expect(
      invoke("save", { ...scope, definition: updated, expectedRevision: 2 }),
    ).rejects.toThrow("Reload");
  });

  it("deduplicates reviewed imports across retries and keeps archives recoverable", async () => {
    const { id: appId } = await invoke("save", { workspaceId: space, definition });
    const scope = { workspaceId: space, appId };
    const source = { sourceText: "Café\r\nReceipt 33", sourceName: "receipt.txt" };
    const [first, repeated] = await Promise.all([
      invoke("saveRow", { ...scope, ...source, values: { item: "Holder" } }),
      invoke("saveRow", {
        ...scope,
        sourceText: "Cafe\u0301\nReceipt 33 ",
        values: { item: "Changed" },
      }),
    ]);
    expect(repeated).toEqual({ ...first, alreadyImported: true });
    expect(await invoke("listRows", scope)).toEqual([first]);
    const second = await invoke("importDefinition", { workspaceId: space, definition });
    expect(
      (
        await invoke("saveRow", {
          ...scope,
          appId: second.id,
          ...source,
          values: { item: "Holder" },
        })
      ).id,
    ).not.toBe(first.id);

    await invoke("setArchived", { ...scope, archived: true });
    expect((await invoke("list", { workspaceId: space })).map((app) => app.id)).toEqual([
      second.id,
    ]);
    expect((await invoke("list", { workspaceId: space, archived: true }))[0]).toMatchObject({
      id: appId,
      archived: true,
    });
    await expect(invoke("saveRow", { ...scope, values: { item: "stale window" } })).rejects.toThrow(
      "archived",
    );
    const exported = await invoke("exportData", scope);
    expect(exported.records).toEqual([first]);
    expect(JSON.stringify(exported)).not.toContain("Receipt 33");
    await invoke("setArchived", { ...scope, archived: false });
    expect(await invoke("listRows", scope)).toEqual([first]);
    expect(JSON.stringify(await invoke("exportDefinition", scope))).not.toContain("receipt.txt");
    await invoke("deleteRow", { ...scope, rowId: first.id, expectedRevision: first.revision });
    expect(
      (await invoke("saveRow", { ...scope, ...source, values: { item: "Reviewed again" } })).id,
    ).not.toBe(first.id);
  });

  it("finds an existing folder source before extraction, including sources saved by older installs", async () => {
    const app = await invoke("save", { workspaceId: space, definition });
    const scope = { workspaceId: space, appId: app.id };
    const lookup = {
      ...scope,
      expectedRevision: app.revision,
      sourceText: "Cafe\u0301\nReceipt 33",
    };
    expect(await invoke("findImportedSource", lookup)).toBeNull();
    const row = await invoke("saveRow", {
      ...scope,
      sourceName: "receipt.txt",
      sourceText: "Café\r\nReceipt 33 ",
      values: { item: "Mug" },
    });
    db.close();
    open();
    expect(await invoke("findImportedSource", lookup)).toEqual({ ...row, alreadyImported: true });
    await expect(invoke("findImportedSource", { ...lookup, expectedRevision: 2 })).rejects.toThrow(
      "Reload",
    );
    await expect(invoke("findImportedSource", { ...lookup, workspaceId: other })).rejects.toThrow(
      "not found",
    );
    const second = await invoke("save", { workspaceId: space, definition });
    expect(await invoke("findImportedSource", { ...lookup, appId: second.id })).toBeNull();
    await invoke("deleteRow", { ...scope, rowId: row.id, expectedRevision: row.revision });
    expect(await invoke("findImportedSource", lookup)).toBeNull();
  });

  it("reports when a folder extraction can resume on the shared model quota without creating a row", async () => {
    const app = await invoke("save", { workspaceId: space, definition });
    const query = { workspaceId: space, appId: app.id, expectedRevision: 1, text: "One receipt" };
    const channel = IPC_CHANNELS.PERSONAL_APPS_REQUEST + ":model";
    rateLimiter.reset(channel);
    try {
      for (let i = 0; i < RATE_LIMIT_CONFIGS.expensive.maxRequests; i++) {
        expect(rateLimiter.check(channel)).toBe(true);
      }
      const result = await invoke("extractImportSource", query);
      expect(result.status).toBe("rate_limited");
      if (result.status === "rate_limited") {
        expect(result.retryAfterMs).toBeGreaterThan(0);
        expect(result.retryAfterMs).toBeLessThanOrEqual(RATE_LIMIT_CONFIGS.expensive.windowMs);
      }
      await expect(invoke("extract", query)).rejects.toThrow("Too many model requests");
      expect(await invoke("listRows", { workspaceId: space, appId: app.id })).toEqual([]);
    } finally {
      rateLimiter.reset(channel);
    }
  });

  it("matches the preview while filtering, sorting and totaling records across SQL pages", async () => {
    const report: PersonalAppDefinition = {
      ...definition,
      fields: [
        ...definition.fields,
        { id: "amount", label: "Refund", type: "currency", currency: "EUR" },
        { id: "confirmed", label: "Confirmed", type: "boolean" },
      ],
      views: [
        ...definition.views,
        {
          id: "allAmounts",
          name: "Amounts",
          fields: ["item", "amount", "confirmed"],
          sort: { fieldId: "amount", direction: "desc" },
          summary: { op: "sum", fieldId: "amount" },
        },
        {
          id: "byItem",
          name: "Items",
          fields: ["item", "amount"],
          sort: { fieldId: "item", direction: "asc" },
        },
        {
          id: "past",
          name: "Past",
          fields: ["item"],
          filters: [{ fieldId: "deadline", op: "beforeToday" }],
        },
        {
          id: "unconfirmed",
          name: "Unconfirmed",
          fields: ["item"],
          filters: [{ fieldId: "confirmed", op: "equals", value: false }],
        },
      ],
    };
    const app = await invoke("save", { workspaceId: space, definition: report });
    const scope = { workspaceId: space, appId: app.id };
    const values = [
      { item: "Ä box", amount: 25, deadline: "1990-01-01", confirmed: true },
      { item: "ä BAG", amount: 5, deadline: "2090-01-01", confirmed: false },
      { item: "💡", amount: null, deadline: "", confirmed: null },
      { item: "Tea", amount: 20, deadline: null, confirmed: true },
      { item: "Mug", amount: 10, deadline: "2090-01-01", confirmed: false },
    ];
    const rows = [];
    for (const record of values) rows.push(await invoke("saveRow", { ...scope, values: record }));
    for (const query of [
      { viewId: "allAmounts", limit: 2 },
      { viewId: "allAmounts", offset: 2, limit: 2 },
      { viewId: "allAmounts", offset: 100, limit: 2 },
      { viewId: "allAmounts", search: "A\u0308", limit: 1 },
      { viewId: "allAmounts", search: "yes" },
      { viewId: "allAmounts", search: "€" },
      { viewId: "allAmounts", search: "' OR 1 = 1" },
      { viewId: "allAmounts", search: "nothing" },
      { viewId: "eligible" },
      { viewId: "unknown" },
      { viewId: "past" },
      { viewId: "byItem" },
      { viewId: "unconfirmed" },
    ]) {
      expect(await invoke("queryRows", { ...scope, ...query })).toEqual(
        queryPersonalAppRows(report, rows, query),
      );
    }
    const result = await invoke("queryRows", { ...scope, viewId: "allAmounts", limit: 2 });
    expect(result).toMatchObject({ total: 5, totalUnfiltered: 5, sum: 60, offset: 0 });
    expect(result.rows).toHaveLength(2);
    await expect(invoke("queryRows", { ...scope, viewId: "missing" })).rejects.toThrow(
      "view not found",
    );
    await expect(
      invoke("queryRows", { ...scope, viewId: "allAmounts", limit: 5000 }),
    ).rejects.toThrow();
  });

  it("removes installed apps, archived records and receipt references with their owning workspace", async () => {
    const { id: appId } = await invoke("save", { workspaceId: space, definition });
    const scope = { workspaceId: space, appId };
    await invoke("saveRow", { ...scope, sourceText: "Receipt", values: { item: "Item" } });
    await invoke("setArchived", { ...scope, archived: true });
    db.prepare("DELETE FROM workspaces WHERE id = ?").run(space);
    for (const table of [
      "personal_apps",
      "personal_app_revisions",
      "personal_app_rows",
      "personal_app_archives",
      "personal_app_source_receipts",
    ]) {
      expect(db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()).toEqual({ n: 0 });
    }
  });

  it("rolls back a revision and record normalization when activation cannot commit", async () => {
    const app = await invoke("save", { workspaceId: space, definition });
    const scope = { workspaceId: space, appId: app.id };
    const row = await invoke("saveRow", { ...scope, values: { item: "First" } });
    db.exec(
      "CREATE TRIGGER fail_revision BEFORE INSERT ON personal_app_revisions BEGIN SELECT RAISE(ABORT, 'interrupted'); END",
    );
    const updated = {
      ...definition,
      fields: [
        ...definition.fields,
        { id: "rank", label: "Rank", type: "number" as const, default: 8 },
      ],
    };
    await expect(
      invoke("save", { ...scope, definition: updated, expectedRevision: 1 }),
    ).rejects.toThrow("interrupted");
    expect(await invoke("get", scope)).toEqual(app);
    expect(await invoke("listRows", scope)).toEqual([row]);
  });
});
