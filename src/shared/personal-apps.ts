import { z } from "zod";

/** Portable, data-only Personal Apps format. Stable IDs are distinct from display labels. */
export type PersonalAppFieldType =
  | "text"
  | "number"
  | "currency"
  | "date"
  | "boolean"
  | "enum"
  | "formula"
  | "relation";
export type PersonalAppValue = string | number | boolean | null;
export type PersonalAppValues = Record<string, PersonalAppValue>;
export type PersonalAppFormulaOperand = number | { fieldId: string };
export interface PersonalAppFormula {
  op: "add" | "subtract" | "multiply" | "divide";
  left: PersonalAppFormulaOperand;
  right: PersonalAppFormulaOperand;
}
export interface PersonalAppField {
  id: string;
  label: string;
  type: PersonalAppFieldType;
  required?: boolean;
  options?: string[];
  currency?: string;
  default?: PersonalAppValue;
  targetCollectionId?: string;
  formula?: PersonalAppFormula;
}
export interface PersonalAppFilter {
  fieldId: string;
  op: "equals" | "beforeToday" | "onOrAfterToday" | "isEmpty";
  value?: PersonalAppValue;
}
export interface PersonalAppView {
  id: string;
  name: string;
  fields: string[];
  filters?: PersonalAppFilter[];
  sort?: { fieldId: string; direction: "asc" | "desc" };
  summary?: { op: "count" | "sum"; fieldId?: string };
  layout?:
    | { type: "board" | "calendar"; fieldId: string }
    | { type: "chart"; fieldId: string; aggregate: "count" }
    | { type: "chart"; fieldId: string; aggregate: "sum"; valueFieldId: string };
}
interface PersonalAppDraftFields {
  id: string;
  label: string;
  template: string;
}
export interface PersonalAppGmailDraftAction extends PersonalAppDraftFields {
  type: "gmail_draft";
  subjectTemplate: string;
  toFieldId?: string;
}
export interface PersonalAppReminderAction extends PersonalAppDraftFields {
  type: "reminder";
  dateFieldId?: string;
}
export type PersonalAppAction =
  | (PersonalAppDraftFields & { type: "local_draft" })
  | PersonalAppGmailDraftAction
  | PersonalAppReminderAction;
export interface PersonalAppCollection {
  id: string;
  name: string;
  fields: PersonalAppField[];
  views: PersonalAppView[];
  actions: PersonalAppAction[];
}
export interface PersonalAppDefinition extends Omit<PersonalAppCollection, "id"> {
  formatVersion: 1;
  description: string;
  collectionName?: string;
  collections?: PersonalAppCollection[];
}
export const PRIMARY_PERSONAL_APP_COLLECTION = "records";

export function personalAppCollections(definition: PersonalAppDefinition): PersonalAppCollection[] {
  return [
    {
      id: PRIMARY_PERSONAL_APP_COLLECTION,
      name: definition.collectionName ?? "Records",
      fields: definition.fields,
      views: definition.views,
      actions: definition.actions,
    },
    ...(definition.collections ?? []),
  ];
}

export function personalAppCollection(
  definition: PersonalAppDefinition,
  id = PRIMARY_PERSONAL_APP_COLLECTION,
) {
  const found = personalAppCollections(definition).find((collection) => collection.id === id);
  if (!found) throw new Error("This collection is unavailable in the current app version.");
  return found;
}
export interface InstalledPersonalApp {
  id: string;
  workspaceId: string;
  revision: number;
  definition: PersonalAppDefinition;
  pinned: boolean;
  archived?: boolean;
}
export interface PersonalAppRow {
  id: string;
  revision: number;
  values: PersonalAppValues;
  sourceName?: string;
  hasSource?: boolean;
  collectionId?: string;
  relationLabels?: Record<string, string>;
  alreadyImported?: boolean;
}
export interface PersonalAppDataExport {
  formatVersion: 1;
  definition: PersonalAppDefinition;
  records: PersonalAppRow[];
}
export interface PersonalAppScope {
  workspaceId: string;
  appId: string;
}
export interface PersonalAppRecordScope extends PersonalAppScope {
  rowId: string;
}

export interface PersonalAppLinkedRecord {
  id: string;
  label: string;
  collectionName: string;
  fieldName: string;
  fieldId: string;
}

export interface PersonalAppSourceRefresh extends PersonalAppRecordScope {
  expectedAppRevision: number;
  expectedRevision: number;
  sourceText: string;
}

export type PersonalAppSourceChange = "unchanged" | "changed" | "already_imported";

