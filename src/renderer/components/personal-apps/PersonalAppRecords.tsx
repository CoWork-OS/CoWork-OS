import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, Copy, FolderOpen, Mail, Pencil, Plus, Search, Trash2 } from "lucide-react";
import {
  renderPersonalAppDraft,
  personalAppCollection,
  personalAppCollections,
  personalAppLocalDate,
  PRIMARY_PERSONAL_APP_COLLECTION,
  type PersonalAppQueryResult,
  type InstalledPersonalApp,
  type PersonalAppGmailDraftAction,
  type PersonalAppField,
  type PersonalAppImportFolder,
  type PersonalAppLinkedRecord,
  type PersonalAppRow,
  type PersonalAppsAPI,
  type PersonalAppValue,
  type PersonalAppValues,
} from "../../../shared/personal-apps";
import { PersonalAppGmailDraft, type PersonalAppGmailAPI } from "./PersonalAppGmailDraft";
import { PersonalAppReminders, type ReminderAPI } from "./PersonalAppReminders";
import { PersonalAppSourceRefresh, type SourceRefreshAPI } from "./PersonalAppSourceRefresh";
import { PersonalAppFolderImport } from "./PersonalAppFolderImport";
import type { FolderImportAPI } from "./folder-import";
import { ConfirmDialog } from "../ConfirmDialog";
import { AppError, AppRecordForm, useAppOperation } from "./PersonalAppForms";
import { PersonalAppCollectionContext } from "./PersonalAppRelations";
import { PersonalAppBoard, PersonalAppCalendar, PersonalAppChart } from "./PersonalAppLayouts";
import { PersonalAppAttachments, type AttachmentAPI } from "./PersonalAppAttachments";
import { getLanguage } from "../../i18n";
import { translate } from "../../i18n/catalog";
import { useTranslation } from "../../i18n/useTranslation";

function formatValue(value: PersonalAppValue | undefined, field?: PersonalAppField): string {
  if (value == null || value === "") return "—";
  if (typeof value === "boolean")
    return value
      ? translate(getLanguage(), "personalApps.fields.yes")
      : translate(getLanguage(), "personalApps.fields.no");
  if (typeof value === "number") {
    if (field?.type === "currency" && field.currency) {
      return value.toLocaleString(undefined, { style: "currency", currency: field.currency });
    }
    if (field?.type === "formula")
      return value.toLocaleString(undefined, { maximumSignificantDigits: 12 });
    return value.toLocaleString();
  }
  return value;
}

function RecordActions({
  row,
  app,
  gmailApi,
}: {
  row: PersonalAppRow;
  app: InstalledPersonalApp;
  gmailApi?: PersonalAppGmailAPI;
}) {
  const actions = app.definition.actions.filter((action) => action.type !== "reminder");
  const [gmailAction, setGmailAction] = useState<PersonalAppGmailDraftAction | null>(null);
  const [text, setText] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const { busy, error, run } = useAppOperation();
  const { t, language } = useTranslation();
  if (!actions.length) return null;
  if (gmailAction)
    return (
      <PersonalAppGmailDraft
        row={row}
        app={app}
        api={gmailApi}
        action={gmailAction}
        onClose={() => setGmailAction(null)}
      />
    );
  return (
    <section className="pa-stack" lang={language}>
      <div className="pa-actions">
        {actions.map((action) => (
          <button
            key={action.id}
            onClick={() => {
              if (action.type === "gmail_draft") {
                setGmailAction(action);
                setText(null);
                return;
              }
              setText(renderPersonalAppDraft(action, row.values));
              setCopied(false);
            }}
          >
            {action.type === "gmail_draft" ? <Mail size={14} /> : <Pencil size={14} />}
            {action.label}
          </button>
        ))}
      </div>
      {text !== null && (
        <div className="pa-box pa-stack">
          <label className="pa-label">
            {t("personalApps.records.localDraft")}
            <textarea
              rows={5}
              value={text}
              onChange={(event) => {
                setText(event.target.value);
                setCopied(false);
              }}
            />
          </label>
          <div className="pa-actions">
            <button
              disabled={busy || !text}
              onClick={() =>
                void run(async () => {
                  await navigator.clipboard.writeText(text);
                  setCopied(true);
                })
              }
            >
              {copied ? <Check size={14} /> : <Copy size={14} />}
              {copied ? t("personalApps.records.copied") : t("personalApps.records.copyDraft")}
            </button>
            <button onClick={() => setText(null)}>{t("personalApps.records.closeDraft")}</button>
          </div>
          <AppError>{error}</AppError>
        </div>
      )}
    </section>
  );
}

