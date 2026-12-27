import { useState, useEffect, useCallback } from "react";
import { settingsAdminPoliciesCopy } from "../i18n/settings/admin-policies";
import { settingsCommonCopy } from "../i18n/settings/common";
import { settingsSystemSecurityCopy } from "../i18n/settings/system-security";
import { useLanguage } from "../i18n/useLanguage";

interface AdminPolicies {
  version: number;
  updatedAt: string;
  packs: {
    allowed: string[];
    blocked: string[];
    required: string[];
  };
  connectors: {
    blocked: string[];
  };
  agents: {
    maxHeartbeatFrequencySec: number;
    maxConcurrentAgents: number;
  };
  runtime: ShellRuntimePolicies & {
    agentSecurity: {
      enabled: boolean;
      mode: "monitor" | "enforce";
      ruleProfile: "builtin" | "recommended" | "custom";
      customRuleDirs: string[];
      failurePolicy: "open" | "deny_high_risk";
      timeoutMs: number;
      retentionDays: number;
      scheduledScan: {
        enabled: boolean;
        intervalHours: number;
      };
      externalHooks: {
        management: "manual";
      };
    };
  };
  general: {
    allowCustomPacks: boolean;
    allowGitInstall: boolean;
    allowUrlInstall: boolean;
    orgName?: string;
    orgPluginDir?: string;
  };
}

type SandboxBackend = "macos" | "docker" | "space" | "none";

/** Shell sandbox and shell network fields of AdminPolicies.runtime. */
export interface ShellRuntimePolicies {
  requireSandboxForShell?: boolean;
  allowUnsandboxedShell?: boolean;
  allowedSandboxTypes?: SandboxBackend[];
  network?: { allowShellNetwork?: boolean };
}

/**
 * Read-only view of the admin policies that decide whether shell commands run
 * in an OS sandbox and whether they can reach the network. They are changed
 * through the admin policy file, and any loosening through the update path
 * asks for confirmation in a system dialog, so there are no controls here.
 */
export function ShellSandboxPolicySummary({
  runtime,
}: {
  runtime: ShellRuntimePolicies | undefined;
}) {
  const language = useLanguage();
  const copy = settingsAdminPoliciesCopy[language];
  const sandboxTypes = runtime?.allowedSandboxTypes;
  const formatPolicyFlag = (value: boolean | undefined): string =>
    typeof value === "boolean" ? (value ? copy.on : copy.off) : copy.notReported;
  const rows: Array<{ label: string; value: string; effect: string }> = [
    {
      label: copy.requireSandboxLabel,
      value: formatPolicyFlag(runtime?.requireSandboxForShell),
      effect: copy.requireSandboxEffect,
    },
    {
      label: copy.unsandboxedFallbackLabel,
      value: formatPolicyFlag(runtime?.allowUnsandboxedShell),
      effect: copy.unsandboxedFallbackEffect,
    },
    {
      label: copy.allowedBackendsLabel,
      value: Array.isArray(sandboxTypes)
        ? sandboxTypes.length > 0
          ? sandboxTypes.map((type) => copy.sandboxBackendLabels[type] ?? type).join(", ")
          : copy.none
        : copy.notReported,
      effect: copy.allowedBackendsEffect,
    },
    {
      label: copy.networkLabel,
      value: formatPolicyFlag(runtime?.network?.allowShellNetwork),
      effect: copy.networkEffect,
    },
  ];

  return (
    <div className="settings-section" lang={language}>
      <h3>{copy.sandboxHeading}</h3>
      <p className="ap-hint">{copy.sandboxHint}</p>
      {rows.map((row) => (
        <div className="ap-field" key={row.label}>
          <div className="ap-policy-row">
            <span className="ap-label">{row.label}</span>
            <span className="ap-policy-value">{row.value}</span>
          </div>
          <span className="ap-hint">{row.effect}</span>
        </div>
      ))}
    </div>
  );
}