export interface PersonalAppReminder extends PersonalAppRecordScope {
  id: string;
  revision: number;
  dueAt: number;
  message: string;
  status: "scheduled" | "delivered" | "cancelled";
  actionId?: string;
}

export interface SavePersonalAppReminder extends PersonalAppRecordScope {
  id: string;
  rowRevision: number;
  expectedAppRevision: number;
  expectedRevision?: number;
  dueAt: number;
  message: string;
  actionId?: string;
}

export const PERSONAL_APP_REMINDER_MESSAGE_LIMIT = 500;

/** Opaque file IDs belong to one user-picked folder and installed app. */
export interface PersonalAppImportFolder {
  sessionId: string;
  folderName: string;
  files: { id: string; name: string; size: number }[];
  skipped: number;
  truncated: boolean;
}

export function normalizePersonalAppSourceText(text: string): string {
  return text.trim().normalize("NFC").replace(/\r\n?/g, "\n");
}
export interface PersonalAppRecordQuery {
  viewId: string;
  collectionId?: string;
  calendar?: string | "undated";
  search?: string;
  offset?: number;
  limit?: number;
}
export interface PersonalAppExtractInput extends PersonalAppScope {
  expectedRevision: number;
  text: string;
  collectionId?: string;
}

export type PersonalAppImportExtraction =
  | { status: "extracted"; draft: PersonalAppRecordDraft }
  | { status: "rate_limited"; retryAfterMs: number };
export interface PersonalAppQueryResult {
  rows: PersonalAppRow[];
  total: number;
  totalUnfiltered: number;
  sum: number | null;
  offset: number;
  chart?: PersonalAppChartPoint[];
}
export interface PersonalAppChartPoint {
  group: string | null;
  value: number | null;
  count: number;
}

export const PERSONAL_APP_ATTACHMENT_MAX_BYTES = 2 * 1024 * 1024;
export const PERSONAL_APP_ATTACHMENT_MAX_PER_RECORD = 10;

export interface PersonalAppAttachment {
  id: string;
  name: string;
  size: number;
  createdAt: number;
}
export interface PersonalAppGmailDraftInput extends PersonalAppScope {
  rowId: string;
  rowRevision: number;
  expectedRevision: number;
  actionId: string;
  accountEmail: string;
  to: string;
  subject: string;
  body: string;
}
export interface PersonalAppGmailReceipt {
  status: "pending" | "unknown" | "created" | "resolved";
  draftId?: string;
  resolution?: "found" | "not_found";
}
export interface PersonalAppGmailReview {
  reviewId: string;
  accountEmail: string;
  to: string;
  subject: string;
  body: string;
  status: "ready" | PersonalAppGmailReceipt["status"];
  draftId?: string;
  resolution?: "found" | "not_found";
}
export type PersonalAppMigrationTarget = PersonalAppScope & { expectedRevision: number } & (
    | {
        definition: PersonalAppDefinition;
        templateUpdate?: true;
        restoreRevision?: never;
        skipRecovery?: never;
      }
    | {
        restoreRevision: number;
        definition?: never;
        templateUpdate?: never;
        skipRecovery?: boolean;
      }
  );

export type PersonalAppMigrationEffect =
  | "hidden"
  | "revealed"
  | "converted"
  | "cleared"
  | "defaulted"
  | "replaced"
  | "recalculated"
  | "recovered"
  | "conflict"
  | "blocked";

export interface PersonalAppFieldChange {
  collectionId: string;
  collectionName: string;
  before?: PersonalAppField;
  after?: PersonalAppField;
}

export interface PersonalAppMigrationPreview {
  fingerprint: string;
  recordsScanned: number;
  recordsAffected: number;
  recordsBlocked: number;
  recordsConflicted: number;
  recoveryAvailable: boolean;
  requiresGmailReview?: boolean;
  blockers: string[];
  fields: (PersonalAppFieldChange & {
    counts: Partial<Record<PersonalAppMigrationEffect, number>>;
    examples: {
      record: string;
      effect: PersonalAppMigrationEffect;
      before: PersonalAppValue;
      after: PersonalAppValue;
    }[];
  })[];
}

