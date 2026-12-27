import { useCallback, useEffect, useState } from "react";
import type {
  AwarenessConfig,
  AwarenessSource,
  MemoryFeaturesSettings,
  Workspace,
} from "../../../shared/types";
import { translate, createTranslator } from "../../i18n/catalog";
import { getLanguage, type SupportedLanguage } from "../../i18n/index";
import { renderRichTemplate } from "../../i18n/renderRichTemplate";
import { useTranslation } from "../../i18n/useTranslation";
import { hasHostMethod, hasHostMethods, isBrowserHost } from "../../host/browser-capabilities";
import { AwarenessDetailsPanel } from "./AwarenessDetailsPanel";
import { LinkedMemoryCard } from "./LinkedMemoryCard";
import { MemoryForAgentsCard } from "./MemoryForAgentsCard";
import "../memory-hub-settings.css";
import {
  BROWSER_PENDING_FEATURES,
  browserPendingFeatureLabel,
  compressionCostNotice,
  isMemoryInUse,
  isSessionRecoveryOn,
  memoryInUsePatch,
  parseCompressionBudget,
  parseStorageCapMb,
  RETENTION_OPTIONS,
  retentionDaysLabel,
  scopeCaption,
  sessionRecoveryPatch,
  strictPrivacyPatch,
  type MemoryClearSummary,
  type WorkspaceMemorySettings,
} from "./memory-settings-model";
import { MemoryImportSection } from "./MemoryImportSection";
import { MemoryInspectorPanel } from "./MemoryInspectorPanel";
import {
  MEMORY_REPO_METHODS,
  MemoryRepoCard,
  MemoryRepoLocation,
  useMemoryRepoController,
} from "./MemoryRepoCard";
import { SettingsGroup, SettingsRow, SettingsSection, SettingsSwitch } from "./SettingsRow";
import {
  useWorkspaceMemorySettings,
  type WorkspaceMemoryStats,
} from "./useWorkspaceMemorySettings";
import { WakeUpLayersPreview } from "./WakeUpLayersPreview";
import { WorkspaceKitPanel } from "./WorkspaceKitPanel";

/** The app Settings tabs the Memory Settings tab links to. */
export type MemorySettingsLinkTab = "tools";

type SourcePolicy = AwarenessConfig["sources"][AwarenessSource];

