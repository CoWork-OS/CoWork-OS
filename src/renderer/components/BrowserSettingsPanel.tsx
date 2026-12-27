import { useCallback, useEffect, useId, useState } from "react";
import { AgentSiteRulesEditor } from "./BrowserAgentSites/AgentSiteRulesEditor";
import { Globe2, Trash2 } from "lucide-react";
import type {
  BrowserAgentPermission,
  BrowserEngine,
  BrowserDownloadLocation,
  BrowserSearchEngine,
  BrowserSettings,
  BrowserSitePermissionEntry,
} from "../../shared/browser-settings";
import { useBrowserSettings } from "../hooks/useBrowserSettings";
import { BrowserImportPanel } from "./BrowserImportPanel";
import { CamofoxSettingsGroup } from "./CamofoxSettings";
import { DeclaredAgentSettingsGroup } from "./DeclaredAgentSettings";
import { translate, type CatalogStringKey } from "../i18n/catalog";
import { getLanguage, type SupportedLanguage } from "../i18n";
import { useTranslation } from "../i18n/useTranslation";

type HistoryEntry = {
  id: string;
  url: string;
  title: string;
  visitCount: number;
  lastVisitAt: number;
};

const SEARCH_ENGINE_LABELS: Record<BrowserSearchEngine, string> = {
  google: "Google",
  bing: "Bing",
  duckduckgo: "DuckDuckGo",
  brave: "Brave",
  kagi: "Kagi",
};

const PERMISSION_LABEL_KEYS = new Map<string, CatalogStringKey>([
  ["camera", "settings.browser.permissions.camera"],
  ["microphone", "settings.browser.permissions.microphone"],
  ["geolocation", "settings.browser.permissions.geolocation"],
  ["notifications", "settings.browser.permissions.notifications"],
  ["clipboard-read", "settings.browser.permissions.clipboardRead"],
  ["midi", "settings.browser.permissions.midi"],
  ["midiSysex", "settings.browser.permissions.midiSysex"],
  ["hid", "settings.browser.permissions.hid"],
  ["serial", "settings.browser.permissions.serial"],
  ["usb", "settings.browser.permissions.usb"],
  ["pointerLock", "settings.browser.permissions.pointerLock"],
  ["keyboardLock", "settings.browser.permissions.keyboardLock"],
  ["fileSystem", "settings.browser.permissions.fileSystem"],
  ["openExternal", "settings.browser.permissions.openExternal"],
  ["display-capture", "settings.browser.permissions.displayCapture"],
]);

export function permissionLabel(permission: string, language: SupportedLanguage): string {
  const key = PERMISSION_LABEL_KEYS.get(permission);
  return key ? translate(language, key) : permission;
}

function Toggle({
  label,
  description,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  description?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className="settings-field browser-settings-toggle-row">
      <div>
        <span className="settings-label">{label}</span>
        {description && <p className="settings-description">{description}</p>}
      </div>
      <label className="settings-toggle">
        <input
          type="checkbox"
          aria-label={label}
          checked={checked}
          disabled={disabled}
          onChange={(event) => onChange(event.target.checked)}
        />
        <span className="toggle-slider" />
      </label>
    </div>
  );
}

function SelectField<T extends string>({
  label,
  description,
  value,
  options,
  onChange,
}: {
  label: string;
  description?: string;
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (value: T) => void;
}) {
  const id = useId();
  return (
    <div className="settings-field">
      <label htmlFor={id}>{label}</label>
      {description && (
        <p className="settings-description" id={`${id}-description`}>
          {description}
        </p>
      )}
      <select
        id={id}
        aria-describedby={description ? `${id}-description` : undefined}
        value={value}
        onChange={(event) => onChange(event.target.value as T)}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  );
}

const AGENT_OPTIONS: Array<{ value: BrowserAgentPermission; labelKey: CatalogStringKey }> = [
  { value: "ask", labelKey: "settings.browser.agentOptions.ask" },
  { value: "allow", labelKey: "settings.browser.agentOptions.allow" },
  { value: "block", labelKey: "settings.browser.agentOptions.block" },
];

const ENGINE_OPTIONS: Array<{ value: BrowserEngine; labelKey: CatalogStringKey }> = [
  { value: "native", labelKey: "settings.browser.engineOptions.native" },
  { value: "webview", labelKey: "settings.browser.engineOptions.webview" },
];