export interface PersonalAppsAPI {
  previewMigration(p: PersonalAppMigrationTarget): Promise<PersonalAppMigrationPreview>;
  applyMigration(
    p: PersonalAppMigrationTarget & { fingerprint: string; approveGmailChanges?: boolean },
  ): Promise<InstalledPersonalApp>;
  listAttachments(p: PersonalAppRecordScope): Promise<PersonalAppAttachment[]>;
  addAttachment(
    p: PersonalAppRecordScope & { name: string; content: string },
  ): Promise<PersonalAppAttachment>;
  getAttachment(
    p: PersonalAppRecordScope & { attachmentId: string },
  ): Promise<PersonalAppAttachment & { content: string }>;
  removeAttachment(p: PersonalAppRecordScope & { attachmentId: string }): Promise<void>;
  inspectSourceRefresh(p: PersonalAppSourceRefresh): Promise<PersonalAppSourceChange>;
  applySourceRefresh(
    p: PersonalAppSourceRefresh & { sourceName?: string; changes: PersonalAppValues },
  ): Promise<PersonalAppRow>;
  getRow(p: PersonalAppRecordScope): Promise<PersonalAppRow>;
  linkedRecords(p: PersonalAppRecordScope): Promise<PersonalAppLinkedRecord[]>;
  listReminders(p: PersonalAppRecordScope): Promise<PersonalAppReminder[]>;
  saveReminder(p: SavePersonalAppReminder): Promise<PersonalAppReminder>;
  cancelReminder(
    p: PersonalAppRecordScope & { id: string; expectedRevision: number },
  ): Promise<PersonalAppReminder>;
  chooseImportFolder(
    p: PersonalAppScope & { expectedRevision: number },
  ): Promise<PersonalAppImportFolder | null>;
  readImportFile(
    p: PersonalAppScope & { expectedRevision: number; sessionId: string; fileId: string },
  ): Promise<Uint8Array>;
  closeImportFolder(p: PersonalAppScope & { sessionId: string }): Promise<void>;
  findImportedSource(
    p: PersonalAppScope & { expectedRevision: number; sourceText: string; collectionId?: string },
  ): Promise<PersonalAppRow | null>;
  discardGmailReview(
    p: PersonalAppScope & { rowId: string; actionId: string; reviewId: string },
  ): Promise<void>;
  latestGmailReceipt(
    p: PersonalAppScope & { rowId: string; actionId: string; reviewId?: string },
  ): Promise<PersonalAppGmailReview | null>;
  resolveGmailReceipt(
    p: PersonalAppScope & {
      rowId: string;
      actionId: string;
      reviewId: string;
      outcome: "found" | "not_found";
    },
  ): Promise<PersonalAppGmailReview>;
  gmailAccounts(p: PersonalAppScope): Promise<{ email: string }[]>;
  prepareGmailDraft(p: PersonalAppGmailDraftInput): Promise<PersonalAppGmailReview>;
  createGmailDraft(p: PersonalAppScope & { reviewId: string }): Promise<PersonalAppGmailReceipt>;
  list(p: { workspaceId: string; archived?: boolean }): Promise<InstalledPersonalApp[]>;
  get(p: PersonalAppScope): Promise<InstalledPersonalApp>;
  save(p: {
    workspaceId: string;
    definition: PersonalAppDefinition;
    appId?: string;
    expectedRevision?: number;
  }): Promise<InstalledPersonalApp>;
  history(p: PersonalAppScope): Promise<InstalledPersonalApp[]>;
  restore(
    p: PersonalAppScope & { revision: number; expectedRevision: number },
  ): Promise<InstalledPersonalApp>;
  extract(p: PersonalAppExtractInput): Promise<PersonalAppRecordDraft>;
  extractImportSource(p: PersonalAppExtractInput): Promise<PersonalAppImportExtraction>;
  queryRows(p: PersonalAppScope & PersonalAppRecordQuery): Promise<PersonalAppQueryResult>;
  listRows(
    p: PersonalAppScope & { offset?: number; limit?: number; collectionId?: string },
  ): Promise<PersonalAppRow[]>;
  relationOptions(
    p: PersonalAppScope & { collectionId: string; search?: string },
  ): Promise<{ id: string; label: string }[]>;
  saveRow(
    p: PersonalAppScope & {
      rowId?: string;
      collectionId?: string;
      expectedRevision?: number;
      expectedAppRevision?: number;
      sourceText?: string;
      sourceName?: string;
      values: PersonalAppValues;
    },
  ): Promise<PersonalAppRow>;
  deleteRow(p: PersonalAppScope & { rowId: string; expectedRevision: number }): Promise<void>;
  setPinned(p: PersonalAppScope & { pinned: boolean }): Promise<void>;
  setArchived(p: PersonalAppScope & { archived: boolean }): Promise<void>;
  exportData(p: PersonalAppScope): Promise<PersonalAppDataExport>;
  exportDefinition(p: PersonalAppScope): Promise<PersonalAppDefinition>;
  importDefinition(p: {
    workspaceId: string;
    definition: PersonalAppDefinition;
  }): Promise<InstalledPersonalApp>;
  generate(p: {
    workspaceId: string;
    prompt: string;
    appId?: string;
    expectedRevision?: number;
  }): Promise<PersonalAppDefinition>;
}
export interface PersonalAppRecordDraft {
  values: PersonalAppValues;
  evidence: Record<string, string>;
}