function errorText(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

export interface WorkspaceMemorySectionProps {
  sessions?: Array<{ id: string; title: string; parentTaskId: string | null }>;
  onClearSession?: (taskId: string) => void;
  settings: WorkspaceMemorySettings | null;
  loadError: string | null;
  saving: boolean;
  clearing: boolean;
  clearSummary: MemoryClearSummary | null;
  canDelete: boolean;
  onSave: (updates: Partial<WorkspaceMemorySettings>) => void;
  onClear: () => void;
  onRetry: () => void;
  language?: SupportedLanguage;
}

function SessionMemoryClear(props: WorkspaceMemorySectionProps & { language: SupportedLanguage }) {
  const t = createTranslator(props.language);
  const [selectedSession, setSelectedSession] = useState("");
  return (
    <SettingsRow
      label={t("settings.memory.workspace.clearSessionLabel")}
      hint={t("settings.memory.workspace.clearSessionHint")}
    >
      <select
        aria-label={t("settings.memory.workspace.sessionScopeAria")}
        className="settings-select"
        value={selectedSession}
        onChange={(event) => setSelectedSession(event.target.value)}
        disabled={props.clearing}
      >
        <option value="">{t("settings.memory.workspace.chooseSession")}</option>
        {(props.sessions || [])
          .filter((session) => !session.parentTaskId)
          .map((session) => (
            <option key={session.id} value={session.id}>
              {session.title} ({session.id.slice(0, 8)})
            </option>
          ))}
      </select>
      <button
        type="button"
        className="settings-button settings-button-danger"
        disabled={!selectedSession || !props.canDelete || props.clearing || props.saving}
        onClick={() => props.onClearSession?.(selectedSession)}
      >
        {t("settings.memory.workspace.clearSessionButton")}
      </button>
    </SettingsRow>
  );
}

/** "This workspace": use memory, learn from chats, strict privacy, history, clear. */
export function WorkspaceMemorySection(props: WorkspaceMemorySectionProps) {
  const language = props.language ?? getLanguage();
  const t = createTranslator(language);
  const { settings } = props;
  if (props.loadError) {
    return (
      <div role="alert" className="memory-settings-load-error" lang={language}>
        {props.loadError}{" "}
        <button type="button" className="settings-button" onClick={props.onRetry}>
          {t("settings.memory.common.retry")}
        </button>
      </div>
    );
  }
  if (!settings)
    return (
      <div className="settings-empty" lang={language}>
        {t("settings.memory.common.loading")}
      </div>
    );
  const inUse = isMemoryInUse(settings);
  const retentionKnown = RETENTION_OPTIONS.some((option) => option.days === settings.retentionDays);
  return (
    <>
      <SettingsRow
        label={t("settings.memory.workspace.useMemory")}
        hint={t("settings.memory.workspace.useMemoryHint")}
      >
        <SettingsSwitch
          label={t("settings.memory.workspace.useMemory")}
          checked={inUse}
          onChange={(on) => props.onSave(memoryInUsePatch(on, settings.privacyMode))}
          disabled={props.saving}
        />
      </SettingsRow>
      <SettingsRow
        label={t("settings.memory.workspace.learnFromChats")}
        hint={t("settings.memory.workspace.learnFromChatsHint")}
      >
        <SettingsSwitch
          label={t("settings.memory.workspace.learnFromChats")}
          checked={settings.autoCapture}
          onChange={(on) => props.onSave({ autoCapture: on })}
          disabled={props.saving || !inUse}
        />
      </SettingsRow>
      <SettingsRow
        label={t("settings.memory.workspace.strictPrivacy")}
        hint={t("settings.memory.workspace.strictPrivacyHint")}
      >
        <SettingsSwitch
          label={t("settings.memory.workspace.strictPrivacy")}
          checked={settings.privacyMode === "strict"}
          onChange={(on) => props.onSave(strictPrivacyPatch(on))}
          disabled={props.saving || !inUse}
        />
      </SettingsRow>
      <SettingsRow
        label={t("settings.memory.workspace.keepHistoryLabel")}
        htmlFor="memory-retention"
        hint={t("settings.memory.workspace.keepHistoryHint")}
      >
        <select
          id="memory-retention"
          className="settings-select"
          value={settings.retentionDays}
          onChange={(event) =>
            props.onSave({ retentionDays: Number.parseInt(event.target.value, 10) })
          }
          disabled={props.saving}
        >
          {!retentionKnown && (
            <option value={settings.retentionDays}>
              {retentionDaysLabel(settings.retentionDays, language)}
            </option>
          )}
          {RETENTION_OPTIONS.map((option) => (
            <option key={option.days} value={option.days}>
              {retentionDaysLabel(option.days, language)}
            </option>
          ))}
        </select>
      </SettingsRow>
      {props.sessions && props.onClearSession && (
        <SessionMemoryClear {...props} language={language} />
      )}
      <SettingsRow
        label={t("settings.memory.workspace.clearWorkspaceLabel")}
        hint={t("settings.memory.workspace.clearWorkspaceHint")}
        below={
          props.clearSummary && (
            <div role="status" className="memory-settings-clear-summary">
              <p className="settings-form-hint">{t("settings.memory.common.cleared")}</p>
              <ul className="memory-clear-summary">
                {props.clearSummary.lines.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
              {props.clearSummary.errors.length > 0 && (
                <p className="settings-form-hint" role="alert">
                  {t("settings.memory.workspace.clearErrors", {
                    errors: props.clearSummary.errors.join("; "),
                  })}
                </p>
              )}
              {props.clearSummary.notes.map((note) => (
                <p key={note} className="settings-form-hint">
                  {note}
                </p>
              ))}
            </div>
          )
        }
      >
        <button
          type="button"
          className="settings-button settings-button-danger"
          onClick={props.onClear}
          disabled={props.saving || props.clearing || !props.canDelete}
          title={!props.canDelete ? t("settings.memory.common.deleteNotPermitted") : undefined}
        >
          {props.clearing
            ? t("settings.memory.workspace.clearing")
            : t("settings.memory.workspace.clearMemory")}
        </button>
      </SettingsRow>
    </>
  );
}

/** Connections → Chronicle: configured with the other tools; this row links there. */
export function ChronicleConnectionRow({
  onOpenSettingsTab,
  language = getLanguage(),
}: {
  onOpenSettingsTab?: (tab: MemorySettingsLinkTab) => void;
  language?: SupportedLanguage;
}) {
  return (
    <SettingsRow
      label={translate(language, "settings.memory.settingsTab.chronicleLabel")}
      hint={translate(language, "settings.memory.settingsTab.chronicleHint")}
      testId="chronicle-link"
      lang={language}
    >
      {onOpenSettingsTab && (
        <button
          type="button"
          className="settings-button"
          aria-label={translate(language, "settings.memory.settingsTab.openChronicleAria")}
          onClick={() => onOpenSettingsTab("tools")}
        >
          {translate(language, "settings.memory.common.open")}
        </button>
      )}
    </SettingsRow>
  );
}

/** Proactive: awareness private mode (all workspaces). */
export function ProactiveSection(props: {
  awarenessConfig: AwarenessConfig | null;
  awarenessSaving: boolean;
  onSaveAwareness: (next: AwarenessConfig) => void;
  loaded: boolean;
  language?: SupportedLanguage;
}) {
  const language = props.language ?? getLanguage();
  const { awarenessConfig } = props;
  if (!awarenessConfig) {
    return (
      <div className="settings-empty" lang={language}>
        {props.loaded
          ? translate(language, "settings.memory.settingsTab.proactiveUnavailable")
          : translate(language, "settings.memory.common.loading")}
      </div>
    );
  }
  return (
    <>
      {awarenessConfig && (
        <SettingsRow
          label={translate(language, "settings.memory.settingsTab.awarenessPrivateMode")}
          hint={translate(language, "settings.memory.settingsTab.awarenessPrivateModeHint")}
        >
          <SettingsSwitch
            label={translate(language, "settings.memory.settingsTab.awarenessPrivateMode")}
            checked={awarenessConfig.privateModeEnabled}
            onChange={(privateModeEnabled) =>
              props.onSaveAwareness({ ...awarenessConfig, privateModeEnabled })
            }
            disabled={props.awarenessSaving}
          />
        </SettingsRow>
      )}
    </>
  );
}

/** A number field saved on blur or Enter (not on every keystroke). */
function CommitNumberField(props: {
  id: string;
  value: number | null;
  min: number;
  max: number;
  step: number;
  disabled: boolean;
  parse: (raw: string) => number | null;
  onCommit: (value: number) => void;
}) {
  const [draft, setDraft] = useState(props.value === null ? "" : String(props.value));
  const [saved, setSaved] = useState(props.value);
  if (saved !== props.value) {
    setSaved(props.value);
    setDraft(props.value === null ? "" : String(props.value));
  }
  const commit = () => {
    const next = props.parse(draft);
    if (next === null || next === props.value) {
      setDraft(props.value === null ? "" : String(props.value));
      return;
    }
    setDraft(String(next));
    props.onCommit(next);
  };
  return (
    <input
      id={props.id}
      className="settings-input"
      type="number"
      min={props.min}
      max={props.max}
      step={props.step}
      value={draft}
      disabled={props.disabled || props.value === null}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") commit();
      }}
    />
  );
}

