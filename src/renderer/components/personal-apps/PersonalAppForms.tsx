import { useContext, useRef, useState, type ReactNode } from "react";
import { ArrowRight, Check, LoaderCircle, Sparkles } from "lucide-react";
import { readPersonalAppSource } from "./personal-app-source";
import { PersonalAppPreview } from "./PersonalAppPreview";
import { PersonalAppMigration } from "./PersonalAppMigration";
import { PersonalAppRevisionDiff } from "./PersonalAppRevisionDiff";
import { PersonalAppCollectionContext, RelationInput } from "./PersonalAppRelations";
import {
  assertCompatiblePersonalAppRevision,
  calculatePersonalAppFormulas,
  personalAppCollections,
  personalAppFieldChanges,
} from "../../../shared/personal-apps";
import type {
  InstalledPersonalApp,
  PersonalAppDefinition,
  PersonalAppField,
  PersonalAppMigrationPreview,
  PersonalAppRow,
  PersonalAppsAPI,
  PersonalAppValue,
  PersonalAppValues,
} from "../../../shared/personal-apps";

export function useAppOperation() {
  const locked = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function run(operation: () => Promise<void>) {
    if (locked.current) return;
    locked.current = true;
    setError("");
    setBusy(true);
    try {
      await operation();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }
  return { busy, error, run, clearError: () => setError("") };
}

export function AppError({ children }: { children: ReactNode }) {
  return children ? (
    <p className="pa-error" role="alert">
      {children}
    </p>
  ) : null;
}

export function DefinitionPreview({ definition }: { definition: PersonalAppDefinition }) {
  const collections = personalAppCollections(definition);
  const gmailActions = collections.flatMap((collection) =>
    collection.actions
      .filter((action) => action.type === "gmail_draft")
      .map((action) => ({ action, collection })),
  );
  return (
    <section className="pa-preview" aria-label="App definition preview">
      <h3>{definition.name}</h3>
      {definition.description && <p>{definition.description}</p>}
      {definition.collections?.length ? (
        <div className="pa-stack">
          {collections.map((collection) => (
            <details className="pa-action-mapping" key={collection.id}>
              <summary>
                {collection.name} · {collection.views.map((view) => view.name).join(", ")}
              </summary>
              <ul>
                {collection.fields.map((field) => (
                  <li key={field.id}>
                    {field.label}
                    {field.targetCollectionId &&
                      " → " +
                        collections.find((target) => target.id === field.targetCollectionId)?.name}
                  </li>
                ))}
              </ul>
            </details>
          ))}
        </div>
      ) : null}
      <dl className="pa-definition">
        <dt>Fields</dt>
        <dd>
          {definition.fields.map((field) => (
            <span className="pa-tag" key={field.id}>
              {field.label}{" "}
              <small>
                {field.type}
                {field.required && " · required"}
              </small>
            </span>
          ))}
        </dd>
        <dt>Views</dt>
        <dd>
          {definition.views.map((view) => (
            <span className="pa-tag" key={view.id}>
              {view.name}
            </span>
          ))}
        </dd>
        {definition.actions.length > 0 && (
          <>
            <dt>Draft actions</dt>
            <dd>
              {definition.actions.map((action) => (
                <span className="pa-tag" key={action.id}>
                  {action.label}{" "}
                  <small>
                    {action.type === "gmail_draft"
                      ? "Gmail draft · review required"
                      : action.type === "reminder"
                        ? "one-time CoWork OS reminder"
                        : "local text"}
                  </small>
                </span>
              ))}
            </dd>
          </>
        )}
      </dl>
      {gmailActions.length > 0 && (
        <div className="pa-stack">
          <p>
            Gmail actions let you choose an account and review the recipient, subject, and message.
            Creating a draft saves the reviewed content in that mailbox.
          </p>
          {gmailActions.map(({ action, collection }) => (
            <details className="pa-action-mapping" key={collection.id + ":" + action.id}>
              <summary>{action.label} · Message fields</summary>
              <dl className="pa-gmail-envelope">
                <dt>Recipient</dt>
                <dd>
                  {collection.fields.find((field) => field.id === action.toFieldId)?.label ??
                    "Entered at review"}
                </dd>
                <dt>Subject template</dt>
                <dd>{action.subjectTemplate}</dd>
                <dt>Message template</dt>
                <dd>{action.template}</dd>
              </dl>
            </details>
          ))}
        </div>
      )}
    </section>
  );
}

export function AppAuthor({
  workspaceId,
  api,
  app,
  template,
  initialPrompt,
  onInstalled,
  onCancel,
}: {
  workspaceId: string;
  api: PersonalAppsAPI;
  app?: InstalledPersonalApp;
  template?: PersonalAppDefinition;
  initialPrompt?: string;
  onInstalled: (app: InstalledPersonalApp) => void;
  onCancel: () => void;
}) {
  const [prompt, setPrompt] = useState(initialPrompt ?? "");
  const [proposal, setProposal] = useState(template);
  const updatingTemplate = !!(app && template);
  const descriptionChanged =
    updatingTemplate && app.definition.description !== template.description;
  const renamedCollections = updatingTemplate
    ? personalAppCollections(app.definition).flatMap(({ id, name }) => {
        const next = personalAppCollections(template).find((collection) => collection.id === id);
        return next && next.name !== name ? [{ id, before: name, after: next.name }] : [];
      })
    : [];
  const [installName, setInstallName] = useState(
    updatingTemplate ? app.definition.name : (template?.name ?? ""),
  );
  const { busy, error, run } = useAppOperation();
  const baseRevision = useRef(app?.revision);
  const [phase, setPhase] = useState<"generate" | "review" | "save">("generate");
  const [migration, setMigration] = useState<PersonalAppMigrationPreview>();
  const [approveGmailChanges, setApproveGmailChanges] = useState(false);
  const requiresReview = !!(
    app &&
    proposal &&
    (updatingTemplate || personalAppFieldChanges(app.definition, proposal).length)
  );
  const migrationBlocked = !!(
    migration &&
    (migration.blockers.length || migration.recordsBlocked || migration.recordsConflicted)
  );
  let canTryPreview = true;
  if (app && proposal && requiresReview) {
    try {
      assertCompatiblePersonalAppRevision(app.definition, proposal);
    } catch {
      canTryPreview = false;
    }
  }

  const definition = proposal && { ...proposal, name: installName.trim() };
  const migrationTarget =
    app && definition && baseRevision.current !== undefined
      ? {
          workspaceId,
          appId: app.id,
          expectedRevision: baseRevision.current,
          definition,
          ...(updatingTemplate ? { templateUpdate: true as const } : {}),
        }
      : undefined;
  const review = () =>
    run(async () => {
      if (!migrationTarget) return;
      setPhase("review");
      setMigration(undefined);
      setApproveGmailChanges(false);
      setMigration(await api.previewMigration(migrationTarget));
    });

  const generate = () =>
    run(async () => {
      setPhase("generate");
      setMigration(undefined);
      const result = await api.generate({
        workspaceId,
        prompt: prompt.trim(),
        appId: app?.id,
        expectedRevision: baseRevision.current,
      });
      setProposal(result);
      setInstallName(result.name);
    });

  const save = () =>
    run(async () => {
      if (!definition) return;
      setPhase("save");
      if (requiresReview) {
        if (
          !migrationTarget ||
          !migration ||
          migrationBlocked ||
          (migration.requiresGmailReview && !approveGmailChanges)
        )
          return;
        try {
          onInstalled(
            await api.applyMigration({
              ...migrationTarget,
              fingerprint: migration.fingerprint,
              ...(migration.requiresGmailReview ? { approveGmailChanges } : {}),
            }),
          );
        } catch (cause) {
          setMigration(undefined);
          throw cause;
        }
        return;
      }
      const saved = template
        ? await api.importDefinition({ workspaceId, definition })
        : await api.save({
            workspaceId,
            appId: app?.id,
            definition,
            expectedRevision: baseRevision.current,
          });
      onInstalled(saved);
    });

  return (
    <div className="pa-page pa-author">
      <header>
        <h2>
          {updatingTemplate
            ? "Update from template"
            : app
              ? "Change your app"
              : template
                ? "Install template"
                : "Create an app"}
        </h2>
        <p>
          {app
            ? app.definition.name + " · Version " + baseRevision.current
            : template
              ? "Installs a new app with empty records in this workspace."
              : "Describe what you want to keep track of and what the app should do."}
        </p>
        {updatingTemplate && (
          <p>
            Apply the definition from {template.name} to this app. Your saved records stay in this
            workspace.
          </p>
        )}
      </header>
      {!template && (
        <form
          className="pa-box pa-stack"
          onSubmit={(event) => {
            event.preventDefault();
            void generate();
          }}
        >
          <label className="pa-label">
            {app ? "What would you like to change?" : "What would you like to build?"}
            <textarea
              value={prompt}
              required
              maxLength={8000}
              autoFocus
              disabled={busy}
              placeholder={
                app
                  ? "Add a priority field and a view for urgent items…"
                  : "Build a tracker for books I lend. Show loans that are overdue and draft a reminder."
              }
              onChange={(event) => {
                setPrompt(event.target.value);
                setProposal(undefined);
                setMigration(undefined);
              }}
              rows={4}
            />
          </label>
          <div className="pa-actions">
            <button className="pa-primary" disabled={busy || !prompt.trim()}>
              {busy && phase === "generate" ? (
                <LoaderCircle className="pa-spin" size={16} />
              ) : (
                <Sparkles size={16} />
              )}
              {busy && phase === "generate"
                ? "Generating…"
                : proposal
                  ? "Generate again"
                  : "Generate preview"}
            </button>
          </div>
        </form>
      )}
      {proposal && (
        <>
          <DefinitionPreview definition={proposal} />
          {updatingTemplate && (descriptionChanged || renamedCollections.length > 0) && (
            <section className="pa-box pa-stack" aria-label="Template app details changes">
              <h3>App details changes</h3>
              {descriptionChanged && (
                <dl>
                  <dt>Current description</dt>
                  <dd>{app.definition.description || "No description"}</dd>
                  <dt>New description</dt>
                  <dd>{template.description || "No description"}</dd>
                </dl>
              )}
              {renamedCollections.map(({ id, before, after }) => (
                <p key={id}>
                  Collection renamed from {before} to {after}.
                </p>
              ))}
            </section>
          )}
          {app && <PersonalAppRevisionDiff before={app.definition} after={proposal} />}
          {canTryPreview && <PersonalAppPreview definition={proposal} app={app} api={api} />}
          {!updatingTemplate && (
            <label className="pa-label">
              App name
              <input
                value={installName}
                required
                maxLength={120}
                disabled={busy}
                onChange={(event) => {
                  setInstallName(event.target.value);
                  setMigration(undefined);
                }}
              />
            </label>
          )}
          {migration && <PersonalAppMigration preview={migration} />}
          {migration?.requiresGmailReview && !migrationBlocked && (
            <label>
              <input
                type="checkbox"
                checked={approveGmailChanges}
                disabled={busy}
                onChange={(event) => setApproveGmailChanges(event.target.checked)}
              />{" "}
              I reviewed and approve the Gmail draft changes. Each draft still needs its own review.
            </label>
          )}
          <div className="pa-actions">
            {requiresReview && (
              <button
                className={migration ? undefined : "pa-primary"}
                disabled={busy || !installName.trim()}
                onClick={() => void review()}
              >
                {busy && phase === "review"
                  ? "Checking records…"
                  : migration
                    ? "Refresh migration preview"
                    : "Review record changes"}
              </button>
            )}
            {(!requiresReview || migration) && (
              <button
                className="pa-primary"
                disabled={
                  busy ||
                  !installName.trim() ||
                  migrationBlocked ||
                  (migration?.requiresGmailReview && !approveGmailChanges)
                }
                onClick={() => void save()}
              >
                <Check size={16} />
                {busy && phase === "save"
                  ? "Saving…"
                  : updatingTemplate
                    ? "Apply template update"
                    : requiresReview
                      ? "Apply migration"
                      : app
                        ? "Apply revision"
                        : "Install app"}
              </button>
            )}
          </div>
        </>
      )}
      <AppError>{error}</AppError>
      <div>
        <button className="pa-quiet" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
      </div>
    </div>
  );
}

export function FieldInput({
  field,
  value,
  onChange,
  relationLabel,
}: {
  field: PersonalAppField;
  value: PersonalAppValue | undefined;
  onChange: (value: PersonalAppValue) => void;
  relationLabel?: string;
}) {
  const required = !!field.required;
  if (field.type === "relation")
    return (
      <RelationInput field={field} value={value} currentLabel={relationLabel} onChange={onChange} />
    );
  if (field.type === "boolean" || field.type === "enum") {
    const choices =
      field.type === "boolean"
        ? [
            { value: "true", label: "Yes" },
            { value: "false", label: "No" },
          ]
        : (field.options ?? []).map((option) => ({ value: option, label: option }));
    return (
      <select
        aria-label={field.label}
        value={value == null ? "" : String(value)}
        required={required}
        onChange={(event) =>
          onChange(
            event.target.value === ""
              ? null
              : field.type === "boolean"
                ? event.target.value === "true"
                : event.target.value,
          )
        }
      >
        <option value="">Select…</option>
        {choices.map((choice) => (
          <option key={choice.value} value={choice.value}>
            {choice.label}
          </option>
        ))}
      </select>
    );
  }
  const numeric = field.type === "number" || field.type === "currency";
  return (
    <input
      aria-label={field.label}
      type={numeric ? "number" : field.type === "date" ? "date" : "text"}
      step={numeric ? "any" : undefined}
      required={required}
      value={value == null ? "" : String(value)}
      onChange={(event) =>
        onChange(
          event.target.value === ""
            ? null
            : numeric
              ? Number(event.target.value)
              : event.target.value,
        )
      }
    />
  );
}

export function AppRecordFields({
  fields,
  values,
  evidence,
  isFieldEdited,
  relationLabels,
  disabled,
  onChange,
}: {
  fields: PersonalAppField[];
  values: PersonalAppValues;
  evidence: Record<string, string>;
  isFieldEdited?: (id: string) => boolean;
  relationLabels?: Record<string, string>;
  disabled: boolean;
  onChange: (fieldId: string, value: PersonalAppValue) => void;
}) {
  const calculated = calculatePersonalAppFormulas(fields, values);
  return (
    <fieldset disabled={disabled} className="pa-form-fields">
      {fields.map((field) => (
        <label key={field.id} className="pa-label">
          <span>
            {field.label}
            {field.required && <span aria-hidden="true"> *</span>}
            {field.type === "currency" && field.currency && <small> · {field.currency}</small>}
          </span>
          {field.type === "formula" ? (
            <output aria-label={field.label}>
              {calculated[field.id]?.toLocaleString(undefined, { maximumSignificantDigits: 12 }) ??
                "—"}
            </output>
          ) : (
            <FieldInput
              field={field}
              value={values[field.id]}
              relationLabel={relationLabels?.[field.id]}
              onChange={(value) => onChange(field.id, value)}
            />
          )}
          {evidence[field.id] && (
            <small className="pa-evidence">
              {isFieldEdited?.(field.id) ? "Edited value. Original excerpt: " : "Source: "}“
              {evidence[field.id]}”
            </small>
          )}
        </label>
      ))}
    </fieldset>
  );
}

export function AppRecordForm({
  app,
  row,
  initialValues,
  api,
  preview = false,
  onSaved,
  onCancel,
}: {
  app: InstalledPersonalApp;
  row?: PersonalAppRow;
  initialValues?: PersonalAppValues;
  api: Pick<PersonalAppsAPI, "extract" | "saveRow">;
  preview?: boolean;
  onSaved: (row: PersonalAppRow) => void;
  onCancel: () => void;
}) {
  const { definition, workspaceId, id: appId } = app;
  const { collectionId } = useContext(PersonalAppCollectionContext);
  const [enteredValues, setEnteredValues] = useState<PersonalAppValues>(() =>
    row
      ? { ...row.values }
      : {
          ...Object.fromEntries(
            definition.fields.filter((f) => f.default !== undefined).map((f) => [f.id, f.default!]),
          ),
          ...initialValues,
        },
  );
  const [inferredValues, setInferredValues] = useState<PersonalAppValues>({});
  const values = { ...enteredValues, ...inferredValues };
  const [source, setSource] = useState("");
  const [sourceName, setSourceName] = useState("");
  const [reviewedSource, setReviewedSource] = useState<{
    sourceText: string;
    sourceName?: string;
  }>();
  const [evidence, setEvidence] = useState<Record<string, string>>({});
  const [extracted, setExtracted] = useState(false);
  const [extracting, setExtracting] = useState(false);
  const { busy, error, run } = useAppOperation();
  const extract = () =>
    run(async () => {
      setExtracting(true);
      try {
        const result = await api.extract({
          workspaceId,
          appId,
          expectedRevision: app.revision,
          collectionId,
          text: source,
        });
        setInferredValues(result.values);
        setReviewedSource({ sourceText: source, sourceName: sourceName || undefined });
        setEvidence(result.evidence);
        setExtracted(true);
      } finally {
        setExtracting(false);
      }
    });

  return (
    <section className="pa-box pa-stack">
      <h3>{row ? "Edit record" : "New record"}</h3>
      {!row && !preview && (
        <details className="pa-extract">
          <summary>Fill from a file or pasted text</summary>
          <label className="pa-label">
            Source file <small>Text-based PDF, plain text, Markdown, or CSV</small>
            <input
              type="file"
              accept=".pdf,.txt,.md,.markdown,.csv,application/pdf,text/plain,text/markdown,text/csv"
              disabled={busy}
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file)
                  void run(async () => {
                    const text = await readPersonalAppSource(file);
                    setSource(text);
                    setSourceName(file.name);
                    setReviewedSource(undefined);
                    setInferredValues({});
                    setEvidence({});
                    setExtracted(false);
                  });
              }}
            />
          </label>
          {sourceName && <small>{sourceName}</small>}
          <label className="pa-label">
            Source text
            <textarea
              rows={3}
              disabled={busy}
              value={source}
              placeholder="Paste a receipt, email, or note…"
              onChange={(event) => {
                setSource(event.target.value);
                setSourceName("");
                setReviewedSource(undefined);
                setInferredValues({});
                setEvidence({});
                setExtracted(false);
              }}
            />
          </label>
          <button disabled={busy || !source.trim()} onClick={() => void extract()}>
            <Sparkles size={14} />
            {extracting ? "Extracting…" : "Extract with configured model"}
          </button>
          {extracted && (
            <p role="status">
              {Object.keys(evidence).length
                ? "Review the extracted values and source excerpts before saving."
                : "No supported values found. You can enter the record below."}
            </p>
          )}
        </details>
      )}
      <form
        className="pa-stack"
        onSubmit={(event) => {
          event.preventDefault();
          void run(async () => {
            onSaved(
              await api.saveRow({
                workspaceId,
                appId,
                rowId: row?.id,
                collectionId,
                expectedAppRevision: app.revision,
                expectedRevision: row?.revision,
                ...reviewedSource,
                values,
              }),
            );
          });
        }}
      >
        <AppRecordFields
          fields={definition.fields}
          values={values}
          relationLabels={row?.relationLabels}
          evidence={evidence}
          isFieldEdited={(id) => !Object.hasOwn(inferredValues, id)}
          disabled={busy}
          onChange={(fieldId, value) => {
            setEnteredValues((old) => ({ ...old, [fieldId]: value }));
            setInferredValues((old) => {
              const next = { ...old };
              delete next[fieldId];
              return next;
            });
          }}
        />
        <AppError>{error}</AppError>
        <div className="pa-actions">
          <button className="pa-primary" disabled={busy}>
            {busy && !extracting ? "Saving…" : "Save record"}
            <ArrowRight size={14} />
          </button>
          <button type="button" disabled={busy} onClick={onCancel}>
            Cancel
          </button>
        </div>
      </form>
    </section>
  );
}
