import { useCallback, useEffect, useMemo, useState } from "react";
import type { AgentRoleData } from "../../electron/preload";
import type { ChannelSpecialization, Workspace } from "../../shared/types";
import { useTranslation } from "../i18n/useTranslation";
import { getLanguage } from "../i18n";
import { translate } from "../i18n/catalog";

const DEFAULT_TOOL_RESTRICTIONS = [
  "group:memory",
  "group:system",
  "group:network",
  "group:destructive",
];

interface ChannelSpecializationSettingsProps {
  channelId: string;
}

type ChatOption = { chatId: string; lastTimestamp: number };
type AgentRole = AgentRoleData;

function formatChatLabel(chat: ChatOption): string {
  const date = chat.lastTimestamp ? new Date(chat.lastTimestamp).toLocaleString() : "";
  return date ? `${chat.chatId} - ${date}` : chat.chatId;
}

function scopeKey(chatId?: string, threadId?: string): string {
  return `${chatId || ""}::${threadId || ""}`;
}

export function ChannelSpecializationSettings({ channelId }: ChannelSpecializationSettingsProps) {
  const { t, language } = useTranslation();
  const [specializations, setSpecializations] = useState<ChannelSpecialization[]>([]);
  const [chats, setChats] = useState<ChatOption[]>([]);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [agentRoles, setAgentRoles] = useState<AgentRole[]>([]);
  const [selectedId, setSelectedId] = useState<string>("");
  const [chatId, setChatId] = useState("");
  const [threadId, setThreadId] = useState("");
  const [name, setName] = useState("");
  const [workspaceId, setWorkspaceId] = useState("");
  const [agentRoleId, setAgentRoleId] = useState("");
  const [systemGuidance, setSystemGuidance] = useState("");
  const [toolRestrictions, setToolRestrictions] = useState<string[]>([]);
  const [allowSharedContextMemory, setAllowSharedContextMemory] = useState(false);
  const [enabled, setEnabled] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The editor stays collapsed until the user creates or picks a specialization.
  const [formOpen, setFormOpen] = useState(false);

  const selected = useMemo(
    () => specializations.find((item) => item.id === selectedId) || null,
    [selectedId, specializations],
  );

  const load = useCallback(async () => {
    const [nextSpecializations, nextChats, nextWorkspaces, nextRoles] = await Promise.all([
      window.electronAPI.listChannelSpecializations(channelId),
      window.electronAPI.getGatewayChats(channelId),
      window.electronAPI.listWorkspaces(),
      window.electronAPI.getAgentRoles(true),
    ]);
    setSpecializations(nextSpecializations);
    setChats(nextChats);
    setWorkspaces(nextWorkspaces);
    setAgentRoles(nextRoles.filter((role: AgentRole) => role.isActive !== false));
  }, [channelId]);

  useEffect(() => {
    void load().catch((err) => {
      console.error("Failed to load channel specializations:", err);
      setError(
        err instanceof Error
          ? err.message
          : translate(getLanguage(), "settings.channels.specialization.loadFailed"),
      );
    });
  }, [load]);

  useEffect(() => {
    if (!selected) return;
    setChatId(selected.chatId || "");
    setThreadId(selected.threadId || "");
    setName(selected.name || "");
    setWorkspaceId(selected.workspaceId || "");
    setAgentRoleId(selected.agentRoleId || "");
    setSystemGuidance(selected.systemGuidance || "");
    setToolRestrictions(selected.toolRestrictions || []);
    setAllowSharedContextMemory(selected.allowSharedContextMemory);
    setEnabled(selected.enabled);
  }, [selected]);

  const resetForm = () => {
    setSelectedId("");
    setChatId("");
    setThreadId("");
    setName("");
    setWorkspaceId("");
    setAgentRoleId("");
    setSystemGuidance("");
    setToolRestrictions([]);
    setAllowSharedContextMemory(false);
    setEnabled(true);
    setError(null);
    setFormOpen(false);
  };

  const toggleRestriction = (restriction: string) => {
    setToolRestrictions((current) =>
      current.includes(restriction)
        ? current.filter((item) => item !== restriction)
        : [...current, restriction],
    );
  };

  const handleSave = async () => {
    try {
      setSaving(true);
      setError(null);
      const payload = {
        chatId: chatId.trim() || undefined,
        threadId: threadId.trim() || undefined,
        name: name.trim() || undefined,
        workspaceId: workspaceId || undefined,
        agentRoleId: agentRoleId || undefined,
        systemGuidance: systemGuidance.trim() || undefined,
        toolRestrictions,
        allowSharedContextMemory,
        enabled,
      };
      if (selectedId) {
        await window.electronAPI.updateChannelSpecialization({
          id: selectedId,
          ...payload,
          chatId: payload.chatId ?? null,
          threadId: payload.threadId ?? null,
          name: payload.name ?? null,
          workspaceId: payload.workspaceId ?? null,
          agentRoleId: payload.agentRoleId ?? null,
          systemGuidance: payload.systemGuidance ?? null,
        });
      } else {
        await window.electronAPI.createChannelSpecialization({
          channelId,
          ...payload,
        });
      }
      await load();
      resetForm();
    } catch (err) {
      console.error("Failed to save channel specialization:", err);
      setError(
        err instanceof Error
          ? err.message
          : translate(getLanguage(), "settings.channels.specialization.saveFailed"),
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!selectedId) return;
    try {
      setSaving(true);
      setError(null);
      await window.electronAPI.deleteChannelSpecialization(selectedId);
      await load();
      resetForm();
    } catch (err) {
      console.error("Failed to delete channel specialization:", err);
      setError(
        err instanceof Error
          ? err.message
          : translate(getLanguage(), "settings.channels.specialization.deleteFailed"),
      );
    } finally {
      setSaving(false);
    }
  };

  const targetScope = scopeKey(chatId.trim(), threadId.trim());
  const duplicateScope = specializations.some(
    (item) => item.id !== selectedId && scopeKey(item.chatId, item.threadId) === targetScope,
  );

  return (
    <div className="settings-section" lang={language}>
      <h4>{t("settings.channels.specialization.heading")}</h4>
      <p className="settings-description">{t("settings.channels.specialization.description")}</p>

      {specializations.length > 0 && (
        <div className="settings-field">
          <label>{t("settings.channels.specialization.existingSpecialization")}</label>
          <select
            className="settings-select"
            value={selectedId}
            onChange={(event) => {
              setSelectedId(event.target.value);
              setFormOpen(Boolean(event.target.value));
            }}
          >
            <option value="">{t("settings.channels.specialization.chooseToEdit")}</option>
            {specializations.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name ||
                  item.threadId ||
                  item.chatId ||
                  t("settings.channels.specialization.channelDefault")}
                {!item.enabled ? t("settings.channels.specialization.disabledSuffix") : ""}
              </option>
            ))}
          </select>
        </div>
      )}

      {formOpen ? (
        <>
          <div className="settings-field">
            <label>{t("settings.channels.specialization.chatOrGroup")}</label>
            <select
              className="settings-select"
              value={chatId}
              onChange={(event) => setChatId(event.target.value)}
            >
              <option value="">{t("settings.channels.specialization.wholeChannelDefault")}</option>
              {chats.map((chat) => (
                <option key={chat.chatId} value={chat.chatId}>
                  {formatChatLabel(chat)}
                </option>
              ))}
            </select>
            <input
              className="settings-input"
              value={chatId}
              onChange={(event) => setChatId(event.target.value)}
              placeholder={t("settings.channels.specialization.pasteChatId")}
            />
          </div>

          <div className="settings-field">
            <label>{t("settings.channels.specialization.topicId")}</label>
            <input
              className="settings-input"
              value={threadId}
              onChange={(event) => setThreadId(event.target.value)}
              placeholder={t("settings.channels.specialization.optionalTopicId")}
            />
          </div>

          <div className="settings-field">
            <label>{t("settings.channels.specialization.displayName")}</label>
            <input
              className="settings-input"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder={t("settings.channels.specialization.displayNamePlaceholder")}
            />
          </div>

          <div className="settings-field">
            <label>{t("settings.channels.specialization.workspace")}</label>
            <select
              className="settings-select"
              value={workspaceId}
              onChange={(event) => setWorkspaceId(event.target.value)}
            >
              <option value="">{t("settings.channels.specialization.channelDefault")}</option>
              {workspaces.map((workspace) => (
                <option key={workspace.id} value={workspace.id}>
                  {workspace.name}
                </option>
              ))}
            </select>
          </div>

          <div className="settings-field">
            <label>{t("settings.channels.specialization.agentRole")}</label>
            <select
              className="settings-select"
              value={agentRoleId}
              onChange={(event) => setAgentRoleId(event.target.value)}
            >
              <option value="">{t("settings.channels.specialization.channelDefault")}</option>
              {agentRoles.map((role) => (
                <option key={role.id} value={role.id}>
                  {role.displayName || role.name}
                </option>
              ))}
            </select>
          </div>

          <div className="settings-field">
            <label>{t("settings.channels.specialization.guidance")}</label>
            <textarea
              className="settings-textarea"
              value={systemGuidance}
              onChange={(event) => setSystemGuidance(event.target.value)}
              placeholder={t("settings.channels.specialization.guidancePlaceholder")}
              rows={4}
            />
          </div>

          <div className="settings-field">
            <label>{t("settings.channels.specialization.toolRestrictions")}</label>
            <div className="checkbox-group">
              {DEFAULT_TOOL_RESTRICTIONS.map((restriction) => (
                <label key={restriction} className="settings-checkbox">
                  <input
                    type="checkbox"
                    checked={toolRestrictions.includes(restriction)}
                    onChange={() => toggleRestriction(restriction)}
                  />
                  {restriction}
                </label>
              ))}
            </div>
          </div>

          <label className="settings-checkbox">
            <input
              type="checkbox"
              checked={allowSharedContextMemory}
              onChange={(event) => setAllowSharedContextMemory(event.target.checked)}
            />
            {t("settings.channels.specialization.sharedMemory")}
          </label>

          <label className="settings-checkbox">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(event) => setEnabled(event.target.checked)}
            />
            {t("settings.channels.specialization.enabled")}
          </label>

          {duplicateScope && (
            <p className="settings-hint warning">
              {t("settings.channels.specialization.replaceHint")}
            </p>
          )}
          {error && <p className="settings-hint warning">{error}</p>}

          <div className="settings-actions">
            <button className="button-primary" onClick={handleSave} disabled={saving}>
              {saving
                ? t("settings.channels.common.saving")
                : selectedId
                  ? t("settings.channels.specialization.update")
                  : t("settings.channels.specialization.save")}
            </button>
            {selectedId && (
              <button className="button-danger" onClick={handleDelete} disabled={saving}>
                {t("settings.channels.common.delete")}
              </button>
            )}
            <button className="button-secondary" onClick={resetForm} disabled={saving}>
              {t("settings.channels.common.cancel")}
            </button>
          </div>
        </>
      ) : (
        <button
          className="button-secondary button-small settings-collapsed-trigger"
          onClick={() => {
            resetForm();
            setFormOpen(true);
          }}
          aria-expanded={false}
        >
          {t("settings.channels.specialization.create")}
        </button>
      )}
    </div>
  );
}

export default ChannelSpecializationSettings;
