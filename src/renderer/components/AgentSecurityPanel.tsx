import { useCallback, useEffect, useState } from "react";
import type {
  AgentSecurityDiagnostic,
  AgentSecurityFinding,
  AgentSecurityFindingStatus,
  AgentSecurityInventoryItem,
  AgentSecurityRuntimeStatus,
} from "../../shared/agent-security";
import { settingsAgentSecurityCopy } from "../i18n/settings/agent-security";
import { useLanguage } from "../i18n/useLanguage";
import { ipcErrorMessage } from "../utils/ipc-error-message";
import "./agent-security.css";

export function AgentSecurityPanel() {
  const language = useLanguage();
  const copy = settingsAgentSecurityCopy[language];
  const [status, setStatus] = useState<AgentSecurityRuntimeStatus | null>(null);
  const [findings, setFindings] = useState<AgentSecurityFinding[]>([]);
  const [inventory, setInventory] = useState<AgentSecurityInventoryItem[]>([]);
  const [diagnostics, setDiagnostics] = useState<AgentSecurityDiagnostic[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const formatTime = (value?: number | string): string => {
    if (!value) return copy.never;
    const date = new Date(value);
    return Number.isNaN(date.valueOf()) ? copy.unknown : date.toLocaleString();
  };

  const load = useCallback(
    async (refreshRuntime = false) => {
      setError(null);
      try {
        const [runtime, recentFindings, agents, recentDiagnostics] = await Promise.all([
          window.electronAPI.agentSecurityGetStatus(refreshRuntime),
          window.electronAPI.agentSecurityListFindings({ limit: 50 }),
          refreshRuntime
            ? window.electronAPI.agentSecurityRefreshInventory().catch(() => [])
            : window.electronAPI.agentSecurityListInventory(),
          window.electronAPI.agentSecurityListDiagnostics(20),
        ]);
        setStatus(runtime);
        setFindings(recentFindings);
        setInventory(agents);
        setDiagnostics(recentDiagnostics);
      } catch (loadError) {
        setError(loadError instanceof Error ? ipcErrorMessage(loadError) : copy.failedToLoadStatus);
      }
    },
    [copy.failedToLoadStatus],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const runAction = async (key: string, action: () => Promise<string>) => {
    setBusy(key);
    setError(null);
    setMessage(null);
    try {
      setMessage(await action());
      await load(true);
    } catch (actionError) {
      setError(
        actionError instanceof Error ? ipcErrorMessage(actionError) : copy.securityActionFailed,
      );
    } finally {
      setBusy(null);
    }
  };

  const updateFinding = async (findingId: string, nextStatus: AgentSecurityFindingStatus) => {
    setBusy(`finding:${findingId}`);
    setError(null);
    try {
      const updated = await window.electronAPI.agentSecurityUpdateFinding(findingId, nextStatus);
      if (updated) {
        setFindings((current) =>
          current.map((finding) => (finding.findingId === findingId ? updated : finding)),
        );
      }
    } catch (updateError) {
      setError(
        updateError instanceof Error ? ipcErrorMessage(updateError) : copy.failedToUpdateFinding,
      );
    } finally {
      setBusy(null);
    }
  };

  const manageHook = async (agent: AgentSecurityInventoryItem, install: boolean) => {
    const verb = install ? "install" : "uninstall";
    await runAction(`hook:${agent.agentId}`, async () => {
      const result = install
        ? await window.electronAPI.agentSecurityInstallHook(agent.agentId)
        : await window.electronAPI.agentSecurityUninstallHook(agent.agentId);
      return result.output || copy.hookCompleted(verb, agent.agentId);
    });
  };

  return (
    <div className="settings-panel agent-security-panel">
      <div className="agent-security-heading">
        <div>
          <h2>{copy.heading}</h2>
          <p className="settings-description">{copy.description}</p>
        </div>
        <span
          className={`agent-security-health agent-security-health--${status?.health || "unknown"}`}
        >
          {status?.health || copy.loading}
        </span>
      </div>

      {error && <div className="ap-message ap-error">{error}</div>}
      {message && <div className="ap-message ap-success">{message}</div>}

      <div className="agent-security-summary">
        <div>
          <span>{copy.policy}</span>
          <strong>{status?.enabled ? status.mode : copy.disabled}</strong>
        </div>
        <div>
          <span>{copy.runtime}</span>
          <strong>{status?.binaryVersion || copy.unavailable}</strong>
        </div>
        <div>
          <span>{copy.openFindings}</span>
          <strong>{findings.filter((finding) => finding.status === "open").length}</strong>
        </div>
        <div>
          <span>{copy.lastCheck}</span>
          <strong>{formatTime(status?.lastCheckedAt)}</strong>
        </div>
      </div>

      {status?.lastError && <p className="agent-security-runtime-error">{status.lastError}</p>}

      <div className="agent-security-actions">
        <button
          type="button"
          className="button-secondary"
          disabled={busy !== null}
          onClick={() => void load(true)}
        >
          {copy.refresh}
        </button>
        <button
          type="button"
          className="button-secondary"
          disabled={busy !== null}
          onClick={() =>
            void runAction("rules", async () => {
              const result = await window.electronAPI.agentSecurityCheckRules();
              return result.output || copy.ruleValidationPassed;
            })
          }
        >
          {busy === "rules" ? copy.checking : copy.checkRules}
        </button>
        <button
          type="button"
          className="button-primary"
          disabled={busy !== null}
          onClick={() =>
            void runAction("scan", async () => {
              const result = await window.electronAPI.agentSecurityScan();
              return copy.scanCompleted(result.findings);
            })
          }
        >
          {busy === "scan" ? copy.scanning : copy.runScan}
        </button>
      </div>

      <div className="settings-section">
        <h3>{copy.recentFindings}</h3>
        {findings.length === 0 ? (
          <p className="settings-description">{copy.noFindings}</p>
        ) : (
          <div className="agent-security-table-wrap">
            <table className="agent-security-table">
              <thead>
                <tr>
                  <th>{copy.severity}</th>
                  <th>{copy.rule}</th>
                  <th>{copy.finding}</th>
                  <th>{copy.detected}</th>
                  <th>{copy.status}</th>
                </tr>
              </thead>
              <tbody>
                {findings.map((finding) => (
                  <tr key={finding.findingId}>
                    <td>
                      <span
                        className={`agent-security-severity agent-security-severity--${finding.severity}`}
                      >
                        {finding.severity}
                      </span>
                    </td>
                    <td>{finding.ruleId}</td>
                    <td>{finding.title}</td>
                    <td>{formatTime(finding.detectedAt)}</td>
                    <td>
                      <select
                        className="ap-input"
                        value={finding.status}
                        disabled={busy === `finding:${finding.findingId}`}
                        onChange={(event) =>
                          void updateFinding(
                            finding.findingId,
                            event.target.value as AgentSecurityFindingStatus,
                          )
                        }
                      >
                        <option value="open">{copy.statusOpen}</option>
                        <option value="acknowledged">{copy.statusAcknowledged}</option>
                        <option value="resolved">{copy.statusResolved}</option>
                        <option value="false_positive">{copy.statusFalsePositive}</option>
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="settings-section">
        <h3>{copy.externalAgentInventory}</h3>
        {inventory.length === 0 ? (
          <p className="settings-description">{copy.noExternalAgents}</p>
        ) : (
          <div className="agent-security-inventory">
            {inventory.map((agent) => (
              <div className="agent-security-inventory-row" key={agent.agentId}>
                <div>
                  <strong>{agent.agentId}</strong>
                  <span>
                    {agent.present ? copy.detectedLabel : copy.notDetected} ·{" "}
                    {agent.wired ? copy.hookInstalled : copy.hookNotInstalled}
                    {agent.liveMode ? ` · ${agent.liveMode}` : ""}
                  </span>
                </div>
                {agent.present &&
                  agent.agentId !== "cowork" &&
                  agent.liveMode !== "none" &&
                  agent.liveMode !== "n/a" && (
                    <button
                      type="button"
                      className="button-secondary"
                      disabled={busy !== null}
                      onClick={() => void manageHook(agent, !agent.wired)}
                    >
                      {busy === `hook:${agent.agentId}`
                        ? copy.working
                        : agent.wired
                          ? copy.uninstallHook
                          : copy.installHook}
                    </button>
                  )}
              </div>
            ))}
          </div>
        )}
      </div>

      {diagnostics.length > 0 && (
        <details className="settings-section agent-security-diagnostics">
          <summary>{copy.recentDiagnostics(diagnostics.length)}</summary>
          {diagnostics.map((diagnostic) => (
            <p key={diagnostic.id}>
              <strong>{diagnostic.code}</strong> · {formatTime(diagnostic.createdAt)}
              <br />
              {diagnostic.message}
            </p>
          ))}
        </details>
      )}
    </div>
  );
}

export default AgentSecurityPanel;