type RecordsAPI = Pick<PersonalAppsAPI, "queryRows" | "saveRow" | "deleteRow" | "extract"> &
  Partial<Pick<PersonalAppsAPI, "getRow" | "relationOptions" | "linkedRecords">>;

function LinkedRecords({
  api,
  workspaceId,
  appId,
  rowId,
  onOpen,
}: {
  api: NonNullable<RecordsAPI["linkedRecords"]>;
  workspaceId: string;
  appId: string;
  rowId: string;
  onOpen: (rowId: string) => void;
}) {
  const [results, setResults] = useState<PersonalAppLinkedRecord[]>([]);
  const [error, setError] = useState("");
  const { t, language } = useTranslation();
  useEffect(() => {
    let active = true;
    void api({ workspaceId, appId, rowId }).then(
      (rows) => {
        if (active) setResults(rows);
      },
      (cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : String(cause));
      },
    );
    return () => {
      active = false;
    };
  }, [api, workspaceId, appId, rowId]);
  if (!results.length && !error) return null;
  return (
    <section className="pa-box pa-stack" aria-label={t("personalApps.linked.aria")} lang={language}>
      <h3>{t("personalApps.linked.title")}</h3>
      <AppError>{error}</AppError>
      <ul className="pa-stack">
        {results.map((item) => (
          <li key={item.id + ":" + item.fieldId}>
            <button onClick={() => onOpen(item.id)}>{item.label}</button>{" "}
            <small>
              {item.collectionName} · {item.fieldName}
            </small>
          </li>
        ))}
      </ul>
      {results.length === 100 && <p>{t("personalApps.linked.limit")}</p>}
    </section>
  );
}

interface PersonalAppRecordsProps {
  app: InstalledPersonalApp;
  api: RecordsAPI;
  preview?: boolean;
  folderApi?: FolderImportAPI;
  gmailApi?: PersonalAppGmailAPI;
  reminderApi?: ReminderAPI;
  sourceRefreshApi?: SourceRefreshAPI;
  attachmentApi?: AttachmentAPI;
  initialRowId?: string | null;
}

export function PersonalAppRecords(props: PersonalAppRecordsProps) {
  const { app, api, initialRowId } = props;
  const [collectionId, setCollectionId] = useState(PRIMARY_PERSONAL_APP_COLLECTION);
  const [linked, setLinked] = useState<PersonalAppRow>();
  const getRow = api.getRow ?? props.reminderApi?.getRow;
  const [loadingRecord, setLoadingRecord] = useState(!!initialRowId && !!getRow);
  const [recordError, setRecordError] = useState("");
  const { error, run } = useAppOperation();
  const { t, language } = useTranslation();
  const { id: appId, workspaceId, definition } = app;
  const choices = personalAppCollections(definition);
  const active = personalAppCollection(definition, collectionId);
  const findOptions = useCallback(
    (target: string, search: string) =>
      api.relationOptions?.({ workspaceId, appId, collectionId: target, search }) ??
      Promise.resolve([]),
    [api, workspaceId, appId],
  );
  function open(row: PersonalAppRow) {
    setCollectionId(row.collectionId ?? PRIMARY_PERSONAL_APP_COLLECTION);
    setLinked(row);
  }
  useEffect(() => {
    if (!initialRowId || !getRow) return;
    let active = true;
    setLoadingRecord(true);
    void getRow({ workspaceId, appId, rowId: initialRowId })
      .then((row) => {
        if (active) open(row);
      })
      .catch((cause: unknown) => {
        if (active) setRecordError(cause instanceof Error ? cause.message : String(cause));
      })
      .finally(() => {
        if (active) setLoadingRecord(false);
      });
    return () => {
      active = false;
    };
  }, [getRow, workspaceId, appId, initialRowId]);
  if (loadingRecord) return <p role="status">{t("personalApps.records.loadingRecord")}</p>;
  const scopeId = collectionId === PRIMARY_PERSONAL_APP_COLLECTION ? undefined : collectionId;
  const viewApp = scopeId
    ? { ...app, definition: { ...definition, ...active, name: definition.name } }
    : app;
  return (
    <div className="pa-stack" lang={language}>
      {choices.length > 1 && (
        <nav
          className="pa-actions pa-collections"
          aria-label={t("personalApps.records.collectionsAria")}
        >
          {choices.map((choice) => (
            <button
              key={choice.id}
              aria-current={choice.id === collectionId ? "true" : undefined}
              onClick={() => {
                setCollectionId(choice.id);
                setLinked(undefined);
                setRecordError("");
              }}
            >
              {choice.name}
            </button>
          ))}
        </nav>
      )}
      <AppError>{recordError || error}</AppError>
      <PersonalAppCollectionContext.Provider value={{ collectionId: scopeId, findOptions }}>
        <CollectionRecords
          {...props}
          key={collectionId + ":" + (linked?.id ?? "")}
          app={viewApp}
          collectionId={scopeId}
          linked={linked}
          hasRelations={choices.some((choice) =>
            choice.fields.some((field) => field.type === "relation"),
          )}
          onOpenLink={(rowId) =>
            void run(async () => {
              if (getRow) open(await getRow({ workspaceId, appId, rowId }));
            })
          }
        />
      </PersonalAppCollectionContext.Provider>
    </div>
  );
}

