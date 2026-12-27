import { useContext, useState } from "react";
import { PersonalAppCollectionContext } from "./PersonalAppRelations";
import {
  type InstalledPersonalApp,
  type PersonalAppField,
  type PersonalAppRow,
  type PersonalAppSourceChange,
  type PersonalAppsAPI,
  type PersonalAppValue,
  type PersonalAppValues,
} from "../../../shared/personal-apps";
import { PERSONAL_APP_SOURCE_CHARACTER_LIMIT } from "../../../shared/personal-app-source";
import { AppError, FieldInput, useAppOperation } from "./PersonalAppForms";
import { readPersonalAppSource } from "./personal-app-source";
import { useTranslation } from "../../i18n/useTranslation";

export type SourceRefreshAPI = Pick<
  PersonalAppsAPI,
  "inspectSourceRefresh" | "applySourceRefresh" | "extract"
>;

export function PersonalAppSourceRefresh({
  app,
  row,
  api,
  onClose,
  onSaved,
  formatValue,
}: {
  app: InstalledPersonalApp;
  row: PersonalAppRow;
  api: SourceRefreshAPI;
  onClose: () => void;
  onSaved: (row: PersonalAppRow) => void;
  formatValue: (value: PersonalAppValue | undefined, field: PersonalAppField) => string;
}) {
  const { busy, error, run, clearError } = useAppOperation();
  const { t, language } = useTranslation();
  const { collectionId } = useContext(PersonalAppCollectionContext);
  const [text, setText] = useState("");
  const [name, setName] = useState<string>();
  const [status, setStatus] = useState<PersonalAppSourceChange>();
  const [proposal, setProposal] = useState<{
    values: PersonalAppValues;
    evidence: Record<string, string>;
  }>();
  const [selected, setSelected] = useState<string[]>([]);

  const request = {
    workspaceId: app.workspaceId,
    appId: app.id,
    rowId: row.id,
    expectedAppRevision: app.revision,
    expectedRevision: row.revision,
    sourceText: text,
  };

  function updateSource(next: string, fileName?: string) {
    clearError();
    setText(next);
    setName(fileName);
    setStatus(undefined);
    setProposal(undefined);
    setSelected([]);
  }

  return (
    <section
      className="pa-box pa-stack"
      aria-label={t("personalApps.sourceRefresh.aria")}
      lang={language}
    >
      <div className="pa-heading">
        <h3>{t("personalApps.sourceRefresh.title")}</h3>
        <button disabled={busy} onClick={onClose}>
          {t("personalApps.sourceRefresh.cancel")}
        </button>
      </div>
      {row.sourceName && (
        <p>{t("personalApps.sourceRefresh.currentSource", { name: row.sourceName })}</p>
      )}
      <p>{t("personalApps.sourceRefresh.intro")}</p>
      <label className="pa-label">
        {t("personalApps.sourceRefresh.updatedFileLabel")}
        <input
          type="file"
          accept=".pdf,.txt,.md,.markdown,.csv"
          disabled={busy}
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file)
              void run(async () => {
                updateSource("");
                updateSource(await readPersonalAppSource(file), file.name);
              });
          }}
        />
      </label>
      {name && <p>{name}</p>}
      <label className="pa-label">
        {t("personalApps.sourceRefresh.updatedTextLabel")}
        <textarea
          disabled={busy}
          rows={4}
          maxLength={PERSONAL_APP_SOURCE_CHARACTER_LIMIT}
          value={text}
          onChange={(event) => updateSource(event.target.value)}
        />
      </label>
      <div className="pa-actions">
        <button
          disabled={busy || !text.trim()}
          onClick={() =>
            void run(async () => {
              setStatus(await api.inspectSourceRefresh(request));
            })
          }
        >
          {t("personalApps.sourceRefresh.checkSource")}
        </button>
      </div>
      {status === "unchanged" && <p role="status">{t("personalApps.sourceRefresh.unchanged")}</p>}
      {status === "already_imported" && (
        <p role="status">{t("personalApps.sourceRefresh.alreadyImported")}</p>
      )}
      {status === "changed" && !proposal && (
        <>
          <p>{t("personalApps.sourceRefresh.extractNote")}</p>
          <div className="pa-actions">
            <button
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  const latest = await api.inspectSourceRefresh(request);
                  if (latest !== "changed") {
                    setStatus(latest);
                    return;
                  }
                  const next = await api.extract({
                    workspaceId: app.workspaceId,
                    appId: app.id,
                    expectedRevision: app.revision,
                    collectionId,
                    text,
                  });
                  setProposal(next);
                })
              }
            >
              {t("personalApps.sourceRefresh.extractWithModel")}
            </button>
            <button
              disabled={busy}
              onClick={() => {
                clearError();
                setProposal({ values: {}, evidence: {} });
              }}
            >
              {t("personalApps.sourceRefresh.enterManually")}
            </button>
          </div>
        </>
      )}
      {status === "changed" && proposal && (
        <form
          className="pa-stack"
          onSubmit={(event) => {
            event.preventDefault();
            if (!selected.length) return;
            const changes = Object.fromEntries(
              selected.map((id) => [
                id,
                Object.hasOwn(proposal.values, id) ? proposal.values[id] : (row.values[id] ?? null),
              ]),
            );
            void run(async () =>
              onSaved(await api.applySourceRefresh({ ...request, sourceName: name, changes })),
            );
          }}
        >
          <h4>{t("personalApps.sourceRefresh.reviewChanges")}</h4>
          <p>{t("personalApps.sourceRefresh.selectFieldsNote")}</p>
          <div className="pa-form-fields">
            {app.definition.fields
              .filter((field) => field.type !== "formula")
              .map((field) => {
                const current = row.values[field.id] ?? null;
                const proposed = Object.hasOwn(proposal.values, field.id);
                const value = proposed ? proposal.values[field.id] : current;
                const checked = selected.includes(field.id);
                return (
                  <fieldset className="pa-box pa-stack" key={field.id} disabled={busy}>
                    <label>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(event) => {
                          setSelected(
                            event.target.checked
                              ? [...selected, field.id]
                              : selected.filter((id) => id !== field.id),
                          );
                        }}
                      />{" "}
                      {t("personalApps.sourceRefresh.updateField", { field: field.label })}
                    </label>
                    <small>
                      {t("personalApps.sourceRefresh.currentValue", {
                        value: row.relationLabels?.[field.id] ?? formatValue(current, field),
                      })}
                    </small>
                    {checked ? (
                      <FieldInput
                        field={field}
                        value={value}
                        relationLabel={row.relationLabels?.[field.id]}
                        onChange={(next) => {
                          setProposal({
                            ...proposal,
                            values: { ...proposal.values, [field.id]: next },
                            evidence: Object.fromEntries(
                              Object.entries(proposal.evidence).filter(([id]) => id !== field.id),
                            ),
                          });
                        }}
                      />
                    ) : (
                      proposed &&
                      value !== current && (
                        <small>
                          {t("personalApps.sourceRefresh.suggestedValue", {
                            value: formatValue(value, field),
                          })}
                        </small>
                      )
                    )}
                    {proposal.evidence[field.id] && (
                      <small className="pa-evidence">
                        {t("personalApps.sourceRefresh.sourceExcerpt", {
                          excerpt: proposal.evidence[field.id],
                        })}
                      </small>
                    )}
                  </fieldset>
                );
              })}
          </div>
          <div>
            <button className="pa-primary" type="submit" disabled={busy || !selected.length}>
              {t("personalApps.sourceRefresh.applySelected")}
            </button>
          </div>
        </form>
      )}
      <AppError>{error}</AppError>
    </section>
  );
}
