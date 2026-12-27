import { useState, useEffect } from "react";
import { useTranslation } from "../i18n/useTranslation";

type AgentRoleOption = {
  id: string;
  name: string;
  displayName?: string;
};

interface ResearchChannelsSettingsProps {
  channelId: string;
  channelConfig: Record<string, unknown>;
  onConfigChange: (config: Record<string, unknown>) => Promise<void>;
  channelType: "telegram" | "whatsapp";
}

export function ResearchChannelsSettings({
  channelId,
  channelConfig,
  onConfigChange,
  channelType,
}: ResearchChannelsSettingsProps) {
  const { t, language } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const [researchChatIds, setResearchChatIds] = useState("");
  const [researchAgentRoleId, setResearchAgentRoleId] = useState("");
  const [agentRoles, setAgentRoles] = useState<AgentRoleOption[]>([]);
  const [saving, setSaving] = useState(false);

  const ids = (channelConfig.researchChatIds as string[] | undefined) ?? [];
  const roleId = (channelConfig.researchAgentRoleId as string | undefined) ?? "";

  useEffect(() => {
    setResearchChatIds(ids.join("\n"));
    setResearchAgentRoleId(roleId);
  }, [channelId, channelConfig.researchChatIds, channelConfig.researchAgentRoleId]);

  useEffect(() => {
    window.electronAPI
      .getAgentRoles?.(false)
      .then((roles) => setAgentRoles(roles ?? []))
      .catch(() => setAgentRoles([]));
  }, []);

  const handleSave = async () => {
    const parsed = researchChatIds
      .split(/[\n,]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    try {
      setSaving(true);
      await onConfigChange({
        ...channelConfig,
        researchChatIds: parsed,
        researchAgentRoleId: researchAgentRoleId.trim() || undefined,
      });
    } catch (error) {
      console.error("Failed to save research channels:", error);
    } finally {
      setSaving(false);
    }
  };

  const hasChanges = researchChatIds !== ids.join("\n") || researchAgentRoleId !== roleId;

  return (
    <div className="settings-section" lang={language}>
      <h4
        className="settings-collapsible-header"
        onClick={() => setExpanded(!expanded)}
        style={{ cursor: "pointer", userSelect: "none" }}
      >
        {t("settings.channels.research.heading")}{" "}
        <span className="collapsible-arrow">{expanded ? "▼" : "▶"}</span>
      </h4>
      {expanded && (
        <>
          <p className="settings-description">
            {t("settings.channels.research.descriptionBefore")} <code>channel_list_chats</code>{" "}
            {t("settings.channels.research.descriptionAfter")}
          </p>
          <div className="settings-field">
            <label>{t("settings.channels.research.researchChatIds")}</label>
            <textarea
              className="settings-input"
              placeholder={
                channelType === "telegram"
                  ? "-1001234567890\n-1009876543210"
                  : "120363012345678@g.us"
              }
              value={researchChatIds}
              onChange={(e) => setResearchChatIds(e.target.value)}
              rows={4}
              style={{ fontFamily: "monospace", fontSize: "12px" }}
            />
            <p className="settings-hint">
              {t("settings.channels.research.hintBefore")} <code>-1001234567890</code>
              {t("settings.channels.research.hintMiddle")} <code>120363012345678@g.us</code>
              {t("settings.channels.research.hintAfter")}
            </p>
          </div>
          <div className="settings-field">
            <label>{t("settings.channels.research.researchAgent")}</label>
            <select
              className="settings-select"
              value={researchAgentRoleId}
              onChange={(e) => setResearchAgentRoleId(e.target.value)}
            >
              <option value="">{t("settings.channels.research.defaultAgent")}</option>
              {agentRoles.map((role) => (
                <option key={role.id} value={role.id}>
                  {role.displayName || role.name}
                </option>
              ))}
            </select>
            <p className="settings-hint">{t("settings.channels.research.agentHint")}</p>
          </div>
          {hasChanges && (
            <button className="button-primary" onClick={handleSave} disabled={saving}>
              {saving
                ? t("settings.channels.common.saving")
                : t("settings.channels.research.saveResearchSettings")}
            </button>
          )}
        </>
      )}
    </div>
  );
}
