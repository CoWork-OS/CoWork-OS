import {
  personalAppCollections,
  type PersonalAppAction,
  type PersonalAppCollection,
  type PersonalAppDefinition,
  type PersonalAppView,
} from "../../../shared/personal-apps";
import { getLanguage } from "../../i18n";
import { translate } from "../../i18n/catalog";
import { useTranslation } from "../../i18n/useTranslation";

type Detail = { label: string; before?: string; after?: string };
type Change = {
  key: string;
  collection: string;
  name: string;
  status: "Added" | "Changed" | "Removed";
  details: Detail[];
};

function fieldName(collection: PersonalAppCollection, id: string): string {
  const field = collection.fields.find((item) => item.id === id);
  return field ? `${field.label} (${id})` : id;
}

function viewDetails(
  collection: PersonalAppCollection,
  view: PersonalAppView,
): Record<string, string> {
  const language = getLanguage();
  const field = (id: string) => fieldName(collection, id);
  const { layout, filters, sort, summary } = view;
  let presentation = translate(language, "personalApps.diff.layoutTable");
  if (layout?.type === "board")
    presentation = translate(language, "personalApps.diff.layoutBoard", {
      field: field(layout.fieldId),
    });
  if (layout?.type === "calendar")
    presentation = translate(language, "personalApps.diff.layoutCalendar", {
      field: field(layout.fieldId),
    });
  if (layout?.type === "chart") {
    presentation =
      layout.aggregate === "count"
        ? translate(language, "personalApps.diff.layoutChartCount", {
            field: field(layout.fieldId),
          })
        : translate(language, "personalApps.diff.layoutChartSum", {
            field: field(layout.fieldId),
            valueField: field(layout.valueFieldId),
          });
  }
  return {
    [translate(language, "personalApps.diff.rowName")]: view.name,
    [translate(language, "personalApps.diff.rowLayout")]: presentation,
    [translate(language, "personalApps.diff.rowColumns")]: view.fields.map(field).join(", "),
    [translate(language, "personalApps.diff.rowFilters")]:
      (filters ?? [])
        .map(({ fieldId, op, value }) => {
          const label = field(fieldId);
          switch (op) {
            case "equals":
              return translate(language, "personalApps.diff.filterEquals", {
                label,
                value: JSON.stringify(value),
              });
            case "isEmpty":
              return translate(language, "personalApps.diff.filterIsBlank", { label });
            case "beforeToday":
              return translate(language, "personalApps.diff.filterBeforeToday", { label });
            case "onOrAfterToday":
              return translate(language, "personalApps.diff.filterOnOrAfterToday", { label });
          }
        })
        .join("\n") || translate(language, "personalApps.diff.allRecords"),
    [translate(language, "personalApps.diff.rowSort")]: sort
      ? `${field(sort.fieldId)} · ${
          sort.direction === "asc"
            ? translate(language, "personalApps.diff.sortAsc")
            : translate(language, "personalApps.diff.sortDesc")
        }`
      : translate(language, "personalApps.diff.sortDefault"),
    [translate(language, "personalApps.diff.rowSummary")]:
      summary?.op === "sum" && summary.fieldId
        ? translate(language, "personalApps.diff.summarySum", {
            field: field(summary.fieldId),
          })
        : summary?.op === "count"
          ? translate(language, "personalApps.diff.summaryCount")
          : translate(language, "personalApps.diff.summaryNone"),
  };
}

function actionDetails(
  collection: PersonalAppCollection,
  action: PersonalAppAction,
): Record<string, string> {
  const language = getLanguage();
  const field = (id: string) => fieldName(collection, id);
  const used = new Set<string>();
  const templates = [action.template];
  const details: Record<string, string> = {
    [translate(language, "personalApps.diff.rowName")]: action.label,
  };
  if (action.type === "gmail_draft") {
    details[translate(language, "personalApps.diff.rowAction")] = translate(
      language,
      "personalApps.diff.actionGmail",
    );
    details[translate(language, "personalApps.diff.rowRecipient")] = action.toFieldId
      ? field(action.toFieldId)
      : translate(language, "personalApps.diff.enterDuringReview");
    details[translate(language, "personalApps.diff.rowSubject")] = action.subjectTemplate;
    templates.push(action.subjectTemplate);
    if (action.toFieldId) used.add(action.toFieldId);
  } else if (action.type === "reminder") {
    details[translate(language, "personalApps.diff.rowAction")] = translate(
      language,
      "personalApps.diff.actionReminder",
    );
    details[translate(language, "personalApps.diff.rowSuggestedDate")] = action.dateFieldId
      ? field(action.dateFieldId)
      : translate(language, "personalApps.diff.chooseDuringReview");
    if (action.dateFieldId) used.add(action.dateFieldId);
  } else {
    details[translate(language, "personalApps.diff.rowAction")] = translate(
      language,
      "personalApps.diff.actionLocal",
    );
  }
  for (const template of templates) {
    for (const match of template.matchAll(/\{\{([A-Za-z][A-Za-z0-9_]*)\}\}/g)) used.add(match[1]);
  }
  details[translate(language, "personalApps.diff.rowMessage")] = action.template;
  details[translate(language, "personalApps.diff.rowRecordFieldsUsed")] =
    [...used].sort().map(field).join(", ") || translate(language, "personalApps.diff.summaryNone");
  return details;
}

