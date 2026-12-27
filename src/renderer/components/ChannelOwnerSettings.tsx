import { GatewayContextAccessSettings } from "./GatewayContextAccessSettings";
import { useEffect, useState } from "react";
import type { ChannelData, ChannelUserData } from "../../shared/types";
import { validateGatewayOwnerIds } from "../../shared/gateway-owner-ids";
import { useTranslation } from "../i18n/useTranslation";
import { getLanguage } from "../i18n";
import { translate } from "../i18n/catalog";

interface ChannelOwnerSettingsProps {
  channel: Pick<ChannelData, "id" | "type" | "config">;
  /** Known channel users; each allowed one gets a "This is me" shortcut. */
  users?: ChannelUserData[];
  /** Called with the channel config after a successful save. */
  onSaved?: (config: NonNullable<ChannelData["config"]>) => void;
}

function storedOwnerIds(config: ChannelData["config"]): string[] {
  const value = config?.ownerUserIds;
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === "string")
    : [];
}

/**
 * "Your account IDs on this channel" (`ownerUserIds`, audit SEC-16). Only a direct message
 * from one of these accounts counts as you: it can teach CoWork facts about you and your
 * preferences. Messages from anyone else, and every group message, are kept as third-party
 * information.
 */
export function ChannelOwnerSettings({ channel, users = [], onSaved }: ChannelOwnerSettingsProps) {
  const { t, language } = useTranslation();
  const saved = storedOwnerIds(channel.config);
  const savedText = saved.join("\n");
  const [text, setText] = useState(savedText);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setText(savedText);
    setError(null);
  }, [channel.id, savedText]);

  const save = async (ids: string[]) => {
    setSaving(true);
    setError(null);
    try {
      await window.electronAPI.updateGatewayChannel({
        id: channel.id,
        config: { ownerUserIds: ids },
      });
      setText(ids.join("\n"));
      onSaved?.({ ...channel.config, ownerUserIds: ids });
    } catch (saveError) {
      setError(
        saveError instanceof Error
          ? saveError.message
          : translate(getLanguage(), "settings.channels.owner.saveFailed"),
      );
    } finally {
      setSaving(false);
    }
  };

  const handleSave = async () => {
    const result = validateGatewayOwnerIds(text);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    await save(result.ids);
  };

  const markAsMe = async (channelUserId: string) => {
    if (saved.includes(channelUserId)) return;
    const result = validateGatewayOwnerIds([...saved, channelUserId]);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    await save(result.ids);
  };

  const removeOwner = async (channelUserId: string) => {
    await save(saved.filter((id) => id !== channelUserId));
  };

  const knownUsers = users.filter((user) => !user.channelUserId.startsWith("pending_"));
  const hasChanges = text.trim() !== savedText.trim();

  return (
    <>
      <GatewayContextAccessSettings channelId={channel.id} />
      <div className="settings-section" lang={language}>
        <h4>{t("settings.channels.owner.heading")}</h4>
        <p className="settings-description">{t("settings.channels.owner.description")}</p>
        <div className="settings-field">
          <label htmlFor={`owner-ids-${channel.id}`}>
            {t("settings.channels.owner.accountIdsLabel")}
          </label>
          <textarea
            id={`owner-ids-${channel.id}`}
            className="settings-input"
            rows={2}
            value={text}
            onChange={(event) => {
              setText(event.target.value);
              setError(null);
            }}
            placeholder={t("settings.channels.owner.oneIdPerLine")}
          />
          <p className="settings-hint">
            {(() => {
              switch (channel.type) {
                case "telegram":
                  return t("settings.channels.owner.hint.telegram");
                case "slack":
                  return t("settings.channels.owner.hint.slack");
                case "discord":
                  return t("settings.channels.owner.hint.discord");
                case "whatsapp":
                  return t("settings.channels.owner.hint.whatsapp");
                case "imessage":
                case "bluebubbles":
                case "signal":
                  return t("settings.channels.owner.hint.phone");
                case "matrix":
                  return t("settings.channels.owner.hint.matrix");
                case "googlechat":
                  return t("settings.channels.owner.hint.googlechat");
                default:
                  return t("settings.channels.owner.hint.default");
              }
            })()}
          </p>
          {error ? (
            <p className="settings-error" role="alert">
              {error}
            </p>
          ) : null}
        </div>
        {hasChanges ? (
          <button className="button-primary" onClick={handleSave} disabled={saving}>
            {saving
              ? t("settings.channels.common.saving")
              : t("settings.channels.owner.saveAccountIds")}
          </button>
        ) : null}

        {knownUsers.length > 0 ? (
          <div className="users-list">
            {knownUsers.map((user) => {
              const isOwner = saved.includes(user.channelUserId);
              return (
                <div key={user.id} className="user-item">
                  <div className="user-info">
                    <span className="user-name">{user.displayName}</span>
                    <span className="user-username">
                      <code>{user.channelUserId}</code>
                    </span>
                    {isOwner ? (
                      <span className="user-status allowed">
                        {t("settings.channels.owner.you")}
                      </span>
                    ) : null}
                  </div>
                  <button
                    className="button-small button-secondary"
                    disabled={saving}
                    onClick={() =>
                      isOwner ? removeOwner(user.channelUserId) : markAsMe(user.channelUserId)
                    }
                  >
                    {isOwner
                      ? t("settings.channels.owner.notMe")
                      : t("settings.channels.owner.thisIsMe")}
                  </button>
                </div>
              );
            })}
          </div>
        ) : null}
      </div>
    </>
  );
}
