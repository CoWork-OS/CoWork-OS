import { useEffect, useState } from "react";
import {
  type InstalledPersonalApp,
  type PersonalAppDefinition,
  type PersonalAppField,
  type PersonalAppRow,
  type PersonalAppsAPI,
  validatePersonalAppValues,
  queryPersonalAppRows,
  personalAppCollection,
  personalAppCollections,
  personalAppTitleField,
  personalAppFold,
  PRIMARY_PERSONAL_APP_COLLECTION,
} from "../../../shared/personal-apps";
import { PersonalAppRecords } from "./PersonalAppRecords";
import { getLanguage } from "../../i18n";
import { translate, type Translator } from "../../i18n/catalog";
import { useTranslation } from "../../i18n/useTranslation";

function exampleValue(field: PersonalAppField) {
  if (field.default !== undefined) return field.default;
  switch (field.type) {
    case "formula":
    case "relation":
      return null;
    case "date": {
      const now = new Date();
      return [
        now.getFullYear(),
        String(now.getMonth() + 1).padStart(2, "0"),
        String(now.getDate()).padStart(2, "0"),
      ].join("-");
    }
    case "boolean":
      return true;
    case "enum":
      return field.options?.[0] ?? null;
    case "number":
    case "currency":
      return 10;
    case "text":
      return `Example ${field.label.toLocaleLowerCase()}`;
  }
}

function exampleRows(definition: PersonalAppDefinition): PersonalAppRow[] {
  const collections = personalAppCollections(definition);
  const ids = new Map(collections.map((collection) => [collection.id, crypto.randomUUID()]));
  return collections.map((collection) => ({
    id: ids.get(collection.id)!,
    ...(collection.id !== PRIMARY_PERSONAL_APP_COLLECTION && { collectionId: collection.id }),
    revision: 1,
    values: Object.fromEntries(
      collection.fields.map((field) => [
        field.id,
        field.targetCollectionId ? ids.get(field.targetCollectionId)! : exampleValue(field),
      ]),
    ),
  }));
}

/** All writes in the preview are confined to this component's disposable copy. */
function makePreviewApi(
  definition: PersonalAppDefinition,
  initial: PersonalAppRow[],
): Pick<
  PersonalAppsAPI,
  "queryRows" | "saveRow" | "deleteRow" | "extract" | "getRow" | "relationOptions" | "linkedRecords"
> {
  const rows = new Map(
    initial.map((row) => {
      const collection = personalAppCollection(definition, row.collectionId);
      return [row.id, { ...row, values: validatePersonalAppValues(collection, row.values) }];
    }),
  );
  function inCollection(row: PersonalAppRow, collectionId: string) {
    return (row.collectionId ?? PRIMARY_PERSONAL_APP_COLLECTION) === collectionId;
  }
  function display(row: PersonalAppRow): PersonalAppRow {
    const collection = personalAppCollection(definition, row.collectionId);
    const labels = { ...row.relationLabels };
    for (const field of collection.fields) {
      const id = row.values[field.id];
      if (!field.targetCollectionId || typeof id !== "string") continue;
      const title = personalAppTitleField(
        personalAppCollection(definition, field.targetCollectionId),
      );
      const target = rows.get(id);
      if (target && title) labels[field.id] = String(target.values[title] || id);
    }
    return { ...row, relationLabels: labels };
  }
  return {
    async queryRows(query) {
      return queryPersonalAppRows(definition, Array.from(rows.values(), display), query);
    },
    async getRow({ rowId }) {
      const row = rows.get(rowId);
      if (!row) throw new Error(translate(getLanguage(), "personalApps.interactive.outsideSample"));
      return display(row);
    },
    async linkedRecords({ rowId }) {
      return Array.from(rows.values())
        .flatMap((row) => {
          const collection = personalAppCollection(definition, row.collectionId);
          const title = personalAppTitleField(collection);
          return collection.fields
            .filter((field) => field.targetCollectionId && row.values[field.id] === rowId)
            .map((field) => ({
              id: row.id,
              label: String(
                (title && row.values[title]) ||
                  translate(getLanguage(), "personalApps.fields.untitledRecord"),
              ),
              collectionName: collection.name,
              fieldName: field.label,
              fieldId: field.id,
            }));
        })
        .slice(0, 100);
    },
    async relationOptions({ collectionId, search }) {
      const title = personalAppTitleField(personalAppCollection(definition, collectionId));
      return Array.from(rows.values())
        .filter((row) => inCollection(row, collectionId))
        .map((row) => ({ id: row.id, label: title ? String(row.values[title] || row.id) : row.id }))
        .filter((option) => personalAppFold(option.label).includes(personalAppFold(search ?? "")))
        .slice(0, 40);
    },
    async saveRow({ rowId, values, collectionId }) {
      const id = rowId ?? crypto.randomUUID();
      const prior = rows.get(id);
      const collection = personalAppCollection(definition, prior?.collectionId ?? collectionId);
      const saved = {
        id,
        revision: (prior?.revision ?? 0) + 1,
        ...(collection.id !== PRIMARY_PERSONAL_APP_COLLECTION && { collectionId: collection.id }),
        values: validatePersonalAppValues(collection, values),
      };
      for (const field of collection.fields) {
        const value = saved.values[field.id];
        if (!field.targetCollectionId || typeof value !== "string") continue;
        const target = rows.get(value);
        if (
          (!target || !inCollection(target, field.targetCollectionId)) &&
          prior?.values[field.id] !== value
        )
          throw new Error(translate(getLanguage(), "personalApps.interactive.chooseTargetRecord"));
      }
      rows.set(id, saved);
      return display(saved);
    },
    async deleteRow({ rowId }) {
      for (const row of rows.values()) {
        if (
          row.id !== rowId &&
          personalAppCollection(definition, row.collectionId).fields.some(
            (field) => field.type === "relation" && row.values[field.id] === rowId,
          )
        )
          throw new Error(translate(getLanguage(), "personalApps.interactive.linkedRecordsRemain"));
      }
      rows.delete(rowId);
    },
    async extract() {
      throw new Error(translate(getLanguage(), "personalApps.interactive.installBeforeExtract"));
    },
  };
}

