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
    <section className="pa-box pa-stack" aria-label="Refresh record from source">
      <div className="pa-heading">
        <h3>Refresh from source</h3>
        <button disabled={busy} onClick={onClose}>
          Cancel refresh
        </button>
      </div>
      {row.sourceName && <p>Current source · {row.sourceName}</p>}
      <p>
        Choose an updated file or paste text. Select the fields you want to replace on this record.
      </p>
      <label className="pa-label">
        Updated source file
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
        Updated source text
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
          Check source
        </button>
      </div>
      {status === "unchanged" && (
        <p role="status">This matches the current source. There are no changes to apply.</p>
      )}
      {status === "already_imported" && (
        <p role="status">This source belongs to another record in this app.</p>
      )}
      {status === "changed" && !proposal && (
        <>
          <p>
            Extraction sends the displayed text and this app’s field definitions to your configured
            model.
          </p>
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
              Extract with configured model
            </button>
            <button
              disabled={busy}
              onClick={() => {
                clearError();
                setProposal({ values: {}, evidence: {} });
              }}
            >
              Enter changes manually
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
          <h4>Review field changes</h4>
          <p>Select fields to update. The other fields keep their current values.</p>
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
                      Update {field.label}
                    </label>
                    <small>
                      Current · {row.relationLabels?.[field.id] ?? formatValue(current, field)}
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
                      value !== current && <small>Suggested · {formatValue(value, field)}</small>
                    )}
                    {proposal.evidence[field.id] && (
                      <small className="pa-evidence">
                        Source excerpt · “{proposal.evidence[field.id]}”
                      </small>
                    )}
                  </fieldset>
                );
              })}
          </div>
          <div>
            <button className="pa-primary" type="submit" disabled={busy || !selected.length}>
              Apply selected changes
            </button>
          </div>
        </form>
      )}
      <AppError>{error}</AppError>
    </section>
  );
}
