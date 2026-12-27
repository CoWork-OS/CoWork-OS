import { useEffect, useRef, useState } from "react";
import {
  AppWindow,
  ArrowLeft,
  ArrowUpRight,
  Boxes,
  ChartColumn,
  Download,
  FolderOpen,
  History,
  Layers3,
  LayoutGrid,
  Mail,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Receipt,
  Upload,
} from "lucide-react";
import {
  parsePersonalAppDefinition,
  personalAppFieldChanges,
  PERSONAL_APP_TEMPLATE_MAX_BYTES,
  type InstalledPersonalApp,
  type PersonalAppDefinition,
  type PersonalAppMigrationPreview,
  type PersonalAppsAPI,
} from "../../shared/personal-apps";
import {
  clientFollowUpsDefinition,
  lendingDeskDefinition,
  projectTrackerDefinition,
  workEstimatesDefinition,
  returnsTrackerDefinition,
} from "../../shared/personal-app-examples";
import type { Workspace } from "../../shared/types";
import { translate } from "../i18n/catalog";
import { useTranslation } from "../i18n/useTranslation";
import { ConfirmDialog } from "./ConfirmDialog";
import {
  AppAuthor,
  AppError,
  DefinitionPreview,
  useAppOperation,
} from "./personal-apps/PersonalAppForms";
import { PersonalAppRecords } from "./personal-apps/PersonalAppRecords";
import { PersonalAppMigration } from "./personal-apps/PersonalAppMigration";
import { PersonalAppRevisionDiff } from "./personal-apps/PersonalAppRevisionDiff";
import "./personal-apps/personal-apps.css";

const starters = [
  { definition: returnsTrackerDefinition, Icon: Receipt },
  { definition: lendingDeskDefinition, Icon: Boxes },
  { definition: clientFollowUpsDefinition, Icon: Mail },
  { definition: projectTrackerDefinition, Icon: LayoutGrid },
  { definition: workEstimatesDefinition, Icon: ChartColumn },
];

export interface PersonalAppsPanelProps {
  workspace: Pick<Workspace, "id" | "name"> | null;
  initialAppId?: string | null;
  initialRowId?: string | null;
  initialPrompt?: string;
  onPinsChanged?: () => void;
  onPickWorkspace?: () => void;
}

type Page =
  | { kind: "library" }
  | { kind: "app"; appId: string }
  | { kind: "author"; appId?: string; template?: PersonalAppDefinition; prompt?: string };