/** Advanced → Cost and storage. */
function CostAndStorageRows(props: {
  settings: WorkspaceMemorySettings | null;
  stats: WorkspaceMemoryStats | null;
  saving: boolean;
  features: MemoryFeaturesSettings;
  featuresSaving: boolean;
  language: SupportedLanguage;
  onSaveWorkspace: (updates: Partial<WorkspaceMemorySettings>) => void;
  onSaveFeatures: (updates: Partial<MemoryFeaturesSettings>) => void;
}) {
  const t = createTranslator(props.language);
  const budget =
    props.features.memoryCompressionDailyTokenBudget ??
    props.stats?.compressionDailyTokenBudget ??
    null;
  return (
    <>
      <SettingsRow
        label={t("settings.memory.settingsTab.compressionLabel")}
        hint={t("settings.memory.settingsTab.compressionHint")}
        below={
          <>
            <p className="settings-form-hint">{compressionCostNotice(budget, props.language)}</p>
            {typeof props.stats?.compressionTokensLast24h === "number" && (
              <p className="settings-form-hint">
                {t("settings.memory.settingsTab.compressionUsed24h", {
                  tokens: props.stats.compressionTokensLast24h.toLocaleString(props.language),
                })}
              </p>
            )}
          </>
        }
      >
        <SettingsSwitch
          label={t("settings.memory.settingsTab.compressionSwitch")}
          checked={props.settings?.compressionEnabled === true}
          onChange={(on) => props.onSaveWorkspace({ compressionEnabled: on })}
          disabled={props.saving || !props.settings}
        />
      </SettingsRow>
      <SettingsRow
        label={t("settings.memory.settingsTab.compressionBudgetLabel")}
        htmlFor="memory-compression-budget"
        hint={t("settings.memory.settingsTab.compressionBudgetHint")}
      >
        <CommitNumberField
          id="memory-compression-budget"
          value={budget}
          min={1000}
          max={1_000_000}
          step={1000}
          disabled={props.featuresSaving || !hasHostMethod("saveMemoryFeaturesSettings")}
          parse={parseCompressionBudget}
          onCommit={(value) => props.onSaveFeatures({ memoryCompressionDailyTokenBudget: value })}
        />
      </SettingsRow>
      <SettingsRow
        label={t("settings.memory.settingsTab.storageCapLabel")}
        htmlFor="memory-storage-cap"
        hint={t("settings.memory.settingsTab.storageCapHint")}
      >
        <CommitNumberField
          id="memory-storage-cap"
          value={props.settings?.maxStorageMb ?? null}
          min={10}
          max={5000}
          step={10}
          disabled={props.saving}
          parse={parseStorageCapMb}
          onCommit={(value) => props.onSaveWorkspace({ maxStorageMb: value })}
        />
      </SettingsRow>
    </>
  );
}

