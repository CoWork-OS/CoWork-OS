import { Cable } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { MAX_CONNECTORS_OFF, type MCPConnectorChoice } from "../../../shared/connectors-off";
import type { CatalogStringKey } from "../../i18n/catalog";
import { useTranslation } from "../../i18n/useTranslation";
import "./new-task-connectors.css";

const connectionLabels: Record<string, CatalogStringKey> = {
  connected: "composer.connectors.status.connected",
  connecting: "composer.connectors.status.connecting",
  disconnected: "composer.connectors.status.disconnected",
  reconnecting: "composer.connectors.status.reconnecting",
  error: "composer.connectors.status.error",
};

interface NewTaskConnectorsProps {
  connectorsOff: readonly string[];
  disabled: boolean;
  onToggle: (id: string, off: boolean) => void;
  onReset: () => void;
  onRestoreDraft?: () => Promise<unknown>;
  onOpenSettings?: () => void;
}

export function NewTaskConnectors({
  connectorsOff,
  disabled,
  onToggle,
  onReset,
  onRestoreDraft,
  onOpenSettings,
}: NewTaskConnectorsProps) {
  const { language, t } = useTranslation();
  const panelId = useId();
  const [open, setOpen] = useState(false);
  const [choices, setChoices] = useState<MCPConnectorChoice[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (!open) return;
    let version = 0;
    const restoredDraft = onRestoreDraft?.();
    const refresh = async () => {
      const request = ++version;
      try {
        const [next] = await Promise.all([
          window.electronAPI.getMCPConnectorChoices(),
          restoredDraft,
        ]);
        if (request === version) {
          setChoices(next);
          setFailed(false);
        }
      } catch {
        if (request === version) setFailed(true);
      }
    };
    setChoices(null);
    setFailed(false);
    void refresh();
    const unsubscribe = window.electronAPI.onMCPStatusChange?.(() => void refresh());
    return () => {
      version++;
      unsubscribe?.();
    };
  }, [open, retry, onRestoreDraft]);

  const count = connectorsOff.length;
  const label = count
    ? t("composer.connectors.triggerOff", { count })
    : t("composer.connectors.trigger");
  return (
    <>
      <button
        type="button"
        className="attachment-btn new-task-connectors-trigger"
        popoverTarget={panelId}
        aria-label={label}
        title={label}
        lang={language}
        aria-expanded={open}
        disabled={disabled}
      >
        <Cable size={17} aria-hidden="true" />
        {count > 0 && <span className="new-task-connectors-count">{count}</span>}
      </button>
      <section
        id={panelId}
        popover="auto"
        className="new-task-connectors-panel"
        aria-labelledby={`${panelId}-title`}
        lang={language}
        onToggle={(event) => setOpen(event.newState === "open")}
      >
        <h3 id={`${panelId}-title`}>{t("composer.connectors.title")}</h3>
        <p>{t("composer.connectors.description")}</p>
        {failed ? (
          <div role="status">
            {t("composer.connectors.loadFailed")}{" "}
            <button type="button" onClick={() => setRetry((value) => value + 1)}>
              {t("composer.connectors.retry")}
            </button>
          </div>
        ) : !choices ? (
          <p role="status">{t("composer.connectors.loading")}</p>
        ) : !choices.length ? (
          <p>{t("composer.connectors.empty")}</p>
        ) : (
          <div className="new-task-connectors-rows">
            {choices.map((choice, index) => {
              const unavailable = !choice.enabled || choice.blockedByPolicy;
              const off = connectorsOff.includes(choice.id);
              const status = choice.blockedByPolicy
                ? t("composer.connectors.blockedByPolicy")
                : !choice.enabled
                  ? t("composer.connectors.disabledInSettings")
                  : t(connectionLabels[choice.status] ?? "composer.connectors.status.error");
              return (
                <label key={choice.id} className="new-task-connectors-row">
                  <span>
                    <strong>{choice.name}</strong>
                    <small id={`${panelId}-status-${index}`}>{status}</small>
                  </span>
                  <input
                    type="checkbox"
                    aria-label={t("composer.connectors.allowAria", { name: choice.name })}
                    aria-describedby={`${panelId}-status-${index}`}
                    checked={!unavailable && !off}
                    disabled={disabled || unavailable || (!off && count >= MAX_CONNECTORS_OFF)}
                    onChange={(event) => onToggle(choice.id, !event.target.checked)}
                  />
                </label>
              );
            })}
          </div>
        )}
        {count >= MAX_CONNECTORS_OFF && (
          <p role="status">{t("composer.connectors.maxOff", { max: MAX_CONNECTORS_OFF })}</p>
        )}
        {count > 0 && choices && !failed && (
          <div>
            <button type="button" disabled={disabled} onClick={onReset}>
              {t("composer.connectors.reset")}
            </button>
          </div>
        )}
        {onOpenSettings && (
          <button
            type="button"
            className="new-task-connectors-settings"
            popoverTarget={panelId}
            popoverTargetAction="hide"
            onClick={onOpenSettings}
          >
            {t("composer.connectors.manage")}
          </button>
        )}
      </section>
    </>
  );
}