type Comparable = { id: string };
function changesFor<T extends Comparable>(
  before: PersonalAppCollection | undefined,
  after: PersonalAppCollection | undefined,
  oldItems: T[],
  newItems: T[],
  describe: (collection: PersonalAppCollection, item: T) => Record<string, string>,
): Change[] {
  const previous = new Map(oldItems.map((item) => [item.id, item]));
  const next = new Map(newItems.map((item) => [item.id, item]));
  const priorOrder = new Map(oldItems.map(({ id }, index) => [id, String(index + 1)]));
  const nextOrder = new Map(newItems.map(({ id }, index) => [id, String(index + 1)]));
  const collection = (after ?? before)!;
  const nameLabel = translate(getLanguage(), "personalApps.diff.rowName");
  const positionLabel = translate(getLanguage(), "personalApps.diff.rowPosition");
  return [...new Set([...previous.keys(), ...next.keys()])].flatMap((id) => {
    const old = previous.get(id);
    const current = next.get(id);
    const oldDetails: Record<string, string | undefined> =
      old && before ? { ...describe(before, old), [positionLabel]: priorOrder.get(id) } : {};
    const newDetails: Record<string, string | undefined> =
      current && after ? { ...describe(after, current), [positionLabel]: nextOrder.get(id) } : {};
    const details = [...new Set([...Object.keys(oldDetails), ...Object.keys(newDetails)])]
      .filter((key) => oldDetails[key] !== newDetails[key])
      .map((key) => ({ label: key, before: oldDetails[key], after: newDetails[key] }));
    if (!details.length) return [];
    return [
      {
        key: collection.id + "/" + id,
        name: newDetails[nameLabel] ?? oldDetails[nameLabel] ?? id,
        collection: collection.name,
        status: old ? (current ? "Changed" : "Removed") : "Added",
        details,
      },
    ];
  });
}

export function personalAppRevisionChanges(
  before: PersonalAppDefinition,
  after: PersonalAppDefinition,
) {
  const previous = new Map(
    personalAppCollections(before).map((collection) => [collection.id, collection]),
  );
  const next = new Map(
    personalAppCollections(after).map((collection) => [collection.id, collection]),
  );
  const views: Change[] = [];
  const actions: Change[] = [];
  for (const id of new Set([...previous.keys(), ...next.keys()])) {
    const old = previous.get(id);
    const current = next.get(id);
    views.push(...changesFor(old, current, old?.views ?? [], current?.views ?? [], viewDetails));
    actions.push(
      ...changesFor(old, current, old?.actions ?? [], current?.actions ?? [], actionDetails),
    );
  }
  return { views, actions };
}

function ChangedItems({ title, changes }: { title: string; changes: Change[] }) {
  const { t } = useTranslation();
  if (!changes.length) return null;
  const statusLabel = (status: Change["status"]) =>
    status === "Added"
      ? t("personalApps.diff.statusAdded")
      : status === "Changed"
        ? t("personalApps.diff.statusChanged")
        : t("personalApps.diff.statusRemoved");
  return (
    <div className="pa-stack">
      <h4>{title}</h4>
      {changes.map(({ key, collection, name, status, details }) => (
        <details key={key} className="pa-action-mapping" open={changes.length === 1}>
          <summary>
            {statusLabel(status)} · {collection} · {name}
          </summary>
          <div className="pa-table-wrap">
            <table aria-label={t("personalApps.diff.changesAria", { name })}>
              <thead>
                <tr>
                  <th scope="col">{t("personalApps.diff.setting")}</th>
                  <th scope="col">{t("personalApps.diff.before")}</th>
                  <th scope="col">{t("personalApps.diff.after")}</th>
                </tr>
              </thead>
              <tbody>
                {details.map(({ label, before, after }) => (
                  <tr key={label}>
                    <th scope="row">{label}</th>
                    <td>{before ?? "—"}</td>
                    <td>{after ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      ))}
    </div>
  );
}

export function PersonalAppRevisionDiff({
  before,
  after,
}: {
  before: PersonalAppDefinition;
  after: PersonalAppDefinition;
}) {
  const { t, language } = useTranslation();
  const { views, actions } = personalAppRevisionChanges(before, after);
  if (!views.length && !actions.length) return null;
  return (
    <section
      className="pa-box pa-stack pa-revision-diff"
      aria-label={t("personalApps.diff.aria")}
      lang={language}
    >
      <h3>{t("personalApps.diff.title")}</h3>
      <ChangedItems title={t("personalApps.diff.views")} changes={views} />
      <ChangedItems title={t("personalApps.diff.actions")} changes={actions} />
    </section>
  );
}