const id = z
  .string()
  .regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/, "Use a stable alphanumeric identifier")
  .refine((key) => !(key in Object.prototype) && key !== "prototype", "Reserved identifier");
const label = z.string().trim().min(1).max(120);
const value = z.union([z.string().max(16384), z.number().finite(), z.boolean(), z.null()]);
const formulaOperand = z.union([z.number().finite(), z.strictObject({ fieldId: id })]);
const fieldSchema = z.strictObject({
  id,
  label,
  type: z.enum(["text", "number", "currency", "date", "boolean", "enum", "formula", "relation"]),
  required: z.boolean().optional(),
  options: z.array(label).min(1).max(64).optional(),
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .optional(),
  default: value.optional(),
  targetCollectionId: id.optional(),
  formula: z
    .strictObject({
      op: z.enum(["add", "subtract", "multiply", "divide"]),
      left: formulaOperand,
      right: formulaOperand,
    })
    .optional(),
});
const viewSchema = z.strictObject({
  id,
  name: label,
  fields: z.array(id).max(64).default([]),
  filters: z
    .array(
      z.strictObject({
        fieldId: id,
        op: z.enum(["equals", "beforeToday", "onOrAfterToday", "isEmpty"]),
        value: value.optional(),
      }),
    )
    .max(16)
    .optional(),
  sort: z.strictObject({ fieldId: id, direction: z.enum(["asc", "desc"]) }).optional(),
  summary: z.strictObject({ op: z.enum(["count", "sum"]), fieldId: id.optional() }).optional(),
  layout: z
    .union([
      z.strictObject({ type: z.enum(["board", "calendar"]), fieldId: id }),
      z.strictObject({ type: z.literal("chart"), fieldId: id, aggregate: z.literal("count") }),
      z.strictObject({
        type: z.literal("chart"),
        fieldId: id,
        aggregate: z.literal("sum"),
        valueFieldId: id,
      }),
    ])
    .optional(),
});
const draftFields = { id, label, template: z.string().min(1).max(8192) };
const actionSchema = z.discriminatedUnion("type", [
  z.strictObject({ ...draftFields, type: z.literal("local_draft") }),
  z.strictObject({ ...draftFields, type: z.literal("reminder"), dateFieldId: id.optional() }),
  z.strictObject({
    ...draftFields,
    type: z.literal("gmail_draft"),
    subjectTemplate: z
      .string()
      .trim()
      .min(1)
      .max(512)
      .regex(/^[^\r\n\u0000]+$/, "Use a single-line subject"),
    toFieldId: id.optional(),
  }),
]);
const collectionFields = {
  fields: z.array(fieldSchema).min(1).max(64),
  views: z.array(viewSchema).min(1).max(24),
  actions: z.array(actionSchema).max(16),
};
const definitionSchema = z.strictObject({
  formatVersion: z.literal(1),
  name: label,
  description: z.string().max(1200),
  ...collectionFields,
  collectionName: label.optional(),
  collections: z
    .array(z.strictObject({ id, name: label, ...collectionFields }))
    .max(7)
    .optional(),
});