export interface MemorySettingsTabProps {
  /** The workspace selected in the Memory Hub. */
  workspace: Workspace | null;
  features: MemoryFeaturesSettings;
  featuresSaving: boolean;
  /** Merge and save global memory feature settings. */
  onSaveFeatures: (updates: Partial<MemoryFeaturesSettings>) => Promise<void>;
  /** The stored feature settings after the memory folder saved them. */
  onFeaturesSaved: (settings: MemoryFeaturesSettings) => void;
  canDelete: boolean;
  onSettingsChanged?: () => void;
  onOpenSettingsTab?: (tab: MemorySettingsLinkTab) => void;
}

/**
 * The Memory Hub "Settings" tab: this workspace, the memory folder, import, connections,
 * proactive features, and everything else under a collapsed Advanced.
 */
export function MemorySettingsTab(props: MemorySettingsTabProps) {
  const { t, language } = useTranslation();
  const { workspace, features } = props;
  const workspaceId = workspace?.id ?? "";
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [layerRefresh, setLayerRefresh] = useState(0);
  const [configsLoaded, setConfigsLoaded] = useState(false);
  const [awarenessConfig, setAwarenessConfig] = useState<AwarenessConfig | null>(null);
  const [awarenessSaving, setAwarenessSaving] = useState(false);

  const showError = useCallback((message: string) => {
    setActionNotice(null);
    setActionError(message);
  }, []);
  const showNotice = useCallback((message: string) => {
    setActionError(null);
    setActionNotice(message);
  }, []);

  useEffect(() => {
    setActionError(null);
    setActionNotice(null);
  }, [workspaceId]);

  const memory = useWorkspaceMemorySettings(workspaceId, {
    onError: showError,
    onSettingsChanged: props.onSettingsChanged,
  });
  const repoAvailable = hasHostMethods(...MEMORY_REPO_METHODS);
  const repo = useMemoryRepoController({
    features,
    onFeaturesSaved: props.onFeaturesSaved,
    available: repoAvailable,
  });
  const awarenessAvailable = hasHostMethod("getAwarenessConfig");

  useEffect(() => {
    let cancelled = false;
    const load = async <T,>(available: boolean, read: () => Promise<T>, what: string) => {
      if (!available) return null;
      try {
        return await read();
      } catch (error) {
        if (!cancelled)
          showError(
            errorText(error, translate(getLanguage(), "settings.memory.loadFailed", { what })),
          );
        return null;
      }
    };
    void load(
      awarenessAvailable,
      () => window.electronAPI.getAwarenessConfig(),
      translate(getLanguage(), "settings.memory.settingsTab.awarenessSettings"),
    ).then((awareness) => {
      if (cancelled) return;
      setAwarenessConfig(awareness);
      setConfigsLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, [awarenessAvailable, showError]);

  const saveAwareness = async (next: AwarenessConfig) => {
    try {
      setAwarenessSaving(true);
      let request: Omit<Partial<AwarenessConfig>, "sources"> & {
        sources?: Partial<Record<AwarenessSource, Partial<SourcePolicy>>>;
      } = next;
      // The browser host takes only the fields that changed.
      if (isBrowserHost() && awarenessConfig) {
        request = {};
        if (next.privateModeEnabled !== awarenessConfig.privateModeEnabled)
          request.privateModeEnabled = next.privateModeEnabled;
        if (next.defaultTtlMinutes !== awarenessConfig.defaultTtlMinutes)
          request.defaultTtlMinutes = next.defaultTtlMinutes;
        const sourceChanges: Partial<Record<AwarenessSource, Partial<SourcePolicy>>> = {};
        for (const source of Object.keys(next.sources) as AwarenessSource[]) {
          const changed = Object.fromEntries(
            Object.entries(next.sources[source]).filter(
              ([key, value]) =>
                value !== awarenessConfig.sources[source][key as keyof SourcePolicy],
            ),
          ) as Partial<SourcePolicy>;
          if (Object.keys(changed).length) sourceChanges[source] = changed;
        }
        if (Object.keys(sourceChanges).length) request.sources = sourceChanges;
      }
      setAwarenessConfig(await window.electronAPI.saveAwarenessConfig(request));
    } catch (error) {
      showError(
        errorText(
          error,
          translate(getLanguage(), "settings.memory.settingsTab.awarenessSaveFailed"),
        ),
      );
    } finally {
      setAwarenessSaving(false);
    }
  };

  const updateAwarenessSource = (source: AwarenessSource, updates: Partial<SourcePolicy>) => {
    if (!awarenessConfig) return;
    void saveAwareness({
      ...awarenessConfig,
      sources: {
        ...awarenessConfig.sources,
        [source]: { ...awarenessConfig.sources[source], ...updates },
      },
    });
  };

  const saveFeatures = (updates: Partial<MemoryFeaturesSettings>) =>
    void props
      .onSaveFeatures(updates)
      .catch((error: unknown) =>
        showError(
          errorText(
            error,
            translate(getLanguage(), "settings.memory.settingsTab.featuresSaveFailed"),
          ),
        ),
      );

  const workspaceScope = scopeCaption(
    workspace ? { kind: "workspace", name: workspace.name } : { kind: "all" },
    language,
  );
  const allScope = scopeCaption({ kind: "all" }, language);
  const memoryInUse = memory.settings ? isMemoryInUse(memory.settings) : false;
  const sessionOn = isSessionRecoveryOn(features);
  const pendingBrowserFeatures = BROWSER_PENDING_FEATURES.filter(
    ([method]) => !hasHostMethod(method),
  ).map(([method, label]) => browserPendingFeatureLabel(method, language) ?? label);

  const featureSwitch = (
    key:
      | "heartbeatMaintenanceEnabled"
      | "contextPackInjectionEnabled"
      | "wakeUpLayersEnabled"
      | "temporalKnowledgeEnabled"
      | "structuredObservationsEnabled",
    label: string,
  ) => (
    <SettingsSwitch
      label={label}
      checked={
        key === "heartbeatMaintenanceEnabled" || key === "contextPackInjectionEnabled"
          ? features[key] === true
          : features[key] !== false
      }
      onChange={(on) => saveFeatures({ [key]: on })}
      disabled={props.featuresSaving}
    />
  );

  return (
    <div className="memory-settings" lang={language}>
      {isBrowserHost() && (
        <p className="settings-form-hint">
          {t("settings.memory.settingsTab.browserHostConnected")}
          {pendingBrowserFeatures.length > 0
            ? ` ${t("settings.memory.settingsTab.browserPending", {
                features: pendingBrowserFeatures.join(", "),
              })}`
            : ""}
        </p>
      )}
      {actionNotice && (
        <div role="status" className="settings-feedback success">
          {actionNotice}
        </div>
      )}
      {actionError && (
        <div role="alert" className="settings-feedback error memory-settings-error">
          <span>{actionError}</span>
          <button
            type="button"
            className="settings-button small"
            onClick={() => setActionError(null)}
          >
            {t("settings.memory.common.dismiss")}
          </button>
        </div>
      )}

      <SettingsSection
        id="workspace"
        title={t("settings.memory.section.workspace")}
        scope={workspaceScope}
      >
        {workspace ? (
          <WorkspaceMemorySection
            settings={memory.settings}
            loadError={memory.loadError}
            saving={memory.saving}
            clearing={memory.clearing}
            clearSummary={memory.clearSummary}
            sessions={memory.sessions}
            onClearSession={(taskId) => void memory.clear(taskId)}
            canDelete={props.canDelete}
            onSave={(updates) => void memory.save(updates)}
            onClear={() => void memory.clear()}
            onRetry={memory.reload}
            language={language}
          />
        ) : (
          <div className="settings-empty">{t("settings.memory.settingsTab.selectWorkspace")}</div>
        )}
      </SettingsSection>

      {repoAvailable && (
        <SettingsSection
          id="memory-folder"
          title={t("settings.memory.section.memoryFolder")}
          scope={allScope}
        >
          <MemoryRepoCard
            repo={repo}
            backgroundUpkeepOn={features.heartbeatMaintenanceEnabled !== false}
            workspaceId={workspaceId || null}
          />
        </SettingsSection>
      )}

      <SettingsSection id="linked-memory" title="Linked memory" scope={allScope}>
        <LinkedMemoryCard />
      </SettingsSection>

      <SettingsSection id="memory-for-agents" title="Memory for other agents" scope={allScope}>
        <MemoryForAgentsCard
          workspace={workspace ? { id: workspace.id, name: workspace.name } : null}
        />
      </SettingsSection>

      {workspace && (
        <SettingsSection
          id="import"
          title={t("settings.memory.section.import")}
          scope={workspaceScope}
        >
          <MemoryImportSection
            key={workspace.id}
            workspaceId={workspace.id}
            memoryInUse={memoryInUse}
            repo={repoAvailable ? repo : null}
          />
        </SettingsSection>
      )}

      <SettingsSection
        id="connections"
        title={t("settings.memory.section.connections")}
        scope={allScope}
      >
        <ChronicleConnectionRow onOpenSettingsTab={props.onOpenSettingsTab} language={language} />
      </SettingsSection>

      {awarenessAvailable && (
        <SettingsSection
          id="proactive"
          title={t("settings.memory.section.proactive")}
          scope={allScope}
        >
          <ProactiveSection
            awarenessConfig={awarenessConfig}
            awarenessSaving={awarenessSaving}
            onSaveAwareness={(next) => void saveAwareness(next)}
            loaded={configsLoaded}
            language={language}
          />
        </SettingsSection>
      )}

      <details
        className="memory-settings-advanced"
        open={advancedOpen}
        onToggle={(event) => setAdvancedOpen(event.currentTarget.open)}
      >
        <summary>
          {t("settings.memory.settingsTab.advanced")}{" "}
          <span className="memory-settings-scope">
            {t("settings.memory.settingsTab.scopePerGroup")}
          </span>
        </summary>
        {advancedOpen && (
          <div className="memory-settings-advanced-body">
            <SettingsGroup
              id="background-upkeep"
              title={t("settings.memory.settingsTab.group.backgroundUpkeep")}
              scope={allScope}
            >
              <SettingsRow
                label={t("settings.memory.settingsTab.group.backgroundUpkeep")}
                hint={t("settings.memory.settingsTab.backgroundUpkeepHint")}
              >
                {featureSwitch(
                  "heartbeatMaintenanceEnabled",
                  t("settings.memory.settingsTab.group.backgroundUpkeep"),
                )}
              </SettingsRow>
            </SettingsGroup>

            <SettingsGroup
              id="prompt"
              title={t("settings.memory.settingsTab.group.prompt")}
              scope={allScope}
            >
              <SettingsRow
                label={t("settings.memory.settingsTab.contextPack")}
                hint={renderRichTemplate(t("settings.memory.settingsTab.contextPackHint"), {
                  path: <code>.cowork/</code>,
                })}
              >
                {featureSwitch(
                  "contextPackInjectionEnabled",
                  t("settings.memory.settingsTab.contextPack"),
                )}
              </SettingsRow>
              <SettingsRow
                label={t("settings.memory.settingsTab.wakeUpLayers")}
                hint={t("settings.memory.settingsTab.wakeUpLayersHint")}
                below={
                  features.wakeUpLayersEnabled !== false &&
                  workspace &&
                  hasHostMethod("getMemoryLayerPreview") ? (
                    <details className="memory-settings-details">
                      <summary>{t("settings.memory.settingsTab.wakeUpPreview")}</summary>
                      <WakeUpLayersPreview
                        key={workspace.id}
                        workspaceId={workspace.id}
                        refreshKey={`${features.contextPackInjectionEnabled}:${layerRefresh}`}
                        onError={showError}
                      />
                    </details>
                  ) : null
                }
              >
                {featureSwitch(
                  "wakeUpLayersEnabled",
                  t("settings.memory.settingsTab.wakeUpLayers"),
                )}
              </SettingsRow>
              <SettingsRow
                label={t("settings.memory.settingsTab.temporalKnowledge")}
                hint={t("settings.memory.settingsTab.temporalKnowledgeHint")}
              >
                {featureSwitch(
                  "temporalKnowledgeEnabled",
                  t("settings.memory.settingsTab.temporalKnowledge"),
                )}
              </SettingsRow>
              <SettingsRow
                label={t("settings.memory.settingsTab.structuredObservations")}
                hint={t("settings.memory.settingsTab.structuredObservationsHint")}
              >
                {featureSwitch(
                  "structuredObservationsEnabled",
                  t("settings.memory.settingsTab.structuredObservations"),
                )}
              </SettingsRow>
            </SettingsGroup>

            <SettingsGroup
              id="session-recovery"
              title={t("settings.memory.settingsTab.group.sessionRecovery")}
              scope={allScope}
            >
              <SettingsRow
                label={t("settings.memory.settingsTab.sessionRecovery")}
                hint={t("settings.memory.settingsTab.sessionRecoveryHint")}
              >
                <SettingsSwitch
                  label={t("settings.memory.settingsTab.sessionRecovery")}
                  checked={sessionOn}
                  onChange={(on) => saveFeatures(sessionRecoveryPatch(on))}
                  disabled={props.featuresSaving}
                />
              </SettingsRow>
              <SettingsRow
                label={t("settings.memory.settingsTab.checkpointCapture")}
                hint={t("settings.memory.settingsTab.checkpointCaptureHint")}
              >
                <SettingsSwitch
                  label={t("settings.memory.settingsTab.checkpointCapture")}
                  checked={sessionOn || features.checkpointCaptureEnabled !== false}
                  onChange={(on) => saveFeatures({ checkpointCaptureEnabled: on })}
                  disabled={props.featuresSaving || sessionOn}
                  title={sessionOn ? t("settings.memory.settingsTab.checkpointStaysOn") : undefined}
                />
              </SettingsRow>
            </SettingsGroup>

            <SettingsGroup
              id="cost-and-storage"
              title={t("settings.memory.settingsTab.group.costAndStorage")}
            >
              <CostAndStorageRows
                settings={memory.settings}
                stats={memory.stats}
                saving={memory.saving}
                features={features}
                featuresSaving={props.featuresSaving}
                language={language}
                onSaveWorkspace={(updates) => void memory.save(updates)}
                onSaveFeatures={saveFeatures}
              />
            </SettingsGroup>

            {repoAvailable && (
              <SettingsGroup
                id="memory-folder"
                title={t("settings.memory.section.memoryFolder")}
                scope={allScope}
              >
                <MemoryRepoLocation repo={repo} />
              </SettingsGroup>
            )}

            {workspace && (
              <SettingsGroup
                id="inspector"
                title={t("settings.memory.section.inspector")}
                scope={workspaceScope}
              >
                <MemoryInspectorPanel
                  key={workspace.id}
                  workspaceId={workspace.id}
                  canDelete={props.canDelete}
                  onError={showError}
                  onNotice={showNotice}
                  onPromoted={() => setLayerRefresh((value) => value + 1)}
                />
              </SettingsGroup>
            )}

            {workspace && awarenessConfig && (
              <SettingsGroup
                id="awareness"
                title={t("settings.memory.section.awareness")}
                scope={workspaceScope}
              >
                <AwarenessDetailsPanel
                  key={workspace.id}
                  workspaceId={workspace.id}
                  awarenessConfig={awarenessConfig}
                  awarenessSaving={awarenessSaving}
                  onUpdateAwarenessSource={updateAwarenessSource}
                  onError={showError}
                />
              </SettingsGroup>
            )}

            {workspace && hasHostMethod("getWorkspaceKitStatus") && (
              <SettingsGroup
                id="workspace-kit"
                title={t("settings.memory.section.workspaceKit")}
                scope={workspaceScope}
              >
                <WorkspaceKitPanel key={workspace.id} workspace={workspace} onError={showError} />
              </SettingsGroup>
            )}
          </div>
        )}
      </details>
    </div>
  );
}
