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

const PERMISSION_LABELS: Record<string, string> = {
  camera: "Camera",
  microphone: "Microphone",
  geolocation: "Location",
  notifications: "Notifications",
  "clipboard-read": "Clipboard",
  midi: "MIDI devices",
  midiSysex: "MIDI device control",
  hid: "HID devices",
  serial: "Serial ports",
  usb: "USB devices",
  pointerLock: "Pointer lock",
  keyboardLock: "Keyboard lock",
  fileSystem: "File editing",
  openExternal: "Opening apps",
  "display-capture": "Screen sharing",
};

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

const AGENT_OPTIONS: Array<{ value: BrowserAgentPermission; label: string }> = [
  { value: "ask", label: "Ask each time" },
  { value: "allow", label: "Allow" },
  { value: "block", label: "Block" },
];

const ENGINE_OPTIONS: Array<{ value: BrowserEngine; label: string }> = [
  { value: "native", label: "Native tabs" },
  { value: "webview", label: "Standard (webview)" },
];

/** Settings > Browser: preferences, history, site permissions and developer mode. */
export function BrowserSettingsPanel({ workspaceId }: { workspaceId?: string }) {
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

  return (
    <div className="settings-section browser-settings">
      <h2 className="settings-title browser-settings-title">
        <Globe2 size={18} />
        Browser
      </h2>
      <p className="settings-description">
        The in-app browser CoWork OS uses with you. Each workspace has its own browser profile:
        sign-ins, history and site permissions.
      </p>

      <div className="settings-group">
        <h3 className="settings-label">General</h3>
        <SelectField<BrowserSearchEngine>
          label="Search engine"
          description="Used when you type words instead of an address."
          value={settings.searchEngine}
          options={(Object.keys(SEARCH_ENGINE_LABELS) as BrowserSearchEngine[]).map((value) => ({
            value,
            label: SEARCH_ENGINE_LABELS[value],
          }))}
          onChange={(searchEngine) => update({ searchEngine })}
        />
        <Toggle
          label="Restore tabs"
          description="Reopen a task's tabs when you open its browser again."
          checked={settings.restoreTabs}
          onChange={(restoreTabs) => update({ restoreTabs })}
        />
        <Toggle
          label="Open links from conversations in the in-app browser"
          description="Off opens them in your system browser."
          checked={settings.openChatLinksInBrowser}
          onChange={(openChatLinksInBrowser) => update({ openChatLinksInBrowser })}
        />
        <Toggle
          label="Use a Chrome-compatible user agent"
          description="Lets sites that refuse embedded browsers (such as Google sign-in) work. Takes effect after restarting CoWork OS."
          checked={settings.chromeCompatibleUserAgent}
          onChange={(chromeCompatibleUserAgent) => update({ chromeCompatibleUserAgent })}
        />
      </div>

      <DeclaredAgentSettingsGroup
        value={settings.declaredAgent}
        onChange={(declaredAgent) => update({ declaredAgent })}
      />

      <div className="settings-group">
        <h3 className="settings-label">Downloads</h3>
        <SelectField<BrowserDownloadLocation>
          label="Save your downloads to"
          description="Files CoWork OS downloads always go to the workspace's downloads folder."
          value={settings.downloadLocation}
          options={[
            { value: "system", label: "Downloads folder" },
            { value: "workspace", label: "Workspace downloads folder" },
            { value: "ask", label: "Ask where to save each file" },
          ]}
          onChange={(downloadLocation) => update({ downloadLocation })}
        />
      </div>

      <div className="settings-group">
        <h3 className="settings-label">CoWork OS in the browser</h3>
        <p className="settings-description">
          Access profiles and admin policies still decide which sites CoWork OS can reach; these
          settings cannot widen them.
        </p>
        <SelectField<BrowserAgentPermission>
          label="Downloads by CoWork OS"
          value={settings.agentDownloads}
          options={AGENT_OPTIONS}
          onChange={(agentDownloads) => update({ agentDownloads })}
        />
        <SelectField<BrowserAgentPermission>
          label="File uploads by CoWork OS"
          value={settings.agentUploads}
          options={AGENT_OPTIONS}
          onChange={(agentUploads) => update({ agentUploads })}
        />
        <AgentSiteRulesEditor
          rules={settings.agentSites ?? []}
          onChange={(agentSites) => update({ agentSites })}
        />
        <Toggle
          label="Developer mode"
          description={
            policy?.developerModeLocked
              ? `Set by your organization's policy (${settings.developerMode ? "on" : "off"}).`
              : "Adds Inspect Element and lets CoWork OS run page scripts and read storage and traces (full DevTools access)."
          }
          checked={settings.developerMode}
          disabled={policy?.developerModeLocked}
          onChange={(developerMode) => update({ developerMode })}
        />
        <SelectField<BrowserEngine>
          label="Browser engine"
          description="Native tabs run each page as its own view in the app window, so pages stay loaded when you close the browser or switch tasks. Menus and overlays show a still image of the page while open. Applies the next time the browser opens."
          value={settings.browserEngine}
          options={ENGINE_OPTIONS}
          onChange={(browserEngine) => update({ browserEngine })}
        />
        {policy && policy.blockedSitePermissions.length > 0 && (
          <p className="settings-description">
            Your organization blocks these site permissions in the browser:{" "}
            {policy.blockedSitePermissions
              .map((permission) => PERMISSION_LABELS[permission] || permission)
              .join(", ")}
            .
          </p>
        )}
      </div>

      <CamofoxSettingsGroup />

      <div className="settings-group">
        <div className="settings-section-header">
          <h3 className="settings-label">Browser profile</h3>
          {workspaces.length > 0 && (
            <select
              aria-label="Workspace"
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
          label="Record browsing history"
          checked={settings.historyEnabled}
          onChange={(historyEnabled) => update({ historyEnabled })}
        />
        <div className="settings-field">
          <label>History</label>
          <div className="browser-settings-row">
            <input
              value={historyQuery}
              placeholder="Search history"
              aria-label="Search history"
              onChange={(event) => setHistoryQuery(event.target.value)}
            />
            <button
              type="button"
              className="settings-button small"
              disabled={!profileId}
              onClick={() => {
                if (!window.confirm("Clear all browsing history for this workspace?")) return;
                void window.electronAPI
                  .clearBrowserHistory?.({ workspaceId: profileId })
                  .then(({ success }) => {
                    if (!success) throw new Error("Browsing history was not cleared.");
                    showNotice("History cleared");
                    setHistoryRevision((revision) => revision + 1);
                  })
                  .catch(() => showNotice("Could not clear browsing history."));
              }}
            >
              Clear history
            </button>
          </div>
          <ul
            className="browser-settings-list"
            aria-busy={Boolean(profileId && history === undefined)}
          >
            {!history?.length && (
              <li
                className={`browser-settings-empty${history === undefined && profileId ? " loading-note" : ""}`}
              >
                {history === null
                  ? "Could not load browsing history."
                  : history === undefined && profileId
                    ? "Loading browsing history…"
                    : query
                      ? "No matching pages."
                      : "No pages yet."}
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
                  aria-label="Remove from history"
                  onClick={() =>
                    void window.electronAPI
                      .removeBrowserHistory?.({ workspaceId: profileId, ids: [entry.id] })
                      .then(({ success }) => {
                        if (!success) throw new Error("Browsing history entry was not removed.");
                        setHistoryRevision((revision) => revision + 1);
                      })
                      .catch(() => showNotice("Could not remove the page from browsing history."))
                  }
                >
                  <Trash2 size={13} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        </div>

        <div className="settings-field">
          <label>Site permissions</label>
          <p className="settings-description">
            Choices you made with "Always allow" or "Never allow". Removing one asks again next
            time.
          </p>
          <ul className="browser-settings-list">
            {permissions.length === 0 && (
              <li className="browser-settings-empty">No remembered site permissions.</li>
            )}
            {permissions.map((entry) => (
              <li key={`${entry.origin}|${entry.permission}`}>
                <span className="browser-settings-list-main">
                  <strong>{entry.origin}</strong>
                  <span>
                    {PERMISSION_LABELS[entry.permission] || entry.permission}:{" "}
                    {entry.decision === "allow" ? "Allowed" : "Blocked"}
                  </span>
                </span>
                <button
                  type="button"
                  aria-label="Reset permission"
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
          <label>Browsing data</label>
          <div className="browser-settings-row">
            <button
              type="button"
              className="settings-button small"
              disabled={!profileId}
              onClick={() => {
                if (!window.confirm("Clear cached files and site storage for this workspace?")) {
                  return;
                }
                void window.electronAPI
                  .clearBrowserData?.({ workspaceId: profileId, types: ["cache", "storage"] })
                  .then(() => showNotice("Cache and site storage cleared"));
              }}
            >
              Clear cache and storage
            </button>
            <button
              type="button"
              className="settings-button small"
              disabled={!profileId}
              onClick={() => {
                if (!window.confirm("Sign out of all sites in this workspace's browser?")) return;
                void window.electronAPI
                  .clearBrowserData?.({ workspaceId: profileId, types: ["cookies", "storage"] })
                  .then(() => showNotice("Signed out of all sites"));
              }}
            >
              Sign out of all sites
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