function CollectionRecords({
  app,
  api,
  preview = false,
  gmailApi,
  folderApi,
  reminderApi,
  sourceRefreshApi,
  attachmentApi,
  collectionId,
  linked,
  onOpenLink,
  hasRelations,
}: PersonalAppRecordsProps & {
  collectionId?: string;
  linked?: PersonalAppRow;
  onOpenLink: (id: string) => void;
  hasRelations?: boolean;
}) {
  const { workspaceId, id: appId, definition } = app;
  const [result, setResult] = useState<PersonalAppQueryResult | null>(null);
  const [notice, setNotice] = useState("");
  const [loadError, setLoadError] = useState("");
  const [reload, setReload] = useState(0);
  const [viewId, setViewId] = useState(definition.views[0]?.id);
  const [search, setSearch] = useState("");
  const [edit, setEdit] = useState<"new" | PersonalAppRow | null>(null);
  const [detail, setDetail] = useState<PersonalAppRow | null>(linked ?? null);
  const [initialValues, setInitialValues] = useState<PersonalAppValues>();
  const [month, setMonth] = useState(() => personalAppLocalDate().slice(0, 7));
  const [undated, setUndated] = useState(false);
  const [refreshingSource, setRefreshingSource] = useState(false);
  const [deleting, setDeleting] = useState<PersonalAppRow | null>(null);
  const [page, setPage] = useState(0);
  const { busy, error, run } = useAppOperation();
  const { t, language } = useTranslation();

  const [folder, setFolder] = useState<PersonalAppImportFolder | null>(null);
  const ownedSession = useRef<string | null>(null);
  const lifetime = useRef(0);

  useEffect(() => {
    const generation = ++lifetime.current;
    return () => {
      if (generation !== lifetime.current) return;
      lifetime.current++;
      const sessionId = ownedSession.current;
      ownedSession.current = null;
      if (sessionId && folderApi)
        void folderApi.closeImportFolder({ workspaceId, appId, sessionId }).catch(() => {});
    };
  }, [folderApi, workspaceId, appId, app.revision]);

  const chooseFolder = () =>
    run(async () => {
      if (!folderApi || preview) return;
      const generation = lifetime.current;
      const selected = await folderApi.chooseImportFolder({
        workspaceId,
        appId,
        expectedRevision: app.revision,
      });
      if (!selected) return;
      if (generation !== lifetime.current) {
        await folderApi.closeImportFolder({ workspaceId, appId, sessionId: selected.sessionId });
        return;
      }
      ownedSession.current = selected.sessionId;
      setFolder(selected);
    });

  const pageSize = 40;
  const view = definition.views.find((candidate) => candidate.id === viewId) ?? definition.views[0];
  const calendar = view.layout?.type === "calendar" ? (undated ? "undated" : month) : undefined;
  const layoutField = definition.fields.find((field) => field.id === view.layout?.fieldId);
  const chartLayout = view.layout?.type === "chart" ? view.layout : undefined;
  const chartMetric =
    chartLayout?.aggregate === "sum"
      ? definition.fields.find((field) => field.id === chartLayout.valueFieldId)
      : undefined;

  useEffect(() => {
    let current = true;
    setResult(null);
    setLoadError("");
    const timeout = window.setTimeout(
      () => {
        void api
          .queryRows({
            workspaceId,
            appId,
            viewId: view.id,
            ...(collectionId && { collectionId }),
            ...(calendar && { calendar }),
            search: search.trim(),
            offset: page * pageSize,
            limit: pageSize,
          })
          .then((response) => {
            if (current) setResult(response);
          })
          .catch((cause) => {
            if (current) setLoadError(cause instanceof Error ? cause.message : String(cause));
          });
      },
      search.trim() ? 160 : 0,
    );
    return () => {
      current = false;
      window.clearTimeout(timeout);
    };
  }, [api, workspaceId, appId, page, reload, search, view.id, collectionId, calendar]);

  const fields = useMemo(
    () => view.fields.flatMap((id) => definition.fields.find((field) => field.id === id) ?? []),
    [definition.fields, view],
  );
  const total = result?.total ?? 0;
  const lastPage = Math.max(0, Math.ceil(total / pageSize) - 1);
  const visiblePage = Math.floor((result?.offset ?? 0) / pageSize);
  const summaryField = definition.fields.find((field) => field.id === view.summary?.fieldId);
  const sum = result?.sum ?? null;

  if (folder && folderApi && !preview)
    return (
      <PersonalAppFolderImport
        app={app}
        folder={folder}
        api={folderApi}
        onClose={() => {
          ownedSession.current = null;
          setFolder(null);
          setReload((n) => n + 1);
          void run(() =>
            folderApi.closeImportFolder({ workspaceId, appId, sessionId: folder.sessionId }),
          );
        }}
      />
    );

  if (edit)
    return (
      <AppRecordForm
        key={edit === "new" ? "create" : edit.id}
        app={app}
        api={api}
        preview={preview}
        row={edit === "new" ? undefined : edit}
        initialValues={edit === "new" ? initialValues : undefined}
        onCancel={() => setEdit(null)}
        onSaved={(saved) => {
          setReload((count) => count + 1);
          setEdit(null);
          setDetail(saved);
          setNotice(
            translate(
              getLanguage(),
              saved.alreadyImported
                ? "personalApps.records.alreadyImportedNotice"
                : "personalApps.records.savedNotice",
            ),
          );
        }}
      />
    );

  if (detail && refreshingSource && sourceRefreshApi && !preview)
    return (
      <PersonalAppSourceRefresh
        app={app}
        row={detail}
        api={sourceRefreshApi}
        formatValue={formatValue}
        onClose={() => setRefreshingSource(false)}
        onSaved={(saved) => {
          setDetail(saved);
          setRefreshingSource(false);
          setReload((count) => count + 1);
          setNotice(translate(getLanguage(), "personalApps.records.refreshedNotice"));
        }}
      />
    );

  if (detail)
    return (
      <section className="pa-stack" lang={language}>
        <div className="pa-heading">
          <button
            className="pa-quiet"
            onClick={() => {
              setDetail(null);
              setReload((count) => count + 1);
            }}
          >
            {t("personalApps.records.detailBack")}
          </button>
          {notice && <p role="status">{notice}</p>}
        </div>
        <div className="pa-box pa-stack">
          <div className="pa-heading">
            <h3>{t("personalApps.records.detailTitle")}</h3>
            <div className="pa-actions">
              {!preview && sourceRefreshApi && (detail.hasSource || detail.sourceName) && (
                <button disabled={busy} onClick={() => setRefreshingSource(true)}>
                  {t("personalApps.records.refreshFromSource")}
                </button>
              )}
              <button disabled={busy} onClick={() => setEdit(detail)}>
                <Pencil size={14} />
                {t("personalApps.records.edit")}
              </button>
              <button disabled={busy} onClick={() => setDeleting(detail)}>
                <Trash2 size={14} />
                {t("personalApps.records.delete")}
              </button>
            </div>
          </div>
          {detail.sourceName && (
            <p>{t("personalApps.records.sourceFile", { name: detail.sourceName })}</p>
          )}
          <dl className="pa-record-detail">
            {definition.fields.map((field) => (
              <div key={field.id}>
                <dt>{field.label}</dt>
                <dd>
                  {field.type === "relation" &&
                  typeof detail.values[field.id] === "string" &&
                  api.getRow ? (
                    <button
                      className="pa-quiet"
                      onClick={() => onOpenLink(String(detail.values[field.id]))}
                    >
                      {detail.relationLabels?.[field.id] ??
                        t("personalApps.records.openLinkedRecord")}
                    </button>
                  ) : (
                    (detail.relationLabels?.[field.id] ??
                    formatValue(detail.values[field.id], field))
                  )}
                </dd>
              </div>
            ))}
          </dl>
        </div>
        <RecordActions
          key={detail.id + "-" + detail.revision}
          row={detail}
          app={app}
          gmailApi={preview ? undefined : gmailApi}
        />
        {hasRelations && api.linkedRecords && (
          <LinkedRecords
            key={"links:" + detail.id}
            api={api.linkedRecords}
            workspaceId={workspaceId}
            appId={appId}
            rowId={detail.id}
            onOpen={onOpenLink}
          />
        )}
        <PersonalAppReminders
          key={"reminders:" + detail.id}
          app={app}
          row={detail}
          api={preview ? undefined : reminderApi}
        />
        {!preview && attachmentApi && (
          <PersonalAppAttachments
            key={"attachments:" + detail.id}
            api={attachmentApi}
            workspaceId={workspaceId}
            appId={appId}
            rowId={detail.id}
          />
        )}
        <AppError>{error}</AppError>
        {deleting && (
          <ConfirmDialog
            title={t("personalApps.records.deleteDialogTitle")}
            message={t("personalApps.records.deleteDialogMessage")}
            confirmLabel={t("personalApps.records.deleteDialogConfirm")}
            cancelLabel={t("personalApps.common.cancel")}
            danger
            onCancel={() => setDeleting(null)}
            onConfirm={() => {
              const target = deleting;
              setDeleting(null);
              void run(async () => {
                await api.deleteRow({
                  workspaceId,
                  appId,
                  rowId: target.id,
                  expectedRevision: target.revision,
                });
                setReload((count) => count + 1);
                setDetail(null);
              });
            }}
          />
        )}
      </section>
    );

  return (
    <section className="pa-stack" lang={language}>
      <div className="pa-heading">
        <label className="pa-view">
          <span className="pa-sr">{t("personalApps.records.viewLabel")}</span>
          <select
            value={view.id}
            onChange={(event) => {
              setViewId(event.target.value);
              setPage(0);
            }}
          >
            {definition.views.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
        <div className="pa-actions">
          {" "}
          <label className="pa-search">
            <Search size={15} />
            <input
              aria-label={t("personalApps.records.searchAria")}
              type="search"
              value={search}
              placeholder={t("personalApps.records.searchPlaceholder")}
              onChange={(event) => {
                setSearch(event.target.value);
                setPage(0);
              }}
            />
          </label>{" "}
          {!preview && folderApi && (
            <button disabled={busy} onClick={() => void chooseFolder()}>
              <FolderOpen size={15} />
              {t("personalApps.records.importFolder")}
            </button>
          )}
          <button
            className="pa-primary"
            disabled={busy}
            onClick={() => {
              setInitialValues(undefined);
              setEdit("new");
            }}
          >
            <Plus size={16} />
            {t("personalApps.records.addRecord")}
          </button>
        </div>
      </div>
      <div className="pa-heading">
        <div className="pa-stats">
          <strong>{result ? total.toLocaleString() : "…"}</strong>{" "}
          {total === 1 ? t("personalApps.records.unitOne") : t("personalApps.records.unitMany")}
          {sum !== null && (
            <span className="pa-total">
              {t("personalApps.records.summaryTotal", { label: summaryField?.label ?? "" })}{" "}
              <b>{formatValue(sum, summaryField)}</b>
            </span>
          )}
        </div>
      </div>
      <AppError>{error}</AppError>
      {loadError ? (
        <>
          <AppError>{loadError}</AppError>
          <button onClick={() => setReload((count) => count + 1)}>
            {t("personalApps.common.retry")}
          </button>
        </>
      ) : calendar && layoutField ? (
        <PersonalAppCalendar
          rows={result?.rows ?? []}
          fieldId={layoutField.id}
          fields={definition.fields}
          month={month}
          undated={undated}
          loading={!result}
          onMonth={(next) => {
            setMonth(next);
            setPage(0);
          }}
          onUndated={(next) => {
            setUndated(next);
            setPage(0);
          }}
          onOpen={(row) => {
            setNotice("");
            setDetail(row);
          }}
          onAdd={(day) => {
            setInitialValues({ [layoutField.id]: day });
            setEdit("new");
          }}
        />
      ) : !result ? (
        <p role="status">{t("personalApps.records.loadingRecords")}</p>
      ) : chartLayout && layoutField ? (
        <PersonalAppChart
          points={result.chart ?? []}
          category={layoutField.label}
          metric={
            chartMetric
              ? t("personalApps.records.chartTotalMetric", { label: chartMetric.label })
              : t("personalApps.records.chartRecordsMetric")
          }
          showCounts={chartLayout.aggregate === "sum"}
          format={(value) => formatValue(value, chartMetric)}
        />
      ) : view.layout?.type === "board" && layoutField ? (
        <PersonalAppBoard
          rows={result.rows}
          field={layoutField}
          fields={definition.fields}
          busy={busy}
          onOpen={(row) => {
            setNotice("");
            setDetail(row);
          }}
          onMove={(row, value) =>
            void run(async () => {
              await api.saveRow({
                workspaceId,
                appId,
                collectionId,
                rowId: row.id,
                expectedRevision: row.revision,
                expectedAppRevision: app.revision,
                values: { ...row.values, [layoutField.id]: value },
              });
              setReload((count) => count + 1);
            })
          }
        />
      ) : (
        <div className="pa-table-wrap">
          <table>
            <thead>
              <tr>
                {fields.map((field) => (
                  <th key={field.id} scope="col">
                    {field.label}
                  </th>
                ))}
                <th scope="col">
                  <span className="pa-sr">{t("personalApps.records.openRecordHeader")}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {!total && (
                <tr>
                  <td className="pa-table-empty" colSpan={fields.length + 1}>
                    <h3>
                      {result.totalUnfiltered
                        ? t("personalApps.records.noMatchingRecords")
                        : t("personalApps.records.addFirstRecord")}
                    </h3>
                    <p>
                      {result.totalUnfiltered
                        ? t("personalApps.records.tryAnother")
                        : t("personalApps.records.useAddRecord")}
                    </p>
                  </td>
                </tr>
              )}

              {result.rows.map((row, i) => (
                <tr key={row.id}>
                  {fields.map((field) => (
                    <td key={field.id}>
                      {row.relationLabels?.[field.id] ?? formatValue(row.values[field.id], field)}
                    </td>
                  ))}
                  <td>
                    <button
                      className="pa-quiet"
                      aria-label={t("personalApps.records.openRecordAria", {
                        number: visiblePage * pageSize + i + 1,
                      })}
                      onClick={() => {
                        setDetail(row);
                        setNotice("");
                      }}
                    >
                      {t("personalApps.records.open")}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!chartLayout && lastPage > 0 && (
        <div className="pa-actions">
          <button disabled={visiblePage === 0} onClick={() => setPage(visiblePage - 1)}>
            {t("personalApps.records.previous")}
          </button>
          <span>
            {t("personalApps.records.pageOf", {
              page: visiblePage + 1,
              total: lastPage + 1,
            })}
          </span>
          <button disabled={visiblePage >= lastPage} onClick={() => setPage(visiblePage + 1)}>
            {t("personalApps.records.next")}
          </button>
        </div>
      )}
    </section>
  );
}