function ensure(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
function unique(values: string[], label: string) {
  ensure(new Set(values).size === values.length, `Duplicate ${label}`);
}
export function checkFieldValue(
  field: PersonalAppField,
  input: unknown,
): asserts input is PersonalAppValue {
  if (input === null || input === undefined || input === "") {
    ensure(!field.required, `${field.label} is required`);
    return;
  }
  let valid: boolean;
  switch (field.type) {
    case "relation":
      valid = typeof input === "string" && z.uuid().safeParse(input).success;
      break;
    case "text":
      valid = typeof input === "string" && input.length <= 16384;
      break;
    case "date": {
      const date =
        typeof input === "string" && /^\d{4}-\d{2}-\d{2}$/.test(input)
          ? new Date(input + "T00:00:00Z")
          : undefined;
      valid =
        !!date && Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === input;
      break;
    }
    case "enum":
      valid = typeof input === "string" && !!field.options?.includes(input);
      break;
    case "boolean":
      valid = typeof input === "boolean";
      break;
    default:
      valid = typeof input === "number" && Number.isFinite(input);
  }
  ensure(valid, `Invalid ${field.type} value for ${field.label}`);
}

export const PERSONAL_APP_TEMPLATE_MAX_BYTES = 512 * 1024;

export function parsePersonalAppDefinition(input: unknown): PersonalAppDefinition {
  const definition = definitionSchema.parse(input);
  const collections = personalAppCollections(definition);
  unique(
    collections.map((collection) => collection.id),
    "collection ID",
  );
  const collectionIds = new Set(collections.map((collection) => collection.id));
  for (const collection of collections) checkCollection(collection, collectionIds);
  // Size the same pretty-printed UTF-8 bytes that template export writes.
  ensure(
    new TextEncoder().encode(JSON.stringify(definition, null, 2)).length <=
      PERSONAL_APP_TEMPLATE_MAX_BYTES,
    "The app template exceeds 512 KB",
  );
  return definition;
}

function checkCollection(definition: PersonalAppCollection, collectionIds: Set<string>) {
  unique(
    definition.fields.map((field) => field.id),
    "field ID",
  );
  unique(
    definition.views.map((view) => view.id),
    "view ID",
  );
  unique(
    definition.actions.map((action) => action.id),
    "action ID",
  );
  const fields = new Map(definition.fields.map((field) => [field.id, field]));
  function fieldFor(id: string) {
    const field = fields.get(id);
    ensure(field, `Unknown field: ${id}`);
    return field;
  }
  for (const field of definition.fields) {
    ensure((field.type === "formula") === !!field.formula, "Only formula fields declare a formula");
    if (field.formula) {
      ensure(
        !field.required && field.default === undefined,
        "Formula fields calculate their own value",
      );
      for (const operand of [field.formula.left, field.formula.right]) {
        if (typeof operand !== "number")
          ensure(
            isNumericPersonalAppField(fieldFor(operand.fieldId)),
            "Formula operands need a numeric field",
          );
      }
    }
    ensure(
      (field.type === "relation") === !!field.targetCollectionId,
      "Only relation fields declare a target collection",
    );
    if (field.type === "relation") {
      ensure(collectionIds.has(field.targetCollectionId!), "Unknown relation target collection");
      ensure(field.default == null, "A portable relation cannot reference a saved record");
    }
    ensure(
      (field.type === "enum") === !!field.options,
      `Only enum fields must declare options: ${field.id}`,
    );
    ensure(
      (field.type === "currency") === !!field.currency,
      `Only currency fields must declare a currency code: ${field.id}`,
    );
    if (field.options) unique(field.options, `option in ${field.id}`);
    if (field.default !== undefined) checkFieldValue(field, field.default);
  }
  calculatePersonalAppFormulas(definition.fields, {});
  for (const view of definition.views) {
    if (!view.fields.length && view.layout) {
      const title = personalAppTitleField(definition);
      view.fields = [
        ...new Set([
          ...(title ? [title] : []),
          view.layout.fieldId,
          ...(view.layout.type === "chart" && view.layout.aggregate === "sum"
            ? [view.layout.valueFieldId]
            : []),
        ]),
      ];
    }
    ensure(view.fields.length, "A table view needs at least one field");
    unique(view.fields, `column in ${view.name}`);
    view.fields.forEach(fieldFor);
    if (view.sort) fieldFor(view.sort.fieldId);
    if (view.layout?.type === "chart") {
      const group = fieldFor(view.layout.fieldId);
      ensure(
        group.type === "enum" || group.type === "boolean",
        "Charts group by a choice or yes/no field",
      );
      if (view.layout.aggregate === "sum")
        ensure(
          isNumericPersonalAppField(fieldFor(view.layout.valueFieldId)),
          "Chart totals need a numeric field",
        );
    } else if (view.layout) {
      ensure(
        fieldFor(view.layout.fieldId).type === (view.layout.type === "board" ? "enum" : "date"),
        "Board views need a choice field and calendar views need a date field",
      );
    }
    if (view.summary?.op === "sum") {
      ensure(view.summary.fieldId, "Sum needs a field");
      ensure(
        isNumericPersonalAppField(fieldFor(view.summary.fieldId)),
        "Sum needs a numeric field",
      );
    } else ensure(!view.summary?.fieldId, "Count cannot specify a field");
    for (const filter of view.filters ?? []) {
      const field = fieldFor(filter.fieldId);
      if (filter.op === "equals") {
        ensure(field.type !== "relation", "Portable filters cannot reference a saved record");
        ensure(filter.value !== undefined, "Equals needs a value");
        checkFieldValue({ ...field, required: false }, filter.value);
      } else {
        ensure(filter.value === undefined, "Only equals accepts a filter value");
        if (filter.op !== "isEmpty")
          ensure(field.type === "date", "Calendar filters need a date field");
      }
    }
  }
  function checkTemplate(template: string) {
    const rest = template.replace(/\{\{([A-Za-z][A-Za-z0-9_]*)\}\}/g, (_token, key: string) => {
      ensure(fieldFor(key).type !== "relation", "Use a text field in a message template");
      return "";
    });
    ensure(
      !rest.includes("{{") && !rest.includes("}}"),
      "Invalid draft placeholder; use {{fieldId}}",
    );
  }
  for (const action of definition.actions) {
    checkTemplate(action.template);
    if (action.type === "reminder" && action.dateFieldId)
      ensure(
        fieldFor(action.dateFieldId).type === "date",
        "Reminder date binding needs a date field",
      );
    if (action.type === "gmail_draft") {
      checkTemplate(action.subjectTemplate);
      if (action.toFieldId) {
        ensure(fieldFor(action.toFieldId).type === "text", "Gmail recipients need a text field");
      }
    }
  }
}

export function validatePersonalAppValues(
  definition: Pick<PersonalAppCollection, "fields">,
  input: unknown,
): PersonalAppValues {
  ensure(input && typeof input === "object" && !Array.isArray(input), "Expected record values");
  const record = input as Record<string, unknown>;
  const known = new Set(definition.fields.map((field) => field.id));
  for (const key of Object.keys(record)) ensure(known.has(key), `Unknown field: ${key}`);
  const result: PersonalAppValues = {};
  for (const field of definition.fields) {
    if (field.type === "formula") continue;
    const v = Object.hasOwn(record, field.id) ? record[field.id] : field.default;
    checkFieldValue(field, v);
    result[field.id] = v === undefined || v === "" ? null : v;
  }
  return { ...result, ...calculatePersonalAppFormulas(definition.fields, result) };
}

function isNumericPersonalAppField(field: PersonalAppField) {
  return field.type === "number" || field.type === "currency" || field.type === "formula";
}

export function calculatePersonalAppFormulas(
  fields: PersonalAppField[],
  values: PersonalAppValues,
): Record<string, number | null> {
  const formulas = new Map(
    fields.flatMap((field) => (field.formula ? [[field.id, field.formula] as const] : [])),
  );
  const computed = new Map<string, number | null>();
  const visiting = new Set<string>();
  function resolve(fieldId: string): number | null {
    if (computed.has(fieldId)) return computed.get(fieldId)!;
    const formula = formulas.get(fieldId);
    if (!formula) {
      const value = Object.hasOwn(values, fieldId) ? values[fieldId] : null;
      return typeof value === "number" && Number.isFinite(value) ? value : null;
    }
    ensure(!visiting.has(fieldId), "Formula fields cannot refer to themselves or form a cycle");
    visiting.add(fieldId);
    const operand = (input: PersonalAppFormulaOperand) =>
      typeof input === "number" ? input : resolve(input.fieldId);
    const left = operand(formula.left);
    const right = operand(formula.right);
    let result: number | null = null;
    if (left !== null && right !== null) {
      switch (formula.op) {
        case "add":
          result = left + right;
          break;
        case "subtract":
          result = left - right;
          break;
        case "multiply":
          result = left * right;
          break;
        case "divide":
          result = right === 0 ? null : left / right;
          break;
      }
    }
    visiting.delete(fieldId);
    const checked = result !== null && Number.isFinite(result) ? result : null;
    computed.set(fieldId, checked);
    return checked;
  }
  for (const fieldId of formulas.keys()) resolve(fieldId);
  return Object.fromEntries(computed);
}

export function assertCompatiblePersonalAppRevision(
  prior: PersonalAppDefinition,
  next: PersonalAppDefinition,
) {
  for (const previous of personalAppCollections(prior)) {
    const collection = personalAppCollections(next).find((item) => item.id === previous.id);
    ensure(collection, `Removing collection ${previous.name} needs a migration`);
    checkCompatibleFields(previous, collection);
  }
}

export function personalAppFieldChanges(
  before: PersonalAppDefinition,
  after: PersonalAppDefinition,
): PersonalAppFieldChange[] {
  const prior = personalAppCollections(before);
  const next = personalAppCollections(after);
  return [...new Set([...prior, ...next].map(({ id }) => id))].flatMap((collectionId) => {
    const old = prior.find(({ id }) => id === collectionId);
    const current = next.find(({ id }) => id === collectionId);
    const previousFields = old?.fields ?? [];
    const nextFields = current?.fields ?? [];
    return [...new Set([...previousFields, ...nextFields].map(({ id }) => id))].flatMap((id) => {
      const before = previousFields.find((field) => field.id === id);
      const after = nextFields.find((field) => field.id === id);
      return JSON.stringify(before) === JSON.stringify(after)
        ? []
        : [{ collectionId, collectionName: (current ?? old)!.name, before, after }];
    });
  });
}

function checkCompatibleFields(prior: PersonalAppCollection, next: PersonalAppCollection) {
  const byId = new Map(next.fields.map((field) => [field.id, field]));
  for (const old of prior.fields) {
    const field = byId.get(old.id);
    ensure(field, `Removing field ${old.label} requires a migration preview.`);
    ensure(
      field.type === old.type &&
        field.currency === old.currency &&
        field.targetCollectionId === old.targetCollectionId,
      `Changing the type or currency of ${old.label} needs a migration`,
    );
    ensure(
      (old.options ?? []).every((option) => field.options?.includes(option)),
      `Removing options from ${old.label} needs a migration`,
    );
    ensure(old.required || !field.required, `Making ${old.label} required needs a migration`);
  }
  const priorIds = new Set(prior.fields.map((field) => field.id));
  for (const field of next.fields) {
    if (!priorIds.has(field.id) && field.required)
      ensure(
        field.default !== undefined && field.default !== null && field.default !== "",
        `${field.label} needs a default for existing records`,
      );
  }
}

export function personalAppLocalDate(now = new Date()): string {
  return [
    String(now.getFullYear()).padStart(4, "0"),
    String(now.getMonth() + 1).padStart(2, "0"),
    String(now.getDate()).padStart(2, "0"),
  ].join("-");
}

export function personalAppFold(text: string): string {
  return text.normalize("NFC").toLowerCase();
}

/** SQLite sorts UTF-8 text by Unicode scalar value; use the same order in disposable previews. */
function compareText(left: string, right: string): number {
  const a = Array.from(personalAppFold(left)),
    b = Array.from(personalAppFold(right));
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const diff = a[i].codePointAt(0)! - b[i].codePointAt(0)!;
    if (diff) return diff;
  }
  return a.length - b.length;
}

