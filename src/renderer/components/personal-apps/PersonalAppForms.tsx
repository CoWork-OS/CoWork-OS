import { useContext, useRef, useState, type ReactNode } from "react";
import { ArrowRight, Check, LoaderCircle, Sparkles } from "lucide-react";
import { useTranslation } from "../../i18n/useTranslation";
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
  const { t, language } = useTranslation();
  const collections = personalAppCollections(definition);
  const gmailActions = collections.flatMap((collection) =>
    collection.actions
      .filter((action) => action.type === "gmail_draft")
      .map((action) => ({ action, collection })),
  );
  return (
    <section
      className="pa-preview"
      aria-label={t("personalApps.preview.definitionAria")}
      lang={language}
    >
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
        <dt>{t("personalApps.preview.fields")}</dt>
        <dd>
          {definition.fields.map((field) => (
            <span className="pa-tag" key={field.id}>
              {field.label}{" "}
              <small>
                {field.type}
                {field.required && t("personalApps.preview.requiredSuffix")}
              </small>
            </span>
          ))}
        </dd>
        <dt>{t("personalApps.preview.views")}</dt>
        <dd>
          {definition.views.map((view) => (
            <span className="pa-tag" key={view.id}>
              {view.name}
            </span>
          ))}
        </dd>
        {definition.actions.length > 0 && (
          <>
            <dt>{t("personalApps.preview.draftActions")}</dt>
            <dd>
              {definition.actions.map((action) => (
                <span className="pa-tag" key={action.id}>
                  {action.label}{" "}
                  <small>
                    {action.type === "gmail_draft"
                      ? t("personalApps.preview.actionGmailDraft")
                      : action.type === "reminder"
                        ? t("personalApps.preview.actionReminder")
                        : t("personalApps.preview.actionLocalText")}
                  </small>
                </span>
              ))}
            </dd>
          </>
        )}
      </dl>
      {gmailActions.length > 0 && (
        <div className="pa-stack">
          <p>{t("personalApps.preview.gmailIntro")}</p>
          {gmailActions.map(({ action, collection }) => (
            <details className="pa-action-mapping" key={collection.id + ":" + action.id}>
              <summary>
                {t("personalApps.preview.gmailMessageFields", { actionLabel: action.label })}
              </summary>
              <dl className="pa-gmail-envelope">
                <dt>{t("personalApps.preview.recipient")}</dt>
                <dd>
                  {collection.fields.find((field) => field.id === action.toFieldId)?.label ??
                    t("personalApps.preview.enteredAtReview")}
                </dd>
                <dt>{t("personalApps.preview.subjectTemplate")}</dt>
                <dd>{action.subjectTemplate}</dd>
                <dt>{t("personalApps.preview.messageTemplate")}</dt>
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
  const { t, language } = useTranslation();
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
    <div className="pa-page pa-author" lang={language}>
      <header>
        <h2>
          {updatingTemplate
            ? t("personalApps.author.headingUpdateTemplate")
            : app
              ? t("personalApps.author.headingChangeApp")
              : template
                ? t("personalApps.author.headingInstallTemplate")
                : t("personalApps.author.headingCreateApp")}
        </h2>
        <p>
          {app
            ? t("personalApps.author.appRevision", {
                appName: app.definition.name,
                revision: baseRevision.current ?? app.revision,
              })
            : template
              ? t("personalApps.author.installTemplateBody")
              : t("personalApps.author.createAppBody")}
        </p>
        {updatingTemplate && (
          <p>{t("personalApps.author.templateUpdateBody", { templateName: template.name })}</p>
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
            {app
              ? t("personalApps.author.promptLabelChange")
              : t("personalApps.author.promptLabelBuild")}
            <textarea
              value={prompt}
              required
              maxLength={8000}
              autoFocus
              disabled={busy}
              placeholder={
                app
                  ? t("personalApps.author.promptPlaceholderChange")
                  : t("personalApps.author.promptPlaceholderBuild")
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
                ? t("personalApps.author.generating")
                : proposal
                  ? t("personalApps.author.generateAgain")
                  : t("personalApps.author.generatePreview")}
            </button>
          </div>
        </form>
      )}
      {proposal && (
        <>
          <DefinitionPreview definition={proposal} />
          {updatingTemplate && (descriptionChanged || renamedCollections.length > 0) && (
            <section
              className="pa-box pa-stack"
              aria-label={t("personalApps.author.detailsChangesAria")}
              lang={language}
            >
              <h3>{t("personalApps.author.detailsChangesTitle")}</h3>
              {descriptionChanged && (
                <dl>
                  <dt>{t("personalApps.author.currentDescription")}</dt>
                  <dd>{app.definition.description || t("personalApps.author.noDescription")}</dd>
                  <dt>{t("personalApps.author.newDescription")}</dt>
                  <dd>{template.description || t("personalApps.author.noDescription")}</dd>
                </dl>
              )}
              {renamedCollections.map(({ id, before, after }) => (
                <p key={id}>{t("personalApps.author.collectionRenamed", { before, after })}</p>
              ))}
            </section>
          )}
          {app && <PersonalAppRevisionDiff before={app.definition} after={proposal} />}
          {canTryPreview && <PersonalAppPreview definition={proposal} app={app} api={api} />}
          {!updatingTemplate && (
            <label className="pa-label">
              {t("personalApps.author.appNameLabel")}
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
              {t("personalApps.author.gmailApprovalCheckbox")}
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
                  ? t("personalApps.author.checkingRecords")
                  : migration
                    ? t("personalApps.author.refreshMigrationPreview")
                    : t("personalApps.author.reviewRecordChanges")}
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
                  ? t("personalApps.author.saving")
                  : updatingTemplate
                    ? t("personalApps.author.applyTemplateUpdate")
                    : requiresReview
                      ? t("personalApps.author.applyMigration")
                      : app
                        ? t("personalApps.author.applyRevision")
                        : t("personalApps.author.installApp")}
              </button>
            )}
          </div>
        </>
      )}
      <AppError>{error}</AppError>
      <div>
        <button className="pa-quiet" onClick={onCancel} disabled={busy}>
          {t("personalApps.common.cancel")}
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
  const { t } = useTranslation();
  const required = !!field.required;
  if (field.type === "relation")
    return (
      <RelationInput field={field} value={value} currentLabel={relationLabel} onChange={onChange} />
    );
  if (field.type === "boolean" || field.type === "enum") {
    const choices =
      field.type === "boolean"
        ? [
            { value: "true", label: t("personalApps.fields.yes") },
            { value: "false", label: t("personalApps.fields.no") },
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
        <option value="">{t("personalApps.fields.selectPlaceholder")}</option>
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
  const { t, language } = useTranslation();
  const calculated = calculatePersonalAppFormulas(fields, values);
  return (
    <fieldset disabled={disabled} className="pa-form-fields" lang={language}>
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
              {isFieldEdited?.(field.id)
                ? t("personalApps.fields.editedPrefix")
                : t("personalApps.fields.sourcePrefix")}
              “{evidence[field.id]}”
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
  const { t, language } = useTranslation();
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
    <section className="pa-box pa-stack" lang={language}>
      <h3>
        {row ? t("personalApps.recordForm.headingEdit") : t("personalApps.recordForm.headingNew")}
      </h3>
      {!row && !preview && (
        <details className="pa-extract">
          <summary>{t("personalApps.recordForm.extractSummary")}</summary>
          <label className="pa-label">
            {t("personalApps.recordForm.sourceFileLabel")}{" "}
            <small>{t("personalApps.recordForm.sourceFileHint")}</small>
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
            {t("personalApps.recordForm.sourceTextLabel")}
            <textarea
              rows={3}
              disabled={busy}
              value={source}
              placeholder={t("personalApps.recordForm.sourceTextPlaceholder")}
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
            {extracting
              ? t("personalApps.recordForm.extracting")
              : t("personalApps.recordForm.extractWithModel")}
          </button>
          {extracted && (
            <p role="status">
              {Object.keys(evidence).length
                ? t("personalApps.recordForm.reviewExtracted")
                : t("personalApps.recordForm.noValuesFound")}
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
            {busy && !extracting
              ? t("personalApps.recordForm.saving")
              : t("personalApps.recordForm.saveRecord")}
            <ArrowRight size={14} />
          </button>
          <button type="button" disabled={busy} onClick={onCancel}>
            {t("personalApps.common.cancel")}
          </button>
        </div>
      </form>
    </section>
  );
}
