import {
  personalAppCollections,
  type PersonalAppAction,
  type PersonalAppCollection,
  type PersonalAppDefinition,
  type PersonalAppView,
} from "../../../shared/personal-apps";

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
  const field = (id: string) => fieldName(collection, id);
  const { layout, filters, sort, summary } = view;
  let presentation = "Table";
  if (layout?.type === "board") presentation = "Board grouped by " + field(layout.fieldId);
  if (layout?.type === "calendar") presentation = "Calendar by " + field(layout.fieldId);
  if (layout?.type === "chart") {
    const metric =
      layout.aggregate === "count" ? "counts records" : "totals " + field(layout.valueFieldId);
    presentation = `Chart grouped by ${field(layout.fieldId)} that ${metric}`;
  }
  return {
    Name: view.name,
    Layout: presentation,
    Columns: view.fields.map(field).join(", "),
    Filters:
      (filters ?? [])
        .map(({ fieldId, op, value }) => {
          const label = field(fieldId);
          switch (op) {
            case "equals":
              return `${label} equals ${JSON.stringify(value)}`;
            case "isEmpty":
              return `${label} is blank`;
            case "beforeToday":
              return `${label} is before today`;
            case "onOrAfterToday":
              return `${label} is today or later`;
          }
        })
        .join("\n") || "All records",
    Sort: sort
      ? `${field(sort.fieldId)} · ${sort.direction === "asc" ? "Ascending" : "Descending"}`
      : "Default",
    Summary:
      summary?.op === "sum" && summary.fieldId
        ? "Total of " + field(summary.fieldId)
        : summary?.op === "count"
          ? "Record count"
          : "None",
  };
}

function actionDetails(
  collection: PersonalAppCollection,
  action: PersonalAppAction,
): Record<string, string> {
  const field = (id: string) => fieldName(collection, id);
  const used = new Set<string>();
  const templates = [action.template];
  const details: Record<string, string> = { Name: action.label };
  if (action.type === "gmail_draft") {
    details.Action = "Create a reviewed Gmail draft";
    details.Recipient = action.toFieldId ? field(action.toFieldId) : "Enter during review";
    details.Subject = action.subjectTemplate;
    templates.push(action.subjectTemplate);
    if (action.toFieldId) used.add(action.toFieldId);
  } else if (action.type === "reminder") {
    details.Action = "Schedule a record reminder";
    details["Suggested date"] = action.dateFieldId
      ? field(action.dateFieldId)
      : "Choose during review";
    if (action.dateFieldId) used.add(action.dateFieldId);
  } else {
    details.Action = "Prepare a local draft";
  }
  for (const template of templates) {
    for (const match of template.matchAll(/\{\{([A-Za-z][A-Za-z0-9_]*)\}\}/g)) used.add(match[1]);
  }
  details.Message = action.template;
  details["Record fields used"] = [...used].sort().map(field).join(", ") || "None";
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
  return [...new Set([...previous.keys(), ...next.keys()])].flatMap((id) => {
    const old = previous.get(id);
    const current = next.get(id);
    const oldDetails: Record<string, string | undefined> =
      old && before ? { ...describe(before, old), Position: priorOrder.get(id) } : {};
    const newDetails: Record<string, string | undefined> =
      current && after ? { ...describe(after, current), Position: nextOrder.get(id) } : {};
    const details = [...new Set([...Object.keys(oldDetails), ...Object.keys(newDetails)])]
      .filter((key) => oldDetails[key] !== newDetails[key])
      .map((key) => ({ label: key, before: oldDetails[key], after: newDetails[key] }));
    if (!details.length) return [];
    return [
      {
        key: collection.id + "/" + id,
        name: newDetails.Name ?? oldDetails.Name ?? id,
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
  if (!changes.length) return null;
  return (
    <div className="pa-stack">
      <h4>{title}</h4>
      {changes.map(({ key, collection, name, status, details }) => (
        <details key={key} className="pa-action-mapping" open={changes.length === 1}>
          <summary>
            {status} · {collection} · {name}
          </summary>
          <div className="pa-table-wrap">
            <table aria-label={name + " changes"}>
              <thead>
                <tr>
                  <th scope="col">Setting</th>
                  <th scope="col">Before</th>
                  <th scope="col">After</th>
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
  const { views, actions } = personalAppRevisionChanges(before, after);
  if (!views.length && !actions.length) return null;
  return (
    <section className="pa-box pa-stack pa-revision-diff" aria-label="View and action changes">
      <h3>View and action changes</h3>
      <ChangedItems title="Views" changes={views} />
      <ChangedItems title="Actions" changes={actions} />
    </section>
  );
}
