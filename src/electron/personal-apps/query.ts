import type Database from "better-sqlite3";
import {
  calendarField,
  orderPersonalAppChart,
  personalAppChartGroup,
  personalAppCollection,
  personalAppTitleField,
  personalAppFold,
  personalAppLocalDate,
  personalAppPageOffset,
  personalAppSearchValue,
  type PersonalAppDefinition,
  type PersonalAppFieldType,
  type PersonalAppRecordQuery,
  type PersonalAppValue,
} from "../../shared/personal-apps";

export interface StoredAppRow {
  id: string;
  revision: number;
  values_json: string;
  source_name?: string;
  has_source?: number;
  collection_id?: string;
}

export const collectionKey = "COALESCE(c.collection_id, 'records')";
export const rowCollectionJoin =
  "LEFT JOIN personal_app_row_collections c ON c.app_id=r.app_id AND c.row_id=r.id";

export const rowsWithSource = `SELECT r.id, r.revision, r.values_json, s.name AS source_name,
  s.digest IS NOT NULL AS has_source, c.collection_id
  FROM personal_app_rows r LEFT JOIN personal_app_source_receipts s
  ON s.app_id = r.app_id AND s.row_id = r.id ${rowCollectionJoin}`;

const configured = new WeakSet<Database.Database>();
function registerTextFunctions(db: Database.Database): void {
  if (configured.has(db)) return;
  db.function("personal_app_fold", { deterministic: true }, (text: string | null) =>
    text === null ? null : personalAppFold(text),
  );
  db.function(
    "personal_app_search",
    { deterministic: true },
    (value: string | number | null, type: PersonalAppFieldType, currency: string | null) =>
      personalAppSearchValue(value, type, currency ?? undefined),
  );
  configured.add(db);
}

/** Run inside a services read unit so totals and rows see one committed snapshot. */
export function queryStoredAppRows(
  db: Database.Database,
  appId: string,
  definition: PersonalAppDefinition,
  query: PersonalAppRecordQuery,
) {
  const collection = personalAppCollection(definition, query.collectionId);
  const view = collection.views.find((candidate) => candidate.id === query.viewId);
  if (!view) throw new Error("App view not found.");
  registerTextFunctions(db);
  const args: Record<string, string | number | null> = {
    appId,
    collectionId: collection.id,
    today: personalAppLocalDate(),
  };
  let index = 0;
  function bind(value: PersonalAppValue): string {
    const name = "p" + index++;
    args[name] = typeof value === "boolean" ? Number(value) : value;
    return "@" + name;
  }
  // JSON paths are bound values. Every field reference comes from the validated installed definition.
  const valueOf = (id: string) => `json_extract(r.values_json, ${bind("$." + id)})`;
  const inCollection = `r.app_id = @appId AND ${collectionKey} = @collectionId`;
  const clauses = [inCollection];
  const dateField = calendarField(view, query.calendar);
  if (dateField) {
    const date = valueOf(dateField);
    clauses.push(
      query.calendar === "undated"
        ? `(${date} IS NULL OR ${date}='')`
        : `${date} BETWEEN ${bind(query.calendar + "-01")} AND ${bind(query.calendar + "-31")}`,
    );
  }
  for (const filter of view.filters ?? []) {
    const value = valueOf(filter.fieldId);
    switch (filter.op) {
      case "isEmpty":
        clauses.push(`(${value} IS NULL OR ${value} = '')`);
        break;
      case "equals":
        clauses.push(`${value} IS ${bind(filter.value ?? null)}`);
        break;
      case "beforeToday":
        clauses.push(`(${value} != '' AND ${value} < @today)`);
        break;
      case "onOrAfterToday":
        clauses.push(`${value} >= @today`);
        break;
    }
  }
  const search = personalAppFold(query.search?.trim() ?? "");
  if (search) {
    args.search = search;
    const tests = collection.fields
      .filter((field) => view.fields.includes(field.id))
      .map((field) => {
        const value = valueOf(field.id);
        const title = field.targetCollectionId
          ? personalAppTitleField(personalAppCollection(definition, field.targetCollectionId))
          : undefined;
        const display = title
          ? `COALESCE((SELECT NULLIF(json_extract(t.values_json,${bind("$." + title)}),'')
          FROM personal_app_rows t WHERE t.app_id=@appId AND t.id=${value}), ${value})`
          : value;
        return `instr(personal_app_search(${display}, ${bind(field.type)}, ${bind(field.currency ?? null)}), @search) > 0`;
      });
    clauses.push("(" + tests.join(" OR ") + ")");
  }
  const where = " WHERE " + clauses.join(" AND ");
  const layout = view.layout;
  const chart =
    layout?.type === "chart"
      ? (() => {
          const field = collection.fields.find((item) => item.id === layout.fieldId)!;
          const group = valueOf(layout.fieldId);
          const aggregate =
            layout.aggregate === "sum"
              ? `sum(CAST(${valueOf(layout.valueFieldId)} AS REAL))`
              : "count(*)";
          const points = db
            .prepare(`SELECT ${group} AS label, count(*) AS count, ${aggregate} AS value
      FROM personal_app_rows r ${rowCollectionJoin} ${where} GROUP BY ${group}`)
            .all(args) as { label: string | number | null; count: number; value: number | null }[];
          return orderPersonalAppChart(
            field,
            points.map((point) => ({
              group: personalAppChartGroup(
                field.type === "boolean" && point.label !== null
                  ? Boolean(point.label)
                  : point.label,
              ),
              count: point.count,
              value: Number.isFinite(point.value) ? point.value : null,
            })),
          );
        })()
      : undefined;
  const sum =
    view.summary?.op === "sum" && view.summary.fieldId
      ? `total(${valueOf(view.summary.fieldId)})`
      : "NULL";
  const totals = db
    .prepare(`SELECT count(*) AS total, ${sum} AS sum,
    (SELECT count(*) FROM personal_app_rows r ${rowCollectionJoin} WHERE ${inCollection}) AS totalUnfiltered
    FROM personal_app_rows r ${rowCollectionJoin} ${where}`)
    .get(args) as { total: number; sum: number | null; totalUnfiltered: number };
  const limit = query.limit ?? 40;
  const offset = personalAppPageOffset(totals.total, query.offset ?? 0, limit);
  let order = "r.rowid ASC";
  if (view.sort) {
    const field = collection.fields.find((f) => f.id === view.sort!.fieldId)!;
    const value = valueOf(field.id);
    const sortValue = ["text", "enum"].includes(field.type) ? `personal_app_fold(${value})` : value;
    order = `${sortValue} ${view.sort.direction === "desc" ? "DESC" : "ASC"} NULLS LAST, r.rowid ASC`;
  }
  const rows = db
    .prepare(`${rowsWithSource} ${where} ORDER BY ${order} LIMIT @limit OFFSET @offset`)
    .all({ ...args, limit, offset }) as StoredAppRow[];
  return { rows, ...totals, offset, ...(chart && { chart }) };
}