function downloadJson(value: unknown, name: string, suffix: string) {
  const blob = new Blob([JSON.stringify(value, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.download =
    (name
      .replace(/[^\p{L}\p{N} _-]/gu, "")
      .slice(0, 100)
      .trim() || "personal-app") + suffix;
  link.href = url;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function AppHistory({
  app,
  api,
  onRestored,
  onClose,
  initialVersions,
}: {
  app: InstalledPersonalApp;
  api: PersonalAppsAPI;
  onRestored: (app: InstalledPersonalApp) => void;
  onClose: () => void;
  initialVersions?: InstalledPersonalApp[];
}) {
  const [versions, setVersions] = useState<InstalledPersonalApp[] | null>(initialVersions ?? null);
  const [selected, setSelected] = useState(app.revision);
  const [loadError, setLoadError] = useState("");
  const [migration, setMigration] = useState<PersonalAppMigrationPreview>();
  const [skipRecovery, setSkipRecovery] = useState(false);
  const { busy, error, run, clearError } = useAppOperation();
  const { t, language } = useTranslation();
  useEffect(() => {
    if (initialVersions) return;
    let current = true;
    api
      .history({ workspaceId: app.workspaceId, appId: app.id })
      .then((items) => {
        if (current) setVersions(items);
      })
      .catch((cause) => {
        if (current) setLoadError(String(cause));
      });
    return () => {
      current = false;
    };
  }, [api, app.id, app.workspaceId, initialVersions]);
  const version = versions?.find((item) => item.revision === selected);
  const reviewRequired = !!(
    version && personalAppFieldChanges(app.definition, version.definition).length
  );
  const target = {
    workspaceId: app.workspaceId,
    appId: app.id,
    expectedRevision: app.revision,
    restoreRevision: selected,
  };
  const reviewRestore = (schemaOnly = skipRecovery) =>
    run(async () => {
      setSkipRecovery(schemaOnly);
      setMigration(undefined);
      setMigration(await api.previewMigration({ ...target, skipRecovery: schemaOnly }));
    });
  const restore = () =>
    run(async () => {
      if (reviewRequired) {
        if (
          !migration ||
          migration.blockers.length ||
          migration.recordsBlocked ||
          migration.recordsConflicted
        )
          return;
        try {
          onRestored(
            await api.applyMigration({
              ...target,
              skipRecovery,
              fingerprint: migration.fingerprint,
            }),
          );
        } catch (cause) {
          setMigration(undefined);
          throw cause;
        }
        return;
      }
      const { restoreRevision, ...scope } = target;
      onRestored(await api.restore({ ...scope, revision: restoreRevision }));
    });
  return (
    <section className="pa-box pa-stack" lang={language}>
      <div className="pa-heading">
        <h3>{t("personalApps.history.title")}</h3>
        <button onClick={onClose} disabled={busy}>
          {t("personalApps.common.close")}
        </button>
      </div>
      <AppError>{loadError || error}</AppError>
      {versions ? (
        <label className="pa-label">
          {t("personalApps.history.versionLabel")}
          <select
            aria-label={t("personalApps.history.versionLabel")}
            value={selected}
            disabled={busy}
            onChange={(event) => {
              setSelected(Number(event.target.value));
              setSkipRecovery(false);
              setMigration(undefined);
              clearError();
            }}
          >
            {versions.map((item) => (
              <option key={item.revision} value={item.revision}>
                {item.revision === app.revision
                  ? t("personalApps.history.versionOptionCurrent", { revision: item.revision })
                  : t("personalApps.history.versionOption", { revision: item.revision })}
              </option>
            ))}
          </select>
        </label>
      ) : (
        !loadError && <p>{t("personalApps.history.loading")}</p>
      )}
      {version && <DefinitionPreview definition={version.definition} />}
      {version && selected !== app.revision && (
        <PersonalAppRevisionDiff before={app.definition} after={version.definition} />
      )}
      {migration && <PersonalAppMigration preview={migration} />}
      {version && selected !== app.revision && (
        <div className="pa-actions">
          {reviewRequired && (
            <button disabled={busy} onClick={() => void reviewRestore()}>
              {migration
                ? t("personalApps.history.refreshMigrationPreview")
                : t("personalApps.history.reviewRecordChanges")}
            </button>
          )}
          {migration?.recoveryAvailable && (
            <button disabled={busy} onClick={() => void reviewRestore(!skipRecovery)}>
              {skipRecovery
                ? t("personalApps.history.reviewWithOriginalValues")
                : t("personalApps.history.reviewSchemaOnly")}
            </button>
          )}
          {(!reviewRequired || migration) && (
            <button
              disabled={
                busy ||
                !!(
                  migration &&
                  (migration.blockers.length ||
                    migration.recordsBlocked ||
                    migration.recordsConflicted)
                )
              }
              onClick={() => void restore()}
            >
              <History size={15} />
              {busy
                ? t("personalApps.history.restoring")
                : skipRecovery && migration?.recoveryAvailable
                  ? t("personalApps.history.restoreSchemaOnly")
                  : t("personalApps.history.restoreVersion")}
            </button>
          )}
        </div>
      )}
    </section>
  );
}

export function AppWorkspace({
  workspace,
  initialAppId,
  initialRowId,
  initialPrompt,
  onPinsChanged,
  onPickWorkspace,
  api,
  initialApps,
}: PersonalAppsPanelProps & {
  workspace: Pick<Workspace, "id" | "name">;
  api: PersonalAppsAPI;
  initialApps?: InstalledPersonalApp[];
}) {
  const [apps, setApps] = useState<InstalledPersonalApp[]>(initialApps ?? []);
  const [archived, setArchived] = useState(false);
  const [exportPreview, setExportPreview] = useState<PersonalAppDefinition | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<InstalledPersonalApp | null>(null);
  const [loaded, setLoaded] = useState(initialApps !== undefined);
  const [refresh, setRefresh] = useState(0);
  const [loadError, setLoadError] = useState("");
  const [page, setPage] = useState<Page>(() =>
    initialPrompt !== undefined
      ? { kind: "author", prompt: initialPrompt }
      : initialAppId
        ? { kind: "app", appId: initialAppId }
        : { kind: "library" },
  );
  const [manageOpen, setManageOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [announcementKey, setAnnouncementKey] = useState<"exported" | "templateExported" | "">("");
  const { busy, error, run } = useAppOperation();
  const { t, language } = useTranslation();
  const fileInput = useRef<HTMLInputElement>(null);
  const updateFileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (initialApps) return;
    let current = true;
    setLoaded(false);
    setLoadError("");
    api
      .list({ workspaceId: workspace.id, archived })
      .then((items) => {
        if (current) {
          setApps(items);
          setLoaded(true);
        }
      })
      .catch((cause) => {
        if (current) setLoadError(String(cause));
      });
    return () => {
      current = false;
    };
  }, [api, workspace.id, refresh, archived, initialApps]);

  useEffect(() => {
    setArchived(false);
    setPage(
      initialPrompt !== undefined
        ? { kind: "author", prompt: initialPrompt }
        : initialAppId
          ? { kind: "app", appId: initialAppId }
          : { kind: "library" },
    );
    setHistoryOpen(false);
    setManageOpen(false);
    setAnnouncementKey("");
  }, [initialAppId, initialPrompt]);

  function navigate(next: Page) {
    if (next.kind !== "author") setRefresh((n) => n + 1);
    setPage(next);
    setHistoryOpen(false);
    setManageOpen(false);
    setAnnouncementKey("");
  }

  function installed(app: InstalledPersonalApp) {
    setArchived(false);
    setApps((items) => [app, ...items.filter((item) => item.id !== app.id)]);
    navigate({ kind: "app", appId: app.id });
    onPinsChanged?.();
  }

  const app = page.kind === "library" ? undefined : apps.find((item) => item.id === page.appId);
  const back = () => navigate({ kind: "library" });
  const pin = (item: InstalledPersonalApp) =>
    run(async () => {
      await api.setPinned({ workspaceId: workspace.id, appId: item.id, pinned: !item.pinned });
      setApps((items) =>
        items.map((old) => (old.id === item.id ? { ...old, pinned: !item.pinned } : old)),
      );
      onPinsChanged?.();
    });

  async function importFile(file: File, appId?: string) {
    if (file.size > PERSONAL_APP_TEMPLATE_MAX_BYTES)
      throw new Error(translate(language, "personalApps.library.templateTooLarge"));
    const definition = parsePersonalAppDefinition(JSON.parse(await file.text()));
    navigate({ kind: "author", template: definition, appId });
  }

  return (
    <main className="personal-apps" lang={language}>
      <div className="pa-container">
        <nav className="pa-bar" aria-label={t("personalApps.nav.ariaLabel")}>
          <div className="pa-actions">
            {page.kind !== "library" && (
              <button
                className="pa-back"
                onClick={back}
                aria-label={t("personalApps.nav.backAria")}
              >
                <ArrowLeft size={17} />
              </button>
            )}
            <AppWindow size={18} />
            <span>{t("personalApps.nav.title")}</span>
          </div>
          {onPickWorkspace ? (
            <button
              className="pa-folder"
              onClick={onPickWorkspace}
              title={t("personalApps.nav.chooseWorkspace")}
            >
              <FolderOpen size={15} />
              {workspace.name}
            </button>
          ) : (
            <span className="pa-folder">
              <FolderOpen size={15} />
              {workspace.name}
            </span>
          )}
        </nav>
        <AppError>{error || loadError}</AppError>
        {!!loadError && (
          <button onClick={() => setRefresh((n) => n + 1)}>{t("personalApps.common.retry")}</button>
        )}
        {announcementKey && (
          <p className="pa-status" role="status">
            {t(
              announcementKey === "exported"
                ? "personalApps.app.exportedNotice"
                : "personalApps.app.templateExportedNotice",
            )}
          </p>
        )}
        {page.kind === "library" ? (
          <div className="pa-page">
            <header className="pa-heading pa-hero">
              <div>
                <h2>{t("personalApps.nav.title")}</h2>
                <p>{t("personalApps.library.heroBody", { workspaceName: workspace.name })}</p>
              </div>
              <div className="pa-actions">
                <button disabled={busy} onClick={() => fileInput.current?.click()}>
                  <Upload size={15} />
                  {t("personalApps.library.importTemplate")}
                </button>
                <button className="pa-primary" onClick={() => navigate({ kind: "author" })}>
                  <Plus size={16} />
                  {t("personalApps.library.createApp")}
                </button>
              </div>
            </header>
            <input
              type="file"
              ref={fileInput}
              hidden
              aria-label={t("personalApps.library.chooseTemplateFile")}
              accept=".json,application/json"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file) void run(() => importFile(file));
              }}
            />
            <section className="pa-stack">
              <div className="pa-heading">
                <h3>
                  {archived
                    ? t("personalApps.library.archivedApps")
                    : t("personalApps.library.myApps")}
                </h3>
                <button onClick={() => setArchived(!archived)}>
                  {archived
                    ? t("personalApps.library.showActive")
                    : t("personalApps.library.viewArchived")}
                </button>
              </div>
              {!loaded ? (
                !loadError && <p role="status">{t("personalApps.library.loading")}</p>
              ) : apps.length === 0 ? (
                <div className="pa-empty">
                  <div className="pa-symbol">
                    <Layers3 size={24} />
                  </div>
                  <h3>
                    {archived
                      ? t("personalApps.library.emptyArchivedTitle")
                      : t("personalApps.library.emptyActiveTitle")}
                  </h3>
                  {!archived && <p>{t("personalApps.library.emptyActiveBody")}</p>}
                </div>
              ) : (
                <div className="pa-grid">
                  {[...apps]
                    .sort(
                      (a, b) =>
                        Number(b.pinned) - Number(a.pinned) ||
                        a.definition.name.localeCompare(b.definition.name),
                    )
                    .map((item) => (
                      <article className="pa-card" key={item.id}>
                        <div className="pa-heading">
                          <span className="pa-symbol">
                            <AppWindow size={20} />
                          </span>
                          {!archived && (
                            <button
                              className="pa-icon"
                              disabled={busy}
                              aria-label={
                                item.pinned
                                  ? t("personalApps.library.unpinAria", {
                                      name: item.definition.name,
                                    })
                                  : t("personalApps.library.pinAria", {
                                      name: item.definition.name,
                                    })
                              }
                              aria-pressed={item.pinned}
                              onClick={() => void pin(item)}
                            >
                              {item.pinned ? <PinOff size={16} /> : <Pin size={16} />}
                            </button>
                          )}
                        </div>
                        {archived ? (
                          <>
                            <h3>{item.definition.name}</h3>
                            <button
                              disabled={busy}
                              onClick={() =>
                                void run(async () => {
                                  await api.setArchived({
                                    workspaceId: workspace.id,
                                    appId: item.id,
                                    archived: false,
                                  });
                                  setRefresh((n) => n + 1);
                                  onPinsChanged?.();
                                })
                              }
                            >
                              {t("personalApps.library.restoreApp")}
                            </button>
                          </>
                        ) : (
                          <button
                            className="pa-card-link"
                            onClick={() => navigate({ kind: "app", appId: item.id })}
                          >
                            {item.definition.name}
                            <ArrowUpRight size={16} />
                          </button>
                        )}
                        {item.definition.description && <p>{item.definition.description}</p>}
                      </article>
                    ))}
                </div>
              )}
            </section>
            <section className="pa-stack">
              <h3>{t("personalApps.library.startWithTemplate")}</h3>
              <div className="pa-grid">
                {starters.map(({ definition: template, Icon }) => (
                  <button
                    className="pa-template"
                    key={template.name}
                    onClick={() => navigate({ kind: "author", template })}
                  >
                    <span className="pa-symbol">
                      <Icon size={20} />
                    </span>
                    <span>
                      <strong>{template.name}</strong>
                      <small>{template.description}</small>
                    </span>
                    <ArrowUpRight size={15} />
                  </button>
                ))}
              </div>
            </section>
          </div>
        ) : page.kind === "author" ? (
          page.appId && !app ? (
            <p>{t("personalApps.app.unavailableInAuthor")}</p>
          ) : (
            <AppAuthor
              key={page.appId ?? page.template?.name ?? "new"}
              workspaceId={workspace.id}
              api={api}
              app={app}
              template={page.template}
              initialPrompt={page.prompt}
              onInstalled={installed}
              onCancel={() => (app ? navigate({ kind: "app", appId: app.id }) : back())}
            />
          )
        ) : !loaded ? (
          !loadError && <p>{t("personalApps.app.loading")}</p>
        ) : !app ? (
          <div className="pa-empty">
            <h3>{t("personalApps.app.unavailableTitle")}</h3>
            <button onClick={back}>{t("personalApps.app.viewMyApps")}</button>
          </div>
        ) : (
          <div className="pa-page">
            <header className="pa-hero pa-stack">
              <div className="pa-heading">
                <h2>{app.definition.name}</h2>
                <span className="pa-version">
                  {t("personalApps.app.version", { revision: app.revision })}
                </span>
              </div>
              {app.definition.description && <p>{app.definition.description}</p>}
              <div className="pa-actions">
                <button disabled={busy} onClick={() => void pin(app)}>
                  {app.pinned ? <PinOff size={14} /> : <Pin size={14} />}
                  {app.pinned ? t("personalApps.app.unpin") : t("personalApps.app.pinToSidebar")}
                </button>
                <button onClick={() => navigate({ kind: "author", appId: app.id })}>
                  <Pencil size={14} />
                  {t("personalApps.app.changeApp")}
                </button>
                <button
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      const definition = await api.exportDefinition({
                        workspaceId: workspace.id,
                        appId: app.id,
                      });
                      setExportPreview(definition);
                    })
                  }
                >
                  <Download size={14} />
                  {t("personalApps.app.exportTemplate")}
                </button>
                <button onClick={() => setManageOpen(!manageOpen)} aria-expanded={manageOpen}>
                  {t("personalApps.app.manageApp")}
                </button>
              </div>
              {manageOpen && (
                <div
                  className="pa-actions pa-manage"
                  aria-label={t("personalApps.app.managementAria")}
                >
                  <button disabled={busy} onClick={() => updateFileInput.current?.click()}>
                    <Upload size={15} />
                    {t("personalApps.app.updateFromTemplate")}
                  </button>
                  <input
                    type="file"
                    ref={updateFileInput}
                    hidden
                    aria-label={t("personalApps.app.chooseTemplateUpdateFile")}
                    accept=".json,application/json"
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      event.target.value = "";
                      if (file) void run(() => importFile(file, app.id));
                    }}
                  />
                  <button
                    onClick={() => {
                      setHistoryOpen(!historyOpen);
                      setManageOpen(false);
                    }}
                    aria-expanded={historyOpen}
                  >
                    <History size={14} />
                    {t("personalApps.app.history")}
                  </button>
                  <button
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        const data = await api.exportData({
                          workspaceId: workspace.id,
                          appId: app.id,
                        });
                        downloadJson(data, app.definition.name, ".records.json");
                        setAnnouncementKey("exported");
                      })
                    }
                  >
                    <Download size={14} />
                    {t("personalApps.app.exportWithRecords")}
                  </button>
                  <button disabled={busy} onClick={() => setArchiveTarget(app)}>
                    {t("personalApps.app.archiveApp")}
                  </button>
                </div>
              )}
            </header>
            {historyOpen ? (
              <AppHistory
                app={app}
                api={api}
                onRestored={installed}
                onClose={() => setHistoryOpen(false)}
              />
            ) : (
              <PersonalAppRecords
                key={app.id + "-" + app.revision}
                app={app}
                api={api}
                gmailApi={api}
                folderApi={api}
                reminderApi={api}
                sourceRefreshApi={api}
                attachmentApi={api}
                initialRowId={app.id === initialAppId ? initialRowId : null}
              />
            )}
          </div>
        )}
        {exportPreview && (
          <ConfirmDialog
            title={t("personalApps.app.exportDialogTitle")}
            message={t("personalApps.app.exportDialogMessage")}
            confirmLabel={t("personalApps.app.exportDialogConfirm")}
            cancelLabel={t("personalApps.common.cancel")}
            onCancel={() => setExportPreview(null)}
            onConfirm={() => {
              downloadJson(exportPreview, exportPreview.name, ".cowork-app.json");
              setExportPreview(null);
              setAnnouncementKey("templateExported");
            }}
          >
            <pre
              className="pa-export-json"
              tabIndex={0}
              aria-label={t("personalApps.app.exportDialogContentsAria")}
            >
              {JSON.stringify(exportPreview, null, 2)}
            </pre>
          </ConfirmDialog>
        )}
        {archiveTarget && (
          <ConfirmDialog
            title={t("personalApps.app.archiveDialogTitle", {
              name: archiveTarget.definition.name,
            })}
            message={t("personalApps.app.archiveDialogMessage")}
            confirmLabel={t("personalApps.app.archiveDialogConfirm")}
            cancelLabel={t("personalApps.common.cancel")}
            onCancel={() => setArchiveTarget(null)}
            onConfirm={() => {
              const target = archiveTarget;
              setArchiveTarget(null);
              void run(async () => {
                await api.setArchived({
                  workspaceId: workspace.id,
                  appId: target.id,
                  archived: true,
                });
                setApps((items) => items.filter((item) => item.id !== target.id));
                back();
                onPinsChanged?.();
              });
            }}
          />
        )}
      </div>
    </main>
  );
}

export function PersonalAppsPanel(props: PersonalAppsPanelProps) {
  const { t, language } = useTranslation();
  if (!props.workspace)
    return (
      <main className="personal-apps" lang={language}>
        <div className="pa-container pa-empty">
          <FolderOpen size={28} />
          <h2>{t("personalApps.empty.noWorkspaceTitle")}</h2>
          <p>{t("personalApps.empty.noWorkspaceBody")}</p>
          {props.onPickWorkspace && (
            <button onClick={props.onPickWorkspace}>
              {t("personalApps.common.chooseWorkspace")}
            </button>
          )}
        </div>
      </main>
    );
  const api = window.electronAPI.personalApps;
  if (!api)
    return (
      <main className="personal-apps" lang={language}>
        <div className="pa-container pa-empty">
          <h2>{t("personalApps.empty.desktopOnlyTitle")}</h2>
          <p>{t("personalApps.empty.desktopOnlyBody")}</p>
        </div>
      </main>
    );
  return <AppWorkspace key={props.workspace.id} {...props} workspace={props.workspace} api={api} />;
}
