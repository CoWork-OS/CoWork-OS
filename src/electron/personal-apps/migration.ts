import {
  calculatePersonalAppFormulas,
  checkFieldValue,
  personalAppCollections,
  personalAppFieldChanges,
  type PersonalAppCollection,
  type PersonalAppDefinition,
  type PersonalAppField,
  type PersonalAppFieldChange,
  type PersonalAppMigrationEffect,
  type PersonalAppValue,
  type PersonalAppValues,
} from "../../shared/personal-apps";

export type MigrationRowRecovery = Record<
  string,
  { original: PersonalAppValue; saved: PersonalAppValue }
>;

export function templateChangesGmailDrafts(
  prior: PersonalAppDefinition,
  next: PersonalAppDefinition,
): boolean {
  const collections = new Map(
    personalAppCollections(prior).map((collection) => [collection.id, collection]),
  );
  const changedFields = personalAppFieldChanges(prior, next);
  return personalAppCollections(next).some((collection) =>
    collection.actions.some((action) => {
      if (action.type !== "gmail_draft") return false;
      const previous = collections.get(collection.id)?.actions.find(({ id }) => id === action.id);
      if (JSON.stringify(previous) !== JSON.stringify(action)) return true;
      const ids = new Set(
        [action.template, action.subjectTemplate].flatMap((template) =>
          [...template.matchAll(/\{\{([A-Za-z][A-Za-z0-9_]*)\}\}/g)].map((match) => match[1]),
        ),
      );
      if (action.toFieldId) ids.add(action.toFieldId);
      return changedFields.some(
        ({ collectionId, after }) => collectionId === collection.id && after && ids.has(after.id),
      );
    }),
  );
}

const overwritten = new Set<PersonalAppMigrationEffect>([
  "converted",
  "cleared",
  "defaulted",
  "replaced",
  "recovered",
]);

export function migrationOriginals(
  prior: PersonalAppCollection | undefined,
  stored: PersonalAppValues,
  values: PersonalAppValues,
  effects: ReadonlyMap<string, PersonalAppMigrationEffect>,
): MigrationRowRecovery {
  const originals: MigrationRowRecovery = {};
  for (const { id } of prior?.fields ?? []) {
    const effect = effects.get(id);
    if (effect && overwritten.has(effect) && (stored[id] ?? null) !== values[id])
      originals[id] = { original: stored[id] ?? null, saved: values[id] };
  }
  return originals;
}

function fieldTransitionBlocker({ before, after }: PersonalAppFieldChange) {
  if (!before || !after) return undefined;
  if (before.targetCollectionId !== after.targetCollectionId)
    return `Change the relation for ${before.label} by adding a new field.`;
  if (before.currency !== after.currency)
    return `Change the currency for ${before.label} by adding a new field.`;
  if (before.type !== after.type && [before.type, after.type].includes("formula"))
    return `Change between a formula and a stored field for ${before.label} by adding a new field.`;
  return undefined;
}

export function migrationSchemaBlockers(
  prior: PersonalAppDefinition,
  next: PersonalAppDefinition,
  mayHideCollections: boolean,
) {
  const blockers: string[] = [];
  if (!mayHideCollections) {
    const remaining = new Set(personalAppCollections(next).map(({ id }) => id));
    for (const collection of personalAppCollections(prior)) {
      if (!remaining.has(collection.id))
        blockers.push(
          `Keep the ${collection.name} collection. This change cannot remove a collection.`,
        );
    }
  }
  for (const field of personalAppFieldChanges(prior, next)) {
    const blocker = fieldTransitionBlocker(field);
    if (blocker) blockers.push(blocker);
  }
  return blockers;
}

function isValid(field: PersonalAppField, value: PersonalAppValue) {
  try {
    checkFieldValue(field, value);
    return true;
  } catch {
    return false;
  }
}

function decimalMagnitude(text: string) {
  const [mantissa, exponent = "0"] = text.replace(/^[+-]/, "").split("e");
  const [whole, fraction = ""] = mantissa.split(".");
  const digits = (whole + fraction).replace(/^0+/, "");
  const significant = digits.replace(/0+$/, "");
  const scale = Number(exponent) - fraction.length + digits.length - significant.length;
  return significant ? significant + "e" + scale : "0";
}

function convert(field: PersonalAppField, value: PersonalAppValue): PersonalAppValue {
  if (isValid(field, value)) return value;
  if (value === null) return null;
  switch (field.type) {
    case "text":
      return String(value);
    case "number": {
      if (typeof value !== "string" || !/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(value.trim()))
        return null;
      const number = Number(value);
      // Avoid silently rounding large integers or dropping significant decimal digits.
      return Number.isFinite(number) &&
        decimalMagnitude(value.trim()) === decimalMagnitude(String(number))
        ? number
        : null;
    }
    case "boolean":
      if (typeof value !== "string") return null;
      if (/^(true|yes)$/i.test(value.trim())) return true;
      if (/^(false|no)$/i.test(value.trim())) return false;
      return null;
    default:
      return null;
  }
}

export function projectMigrationRow(
  prior: PersonalAppCollection | undefined,
  next: PersonalAppCollection | undefined,
  stored: PersonalAppValues,
  recovery?: MigrationRowRecovery,
) {
  const values: PersonalAppValues = {};
  const effects = new Map<string, PersonalAppMigrationEffect>();
  const previous = new Map(prior?.fields.map((field) => [field.id, field]));
  const nextIds = new Set(next?.fields.map((field) => field.id));
  for (const id of previous.keys()) {
    if (!nextIds.has(id) && Object.hasOwn(stored, id) && stored[id] != null)
      effects.set(id, "hidden");
  }
  for (const field of next?.fields ?? []) {
    if (field.type === "formula") continue;
    const id = field.id;
    const saved = Object.hasOwn(stored, id) ? (stored[id] ?? null) : null;
    const old = previous.get(id);
    const original = recovery?.[id];
    if (original) {
      if (saved !== original.saved || !isValid(field, original.original)) {
        effects.set(id, "conflict");
        values[id] = saved;
      } else {
        effects.set(id, "recovered");
        values[id] = original.original;
      }
      continue;
    }
    const candidate = old && old.type !== field.type ? convert(field, saved) : saved;
    if (isValid(field, candidate) && (Object.hasOwn(stored, id) || field.default == null)) {
      values[id] = candidate;
      if (candidate !== saved) effects.set(id, candidate === null ? "cleared" : "converted");
      else if (!old && candidate !== null) effects.set(id, "revealed");
      continue;
    }
    // A changed default only fills existing blanks when the new schema requires a value.
    const fallback = field.required || !Object.hasOwn(stored, id) ? (field.default ?? null) : null;
    values[id] = fallback;
    if (!isValid(field, fallback)) effects.set(id, "blocked");
    else if (fallback !== null) effects.set(id, saved === null ? "defaulted" : "replaced");
    else if (saved !== null) effects.set(id, "cleared");
  }
  for (const [id, value] of Object.entries(
    calculatePersonalAppFormulas(next?.fields ?? [], values),
  )) {
    values[id] = value;
    if (value !== (Object.hasOwn(stored, id) ? (stored[id] ?? null) : null))
      effects.set(id, "recalculated");
    else if (!previous.has(id) && value !== null) effects.set(id, "revealed");
  }
  return { values, effects };
}
