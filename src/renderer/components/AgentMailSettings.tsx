import { useEffect, useState } from "react";
import type {
  AgentMailApiKeySummary,
  AgentMailDomain,
  AgentMailInbox,
  AgentMailListEntry,
  AgentMailPod,
  AgentMailSettingsData,
  AgentMailStatus,
  AgentMailWorkspaceBinding,
  Workspace,
} from "../../shared/types";
import { formatCount } from "../utils/plural";
import { promptForText } from "./TextPromptDialog";
import {
  agentMailApiKeyConfigured,
  agentMailErrorMessage,
  loadAgentMailInboxApiKeys,
  loadAgentMailListEntries,
  loadAgentMailPods,
} from "./agentmail-settings-model";
import "./agentmail-settings.css";
import { useTranslation } from "../i18n/useTranslation";
import { renderRichTemplate } from "../i18n/renderRichTemplate";
import { channelStatusLabel } from "./channel-status-copy";

const DEFAULT_TIMEOUT_MS = 20000;

function formatTimestamp(value: number | undefined, neverLabel: string): string {
  if (!value) return neverLabel;
  return new Date(value).toLocaleString();
}

export function AgentMailSettings() {
  const { t, language } = useTranslation();
  const [settings, setSettings] = useState<AgentMailSettingsData | null>(null);
  const [status, setStatus] = useState<AgentMailStatus | null>(null);
  const [pods, setPods] = useState<AgentMailPod[]>([]);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState<string>("");
  const [binding, setBinding] = useState<AgentMailWorkspaceBinding | null>(null);
  const [inboxes, setInboxes] = useState<AgentMailInbox[]>([]);
  const [domains, setDomains] = useState<AgentMailDomain[]>([]);
  const [selectedInboxId, setSelectedInboxId] = useState<string>("");
  const [listEntries, setListEntries] = useState<AgentMailListEntry[]>([]);
  const [apiKeys, setApiKeys] = useState<AgentMailApiKeySummary[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [createdApiKey, setCreatedApiKey] = useState<string | null>(null);
  const [workspacePodChoice, setWorkspacePodChoice] = useState<string>("");
  const [workspacePodName, setWorkspacePodName] = useState<string>("");
  const [inboxForm, setInboxForm] = useState({
    username: "",
    domain: "",
    displayName: "",
  });
  const [domainForm, setDomainForm] = useState({
    domain: "",
    feedbackEnabled: true,
  });
  const [listForm, setListForm] = useState<{
    direction: AgentMailListEntry["direction"];
    listType: AgentMailListEntry["listType"];
    entry: string;
    reason: string;
  }>({
    direction: "receive",
    listType: "allow",
    entry: "",
    reason: "",
  });
  const [apiKeyName, setApiKeyName] = useState("");
  const [testResult, setTestResult] = useState<{
    success: boolean;
    error?: string;
    podCount?: number;
    inboxCount?: number;
  } | null>(null);

  useEffect(() => {
    void loadBootstrap();
  }, []);

  useEffect(() => {
    if (!selectedWorkspaceId) return;
    void loadWorkspace(selectedWorkspaceId);
  }, [selectedWorkspaceId]);

  // Lists, inbox keys and pods come from the AgentMail API, so they wait for a saved
  // org API key instead of failing with "API key is not configured" on first open.
  const apiKeyConfigured = agentMailApiKeyConfigured(status);

  useEffect(() => {
    if (!selectedWorkspaceId || !apiKeyConfigured) {
      setListEntries([]);
      setApiKeys([]);
      return;
    }
    void loadLists(selectedWorkspaceId, selectedInboxId || undefined);
    if (selectedInboxId) {
      void loadApiKeys(selectedWorkspaceId, selectedInboxId);
    } else {
      setApiKeys([]);
    }
  }, [selectedWorkspaceId, selectedInboxId, apiKeyConfigured]);

  const loadBootstrap = async () => {
    setError(null);
    try {
      const [loadedSettings, loadedStatus, loadedWorkspaces] = await Promise.all([
        window.electronAPI.getAgentMailSettings(),
        window.electronAPI.getAgentMailStatus(),
        window.electronAPI.listWorkspaces(),
      ]);
      const loadedPods = await loadAgentMailPods(
        window.electronAPI,
        agentMailApiKeyConfigured(loadedStatus),
      );
      setSettings(loadedSettings);
      setStatus(loadedStatus);
      setPods(loadedPods);
      const stableWorkspaces = loadedWorkspaces.filter((workspace) => !workspace.isTemp);
      setWorkspaces(stableWorkspaces);
      const preferredWorkspaceId = stableWorkspaces[0]?.id || "";
      setSelectedWorkspaceId((current) => current || preferredWorkspaceId);
    } catch (err) {
      setError(agentMailErrorMessage(err));
    }
  };

  const loadWorkspace = async (workspaceId: string) => {
    setError(null);
    try {
      const [loadedBinding, loadedInboxes, loadedDomains] = await Promise.all([
        window.electronAPI.getAgentMailWorkspaceBinding(workspaceId),
        window.electronAPI.listAgentMailInboxes(workspaceId),
        window.electronAPI.listAgentMailDomains(workspaceId),
      ]);
      setBinding(loadedBinding);
      setInboxes(loadedInboxes);
      setDomains(loadedDomains);
      setWorkspacePodChoice(loadedBinding?.podId || "");
      setSelectedInboxId((current) =>
        current && loadedInboxes.some((inbox) => inbox.inboxId === current)
          ? current
          : loadedInboxes[0]?.inboxId || "",
      );
    } catch (err) {
      setError(agentMailErrorMessage(err));
    }
  };

  const loadLists = async (workspaceId: string, inboxId?: string) => {
    try {
      const entries = await loadAgentMailListEntries(window.electronAPI, apiKeyConfigured, {
        workspaceId,
        inboxId,
      });
      setListEntries(entries);
    } catch (err) {
      setError(agentMailErrorMessage(err));
    }
  };

  const loadApiKeys = async (workspaceId: string, inboxId: string) => {
    try {
      const keys = await loadAgentMailInboxApiKeys(window.electronAPI, apiKeyConfigured, {
        workspaceId,
        inboxId,
      });
      setApiKeys(keys);
    } catch (err) {
      setError(agentMailErrorMessage(err));
    }
  };

  const withBusy = async (key: string, task: () => Promise<void>) => {
    setBusy(key);
    setError(null);
    try {
      await task();
    } catch (err) {
      setError(agentMailErrorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const saveSettings = async () => {
    if (!settings) return;
    await withBusy("save-settings", async () => {
      await window.electronAPI.saveAgentMailSettings(settings);
      await loadBootstrap();
    });
  };

  const testConnection = async () => {
    await withBusy("test-connection", async () => {
      const result = await window.electronAPI.testAgentMailConnection();
      setTestResult(result);
      await loadBootstrap();
    });
  };

  const refreshWorkspace = async () => {
    if (!selectedWorkspaceId) return;
    await withBusy("refresh-workspace", async () => {
      await window.electronAPI.refreshAgentMailWorkspace(selectedWorkspaceId);
      await loadWorkspace(selectedWorkspaceId);
      await loadBootstrap();
    });
  };

  const bindWorkspacePod = async () => {
    if (!selectedWorkspaceId || !workspacePodChoice) return;
    await withBusy("bind-pod", async () => {
      await window.electronAPI.bindAgentMailWorkspacePod({
        workspaceId: selectedWorkspaceId,
        podId: workspacePodChoice,
      });
      await loadWorkspace(selectedWorkspaceId);
      await loadBootstrap();
    });
  };

  const createWorkspacePod = async () => {
    if (!selectedWorkspaceId) return;
    await withBusy("create-pod", async () => {
      await window.electronAPI.createAgentMailWorkspacePod({
        workspaceId: selectedWorkspaceId,
        podName: workspacePodName || undefined,
      });
      setWorkspacePodName("");
      await loadWorkspace(selectedWorkspaceId);
      await loadBootstrap();
    });
  };

  const createInbox = async () => {
    if (!selectedWorkspaceId) return;
    await withBusy("create-inbox", async () => {
      await window.electronAPI.createAgentMailInbox({
        workspaceId: selectedWorkspaceId,
        username: inboxForm.username || undefined,
        domain: inboxForm.domain || undefined,
        displayName: inboxForm.displayName || undefined,
      });
      setInboxForm({ username: "", domain: "", displayName: "" });
      await loadWorkspace(selectedWorkspaceId);
    });
  };

  const renameInbox = async (inbox: AgentMailInbox) => {
    const nextDisplayName = await promptForText({
      title: t("settings.channels.agentmail.displayName"),
      defaultValue: inbox.displayName || inbox.email || inbox.inboxId,
      confirmLabel: t("settings.channels.common.save"),
    });
    if (!nextDisplayName || !selectedWorkspaceId) return;
    await withBusy(`rename-${inbox.inboxId}`, async () => {
      await window.electronAPI.updateAgentMailInbox({
        workspaceId: selectedWorkspaceId,
        inboxId: inbox.inboxId,
        displayName: nextDisplayName,
      });
      await loadWorkspace(selectedWorkspaceId);
    });
  };

  const deleteInbox = async (inbox: AgentMailInbox) => {
    if (!selectedWorkspaceId) return;
    if (
      !window.confirm(
        t("settings.channels.agentmail.confirmDeleteInbox", { name: inbox.email || inbox.inboxId }),
      )
    )
      return;
    await withBusy(`delete-${inbox.inboxId}`, async () => {
      await window.electronAPI.deleteAgentMailInbox({
        workspaceId: selectedWorkspaceId,
        inboxId: inbox.inboxId,
      });
      await loadWorkspace(selectedWorkspaceId);
    });
  };

  const createDomain = async () => {
    if (!selectedWorkspaceId || !domainForm.domain) return;
    await withBusy("create-domain", async () => {
      await window.electronAPI.createAgentMailDomain({
        workspaceId: selectedWorkspaceId,
        domain: domainForm.domain,
        feedbackEnabled: domainForm.feedbackEnabled,
      });
      setDomainForm({ domain: "", feedbackEnabled: true });
      await loadWorkspace(selectedWorkspaceId);
    });
  };

  const verifyDomain = async (domain: AgentMailDomain) => {
    if (!selectedWorkspaceId) return;
    await withBusy(`verify-${domain.domainId}`, async () => {
      await window.electronAPI.verifyAgentMailDomain({
        workspaceId: selectedWorkspaceId,
        domainId: domain.domainId,
      });
      await loadWorkspace(selectedWorkspaceId);
    });
  };

  const deleteDomain = async (domain: AgentMailDomain) => {
    if (!selectedWorkspaceId) return;
    if (
      !window.confirm(
        t("settings.channels.agentmail.confirmDeleteDomain", {
          name: domain.domain || domain.domainId,
        }),
      )
    )
      return;
    await withBusy(`delete-domain-${domain.domainId}`, async () => {
      await window.electronAPI.deleteAgentMailDomain({
        workspaceId: selectedWorkspaceId,
        domainId: domain.domainId,
      });
      await loadWorkspace(selectedWorkspaceId);
    });
  };

  const createListEntry = async () => {
    if (!selectedWorkspaceId || !listForm.entry) return;
    await withBusy("create-list-entry", async () => {
      await window.electronAPI.createAgentMailListEntry({
        workspaceId: selectedWorkspaceId,
        inboxId: selectedInboxId || undefined,
        direction: listForm.direction,
        listType: listForm.listType,
        entry: listForm.entry,
        reason: listForm.reason || undefined,
      });
      setListForm((current) => ({ ...current, entry: "", reason: "" }));
      await loadLists(selectedWorkspaceId, selectedInboxId || undefined);
    });
  };

  const deleteListEntry = async (entry: AgentMailListEntry) => {
    if (!selectedWorkspaceId) return;
    await withBusy(`delete-list-${entry.entry}`, async () => {
      await window.electronAPI.deleteAgentMailListEntry({
        workspaceId: selectedWorkspaceId,
        inboxId: entry.inboxId || undefined,
        direction: entry.direction,
        listType: entry.listType,
        entry: entry.entry,
      });
      await loadLists(selectedWorkspaceId, selectedInboxId || undefined);
    });
  };

  const createApiKey = async () => {
    if (!selectedWorkspaceId || !selectedInboxId) return;
    await withBusy("create-api-key", async () => {
      const result = await window.electronAPI.createAgentMailInboxApiKey({
        workspaceId: selectedWorkspaceId,
        inboxId: selectedInboxId,
        name: apiKeyName || undefined,
      });
      setCreatedApiKey(result.apiKey || null);
      setApiKeyName("");
      await loadApiKeys(selectedWorkspaceId, selectedInboxId);
    });
  };

  const deleteApiKey = async (apiKey: AgentMailApiKeySummary) => {
    if (!selectedWorkspaceId || !selectedInboxId) return;
    await withBusy(`delete-api-key-${apiKey.apiKeyId}`, async () => {
      await window.electronAPI.deleteAgentMailInboxApiKey({
        workspaceId: selectedWorkspaceId,
        inboxId: selectedInboxId,
        apiKeyId: apiKey.apiKeyId,
      });
      await loadApiKeys(selectedWorkspaceId, selectedInboxId);
    });
  };

  if (!settings) {
    return (
      <div className="settings-loading" lang={language}>
        {t("settings.channels.agentmail.loadingSettings")}
      </div>
    );
  }

  return (
    <div className="agentmail-settings" lang={language}>
      <div className="settings-section">
        <div className="settings-section-header">
          <h3>{t("settings.channels.common.connectHeading", { channel: "AgentMail" })}</h3>
          <div className="agentmail-header-actions">
            <button
              className="btn-secondary btn-sm"
              onClick={testConnection}
              disabled={busy !== null}
            >
              {busy === "test-connection"
                ? t("settings.channels.common.testing")
                : t("settings.channels.common.testConnection")}
            </button>
            <button className="btn-primary btn-sm" onClick={saveSettings} disabled={busy !== null}>
              {busy === "save-settings"
                ? t("settings.channels.common.saving")
                : t("settings.channels.common.save")}
            </button>
          </div>
        </div>
        <p className="settings-description">{t("settings.channels.agentmail.description")}</p>
        {error && (
          <p className="agentmail-message agentmail-message-error" role="alert">
            {error}
          </p>
        )}
        {!apiKeyConfigured && (
          <p className="agentmail-message">{t("settings.channels.agentmail.addApiKeyHint")}</p>
        )}
        {testResult && (
          <div className={`test-result ${testResult.success ? "success" : "error"}`}>
            <span>
              {testResult.success
                ? t("settings.channels.agentmail.connectionSummary", {
                    pods: formatCount(
                      testResult.podCount || 0,
                      t("settings.channels.agentmail.podOne"),
                      t("settings.channels.agentmail.podMany"),
                    ),
                    inboxes: formatCount(
                      testResult.inboxCount || 0,
                      t("settings.channels.agentmail.inboxOne"),
                      t("settings.channels.agentmail.inboxMany"),
                    ),
                  })
                : t("settings.channels.agentmail.connectionFailedDetail", {
                    error: testResult.error || t("settings.channels.agentmail.unknownError"),
                  })}
            </span>
          </div>
        )}
        {createdApiKey && (
          <p className="agentmail-message">
            {t("settings.channels.agentmail.newInboxKeyLabel")} <code>{createdApiKey}</code>{" "}
            {t("settings.channels.agentmail.shownOnceOnly")}
          </p>
        )}
        <div className="agentmail-toggles">
          <label className="agentmail-toggle-row">
            <span>{t("settings.channels.agentmail.enableAgentMail")}</span>
            <span className="settings-toggle">
              <input
                type="checkbox"
                checked={settings.enabled}
                onChange={(event) => setSettings({ ...settings, enabled: event.target.checked })}
              />
              <span className="toggle-slider" />
            </span>
          </label>
          <label className="agentmail-toggle-row">
            <span>{t("settings.channels.agentmail.enableRealtimeSync")}</span>
            <span className="settings-toggle">
              <input
                type="checkbox"
                checked={Boolean(settings.realtimeEnabled)}
                onChange={(event) =>
                  setSettings({ ...settings, realtimeEnabled: event.target.checked })
                }
              />
              <span className="toggle-slider" />
            </span>
          </label>
        </div>
        <div className="settings-form-grid two-columns agentmail-fields">
          <label className="settings-field agentmail-field-full">
            <span>{t("settings.channels.agentmail.orgApiKey")}</span>
            <input
              className="settings-input"
              type="password"
              value={settings.apiKey || ""}
              onChange={(event) => setSettings({ ...settings, apiKey: event.target.value })}
              placeholder="am_..."
            />
          </label>
          <label className="settings-field">
            <span>{t("settings.channels.common.baseUrl")}</span>
            <input
              className="settings-input"
              type="text"
              value={settings.baseUrl || ""}
              onChange={(event) => setSettings({ ...settings, baseUrl: event.target.value })}
              placeholder="https://api.agentmail.to/v0"
            />
          </label>
          <label className="settings-field">
            <span>{t("settings.channels.agentmail.webSocketUrl")}</span>
            <input
              className="settings-input"
              type="text"
              value={settings.websocketUrl || ""}
              onChange={(event) => setSettings({ ...settings, websocketUrl: event.target.value })}
              placeholder="wss://api.agentmail.to/v0/websocket"
            />
          </label>
          <label className="settings-field">
            <span>{t("settings.channels.agentmail.timeoutMs")}</span>
            <input
              className="settings-input"
              type="number"
              value={settings.timeoutMs || DEFAULT_TIMEOUT_MS}
              onChange={(event) =>
                setSettings({
                  ...settings,
                  timeoutMs: Number(event.target.value) || DEFAULT_TIMEOUT_MS,
                })
              }
            />
          </label>
        </div>
        <p className="agentmail-status-line">
          {t("settings.channels.common.status")}{" "}
          {status?.connected
            ? t("settings.channels.common.connected")
            : t("settings.channels.agentmail.notConnected")}{" "}
          · {t("settings.channels.agentmail.realtimeLabel")}{" "}
          {status?.connectionState
            ? channelStatusLabel(t, status.connectionState)
            : t("settings.channels.agentmail.disconnectedFallback")}{" "}
          · {t("settings.channels.agentmail.lastEventLabel")}{" "}
          {formatTimestamp(status?.lastEventAt, t("settings.channels.agentmail.never"))}
        </p>
      </div>

      <div className="settings-section">
        <div className="settings-section-header">
          <h3>{t("settings.channels.agentmail.workspacePodHeading")}</h3>
          <button
            className="btn-secondary btn-sm"
            onClick={refreshWorkspace}
            disabled={!selectedWorkspaceId || busy !== null}
          >
            {busy === "refresh-workspace"
              ? t("settings.channels.agentmail.refreshing")
              : t("settings.channels.agentmail.refreshWorkspace")}
          </button>
        </div>
        <div className="settings-form-grid two-columns agentmail-fields">
          <label className="settings-field">
            <span>{t("settings.channels.agentmail.workspace")}</span>
            <select
              className="settings-select"
              value={selectedWorkspaceId}
              onChange={(event) => setSelectedWorkspaceId(event.target.value)}
            >
              {workspaces.map((workspace) => (
                <option key={workspace.id} value={workspace.id}>
                  {workspace.name}
                </option>
              ))}
            </select>
          </label>
          <div className="settings-field">
            <span>{t("settings.channels.agentmail.boundPod")}</span>
            <div className={`agentmail-readonly${binding ? "" : " is-empty"}`}>
              {binding
                ? `${binding.podName || binding.podId} (${binding.podId})`
                : t("settings.channels.agentmail.notBound")}
            </div>
          </div>
          <label className="settings-field">
            <span>{t("settings.channels.agentmail.bindExistingPod")}</span>
            <select
              className="settings-select"
              value={workspacePodChoice}
              onChange={(event) => setWorkspacePodChoice(event.target.value)}
            >
              <option value="">
                {apiKeyConfigured
                  ? t("settings.channels.agentmail.selectPod")
                  : t("settings.channels.agentmail.addApiKeyToListPods")}
              </option>
              {pods.map((pod) => (
                <option key={pod.podId} value={pod.podId}>
                  {pod.name || pod.podId}
                </option>
              ))}
            </select>
          </label>
          <label className="settings-field">
            <span>{t("settings.channels.agentmail.newPodName")}</span>
            <input
              className="settings-input"
              type="text"
              value={workspacePodName}
              onChange={(event) => setWorkspacePodName(event.target.value)}
              placeholder={t("settings.channels.agentmail.newPodNamePlaceholder")}
            />
          </label>
        </div>
        <div className="settings-actions">
          <button
            className="btn-secondary btn-sm"
            onClick={bindWorkspacePod}
            disabled={!workspacePodChoice || busy !== null}
          >
            {busy === "bind-pod"
              ? t("settings.channels.agentmail.binding")
              : t("settings.channels.agentmail.bindPod")}
          </button>
          <button
            className="btn-primary btn-sm"
            onClick={createWorkspacePod}
            disabled={!selectedWorkspaceId || busy !== null}
          >
            {busy === "create-pod"
              ? t("settings.channels.agentmail.creating")
              : t("settings.channels.agentmail.createPod")}
          </button>
        </div>
      </div>

      <div className="settings-section">
        <div className="settings-section-header">
          <h3>{t("settings.channels.agentmail.inboxesHeading")}</h3>
        </div>
        <p className="settings-description">
          {renderRichTemplate(t("settings.channels.agentmail.inboxesDescription"), {
            provider: <code>agentmail</code>,
          })}
        </p>
        <div className="settings-form-grid two-columns agentmail-fields">
          <label className="settings-field">
            <span>{t("settings.channels.agentmail.username")}</span>
            <input
              className="settings-input"
              type="text"
              value={inboxForm.username}
              onChange={(event) => setInboxForm({ ...inboxForm, username: event.target.value })}
              placeholder="support"
            />
          </label>
          <label className="settings-field">
            <span>{t("settings.channels.agentmail.domain")}</span>
            <input
              className="settings-input"
              type="text"
              value={inboxForm.domain}
              onChange={(event) => setInboxForm({ ...inboxForm, domain: event.target.value })}
              placeholder="example.com"
            />
          </label>
          <label className="settings-field">
            <span>{t("settings.channels.agentmail.displayName")}</span>
            <input
              className="settings-input"
              type="text"
              value={inboxForm.displayName}
              onChange={(event) => setInboxForm({ ...inboxForm, displayName: event.target.value })}
              placeholder={t("settings.channels.agentmail.displayNamePlaceholder")}
            />
          </label>
        </div>
        <div className="settings-actions">
          <button
            className="btn-primary btn-sm"
            onClick={createInbox}
            disabled={!binding || busy !== null}
          >
            {busy === "create-inbox"
              ? t("settings.channels.agentmail.creating")
              : t("settings.channels.agentmail.createInbox")}
          </button>
        </div>
        <div className="agentmail-item-list">
          {inboxes.map((inbox) => (
            <div
              key={inbox.inboxId}
              className={`agentmail-item${selectedInboxId === inbox.inboxId ? " is-selected" : ""}`}
            >
              <div className="agentmail-item-main">
                <div className="agentmail-item-title">
                  {inbox.displayName || inbox.email || inbox.inboxId}
                </div>
                <div className="agentmail-item-meta">{inbox.inboxId}</div>
              </div>
              <div className="agentmail-item-actions">
                <button
                  className="btn-secondary btn-sm"
                  onClick={() => renameInbox(inbox)}
                  disabled={busy !== null}
                >
                  {t("settings.channels.agentmail.rename")}
                </button>
                <button
                  className="btn-secondary btn-sm"
                  onClick={() => setSelectedInboxId(inbox.inboxId)}
                >
                  {selectedInboxId === inbox.inboxId
                    ? t("settings.channels.agentmail.selected")
                    : t("settings.channels.agentmail.manage")}
                </button>
                <button
                  className="btn-secondary btn-sm"
                  onClick={() => deleteInbox(inbox)}
                  disabled={busy !== null}
                >
                  {t("settings.channels.common.delete")}
                </button>
              </div>
            </div>
          ))}
          {inboxes.length === 0 && (
            <p className="agentmail-empty">{t("settings.channels.agentmail.noInboxes")}</p>
          )}
        </div>
      </div>

      <div className="settings-section">
        <div className="settings-section-header">
          <h3>{t("settings.channels.agentmail.domainsHeading")}</h3>
        </div>
        <div className="settings-form-grid two-columns agentmail-fields">
          <label className="settings-field">
            <span>{t("settings.channels.agentmail.domain")}</span>
            <input
              className="settings-input"
              type="text"
              value={domainForm.domain}
              onChange={(event) => setDomainForm({ ...domainForm, domain: event.target.value })}
              placeholder="example.com"
            />
          </label>
          <label className="agentmail-toggle-row agentmail-toggle-inline">
            <span>{t("settings.channels.agentmail.feedbackEnabled")}</span>
            <span className="settings-toggle">
              <input
                type="checkbox"
                checked={domainForm.feedbackEnabled}
                onChange={(event) =>
                  setDomainForm({ ...domainForm, feedbackEnabled: event.target.checked })
                }
              />
              <span className="toggle-slider" />
            </span>
          </label>
        </div>
        <div className="settings-actions">
          <button
            className="btn-primary btn-sm"
            onClick={createDomain}
            disabled={!binding || busy !== null}
          >
            {busy === "create-domain"
              ? t("settings.channels.agentmail.creating")
              : t("settings.channels.agentmail.createDomain")}
          </button>
        </div>
        <div className="agentmail-item-list">
          {domains.map((domain) => (
            <div key={domain.domainId} className="agentmail-item">
              <div className="agentmail-item-main">
                <div className="agentmail-item-title">
                  {domain.domain}{" "}
                  <span className="agentmail-item-meta">
                    ({domain.status || t("settings.channels.agentmail.unknownStatus")})
                  </span>
                </div>
                {domain.records.length > 0 && (
                  <div className="agentmail-records">
                    {domain.records.map((record, index) => (
                      <div key={`${domain.domainId}-${index}`} className="agentmail-item-meta">
                        {record.type} {record.name} → {record.value}{" "}
                        {record.status ? `(${record.status})` : ""}
                      </div>
                    ))}
                  </div>
                )}
              </div>
              <div className="agentmail-item-actions">
                <button
                  className="btn-secondary btn-sm"
                  onClick={() => verifyDomain(domain)}
                  disabled={busy !== null}
                >
                  {t("settings.channels.agentmail.verify")}
                </button>
                <button
                  className="btn-secondary btn-sm"
                  onClick={() => deleteDomain(domain)}
                  disabled={busy !== null}
                >
                  {t("settings.channels.common.delete")}
                </button>
              </div>
            </div>
          ))}
          {domains.length === 0 && (
            <p className="agentmail-empty">{t("settings.channels.agentmail.noDomains")}</p>
          )}
        </div>
      </div>

      <div className="settings-section">
        <div className="settings-section-header">
          <h3>{t("settings.channels.agentmail.listsAndKeysHeading")}</h3>
        </div>
        <div className="settings-form-grid two-columns agentmail-fields">
          <label className="settings-field">
            <span>{t("settings.channels.agentmail.inboxScope")}</span>
            <select
              className="settings-select"
              value={selectedInboxId}
              onChange={(event) => setSelectedInboxId(event.target.value)}
            >
              <option value="">{t("settings.channels.agentmail.organizationScope")}</option>
              {inboxes.map((inbox) => (
                <option key={inbox.inboxId} value={inbox.inboxId}>
                  {inbox.email || inbox.inboxId}
                </option>
              ))}
            </select>
          </label>
          <label className="settings-field">
            <span>{t("settings.channels.agentmail.direction")}</span>
            <select
              className="settings-select"
              value={listForm.direction}
              onChange={(event) =>
                setListForm({
                  ...listForm,
                  direction: event.target.value as AgentMailListEntry["direction"],
                })
              }
            >
              <option value="receive">{t("settings.channels.agentmail.receive")}</option>
              <option value="reply">{t("settings.channels.agentmail.reply")}</option>
              <option value="send">{t("settings.channels.agentmail.send")}</option>
            </select>
          </label>
          <label className="settings-field">
            <span>{t("settings.channels.agentmail.type")}</span>
            <select
              className="settings-select"
              value={listForm.listType}
              onChange={(event) =>
                setListForm({
                  ...listForm,
                  listType: event.target.value as AgentMailListEntry["listType"],
                })
              }
            >
              <option value="allow">{t("settings.channels.agentmail.allow")}</option>
              <option value="block">{t("settings.channels.agentmail.block")}</option>
            </select>
          </label>
          <label className="settings-field">
            <span>{t("settings.channels.agentmail.entry")}</span>
            <input
              className="settings-input"
              type="text"
              value={listForm.entry}
              onChange={(event) => setListForm({ ...listForm, entry: event.target.value })}
              placeholder={t("settings.channels.agentmail.entryPlaceholder")}
            />
          </label>
          <label className="settings-field">
            <span>{t("settings.channels.agentmail.reason")}</span>
            <input
              className="settings-input"
              type="text"
              value={listForm.reason}
              onChange={(event) => setListForm({ ...listForm, reason: event.target.value })}
              placeholder={t("settings.channels.agentmail.optionalPlaceholder")}
            />
          </label>
        </div>
        <div className="settings-actions">
          <button className="btn-primary btn-sm" onClick={createListEntry} disabled={busy !== null}>
            {busy === "create-list-entry"
              ? t("settings.channels.common.saving")
              : t("settings.channels.agentmail.addListEntry")}
          </button>
        </div>
        <div className="agentmail-item-list">
          {listEntries.map((entry) => (
            <div
              key={`${entry.inboxId || "org"}:${entry.direction}:${entry.listType}:${entry.entry}`}
              className="agentmail-item"
            >
              <div className="agentmail-item-main">
                <div className="agentmail-item-title">
                  {entry.entry}{" "}
                  <span className="agentmail-item-meta">
                    ({entry.direction}/{entry.listType})
                  </span>
                </div>
                {entry.reason && <div className="agentmail-item-meta">{entry.reason}</div>}
              </div>
              <div className="agentmail-item-actions">
                <button
                  className="btn-secondary btn-sm"
                  onClick={() => deleteListEntry(entry)}
                  disabled={busy !== null}
                >
                  {t("settings.channels.common.delete")}
                </button>
              </div>
            </div>
          ))}
          {listEntries.length === 0 && (
            <p className="agentmail-empty">
              {apiKeyConfigured
                ? t("settings.channels.agentmail.noListEntries")
                : t("settings.channels.agentmail.addApiKeyToManageLists")}
            </p>
          )}
        </div>

        <div className="agentmail-subsection">
          <div className="settings-form-grid two-columns agentmail-fields">
            <label className="settings-field">
              <span>{t("settings.channels.agentmail.newInboxApiKeyName")}</span>
              <input
                className="settings-input"
                type="text"
                value={apiKeyName}
                onChange={(event) => setApiKeyName(event.target.value)}
                placeholder="support-agent-key"
              />
            </label>
          </div>
          <div className="settings-actions">
            <button
              className="btn-primary btn-sm"
              onClick={createApiKey}
              disabled={!selectedInboxId || busy !== null}
            >
              {busy === "create-api-key"
                ? t("settings.channels.agentmail.creating")
                : t("settings.channels.agentmail.createInboxApiKey")}
            </button>
          </div>
          <div className="agentmail-item-list">
            {apiKeys.map((apiKey) => (
              <div key={apiKey.apiKeyId} className="agentmail-item">
                <div className="agentmail-item-main">
                  <div className="agentmail-item-title">{apiKey.name || apiKey.prefix}</div>
                  <div className="agentmail-item-meta">
                    {apiKey.prefix} ·{" "}
                    {formatTimestamp(apiKey.createdAt, t("settings.channels.agentmail.never"))}
                  </div>
                </div>
                <div className="agentmail-item-actions">
                  <button
                    className="btn-secondary btn-sm"
                    onClick={() => deleteApiKey(apiKey)}
                    disabled={busy !== null}
                  >
                    {t("settings.channels.common.delete")}
                  </button>
                </div>
              </div>
            ))}
            {selectedInboxId && apiKeys.length === 0 && (
              <p className="agentmail-empty">
                {apiKeyConfigured
                  ? t("settings.channels.agentmail.noInboxApiKeys")
                  : t("settings.channels.agentmail.addApiKeyToManageInboxKeys")}
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
