import { IncidentRecovery } from "./IncidentRecovery";
import { useEffect, useRef, useState } from "react";
import {
  triggerLabels,
  type ConnectorPauseRequest,
  type ConnectorPauseStatus,
} from "../../shared/connector-pause";
import "./ConnectorWritePause.css";

const routeNames = new Map([
  ["@agent/native", "Native integration"],
  ["@agent/api", "Direct API"],
  ["@agent/shell", "Shell"],
  ["@agent/browser", "Browser"],
]);

type Props = { workspaceId?: string; onOpenTask?: (id: string) => void };
export function ConnectorWritePause({ workspaceId, onOpenTask }: Props) {
  if (window.coworkBrowserHost) return null;
  if (!workspaceId)
    return (
      <p className="settings-description">Select a workspace to manage its external write pause.</p>
    );
  return <WorkspacePause key={workspaceId} workspaceId={workspaceId} onOpenTask={onOpenTask} />;
}

function WorkspacePause({ workspaceId, onOpenTask }: Props & { workspaceId: string }) {
  const [status, setStatus] = useState<ConnectorPauseStatus>();
  const [serverId, setServer] = useState("");
  const [reason, setReason] = useState<ConnectorPauseRequest["reason"]>("incident");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const sequence = useRef(0);
  useEffect(() => {
    if (busy) return;
    let active = true;
    async function refresh() {
      const token = ++sequence.current;
      try {
        const data = await window.electronAPI.getConnectorPauseStatus({ workspaceId });
        if (active && token === sequence.current) setStatus(data);
      } catch {
        if (active && token === sequence.current) setStatus(undefined);
      }
    }
    void refresh();
    const timer = setInterval(() => void refresh(), 2500);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [workspaceId, busy]);
  async function change(action: () => Promise<ConnectorPauseStatus>) {
    ++sequence.current;
    setBusy(true);
    setError("");
    try {
      setStatus(await action());
    } catch {
      setError("Could not confirm the change. Check the latest pause status before continuing.");
    } finally {
      setBusy(false);
    }
  }
  const name = (id?: string) =>
    id
      ? (status?.servers.find((s) => s.id === id)?.name ?? routeNames.get(id) ?? id)
      : "All external writes";
  const paused = status?.pauses.some((p) => !p.serverId || p.serverId === serverId);
  return (
    <section className="connector-pause" aria-label="Emergency pause for external writes">
      <strong>Emergency pause for external writes{status && ` · ${status.workspaceName}`}</strong>
      <p>
        The workspace pause covers MCP, native integrations, direct API requests, shell commands and
        browser actions across agents in this workspace. Select one MCP server to limit the pause to
        that server. Trusted reads and stop controls remain available. Work already sent can finish.
      </p>
      <p className="settings-description">
        CoWork OS automatically pauses the workspace when a supported update contradicts the request
        on read-back or a confirmed change fails its case closure check. Signed checks can also
        trigger a pause for configured shell, browser, native and API actions. Review the incident
        before resuming.
      </p>
      {!status && <span role="status">Waiting for desktop pause status…</span>}
      {error && <span role="alert">{error}</span>}
      {status?.pauses.map((p) => (
        <div className="connector-pause-row" key={p.revision}>
          <span role="status">
            <b>{name(p.serverId)} paused</b> · {p.reason.replaceAll("_", " ")} · {p.actor} ·{" "}
            {new Date(p.at).toLocaleString()} · #{p.revision}
            {p.trigger && (
              <>
                <br />
                Automatic pause · {triggerLabels[p.trigger.kind]} {p.trigger.tool} · Call #
                {p.trigger.member}
              </>
            )}
          </span>
          <button
            className="button-secondary"
            disabled={busy}
            onClick={() =>
              void change(() =>
                window.electronAPI.resumeConnectorWrites({
                  workspaceId,
                  serverId: p.serverId,
                  revision: p.revision,
                }),
              )
            }
          >
            Resume writes
          </button>
        </div>
      ))}
      {!status?.pauses.some((p) => !p.serverId) && (
        <div className="connector-pause-row">
          <select
            aria-label="MCP server"
            value={serverId}
            onChange={(e) => setServer(e.target.value)}
            disabled={busy}
          >
            <option value="">All external writes</option>
            {status?.servers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          <select
            aria-label="Pause reason"
            value={reason}
            onChange={(e) => setReason(e.target.value as typeof reason)}
            disabled={busy}
          >
            <option value="incident">Incident</option>
            <option value="unexpected_activity">Unexpected activity</option>
            <option value="maintenance">Maintenance</option>
          </select>
          <button
            className="button-danger"
            disabled={!status || busy || paused}
            onClick={() =>
              void change(() =>
                window.electronAPI.pauseConnectorWrites({
                  workspaceId,
                  serverId: serverId || undefined,
                  reason,
                }),
              )
            }
          >
            Pause writes
          </button>
        </div>
      )}
      <IncidentRecovery
        pauseKey={status?.pauses.map((p) => p.revision).join(",") ?? ""}
        workspaceId={workspaceId}
        name={name}
        onOpenTask={onOpenTask}
      />
      {status && status.calls.length > 0 && (
        <details open>
          <summary>Review dispatched calls ({status.calls.length})</summary>
          <p>
            Check the original record before retrying. A reply alone does not verify a change.
            Resuming will neither replay nor reverse calls.
          </p>
          <ul>
            {status.calls.map((c) => (
              <li key={c.id}>
                <b>
                  {
                    {
                      in_flight: "In flight",
                      unknown: "Outcome unknown",
                      returned: "Reply received",
                      observed: "Confirmed by operator",
                      not_applied: "Operator confirmed no change",
                    }[c.state]
                  }
                </b>{" "}
                · {name(c.serverId)} · {c.tool} · {c.taskId ?? "Background"} ·{" "}
                {new Date(c.started).toLocaleString()} {c.attemptId && ` · ${c.attemptId}`}
                {onOpenTask && c.taskId && c.attemptId && c.state === "unknown" && (
                  <button className="button-secondary" onClick={() => onOpenTask(c.taskId!)}>
                    Review task
                  </button>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