const numberFormats = new Map<string, Intl.NumberFormat>();
export function personalAppSearchValue(
  value: PersonalAppValue | undefined,
  type: PersonalAppFieldType,
  currency?: string,
): string {
  if (value == null) return "";
  if (type === "boolean") return value ? "yes true" : "no false";
  if (typeof value === "number") {
    const key = type === "currency" && currency ? currency : "";
    let format = numberFormats.get(key);
    if (!format) {
      format = new Intl.NumberFormat(undefined, key ? { style: "currency", currency: key } : {});
      numberFormats.set(key, format);
    }
    return personalAppFold(value + " " + format.format(value));
  }
  return personalAppFold(String(value));
}

export function personalAppPageOffset(total: number, offset: number, limit: number): number {
  return Math.min(offset, Math.max(0, Math.floor((total - 1) / limit) * limit));
}

export function selectPersonalAppRows(
  view: PersonalAppView,
  rows: PersonalAppRow[],
  now = new Date(),
): PersonalAppRow[] {
  const today = personalAppLocalDate(now);
  const selected = rows.filter((row) =>
    (view.filters ?? []).every((filter) => {
      const v = row.values[filter.fieldId] ?? null;
      switch (filter.op) {
        case "isEmpty":
          return v === null || v === "";
        case "equals":
          return v === filter.value;
        case "beforeToday":
          return typeof v === "string" && v !== "" && v < today;
        case "onOrAfterToday":
          return typeof v === "string" && v >= today;
      }
    }),
  );
  const sort = view.sort;
  if (sort)
    selected.sort((left, right) => {
      const a = left.values[sort.fieldId] ?? null,
        b = right.values[sort.fieldId] ?? null;
      if (a === null || b === null) return Number(a === null) - Number(b === null);
      const order =
        typeof a === "string" && typeof b === "string" ? compareText(a, b) : Number(a) - Number(b);
      return sort.direction === "asc" ? order : -order;
    });
  return selected;
}