/** Settings > Browser: preferences, history, site permissions and developer mode. */
export function BrowserSettingsPanel({ workspaceId }: { workspaceId?: string }) {
  const { t, language } = useTranslation();
  const { settings, policy, save } = useBrowserSettings();
  const [workspaces, setWorkspaces] = useState<Array<{ id: string; name: string }>>([]);
  const [profileId, setProfileId] = useState(workspaceId || "");
  const [historyQuery, setHistoryQuery] = useState("");
  const [historyRevision, setHistoryRevision] = useState(0);
  const [historyResult, setHistoryResult] = useState<{
    key: string;
    entries: HistoryEntry[] | null;
  }>();
  const query = historyQuery.trim();
  const historyKey = JSON.stringify([profileId, query, historyRevision]);
  const history = historyResult?.key === historyKey ? historyResult.entries : undefined;
  const [permissions, setPermissions] = useState<BrowserSitePermissionEntry[]>([]);
  const [notice, setNotice] = useState("");

  const update = (patch: Partial<BrowserSettings>) => void save(patch);

  useEffect(() => {
    void window.electronAPI
      .listWorkspaces?.()
      .then((list) => {
        const entries = (list || []).map((workspace: Any) => ({
          id: String(workspace.id),
          name: String(workspace.name || workspace.path || workspace.id),
        }));
        setWorkspaces(entries);
        setProfileId((current) => current || entries[0]?.id || "");
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!profileId) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      let entries: HistoryEntry[] | null = null;
      try {
        entries =
          (await window.electronAPI.listBrowserHistory?.({
            workspaceId: profileId,
            limit: 100,
            query: query || undefined,
          })) ?? null;
      } catch {
        // Keep load failures distinct from an empty history.
      }
      if (!cancelled) setHistoryResult({ key: historyKey, entries });
    }, 150);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [historyKey, profileId, query]);

  const loadPermissions = useCallback(async () => {
    if (!profileId) return;
    const entries = await window.electronAPI
      .listBrowserSitePermissions?.({ workspaceId: profileId })
      .catch(() => []);
    setPermissions(entries || []);
  }, [profileId]);

  useEffect(() => {
    void loadPermissions();
  }, [loadPermissions]);

  const showNotice = (message: string) => {
    setNotice(message);
    window.setTimeout(() => setNotice(""), 2500);
  };
  const showNoticeKey = (key: CatalogStringKey) => showNotice(translate(getLanguage(), key));

  const agentOptions = AGENT_OPTIONS.map((option) => ({
    value: option.value,
    label: t(option.labelKey),
  }));
  const engineOptions = ENGINE_OPTIONS.map((option) => ({
    value: option.value,
    label: t(option.labelKey),
  }));

  return (
    <div className="settings-section browser-settings" lang={language}>
      <h2 className="settings-title browser-settings-title">
        <Globe2 size={18} />
        {t("settings.browser.heading")}
      </h2>
      <p className="settings-description">{t("settings.browser.description")}</p>

      <div className="settings-group">
        <h3 className="settings-label">{t("settings.browser.general")}</h3>
        <SelectField<BrowserSearchEngine>
          label={t("settings.browser.searchEngineLabel")}
          description={t("settings.browser.searchEngineDescription")}
          value={settings.searchEngine}
          options={(Object.keys(SEARCH_ENGINE_LABELS) as BrowserSearchEngine[]).map((value) => ({
            value,
            label: SEARCH_ENGINE_LABELS[value],
          }))}
          onChange={(searchEngine) => update({ searchEngine })}
        />
        <Toggle
          label={t("settings.browser.restoreTabs")}
          description={t("settings.browser.restoreTabsDescription")}
          checked={settings.restoreTabs}
          onChange={(restoreTabs) => update({ restoreTabs })}
        />
        <Toggle
          label={t("settings.browser.openChatLinks")}
          description={t("settings.browser.openChatLinksDescription")}
          checked={settings.openChatLinksInBrowser}
          onChange={(openChatLinksInBrowser) => update({ openChatLinksInBrowser })}
        />
        <Toggle
          label={t("settings.browser.chromeUserAgent")}
          description={t("settings.browser.chromeUserAgentDescription")}
          checked={settings.chromeCompatibleUserAgent}
          onChange={(chromeCompatibleUserAgent) => update({ chromeCompatibleUserAgent })}
        />
      </div>

      <DeclaredAgentSettingsGroup
        value={settings.declaredAgent}
        onChange={(declaredAgent) => update({ declaredAgent })}
      />

      <div className="settings-group">
        <h3 className="settings-label">{t("settings.browser.downloads")}</h3>
        <SelectField<BrowserDownloadLocation>
          label={t("settings.browser.downloadLocationLabel")}
          description={t("settings.browser.downloadLocationDescription")}
          value={settings.downloadLocation}
          options={[
            { value: "system", label: t("settings.browser.downloadSystem") },
            { value: "workspace", label: t("settings.browser.downloadWorkspace") },
            { value: "ask", label: t("settings.browser.downloadAsk") },
          ]}
          onChange={(downloadLocation) => update({ downloadLocation })}
        />
      </div>

      <div className="settings-group">
        <h3 className="settings-label">{t("settings.browser.coworkInBrowser")}</h3>
        <p className="settings-description">{t("settings.browser.coworkInBrowserDescription")}</p>
        <SelectField<BrowserAgentPermission>
          label={t("settings.browser.agentDownloads")}
          value={settings.agentDownloads}
          options={agentOptions}
          onChange={(agentDownloads) => update({ agentDownloads })}
        />
        <SelectField<BrowserAgentPermission>
          label={t("settings.browser.agentUploads")}
          value={settings.agentUploads}
          options={agentOptions}
          onChange={(agentUploads) => update({ agentUploads })}
        />
        <AgentSiteRulesEditor
          rules={settings.agentSites ?? []}
          onChange={(agentSites) => update({ agentSites })}
        />
        <Toggle
          label={t("settings.browser.developerMode")}
          description={
            policy?.developerModeLocked
              ? t("settings.browser.developerModeLocked", {
                  state: settings.developerMode
                    ? t("settings.browser.developerModeOn")
                    : t("settings.browser.developerModeOff"),
                })
              : t("settings.browser.developerModeDescription")
          }
          checked={settings.developerMode}
          disabled={policy?.developerModeLocked}
          onChange={(developerMode) => update({ developerMode })}
        />
        <SelectField<BrowserEngine>
          label={t("settings.browser.browserEngine")}
          description={t("settings.browser.browserEngineDescription")}
          value={settings.browserEngine}
          options={engineOptions}
          onChange={(browserEngine) => update({ browserEngine })}
        />
        {policy && policy.blockedSitePermissions.length > 0 && (
          <p className="settings-description">
            {t("settings.browser.blockedPermissionsPrefix")}{" "}
            {policy.blockedSitePermissions
              .map((permission) => permissionLabel(permission, language))
              .join(", ")}
            .
          </p>
        )}
      </div>

      <CamofoxSettingsGroup />

      <div className="settings-group">
        <div className="settings-section-header">
          <h3 className="settings-label">{t("settings.browser.browserProfile")}</h3>
          {workspaces.length > 0 && (
            <select
              aria-label={t("settings.browser.workspaceAria")}
              value={profileId}
              onChange={(event) => setProfileId(event.target.value)}
            >
              {workspaces.map((workspace) => (
                <option key={workspace.id} value={workspace.id}>
                  {workspace.name}
                </option>
              ))}
            </select>
          )}
        </div>
        {notice && <p className="settings-description">{notice}</p>}

        <Toggle
          label={t("settings.browser.recordHistory")}
          checked={settings.historyEnabled}
          onChange={(historyEnabled) => update({ historyEnabled })}
        />
        <div className="settings-field">
          <label>{t("settings.browser.history")}</label>
          <div className="browser-settings-row">
            <input
              value={historyQuery}
              placeholder={t("settings.browser.searchHistory")}
              aria-label={t("settings.browser.searchHistory")}
              onChange={(event) => setHistoryQuery(event.target.value)}
            />
            <button
              type="button"
              className="settings-button small"
              disabled={!profileId}
              onClick={() => {
                if (!window.confirm(t("settings.browser.clearHistoryConfirm"))) return;
                void window.electronAPI
                  .clearBrowserHistory?.({ workspaceId: profileId })
                  .then(({ success }) => {
                    if (!success) {
                      throw new Error(
                        translate(getLanguage(), "settings.browser.clearHistoryFailed"),
                      );
                    }
                    showNoticeKey("settings.browser.historyCleared");
                    setHistoryRevision((revision) => revision + 1);
                  })
                  .catch(() => showNoticeKey("settings.browser.clearHistoryError"));
              }}
            >
              {t("settings.browser.clearHistory")}
            </button>
          </div>
          <ul
            className="browser-settings-list"
            aria-busy={Boolean(profileId && history === undefined)}
          >
            {!history?.length && (
              <li className="browser-settings-empty">
                {history === null
                  ? t("settings.browser.historyLoadError")
                  : history === undefined && profileId
                    ? t("settings.browser.historyLoading")
                    : query
                      ? t("settings.browser.historyNoMatches")
                      : t("settings.browser.historyEmpty")}
              </li>
            )}
            {history?.map((entry) => (
              <li key={entry.id}>
                <span className="browser-settings-list-main" title={entry.url}>
                  <strong>{entry.title || entry.url}</strong>
                  <span>{entry.url}</span>
                </span>
                <span className="browser-settings-list-meta">
                  {new Date(entry.lastVisitAt).toLocaleString()}
                </span>
                <button
                  type="button"
                  aria-label={t("settings.browser.removeFromHistory")}
                  onClick={() =>
                    void window.electronAPI
                      .removeBrowserHistory?.({ workspaceId: profileId, ids: [entry.id] })
                      .then(({ success }) => {
                        if (!success) {
                          throw new Error(
                            translate(getLanguage(), "settings.browser.removeHistoryFailed"),
                          );
                        }
                        setHistoryRevision((revision) => revision + 1);
                      })
                      .catch(() => showNoticeKey("settings.browser.removeHistoryError"))
                  }
                >
                  <Trash2 size={13} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        </div>

        <div className="settings-field">
          <label>{t("settings.browser.sitePermissions")}</label>
          <p className="settings-description">{t("settings.browser.sitePermissionsDescription")}</p>
          <ul className="browser-settings-list">
            {permissions.length === 0 && (
              <li className="browser-settings-empty">{t("settings.browser.noSitePermissions")}</li>
            )}
            {permissions.map((entry) => (
              <li key={`${entry.origin}|${entry.permission}`}>
                <span className="browser-settings-list-main">
                  <strong>{entry.origin}</strong>
                  <span>
                    {permissionLabel(entry.permission, language)}:{" "}
                    {entry.decision === "allow"
                      ? t("settings.browser.permissionAllowed")
                      : t("settings.browser.permissionBlocked")}
                  </span>
                </span>
                <button
                  type="button"
                  aria-label={t("settings.browser.resetPermission")}
                  onClick={() =>
                    void window.electronAPI
                      .resetBrowserSitePermission?.({
                        workspaceId: profileId,
                        origin: entry.origin,
                        permission: entry.permission,
                      })
                      .then(() => void loadPermissions())
                  }
                >
                  <Trash2 size={13} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        </div>

        {profileId && <BrowserImportPanel workspaceId={profileId} onNotice={showNotice} />}

        <div className="settings-field">
          <label>{t("settings.browser.browsingData")}</label>
          <div className="browser-settings-row">
            <button
              type="button"
              className="settings-button small"
              disabled={!profileId}
              onClick={() => {
                if (!window.confirm(t("settings.browser.clearCacheConfirm"))) {
                  return;
                }
                void window.electronAPI
                  .clearBrowserData?.({ workspaceId: profileId, types: ["cache", "storage"] })
                  .then(() => showNoticeKey("settings.browser.cacheCleared"));
              }}
            >
              {t("settings.browser.clearCache")}
            </button>
            <button
              type="button"
              className="settings-button small"
              disabled={!profileId}
              onClick={() => {
                if (!window.confirm(t("settings.browser.signOutConfirm"))) return;
                void window.electronAPI
                  .clearBrowserData?.({ workspaceId: profileId, types: ["cookies", "storage"] })
                  .then(() => showNoticeKey("settings.browser.signedOut"));
              }}
            >
              {t("settings.browser.signOutAll")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
