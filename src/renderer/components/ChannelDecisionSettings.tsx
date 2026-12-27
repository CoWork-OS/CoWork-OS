import { useEffect, useRef, useState } from "react";
import {
  channelDecisionEnableError,
  saveChannelDecisionSetting,
  type DecisionSettingsChannel,
} from "./channel-decision-settings";
import { useTranslation } from "../i18n/useTranslation";
import { getLanguage } from "../i18n";
import { translate } from "../i18n/catalog";

interface Props {
  channel: DecisionSettingsChannel;
  onSaved: (enabled: boolean) => void;
}

export function ChannelDecisionSettings({ channel, onSaved }: Props) {
  const { t, language } = useTranslation();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const pending = useRef(false);
  const generation = useRef(0);
  useEffect(() => {
    generation.current++;
    pending.current = false;
    setSaving(false);
    setError(undefined);
    return () => {
      generation.current++;
    };
  }, [channel.id]);
  const enabled = channel.config?.decisionMessagesEnabled === true;
  const enableError = channelDecisionEnableError(channel);

  const save = async (next: boolean) => {
    if (pending.current) return;
    pending.current = true;
    const revision = generation.current;
    setSaving(true);
    setError(undefined);
    try {
      await saveChannelDecisionSetting(channel, next, (request) =>
        window.electronAPI.updateGatewayChannel(request),
      );
      if (generation.current === revision) onSaved(next);
    } catch (failure) {
      if (generation.current === revision)
        setError(
          failure instanceof Error
            ? failure.message
            : translate(getLanguage(), "settings.channels.decision.saveFailed"),
        );
    } finally {
      if (generation.current === revision) {
        pending.current = false;
        setSaving(false);
      }
    }
  };

  if (channel.type !== "slack" && channel.type !== "teams") return null;
  return (
    <div className="settings-section" lang={language}>
      <h4>{t("settings.channels.decision.heading")}</h4>
      <p className="settings-description">{t("settings.channels.decision.description")}</p>
      <label className="settings-checkbox" htmlFor={`decision-cards-${channel.id}`}>
        <input
          id={`decision-cards-${channel.id}`}
          type="checkbox"
          checked={enabled}
          disabled={saving || (!enabled && !!enableError)}
          onChange={(event) => void save(event.target.checked)}
        />
        {t("settings.channels.decision.sendApprovalCards")}
      </label>
      <p className="settings-hint">
        {saving
          ? t("settings.channels.common.saving")
          : enableError || t("settings.channels.decision.offByDefault")}
      </p>
      <p className="settings-hint">{t("settings.channels.decision.reviewHint")}</p>
      {error ? (
        <p className="settings-error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