/** In-memory equivalent of the SQLite query, used for disposable previews. */
export function queryPersonalAppRows(
  definition: PersonalAppDefinition,
  rows: PersonalAppRow[],
  query: PersonalAppRecordQuery,
  now = new Date(),
): PersonalAppQueryResult {
  const collection = personalAppCollection(definition, query.collectionId);
  const view = collection.views.find((view) => view.id === query.viewId);
  if (!view) throw new Error("App view not found.");
  rows = rows.filter(
    (row) => (row.collectionId ?? PRIMARY_PERSONAL_APP_COLLECTION) === collection.id,
  );
  const search = personalAppFold(query.search?.trim() ?? "");
  const fields = collection.fields.filter((field) => view.fields.includes(field.id));
  const dateField = calendarField(view, query.calendar);
  const filtered = selectPersonalAppRows(view, rows, now).filter(
    (row) =>
      (!dateField ||
        (query.calendar === "undated"
          ? !row.values[dateField]
          : String(row.values[dateField] ?? "").startsWith(query.calendar + "-"))) &&
      (!search ||
        fields.some((field) =>
          personalAppSearchValue(
            row.relationLabels?.[field.id] ?? row.values[field.id],
            field.type,
            field.currency,
          ).includes(search),
        )),
  );
  const limit = query.limit ?? 40;
  const offset = personalAppPageOffset(filtered.length, query.offset ?? 0, limit);
  const sumField = view.summary?.op === "sum" ? view.summary.fieldId : undefined;
  const sum = sumField
    ? filtered.reduce((acc, row) => {
        const n = row.values[sumField];
        return acc + (typeof n === "number" ? n : 0);
      }, 0)
    : null;
  const layout = view.layout;
  let chart: PersonalAppChartPoint[] | undefined;
  if (layout?.type === "chart") {
    const groups = new Map<string | null, { count: number; total: number; hasValue: boolean }>();
    for (const row of filtered) {
      const key = personalAppChartGroup(row.values[layout.fieldId]);
      const group = groups.get(key) ?? { count: 0, total: 0, hasValue: false };
      group.count++;
      const value = layout.aggregate === "sum" ? row.values[layout.valueFieldId] : null;
      if (typeof value === "number") {
        group.total += value;
        group.hasValue = true;
      }
      groups.set(key, group);
    }
    chart = orderPersonalAppChart(
      collection.fields.find((field) => field.id === layout.fieldId)!,
      Array.from(groups, ([group, { count, total, hasValue }]) => ({
        group,
        count,
        value:
          layout.aggregate === "count" ? count : hasValue && Number.isFinite(total) ? total : null,
      })),
    );
  }
  return {
    rows: filtered.slice(offset, offset + limit),
    total: filtered.length,
    totalUnfiltered: rows.length,
    sum,
    offset,
    ...(chart && { chart }),
  };
}