function revisionChanges(prior: PersonalAppDefinition, next: PersonalAppDefinition, t: Translator) {
  const changes: string[] = [];
  if (prior.name !== next.name)
    changes.push(t("personalApps.interactive.renameApp", { name: next.name }));
  if (prior.description !== next.description)
    changes.push(t("personalApps.interactive.updateDescription"));
  function compare<T extends { id: string }>(
    before: T[],
    after: T[],
    kind: string,
    name: (item: T) => string,
  ) {
    const old = new Map(before.map((item) => [item.id, item]));
    for (const item of after) {
      const prev = old.get(item.id);
      if (!prev) changes.push(t("personalApps.interactive.addItem", { kind, name: name(item) }));
      else if (JSON.stringify(prev) !== JSON.stringify(item))
        changes.push(t("personalApps.interactive.changeItem", { kind, name: name(item) }));
      old.delete(item.id);
    }
    for (const item of old.values())
      changes.push(t("personalApps.interactive.removeItem", { kind, name: name(item) }));
  }
  compare(
    prior.collections ?? [],
    next.collections ?? [],
    t("personalApps.interactive.kindCollection"),
    (collection) => collection.name,
  );
  compare(
    prior.fields,
    next.fields,
    t("personalApps.interactive.kindField"),
    (field) => field.label,
  );
  compare(prior.views, next.views, t("personalApps.interactive.kindView"), (view) => view.name);
  compare(
    prior.actions,
    next.actions,
    t("personalApps.interactive.kindAction"),
    (action) => action.label,
  );
  return changes;
}

export function PersonalAppPreview({
  definition,
  app,
  api,
}: {
  definition: PersonalAppDefinition;
  app?: InstalledPersonalApp;
  api: Pick<PersonalAppsAPI, "listRows">;
}) {
  const [previewApi, setPreviewApi] = useState<ReturnType<typeof makePreviewApi> | null>(null);
  const [error, setError] = useState("");
  const { t, language } = useTranslation();
  useEffect(() => {
    let current = true;
    setError("");
    setPreviewApi(null);
    const load = app
      ? Promise.all(
          personalAppCollections(app.definition).map(({ id }) =>
            api.listRows({
              workspaceId: app.workspaceId,
              appId: app.id,
              limit: 25,
              ...(id !== PRIMARY_PERSONAL_APP_COLLECTION && { collectionId: id }),
            }),
          ),
        ).then((rows) => rows.flat())
      : Promise.resolve(exampleRows(definition));
    void load
      .then((rows) => {
        if (current) setPreviewApi(makePreviewApi(definition, rows));
      })
      .catch((cause) => {
        if (current) setError(String(cause));
      });
    return () => {
      current = false;
    };
  }, [api, app, definition]);

  const previewApp: InstalledPersonalApp = {
    id: "preview",
    workspaceId: "preview",
    revision: 1,
    pinned: false,
    definition,
  };
  const changes = app && revisionChanges(app.definition, definition, t);
  return (
    <section
      className="pa-box pa-stack"
      aria-label={t("personalApps.interactive.aria")}
      lang={language}
    >
      {changes && (
        <div>
          <h3>{t("personalApps.interactive.proposedChanges")}</h3>
          {changes.length ? (
            <ul>
              {changes.map((text, i) => (
                <li key={i}>{text}</li>
              ))}
            </ul>
          ) : (
            <p>{t("personalApps.interactive.noDefinitionChanges")}</p>
          )}
        </div>
      )}
      <div>
        <h3>{t("personalApps.interactive.tryApp")}</h3>
        <p>
          {app ? t("personalApps.interactive.copyBody") : t("personalApps.interactive.exampleBody")}{" "}
          {t("personalApps.interactive.editsDiscarded")}
        </p>
      </div>
      {error && <p role="alert">{error}</p>}
      {previewApi && <PersonalAppRecords app={previewApp} api={previewApi} preview />}
    </section>
  );
}
