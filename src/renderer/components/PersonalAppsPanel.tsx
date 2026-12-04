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

function AppHistory({
  app,
  api,
  onRestored,
  onClose,
}: {
  app: InstalledPersonalApp;
  api: PersonalAppsAPI;
  onRestored: (app: InstalledPersonalApp) => void;
  onClose: () => void;
}) {
  const [versions, setVersions] = useState<InstalledPersonalApp[] | null>(null);
  const [selected, setSelected] = useState(app.revision);
  const [loadError, setLoadError] = useState("");
  const [migration, setMigration] = useState<PersonalAppMigrationPreview>();
  const [skipRecovery, setSkipRecovery] = useState(false);
  const { busy, error, run, clearError } = useAppOperation();
  useEffect(() => {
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
  }, [api, app.id, app.workspaceId]);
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
    <section className="pa-box pa-stack">
      <div className="pa-heading">
        <h3>Version history</h3>
        <button onClick={onClose} disabled={busy}>
          Close
        </button>
      </div>
      <AppError>{loadError || error}</AppError>
      {versions ? (
        <label className="pa-label">
          Version
          <select
            aria-label="Version"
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
                Version {item.revision}
                {item.revision === app.revision && " · Current"}
              </option>
            ))}
          </select>
        </label>
      ) : (
        !loadError && <p>Loading versions…</p>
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
              {migration ? "Refresh migration preview" : "Review record changes"}
            </button>
          )}
          {migration?.recoveryAvailable && (
            <button disabled={busy} onClick={() => void reviewRestore(!skipRecovery)}>
              {skipRecovery ? "Review with original values" : "Review schema only"}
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
                ? "Restoring…"
                : skipRecovery && migration?.recoveryAvailable
                  ? "Restore schema only"
                  : "Restore this version"}
            </button>
          )}
        </div>
      )}
    </section>
  );
}

