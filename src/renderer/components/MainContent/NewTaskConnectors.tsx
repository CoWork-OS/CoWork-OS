import { Cable } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { MAX_CONNECTORS_OFF, type MCPConnectorChoice } from "../../../shared/connectors-off";
import "./new-task-connectors.css";

const connectionLabels = {
  connected: "Connected",
  connecting: "Connecting",
  disconnected: "Disconnected",
  reconnecting: "Reconnecting",
  error: "Connection error",
} as const;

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
  const label = count ? `Task connectors (${count} off)` : "Task connectors";
  return (
    <>
      <button
        type="button"
        className="attachment-btn new-task-connectors-trigger"
        popoverTarget={panelId}
        aria-label={label}
        title={label}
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
        onToggle={(event) => setOpen(event.newState === "open")}
      >
        <h3 id={`${panelId}-title`}>Task connectors</h3>
        <p>Choose which MCP connectors this task can use.</p>
        {failed ? (
          <div role="status">
            Couldn’t load connectors.{" "}
            <button type="button" onClick={() => setRetry((value) => value + 1)}>
              Retry
            </button>
          </div>
        ) : !choices ? (
          <p role="status">Loading connectors…</p>
        ) : !choices.length ? (
          <p>No MCP connectors configured.</p>
        ) : (
          <div className="new-task-connectors-rows">
            {choices.map((choice, index) => {
              const unavailable = !choice.enabled || choice.blockedByPolicy;
              const off = connectorsOff.includes(choice.id);
              const status = choice.blockedByPolicy
                ? "Blocked by policy"
                : !choice.enabled
                  ? "Disabled in settings"
                  : connectionLabels[choice.status];
              return (
                <label key={choice.id} className="new-task-connectors-row">
                  <span>
                    <strong>{choice.name}</strong>
                    <small id={`${panelId}-status-${index}`}>{status}</small>
                  </span>
                  <input
                    type="checkbox"
                    aria-label={`Allow ${choice.name} for this task`}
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
          <p role="status">Up to {MAX_CONNECTORS_OFF} connectors can be turned off per task.</p>
        )}
        {count > 0 && choices && !failed && (
          <div>
            <button type="button" disabled={disabled} onClick={onReset}>
              Reset task choices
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
            Manage MCP servers
          </button>
        )}
      </section>
    </>
  );
}