export function personalAppChartGroup(value: PersonalAppValue | undefined): string | null {
  if (value === true) return "Yes";
  if (value === false) return "No";
  return typeof value === "string" && value !== "" ? value : null;
}

export function orderPersonalAppChart(field: PersonalAppField, points: PersonalAppChartPoint[]) {
  const options = field.type === "boolean" ? ["Yes", "No"] : (field.options ?? []);
  const order = new Map(options.map((label, index) => [label, index]));
  return points.sort(
    (a, b) =>
      (order.get(a.group ?? "") ?? options.length) - (order.get(b.group ?? "") ?? options.length),
  );
}

export function calendarField(view: PersonalAppView, calendar?: string) {
  if (!calendar) return undefined;
  ensure(
    view.layout?.type === "calendar" &&
      (calendar === "undated" || /^\d{4}-(0[1-9]|1[0-2])$/.test(calendar)),
    "Choose a valid calendar month.",
  );
  return view.layout.fieldId;
}

export function personalAppTitleField(collection: Pick<PersonalAppCollection, "fields">) {
  return collection.fields.find((field) => field.type === "text")?.id;
}

function substituteDraftFields(template: string, values: PersonalAppValues): string {
  return template.replace(/\{\{([A-Za-z][A-Za-z0-9_]*)\}\}/g, (_match, key: string) =>
    String(values[key] ?? ""),
  );
}

export function renderPersonalAppDraft(
  action: PersonalAppAction,
  values: PersonalAppValues,
): string {
  return substituteDraftFields(action.template, values);
}

export function renderPersonalAppGmailDraft(
  action: PersonalAppGmailDraftAction,
  values: PersonalAppValues,
) {
  const to = action.toFieldId ? values[action.toFieldId] : undefined;
  return {
    to: typeof to === "string" ? to.trim() : "",
    subject: substituteDraftFields(action.subjectTemplate, values)
      .replace(/[\r\n]+/g, " ")
      .trim(),
    body: renderPersonalAppDraft(action, values),
  };
}

export function renderPersonalAppReminder(
  action: PersonalAppReminderAction,
  values: PersonalAppValues,
) {
  const date = action.dateFieldId ? values[action.dateFieldId] : undefined;
  return {
    date: typeof date === "string" ? date : "",
    message: renderPersonalAppDraft(action, values),
  };
}