function AppWorkspace({
  workspace,
  initialAppId,
  initialRowId,
  initialPrompt,
  onPinsChanged,
  onPickWorkspace,
  api,
}: PersonalAppsPanelProps & {
  workspace: Pick<Workspace, "id" | "name">;
  api: PersonalAppsAPI;
}) {
  const [apps, setApps] = useState<InstalledPersonalApp[]>([]);
  const [archived, setArchived] = useState(false);
  const [exportPreview, setExportPreview] = useState<PersonalAppDefinition | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<InstalledPersonalApp | null>(null);
  const [loaded, setLoaded] = useState(false);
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
  const [announcement, setAnnouncement] = useState("");
  const { busy, error, run } = useAppOperation();
  const fileInput = useRef<HTMLInputElement>(null);
  const updateFileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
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
  }, [api, workspace.id, refresh, archived]);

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
    setAnnouncement("");
  }, [initialAppId, initialPrompt]);

  function navigate(next: Page) {
    if (next.kind !== "author") setRefresh((n) => n + 1);
    setPage(next);
    setHistoryOpen(false);
    setManageOpen(false);
    setAnnouncement("");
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
      throw new Error("Choose an app template smaller than 512 KB.");
    const definition = parsePersonalAppDefinition(JSON.parse(await file.text()));
    navigate({ kind: "author", template: definition, appId });
  }

  return (
    <main className="personal-apps">
      <div className="pa-container">
        <nav className="pa-bar" aria-label="Personal apps navigation">
          <div className="pa-actions">
            {page.kind !== "library" && (
              <button className="pa-back" onClick={back} aria-label="Back to personal apps">
                <ArrowLeft size={17} />
              </button>
            )}
            <AppWindow size={18} />
            <span>Personal apps</span>
          </div>
          {onPickWorkspace ? (
            <button className="pa-folder" onClick={onPickWorkspace} title="Choose workspace">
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
        {!!loadError && <button onClick={() => setRefresh((n) => n + 1)}>Retry</button>}
        {announcement && (
          <p className="pa-status" role="status">
            {announcement}
          </p>
        )}
        {page.kind === "library" ? (
          <div className="pa-page">
            <header className="pa-heading pa-hero">
              <div>
                <h2>Personal apps</h2>
                <p>Build small tools for the things you track in {workspace.name}.</p>
              </div>
              <div className="pa-actions">
                <button disabled={busy} onClick={() => fileInput.current?.click()}>
                  <Upload size={15} />
                  Import template
                </button>
                <button className="pa-primary" onClick={() => navigate({ kind: "author" })}>
                  <Plus size={16} />
                  Create app
                </button>
              </div>
            </header>
            <input
              type="file"
              ref={fileInput}
              hidden
              aria-label="Choose template file"
              accept=".json,application/json"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file) void run(() => importFile(file));
              }}
            />
            <section className="pa-stack">
              <div className="pa-heading">
                <h3>{archived ? "Archived apps" : "My apps"}</h3>
                <button onClick={() => setArchived(!archived)}>
                  {archived ? "Show active apps" : "View archived"}
                </button>
              </div>
              {!loaded ? (
                !loadError && <p role="status">Loading apps…</p>
              ) : apps.length === 0 ? (
                <div className="pa-empty">
                  <div className="pa-symbol">
                    <Layers3 size={24} />
                  </div>
                  <h3>{archived ? "No archived apps" : "No apps installed yet"}</h3>
                  {!archived && <p>Create an app from a description or install a template.</p>}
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
                              aria-label={(item.pinned ? "Unpin " : "Pin ") + item.definition.name}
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
                              Restore app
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
              <h3>Start with a template</h3>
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
            <p>This app is unavailable. Reopen it from My apps to try again.</p>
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
          !loadError && <p>Loading app…</p>
        ) : !app ? (
          <div className="pa-empty">
            <h3>App unavailable in this workspace</h3>
            <button onClick={back}>View my apps</button>
          </div>
        ) : (
          <div className="pa-page">
            <header className="pa-hero pa-stack">
              <div className="pa-heading">
                <h2>{app.definition.name}</h2>
                <span className="pa-version">Version {app.revision}</span>
              </div>
              {app.definition.description && <p>{app.definition.description}</p>}
              <div className="pa-actions">
                <button disabled={busy} onClick={() => void pin(app)}>
                  {app.pinned ? <PinOff size={14} /> : <Pin size={14} />}
                  {app.pinned ? "Unpin" : "Pin to sidebar"}
                </button>
                <button onClick={() => navigate({ kind: "author", appId: app.id })}>
                  <Pencil size={14} />
                  Change app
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
                  Export template
                </button>
                <button onClick={() => setManageOpen(!manageOpen)} aria-expanded={manageOpen}>
                  Manage app
                </button>
              </div>
              {manageOpen && (
                <div className="pa-actions pa-manage" aria-label="App management">
                  <button disabled={busy} onClick={() => updateFileInput.current?.click()}>
                    <Upload size={15} />
                    Update from template
                  </button>
                  <input
                    type="file"
                    ref={updateFileInput}
                    hidden
                    aria-label="Choose template update file"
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
                    History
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
                        setAnnouncement("App and records exported.");
                      })
                    }
                  >
                    <Download size={14} />
                    Export with records
                  </button>
                  <button disabled={busy} onClick={() => setArchiveTarget(app)}>
                    Archive app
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
            title="Export app template"
            message="This file contains the fields, views, and draft text shown below. Recipients start with empty records."
            confirmLabel="Download template"
            onCancel={() => setExportPreview(null)}
            onConfirm={() => {
              downloadJson(exportPreview, exportPreview.name, ".cowork-app.json");
              setExportPreview(null);
              setAnnouncement("Template exported without records.");
            }}
          >
            <pre className="pa-export-json" tabIndex={0} aria-label="Template contents">
              {JSON.stringify(exportPreview, null, 2)}
            </pre>
          </ConfirmDialog>
        )}
        {archiveTarget && (
          <ConfirmDialog
            title={"Archive " + archiveTarget.definition.name + "?"}
            message="Your records stay in this workspace. Restore the app from Archived apps."
            confirmLabel="Archive app"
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
  if (!props.workspace)
    return (
      <main className="personal-apps">
        <div className="pa-container pa-empty">
          <FolderOpen size={28} />
          <h2>Select a workspace</h2>
          <p>Personal apps and their records belong to a workspace.</p>
          {props.onPickWorkspace && (
            <button onClick={props.onPickWorkspace}>Choose workspace</button>
          )}
        </div>
      </main>
    );
  const api = window.electronAPI.personalApps;
  if (!api)
    return (
      <main className="personal-apps">
        <div className="pa-container pa-empty">
          <h2>Personal apps</h2>
          <p>Open the desktop app to use personal apps.</p>
        </div>
      </main>
    );
  return <AppWorkspace key={props.workspace.id} {...props} workspace={props.workspace} api={api} />;
}