export function AdminPoliciesPanel() {
  const language = useLanguage();
  const copy = settingsAdminPoliciesCopy[language];
  const common = settingsCommonCopy[language];
  const systemCopy = settingsSystemSecurityCopy[language];
  const [policies, setPolicies] = useState<AdminPolicies | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // Editable fields
  const [blockedPacks, setBlockedPacks] = useState("");
  const [requiredPacks, setRequiredPacks] = useState("");
  const [allowedPacks, setAllowedPacks] = useState("");
  const [blockedConnectors, setBlockedConnectors] = useState("");
  const [maxHeartbeat, setMaxHeartbeat] = useState(60);
  const [maxAgents, setMaxAgents] = useState(10);
  const [allowCustom, setAllowCustom] = useState(true);
  const [allowGit, setAllowGit] = useState(true);
  const [allowUrl, setAllowUrl] = useState(true);
  const [orgName, setOrgName] = useState("");
  const [orgDir, setOrgDir] = useState("");
  const [agentSecurityEnabled, setAgentSecurityEnabled] = useState(false);
  const [agentSecurityMode, setAgentSecurityMode] = useState<"monitor" | "enforce">("monitor");
  const [agentSecurityRuleProfile, setAgentSecurityRuleProfile] = useState<
    "builtin" | "recommended" | "custom"
  >("recommended");
  const [agentSecurityCustomRuleDirs, setAgentSecurityCustomRuleDirs] = useState("");
  const [agentSecurityFailurePolicy, setAgentSecurityFailurePolicy] = useState<
    "open" | "deny_high_risk"
  >("open");
  const [agentSecurityTimeoutMs, setAgentSecurityTimeoutMs] = useState(1500);
  const [agentSecurityRetentionDays, setAgentSecurityRetentionDays] = useState(30);
  const [agentSecurityScheduledScan, setAgentSecurityScheduledScan] = useState(false);
  const [agentSecurityScanIntervalHours, setAgentSecurityScanIntervalHours] = useState(24);

  const load = useCallback(async () => {
    try {
      setLoading(true);
      const data = await window.electronAPI.getAdminPolicies();
      setPolicies(data);
      setBlockedPacks(data.packs.blocked.join(", "));
      setRequiredPacks(data.packs.required.join(", "));
      setAllowedPacks(data.packs.allowed.join(", "));
      setBlockedConnectors(data.connectors.blocked.join(", "));
      setMaxHeartbeat(data.agents.maxHeartbeatFrequencySec);
      setMaxAgents(data.agents.maxConcurrentAgents);
      setAllowCustom(data.general.allowCustomPacks);
      setAllowGit(data.general.allowGitInstall);
      setAllowUrl(data.general.allowUrlInstall);
      setOrgName(data.general.orgName || "");
      setOrgDir(data.general.orgPluginDir || "");
      const security = data.runtime.agentSecurity;
      setAgentSecurityEnabled(security.enabled);
      setAgentSecurityMode(security.mode);
      setAgentSecurityRuleProfile(security.ruleProfile);
      setAgentSecurityCustomRuleDirs(security.customRuleDirs.join(", "));
      setAgentSecurityFailurePolicy(security.failurePolicy);
      setAgentSecurityTimeoutMs(security.timeoutMs);
      setAgentSecurityRetentionDays(security.retentionDays);
      setAgentSecurityScheduledScan(security.scheduledScan.enabled);
      setAgentSecurityScanIntervalHours(security.scheduledScan.intervalHours);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : copy.failedToLoad);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const parseList = (val: string): string[] =>
    val
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    setSuccess(null);
    try {
      const updated = await window.electronAPI.updateAdminPolicies({
        packs: {
          allowed: parseList(allowedPacks),
          blocked: parseList(blockedPacks),
          required: parseList(requiredPacks),
        },
        connectors: {
          blocked: parseList(blockedConnectors),
        },
        agents: {
          maxHeartbeatFrequencySec: Math.max(60, maxHeartbeat),
          maxConcurrentAgents: Math.max(1, maxAgents),
        },
        runtime: {
          agentSecurity: {
            enabled: agentSecurityEnabled,
            mode: agentSecurityMode,
            ruleProfile: agentSecurityRuleProfile,
            customRuleDirs: parseList(agentSecurityCustomRuleDirs),
            failurePolicy: agentSecurityFailurePolicy,
            timeoutMs: Math.min(5000, Math.max(250, agentSecurityTimeoutMs)),
            retentionDays: Math.min(365, Math.max(1, agentSecurityRetentionDays)),
            scheduledScan: {
              enabled: agentSecurityScheduledScan,
              intervalHours: Math.min(168, Math.max(1, agentSecurityScanIntervalHours)),
            },
          },
        },
        general: {
          allowCustomPacks: allowCustom,
          allowGitInstall: allowGit,
          allowUrlInstall: allowUrl,
          orgName: orgName || undefined,
          orgPluginDir: orgDir || undefined,
        },
      });
      setPolicies(updated);
      setSuccess(copy.savedSuccessfully);
      setTimeout(() => setSuccess(null), 3000);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : copy.failedToSave);
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="settings-panel" lang={language}>
        <h2>{systemCopy.adminPolicies}</h2>
        <p className="settings-description">{common.loadingShort}</p>
      </div>
    );
  }

  return (
    <div className="settings-panel" lang={language}>
      <h2>{systemCopy.adminPolicies}</h2>
      <p className="settings-description">{copy.description}</p>

      {error && <div className="ap-message ap-error">{error}</div>}
      {success && <div className="ap-message ap-success">{success}</div>}

      {/* Organization Settings */}
      <div className="settings-section">
        <h3>{copy.organizationHeading}</h3>
        <div className="ap-field">
          <label className="ap-label">{copy.organizationName}</label>
          <input
            type="text"
            className="ap-input"
            value={orgName}
            onChange={(e) => setOrgName(e.target.value)}
            placeholder={copy.organizationNamePlaceholder}
          />
        </div>
        <div className="ap-field">
          <label className="ap-label">{copy.organizationPluginDirectory}</label>
          <input
            type="text"
            className="ap-input"
            value={orgDir}
            onChange={(e) => setOrgDir(e.target.value)}
            placeholder={copy.organizationPluginDirPlaceholder}
          />
          <span className="ap-hint">{copy.organizationPluginDirHint}</span>
        </div>
      </div>

      {/* Pack Policies */}
      <div className="settings-section">
        <h3>{copy.packPoliciesHeading}</h3>
        <div className="ap-field">
          <label className="ap-label">{copy.blockedPacks}</label>
          <input
            type="text"
            className="ap-input"
            value={blockedPacks}
            onChange={(e) => setBlockedPacks(e.target.value)}
            placeholder={copy.packIdsPlaceholder}
          />
          <span className="ap-hint">{copy.blockedPacksHint}</span>
        </div>
        <div className="ap-field">
          <label className="ap-label">{copy.requiredPacks}</label>
          <input
            type="text"
            className="ap-input"
            value={requiredPacks}
            onChange={(e) => setRequiredPacks(e.target.value)}
            placeholder={copy.packIdsPlaceholder}
          />
          <span className="ap-hint">{copy.requiredPacksHint}</span>
        </div>
        <div className="ap-field">
          <label className="ap-label">{copy.allowedPacks}</label>
          <input
            type="text"
            className="ap-input"
            value={allowedPacks}
            onChange={(e) => setAllowedPacks(e.target.value)}
            placeholder={copy.allowAllPlaceholder}
          />
          <span className="ap-hint">{copy.allowedPacksHint}</span>
        </div>
      </div>

      {/* Connector Policies */}
      <div className="settings-section">
        <h3>{copy.connectorPoliciesHeading}</h3>
        <div className="ap-field">
          <label className="ap-label">{copy.blockedConnectors}</label>
          <input
            type="text"
            className="ap-input"
            value={blockedConnectors}
            onChange={(e) => setBlockedConnectors(e.target.value)}
            placeholder={copy.connectorIdsPlaceholder}
          />
          <span className="ap-hint">{copy.blockedConnectorsHint}</span>
        </div>
      </div>

      {/* Agent Policies */}
      <div className="settings-section">
        <h3>{copy.agentPoliciesHeading}</h3>
        <div className="ap-row">
          <div className="ap-field ap-field-half">
            <label className="ap-label">{copy.maxHeartbeat}</label>
            <input
              type="number"
              className="ap-input"
              value={maxHeartbeat}
              min={60}
              onChange={(e) => setMaxHeartbeat(parseInt(e.target.value) || 60)}
            />
            <span className="ap-hint">{copy.maxHeartbeatHint}</span>
          </div>
          <div className="ap-field ap-field-half">
            <label className="ap-label">{copy.maxConcurrentAgents}</label>
            <input
              type="number"
              className="ap-input"
              value={maxAgents}
              min={1}
              max={50}
              onChange={(e) => setMaxAgents(parseInt(e.target.value) || 10)}
            />
            <span className="ap-hint">{copy.maxConcurrentAgentsHint}</span>
          </div>
        </div>
      </div>

      <div className="settings-section">
        <h3>{copy.agentSecurityRuntimeHeading}</h3>
        <label className="ap-toggle-row">
          <input
            type="checkbox"
            checked={agentSecurityEnabled}
            onChange={(event) => setAgentSecurityEnabled(event.target.checked)}
          />
          <span>{copy.enableInspection}</span>
        </label>
        <div className="ap-row">
          <div className="ap-field ap-field-half">
            <label className="ap-label">{copy.mode}</label>
            <select
              className="ap-input"
              value={agentSecurityMode}
              onChange={(event) =>
                setAgentSecurityMode(event.target.value as "monitor" | "enforce")
              }
            >
              <option value="monitor">{copy.modeMonitor}</option>
              <option value="enforce">{copy.modeEnforce}</option>
            </select>
            <span className="ap-hint">{copy.modeHint}</span>
          </div>
          <div className="ap-field ap-field-half">
            <label className="ap-label">{copy.ruleProfile}</label>
            <select
              className="ap-input"
              value={agentSecurityRuleProfile}
              onChange={(event) =>
                setAgentSecurityRuleProfile(
                  event.target.value as "builtin" | "recommended" | "custom",
                )
              }
            >
              <option value="recommended">{copy.ruleProfileRecommended}</option>
              <option value="builtin">{copy.ruleProfileBuiltin}</option>
              <option value="custom">{copy.ruleProfileCustom}</option>
            </select>
          </div>
        </div>
        {agentSecurityRuleProfile === "custom" && (
          <div className="ap-field">
            <label className="ap-label">{copy.customRuleDirectories}</label>
            <input
              type="text"
              className="ap-input"
              value={agentSecurityCustomRuleDirs}
              onChange={(event) => setAgentSecurityCustomRuleDirs(event.target.value)}
              placeholder={copy.customRuleDirsPlaceholder}
            />
            <span className="ap-hint">{copy.customRuleDirsHint}</span>
          </div>
        )}
        <div className="ap-row">
          <div className="ap-field ap-field-half">
            <label className="ap-label">{copy.failurePolicy}</label>
            <select
              className="ap-input"
              value={agentSecurityFailurePolicy}
              onChange={(event) =>
                setAgentSecurityFailurePolicy(event.target.value as "open" | "deny_high_risk")
              }
            >
              <option value="open">{copy.failurePolicyOpen}</option>
              <option value="deny_high_risk">{copy.failurePolicyDeny}</option>
            </select>
          </div>
          <div className="ap-field ap-field-half">
            <label className="ap-label">{copy.hookTimeout}</label>
            <input
              type="number"
              className="ap-input"
              min={250}
              max={5000}
              value={agentSecurityTimeoutMs}
              onChange={(event) =>
                setAgentSecurityTimeoutMs(Number.parseInt(event.target.value, 10) || 1500)
              }
            />
          </div>
        </div>
        <div className="ap-row">
          <div className="ap-field ap-field-half">
            <label className="ap-label">{copy.retention}</label>
            <input
              type="number"
              className="ap-input"
              min={1}
              max={365}
              value={agentSecurityRetentionDays}
              onChange={(event) =>
                setAgentSecurityRetentionDays(Number.parseInt(event.target.value, 10) || 30)
              }
            />
          </div>
          <div className="ap-field ap-field-half">
            <label className="ap-label">{copy.scheduledScanInterval}</label>
            <input
              type="number"
              className="ap-input"
              min={1}
              max={168}
              disabled={!agentSecurityScheduledScan}
              value={agentSecurityScanIntervalHours}
              onChange={(event) =>
                setAgentSecurityScanIntervalHours(Number.parseInt(event.target.value, 10) || 24)
              }
            />
            <label className="ap-toggle-row">
              <input
                type="checkbox"
                checked={agentSecurityScheduledScan}
                onChange={(event) => setAgentSecurityScheduledScan(event.target.checked)}
              />
              <span>{copy.enableScheduledScans}</span>
            </label>
          </div>
        </div>
      </div>

      <ShellSandboxPolicySummary runtime={policies?.runtime} />

      {/* Installation Policies */}
      <div className="settings-section">
        <h3>{copy.installationPermissionsHeading}</h3>
        <label className="ap-toggle-row">
          <input
            type="checkbox"
            checked={allowCustom}
            onChange={(e) => setAllowCustom(e.target.checked)}
          />
          <span>{copy.allowCustomPacks}</span>
        </label>
        <label className="ap-toggle-row">
          <input
            type="checkbox"
            checked={allowGit}
            onChange={(e) => setAllowGit(e.target.checked)}
          />
          <span>{copy.allowGitInstall}</span>
        </label>
        <label className="ap-toggle-row">
          <input
            type="checkbox"
            checked={allowUrl}
            onChange={(e) => setAllowUrl(e.target.checked)}
          />
          <span>{copy.allowUrlInstall}</span>
        </label>
      </div>

      {/* Save */}
      <div className="ap-actions">
        <button type="button" className="button-primary" onClick={handleSave} disabled={saving}>
          {saving ? common.saving : copy.savePolicies}
        </button>
        <button type="button" className="button-secondary" onClick={load}>
          {copy.reset}
        </button>
        {policies && (
          <span className="ap-updated">
            {copy.lastUpdated(new Date(policies.updatedAt).toLocaleString())}
          </span>
        )}
      </div>

      <style>{`
        .ap-message {
          padding: 10px 14px;
          border-radius: 6px;
          margin-bottom: 16px;
          font-size: 13px;
        }
        .ap-error {
          background: rgba(239, 68, 68, 0.12);
          color: var(--color-error, #ef4444);
          border: 1px solid rgba(239, 68, 68, 0.25);
        }
        .ap-success {
          background: rgba(34, 197, 94, 0.12);
          color: var(--color-success, #22c55e);
          border: 1px solid rgba(34, 197, 94, 0.25);
        }
        .ap-field {
          margin-bottom: 14px;
        }
        .ap-field-half {
          flex: 1;
          min-width: 0;
        }
        .ap-label {
          display: block;
          font-size: 13px;
          font-weight: 500;
          color: var(--color-text-primary);
          margin-bottom: 5px;
        }
        .ap-input {
          width: 100%;
          padding: 8px 12px;
          border: 1px solid var(--color-border-subtle);
          border-radius: 6px;
          background: var(--color-bg-primary);
          color: var(--color-text-primary);
          font-size: 13px;
          box-sizing: border-box;
        }
        .ap-input:focus {
          outline: none;
          border-color: var(--accent);
        }
        .ap-hint {
          display: block;
          font-size: 11px;
          color: var(--color-text-muted);
          margin-top: 4px;
        }
        .ap-row {
          display: flex;
          gap: 16px;
        }
        .ap-policy-row {
          display: flex;
          align-items: baseline;
          justify-content: space-between;
          gap: 12px;
        }
        .ap-policy-row .ap-label {
          margin-bottom: 0;
        }
        .ap-policy-value {
          font-size: 13px;
          font-weight: 600;
          color: var(--color-text-primary);
          white-space: nowrap;
        }
        .ap-toggle-row {
          display: flex;
          align-items: center;
          gap: 10px;
          padding: 8px 0;
          font-size: 13px;
          color: var(--color-text-primary);
          cursor: pointer;
        }
        .ap-toggle-row input[type="checkbox"] {
          width: 16px;
          height: 16px;
          accent-color: var(--accent);
        }
        .ap-actions {
          display: flex;
          align-items: center;
          gap: 10px;
          margin-top: 20px;
          padding-top: 16px;
          border-top: 1px solid var(--color-border-subtle);
        }
        .ap-updated {
          font-size: 11px;
          color: var(--color-text-muted);
          margin-left: auto;
        }
      `}</style>
    </div>
  );
}
