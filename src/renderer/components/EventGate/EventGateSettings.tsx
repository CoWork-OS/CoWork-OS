import { useState } from "react";
import { Filter, Plus, Trash2 } from "lucide-react";
import type { EventGateMode } from "../../../shared/types";
import { useEventGateSettings } from "../../hooks/useEventGateSettings";
import { useTranslation } from "../../i18n/useTranslation";
import "./event-gate.css";

const SOURCES = [
  { value: "channel_message", labelKey: "automation.eventGate.source.channelMessage" },
  { value: "mailbox_event", labelKey: "automation.eventGate.source.mailboxEvent" },
  { value: "github_event", labelKey: "automation.eventGate.source.githubEvent" },
  { value: "connector_event", labelKey: "automation.eventGate.source.connectorEvent" },
  { value: "mcp_event", labelKey: "automation.eventGate.source.mcpEvent" },
  { value: "webhook", labelKey: "automation.eventGate.source.webhook" },
] as const;

const MODES = [
  { value: "explicit_only", labelKey: "automation.eventGate.mode.explicitOnly" },
  { value: "candidate", labelKey: "automation.eventGate.mode.candidate" },
  { value: "ignore", labelKey: "automation.eventGate.mode.ignore" },
] as const satisfies ReadonlyArray<{ value: EventGateMode; labelKey: string }>;

/**
 * The semantic event gate: events from a source set to "Ask the event gate" that pass a
 * trigger's conditions go to a small model with these policies, which decides act or
 * ignore. Chats can be set separately, which also evaluates unaddressed chat messages.
 */
export function EventGateSettings() {
  const { t, language } = useTranslation();
  const gate = useEventGateSettings();
  const [policyText, setPolicyText] = useState("");
  const [chatKey, setChatKey] = useState("");
  const [chatMode, setChatMode] = useState<EventGateMode>("candidate");

  if (!gate.available || !gate.settings) return null;
  const { policies, sourceModes, chatModes } = gate.settings;

  const addPolicy = async () => {
    if (!policyText.trim()) return;
    if (await gate.addPolicy(policyText)) setPolicyText("");
  };

  const addChat = async () => {
    if (!chatKey.trim()) return;
    await gate.setChatMode(chatKey.trim(), chatMode);
    setChatKey("");
  };

  return (
    <section className="event-gate" aria-labelledby="event-gate-title" lang={language}>
      <div className="event-gate-header">
        <Filter size={16} aria-hidden="true" />
        <h3 id="event-gate-title">{t("automation.eventGate.title")}</h3>
      </div>
      <p className="event-gate-description">{t("automation.eventGate.description")}</p>

      <h4 className="event-gate-subtitle">{t("automation.eventGate.policiesHeading")}</h4>
      {policies.length === 0 ? (
        <p className="event-gate-empty">{t("automation.eventGate.noPolicies")}</p>
      ) : (
        <ul className="event-gate-list">
          {policies.map((policy) => (
            <li key={policy.id} className="event-gate-row">
              <label className="event-gate-policy">
                <input
                  type="checkbox"
                  checked={policy.enabled}
                  onChange={(event) => void gate.togglePolicy(policy.id, event.target.checked)}
                />
                <span className={policy.enabled ? undefined : "event-gate-disabled"}>
                  {policy.text}
                </span>
              </label>
              <button
                type="button"
                className="event-gate-icon-button"
                aria-label={t("automation.eventGate.removePolicyAria")}
                onClick={() => void gate.removePolicy(policy.id)}
              >
                <Trash2 size={14} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="event-gate-add">
        <input
          type="text"
          className="settings-input"
          value={policyText}
          maxLength={500}
          placeholder={t("automation.eventGate.policyPlaceholder")}
          onChange={(event) => setPolicyText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") void addPolicy();
          }}
        />
        <button
          type="button"
          className="settings-button small"
          disabled={!policyText.trim()}
          onClick={() => void addPolicy()}
        >
          <Plus size={14} /> {t("automation.eventGate.addPolicy")}
        </button>
      </div>

      <h4 className="event-gate-subtitle">{t("automation.eventGate.sourcesHeading")}</h4>
      <div className="event-gate-grid">
        {SOURCES.map((source) => (
          <label key={source.value} className="event-gate-source">
            <span>{t(source.labelKey)}</span>
            <select
              className="settings-select"
              value={sourceModes[source.value] ?? "explicit_only"}
              onChange={(event) =>
                void gate.setSourceMode(source.value, event.target.value as EventGateMode)
              }
            >
              {MODES.map((mode) => (
                <option key={mode.value} value={mode.value}>
                  {t(mode.labelKey)}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>

      <h4 className="event-gate-subtitle">{t("automation.eventGate.chatsHeading")}</h4>
      <p className="event-gate-description">{t("automation.eventGate.chatsDescription")}</p>
      {Object.keys(chatModes).length > 0 && (
        <ul className="event-gate-list">
          {Object.entries(chatModes).map(([key, mode]) => (
            <li key={key} className="event-gate-row">
              <code className="event-gate-chat-key">{key}</code>
              <select
                className="settings-select"
                value={mode}
                onChange={(event) =>
                  void gate.setChatMode(key, event.target.value as EventGateMode)
                }
              >
                {MODES.map((option) => (
                  <option key={option.value} value={option.value}>
                    {t(option.labelKey)}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="event-gate-icon-button"
                aria-label={t("automation.eventGate.removeChatModeAria")}
                onClick={() => void gate.setChatMode(key, null)}
              >
                <Trash2 size={14} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="event-gate-add">
        <input
          type="text"
          className="settings-input"
          value={chatKey}
          placeholder={t("automation.eventGate.chatKeyPlaceholder")}
          onChange={(event) => setChatKey(event.target.value)}
        />
        <select
          className="settings-select"
          value={chatMode}
          onChange={(event) => setChatMode(event.target.value as EventGateMode)}
        >
          {MODES.map((mode) => (
            <option key={mode.value} value={mode.value}>
              {t(mode.labelKey)}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="settings-button small"
          disabled={!chatKey.trim()}
          onClick={() => void addChat()}
        >
          <Plus size={14} /> {t("automation.eventGate.setChatMode")}
        </button>
      </div>

      {gate.error && (
        <p role="alert" className="event-gate-error">
          {gate.error}
        </p>
      )}
    </section>
  );
}
