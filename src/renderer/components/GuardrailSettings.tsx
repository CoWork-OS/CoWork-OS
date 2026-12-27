import { useState, useEffect } from "react";
import {
  GuardrailSettings as GuardrailSettingsType,
  DEFAULT_BLOCKED_COMMAND_RULES,
  DEFAULT_TRUSTED_COMMAND_PATTERNS,
} from "../../shared/types";
import { DEFAULT_GUARDRAIL_SETTINGS as DEFAULTS } from "../../shared/guardrail-defaults";
import { settingsCommonCopy } from "../i18n/settings/common";
import { settingsGuardrailCopy } from "../i18n/settings/guardrail";
import { useLanguage } from "../i18n/useLanguage";

export function GuardrailSettings() {
  const language = useLanguage();
  const copy = settingsGuardrailCopy[language];
  const common = settingsCommonCopy[language];
  const [settings, setSettings] = useState<GuardrailSettingsType | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [newPattern, setNewPattern] = useState("");
  const [newTrustedPattern, setNewTrustedPattern] = useState("");
  const [newDomain, setNewDomain] = useState("");
  const [newWebSearchAllowedDomain, setNewWebSearchAllowedDomain] = useState("");
  const [newWebSearchBlockedDomain, setNewWebSearchBlockedDomain] = useState("");

  useEffect(() => {
    loadSettings();
  }, []);

  const loadSettings = async () => {
    try {
      setLoading(true);
      const loaded = await window.electronAPI.getGuardrailSettings();
      setSettings(loaded);
    } catch (error) {
      console.error("Failed to load guardrail settings:", error);
    } finally {
      setLoading(false);
    }
  };

  const handleSave = async () => {
    if (!settings) return;
    try {
      setSaving(true);
      await window.electronAPI.saveGuardrailSettings(settings);
    } catch (error) {
      console.error("Failed to save guardrail settings:", error);
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    try {
      const defaults = await window.electronAPI.getGuardrailDefaults();
      setSettings(defaults);
    } catch (error) {
      console.error("Failed to reset guardrail settings:", error);
    }
  };

  const addCustomPattern = () => {
    if (!settings || !newPattern.trim()) return;
    if (settings.customBlockedPatterns.includes(newPattern.trim())) return;
    setSettings({
      ...settings,
      customBlockedPatterns: [...settings.customBlockedPatterns, newPattern.trim()],
    });
    setNewPattern("");
  };

  const removeCustomPattern = (pattern: string) => {
    if (!settings) return;
    setSettings({
      ...settings,
      customBlockedPatterns: settings.customBlockedPatterns.filter((p) => p !== pattern),
    });
  };

  const addTrustedPattern = () => {
    if (!settings || !newTrustedPattern.trim()) return;
    if (settings.trustedCommandPatterns.includes(newTrustedPattern.trim())) return;
    setSettings({
      ...settings,
      trustedCommandPatterns: [...settings.trustedCommandPatterns, newTrustedPattern.trim()],
    });
    setNewTrustedPattern("");
  };

  const removeTrustedPattern = (pattern: string) => {
    if (!settings) return;
    setSettings({
      ...settings,
      trustedCommandPatterns: settings.trustedCommandPatterns.filter((p) => p !== pattern),
    });
  };

  const addDomain = () => {
    if (!settings || !newDomain.trim()) return;
    if (settings.allowedDomains.includes(newDomain.trim())) return;
    setSettings({
      ...settings,
      allowedDomains: [...settings.allowedDomains, newDomain.trim()],
    });
    setNewDomain("");
  };

  const removeDomain = (domain: string) => {
    if (!settings) return;
    setSettings({
      ...settings,
      allowedDomains: settings.allowedDomains.filter((d) => d !== domain),
    });
  };

  const addWebSearchAllowedDomain = () => {
    if (!settings || !newWebSearchAllowedDomain.trim()) return;
    if (settings.webSearchAllowedDomains.includes(newWebSearchAllowedDomain.trim())) return;
    setSettings({
      ...settings,
      webSearchAllowedDomains: [
        ...settings.webSearchAllowedDomains,
        newWebSearchAllowedDomain.trim(),
      ],
    });
    setNewWebSearchAllowedDomain("");
  };

  const removeWebSearchAllowedDomain = (domain: string) => {
    if (!settings) return;
    setSettings({
      ...settings,
      webSearchAllowedDomains: settings.webSearchAllowedDomains.filter((d) => d !== domain),
    });
  };

  const addWebSearchBlockedDomain = () => {
    if (!settings || !newWebSearchBlockedDomain.trim()) return;
    if (settings.webSearchBlockedDomains.includes(newWebSearchBlockedDomain.trim())) return;
    setSettings({
      ...settings,
      webSearchBlockedDomains: [
        ...settings.webSearchBlockedDomains,
        newWebSearchBlockedDomain.trim(),
      ],
    });
    setNewWebSearchBlockedDomain("");
  };

  const removeWebSearchBlockedDomain = (domain: string) => {
    if (!settings) return;
    setSettings({
      ...settings,
      webSearchBlockedDomains: settings.webSearchBlockedDomains.filter((d) => d !== domain),
    });
  };

  if (loading || !settings) {
    return <div className="settings-loading">{copy.loading}</div>;
  }

  return (
    <>
      {/* Token Budget Section */}
      <div className="settings-section">
        <div className="settings-section-header">
          <h3>{copy.tokenBudgetHeading}</h3>
          <label className="settings-toggle">
            <input
              type="checkbox"
              checked={settings.tokenBudgetEnabled}
              onChange={(e) => setSettings({ ...settings, tokenBudgetEnabled: e.target.checked })}
            />
            <span className="toggle-slider"></span>
          </label>
        </div>
        <p className="settings-description">{copy.tokenBudgetDescription}</p>
        <div className="settings-inline-input">
          <label>{copy.maxTokensPerTurn}</label>
          <input
            type="number"
            className="settings-input settings-input-number"
            value={settings.maxTokensPerTask}
            onChange={(e) =>
              setSettings({
                ...settings,
                maxTokensPerTask: parseInt(e.target.value) || DEFAULTS.maxTokensPerTask,
              })
            }
            min={1000}
            max={10000000}
            step={1000}
            disabled={!settings.tokenBudgetEnabled}
          />
        </div>
        <p className="settings-hint">
          {copy.tokenBudgetHint(DEFAULTS.maxTokensPerTask.toLocaleString())}
        </p>
      </div>

      {/* Cost Budget Section */}
      <div className="settings-section">
        <div className="settings-section-header">
          <h3>{copy.costBudgetHeading}</h3>
          <label className="settings-toggle">
            <input
              type="checkbox"
              checked={settings.costBudgetEnabled}
              onChange={(e) => setSettings({ ...settings, costBudgetEnabled: e.target.checked })}
            />
            <span className="toggle-slider"></span>
          </label>
        </div>
        <p className="settings-description">{copy.costBudgetDescription}</p>
        <div className="settings-inline-input">
          <label>{copy.maxCostPerTask}</label>
          <input
            type="number"
            className="settings-input settings-input-number"
            value={settings.maxCostPerTask}
            onChange={(e) =>
              setSettings({
                ...settings,
                maxCostPerTask: parseFloat(e.target.value) || DEFAULTS.maxCostPerTask,
              })
            }
            min={0.01}
            max={100}
            step={0.1}
            disabled={!settings.costBudgetEnabled}
          />
        </div>
        <p className="settings-hint">{copy.costBudgetHint}</p>
      </div>

      {/* Iteration Limit Section */}
      <div className="settings-section">
        <div className="settings-section-header">
          <h3>{copy.iterationLimitHeading}</h3>
          <label className="settings-toggle">
            <input
              type="checkbox"
              checked={settings.iterationLimitEnabled}
              onChange={(e) =>
                setSettings({ ...settings, iterationLimitEnabled: e.target.checked })
              }
            />
            <span className="toggle-slider"></span>
          </label>
        </div>
        <p className="settings-description">{copy.iterationLimitDescription}</p>
        <div className="settings-inline-input">
          <label>{copy.maxIterationsPerWindow}</label>
          <input
            type="number"
            className="settings-input settings-input-number"
            value={settings.maxIterationsPerTask}
            onChange={(e) =>
              setSettings({
                ...settings,
                maxIterationsPerTask: parseInt(e.target.value) || DEFAULTS.maxIterationsPerTask,
              })
            }
            min={5}
            max={500}
            step={5}
            disabled={!settings.iterationLimitEnabled}
          />
        </div>
        <p className="settings-hint">
          {copy.iterationLimitHint(String(DEFAULTS.maxIterationsPerTask))}
        </p>
      </div>

      {/* Execution Continuation Section */}
      <div className="settings-section">
        <div className="settings-section-header">
          <h3>{copy.executionContinuationHeading}</h3>
          <label className="settings-toggle">
            <input
              type="checkbox"
              checked={settings.autoContinuationEnabled}
              onChange={(e) =>
                setSettings({ ...settings, autoContinuationEnabled: e.target.checked })
              }
            />
            <span className="toggle-slider"></span>
          </label>
        </div>
        <p className="settings-description">{copy.executionContinuationDescription}</p>
        <div className="settings-inline-input">
          <label>{copy.maxAutoContinuations}</label>
          <input
            type="number"
            className="settings-input settings-input-number"
            value={settings.defaultMaxAutoContinuations}
            onChange={(e) =>
              setSettings({
                ...settings,
                defaultMaxAutoContinuations: parseInt(e.target.value) || 0,
              })
            }
            min={0}
            max={20}
            step={1}
            disabled={!settings.autoContinuationEnabled}
          />
        </div>
        <div className="settings-inline-input">
          <label>{copy.minProgressScore}</label>
          <input
            type="number"
            className="settings-input settings-input-number"
            value={settings.defaultMinProgressScore}
            onChange={(e) =>
              setSettings({
                ...settings,
                defaultMinProgressScore: parseFloat(e.target.value) || 0,
              })
            }
            min={-1}
            max={1}
            step={0.05}
            disabled={!settings.autoContinuationEnabled}
          />
        </div>
        <div className="settings-section-header">
          <h4>{copy.continuationCompaction}</h4>
          <label className="settings-toggle">
            <input
              type="checkbox"
              checked={settings.compactOnContinuation}
              onChange={(e) =>
                setSettings({ ...settings, compactOnContinuation: e.target.checked })
              }
              disabled={!settings.autoContinuationEnabled}
            />
            <span className="toggle-slider"></span>
          </label>
        </div>
        <div className="settings-inline-input">
          <label>{copy.compactionThresholdRatio}</label>
          <input
            type="number"
            className="settings-input settings-input-number"
            value={settings.compactionThresholdRatio}
            onChange={(e) =>
              setSettings({
                ...settings,
                compactionThresholdRatio: parseFloat(e.target.value) || 0.9,
              })
            }
            min={0.5}
            max={0.95}
            step={0.01}
            disabled={!settings.autoContinuationEnabled || !settings.compactOnContinuation}
          />
        </div>
        <div className="settings-inline-input">
          <label>{copy.loopWarningThreshold}</label>
          <input
            type="number"
            className="settings-input settings-input-number"
            value={settings.loopWarningThreshold}
            onChange={(e) =>
              setSettings({
                ...settings,
                loopWarningThreshold: parseInt(e.target.value, 10) || DEFAULTS.loopWarningThreshold,
              })
            }
            min={1}
            max={200}
            step={1}
            disabled={!settings.autoContinuationEnabled}
          />
        </div>
        <div className="settings-inline-input">
          <label>{copy.loopCriticalThreshold}</label>
          <input
            type="number"
            className="settings-input settings-input-number"
            value={settings.loopCriticalThreshold}
            onChange={(e) =>
              setSettings({
                ...settings,
                loopCriticalThreshold:
                  parseInt(e.target.value, 10) || DEFAULTS.loopCriticalThreshold,
              })
            }
            min={1}
            max={400}
            step={1}
            disabled={!settings.autoContinuationEnabled}
          />
        </div>
        <div className="settings-inline-input">
          <label>{copy.noProgressBreaker}</label>
          <input
            type="number"
            className="settings-input settings-input-number"
            value={settings.globalNoProgressCircuitBreaker}
            onChange={(e) =>
              setSettings({
                ...settings,
                globalNoProgressCircuitBreaker:
                  parseInt(e.target.value, 10) || DEFAULTS.globalNoProgressCircuitBreaker,
              })
            }
            min={1}
            max={1000}
            step={1}
            disabled={!settings.autoContinuationEnabled}
          />
        </div>
        <div className="settings-inline-input">
          <label>{copy.sideChannelDuringExecution}</label>
          <select
            className="settings-input"
            value={settings.sideChannelDuringExecution}
            onChange={(e) =>
              setSettings({
                ...settings,
                sideChannelDuringExecution: e.target.value as "paused" | "limited" | "enabled",
              })
            }
          >
            <option value="paused">{copy.sideChannelPaused}</option>
            <option value="limited">{copy.sideChannelLimited}</option>
            <option value="enabled">{copy.sideChannelEnabled}</option>
          </select>
        </div>
        <div className="settings-inline-input">
          <label>{copy.sideChannelMaxCalls}</label>
          <input
            type="number"
            className="settings-input settings-input-number"
            value={settings.sideChannelMaxCallsPerWindow}
            onChange={(e) =>
              setSettings({
                ...settings,
                sideChannelMaxCallsPerWindow: parseInt(e.target.value, 10) || 2,
              })
            }
            min={0}
            max={100}
            step={1}
            disabled={settings.sideChannelDuringExecution !== "limited"}
          />
        </div>
        <div className="settings-section-header">
          <h4>{copy.lifetimeTurnCap}</h4>
          <label className="settings-toggle">
            <input
              type="checkbox"
              checked={settings.lifetimeTurnCapEnabled}
              onChange={(e) =>
                setSettings({ ...settings, lifetimeTurnCapEnabled: e.target.checked })
              }
            />
            <span className="toggle-slider"></span>
          </label>
        </div>
        <div className="settings-inline-input">
          <label>{copy.defaultLifetimeTurnCap}</label>
          <input
            type="number"
            className="settings-input settings-input-number"
            value={settings.defaultLifetimeTurnCap}
            onChange={(e) =>
              setSettings({
                ...settings,
                defaultLifetimeTurnCap: parseInt(e.target.value) || DEFAULTS.defaultLifetimeTurnCap,
              })
            }
            min={20}
            max={5000}
            step={10}
            disabled={!settings.lifetimeTurnCapEnabled}
          />
        </div>
        <p className="settings-hint">
          {copy.continuationDefaults(
            String(DEFAULTS.defaultMaxAutoContinuations),
            String(DEFAULTS.defaultMinProgressScore),
            String(DEFAULTS.defaultLifetimeTurnCap),
          )}
        </p>
      </div>

      {/* Dangerous Commands Section */}
      <div className="settings-section">
        <div className="settings-section-header">
          <h3>{copy.dangerousCommandsHeading}</h3>
          <label className="settings-toggle">
            <input
              type="checkbox"
              checked={settings.blockDangerousCommands}
              onChange={(e) =>
                setSettings({ ...settings, blockDangerousCommands: e.target.checked })
              }
            />
            <span className="toggle-slider"></span>
          </label>
        </div>
        <p className="settings-description">{copy.dangerousCommandsDescription}</p>

        <div className="settings-subsection">
          <h4>{copy.builtInBlockedPatterns}</h4>
          <div className="pattern-list">
            {DEFAULT_BLOCKED_COMMAND_RULES.map((rule, index) => (
              <span key={index} className="pattern-tag builtin" title={rule.pattern}>
                {rule.label}
              </span>
            ))}
          </div>
        </div>

        <div className="settings-subsection">
          <h4>{copy.customBlockedPatterns}</h4>
          <p className="settings-description">{copy.customBlockedPatternsDescription}</p>
          <div className="settings-input-group">
            <input
              type="text"
              className="settings-input"
              placeholder={copy.customBlockedPatternsPlaceholder}
              value={newPattern}
              onChange={(e) => setNewPattern(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && addCustomPattern()}
              disabled={!settings.blockDangerousCommands}
            />
            <button
              className="button-small button-secondary"
              onClick={addCustomPattern}
              disabled={!settings.blockDangerousCommands || !newPattern.trim()}
            >
              {copy.add}
            </button>
          </div>
          {settings.customBlockedPatterns.length > 0 ? (
            <div className="pattern-list">
              {settings.customBlockedPatterns.map((pattern, index) => (
                <span key={index} className="pattern-tag custom">
                  {pattern}
                  <button
                    className="pattern-remove"
                    onClick={() => removeCustomPattern(pattern)}
                    title={copy.removePattern}
                  >
                    x
                  </button>
                </span>
              ))}
            </div>
          ) : (
            <p className="settings-hint">{copy.noCustomBlockedPatterns}</p>
          )}
        </div>
      </div>

      {/* Auto-Approve Trusted Commands Section */}
      <div className="settings-section">
        <div className="settings-section-header">
          <h3>{copy.autoApproveTrustedHeading}</h3>
          <label className="settings-toggle">
            <input
              type="checkbox"
              checked={settings.autoApproveTrustedCommands}
              onChange={(e) =>
                setSettings({ ...settings, autoApproveTrustedCommands: e.target.checked })
              }
            />
            <span className="toggle-slider"></span>
          </label>
        </div>
        <p className="settings-description">{copy.autoApproveTrustedDescription}</p>

        {settings.autoApproveTrustedCommands && (
          <>
            <div className="settings-subsection">
              <h4>{copy.builtInTrustedPatterns}</h4>
              <p className="settings-description">{copy.builtInTrustedPatternsDescription}</p>
              <div className="pattern-list">
                {DEFAULT_TRUSTED_COMMAND_PATTERNS.slice(0, 15).map((pattern, index) => (
                  <span key={index} className="pattern-tag builtin trusted" title={pattern}>
                    {pattern}
                  </span>
                ))}
                {DEFAULT_TRUSTED_COMMAND_PATTERNS.length > 15 && (
                  <span className="pattern-tag builtin trusted">
                    {copy.morePatterns(DEFAULT_TRUSTED_COMMAND_PATTERNS.length - 15)}
                  </span>
                )}
              </div>
            </div>

            <div className="settings-subsection">
              <h4>{copy.customTrustedPatterns}</h4>
              <p className="settings-description">{copy.customTrustedPatternsDescription}</p>
              <div className="settings-input-group">
                <input
                  type="text"
                  className="settings-input"
                  placeholder={copy.customTrustedPatternsPlaceholder}
                  value={newTrustedPattern}
                  onChange={(e) => setNewTrustedPattern(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && addTrustedPattern()}
                />
                <button
                  className="button-small button-secondary"
                  onClick={addTrustedPattern}
                  disabled={!newTrustedPattern.trim()}
                >
                  {copy.add}
                </button>
              </div>
              {settings.trustedCommandPatterns.length > 0 ? (
                <div className="pattern-list">
                  {settings.trustedCommandPatterns.map((pattern, index) => (
                    <span key={index} className="pattern-tag custom trusted">
                      {pattern}
                      <button
                        className="pattern-remove"
                        onClick={() => removeTrustedPattern(pattern)}
                        title={copy.removePattern}
                      >
                        x
                      </button>
                    </span>
                  ))}
                </div>
              ) : (
                <p className="settings-hint">{copy.noCustomTrustedPatterns}</p>
              )}
            </div>
          </>
        )}

        <p className="settings-hint warning">{copy.blockedPriorityHint}</p>
      </div>

      {/* File Size Limit Section */}
      <div className="settings-section">
        <div className="settings-section-header">
          <h3>{copy.fileSizeLimitHeading}</h3>
          <label className="settings-toggle">
            <input
              type="checkbox"
              checked={settings.fileSizeLimitEnabled}
              onChange={(e) => setSettings({ ...settings, fileSizeLimitEnabled: e.target.checked })}
            />
            <span className="toggle-slider"></span>
          </label>
        </div>
        <p className="settings-description">{copy.fileSizeLimitDescription}</p>
        <div className="settings-inline-input">
          <label>{copy.maxFileSize}</label>
          <input
            type="number"
            className="settings-input settings-input-number"
            value={settings.maxFileSizeMB}
            onChange={(e) =>
              setSettings({
                ...settings,
                maxFileSizeMB: parseInt(e.target.value) || DEFAULTS.maxFileSizeMB,
              })
            }
            min={1}
            max={500}
            step={10}
            disabled={!settings.fileSizeLimitEnabled}
          />
        </div>
        <p className="settings-hint">{copy.fileSizeLimitHint}</p>
      </div>

      {/* Web Search Policy Section */}
      <div className="settings-section">
        <div className="settings-section-header">
          <h3>{copy.webSearchPolicyHeading}</h3>
        </div>
        <p className="settings-description">{copy.webSearchPolicyDescription}</p>
        <div className="settings-inline-input">
          <label>{copy.mode}</label>
          <select
            className="settings-input"
            value={settings.webSearchMode}
            onChange={(e) =>
              setSettings({
                ...settings,
                webSearchMode: e.target.value as "disabled" | "cached" | "live",
              })
            }
          >
            <option value="disabled">{copy.modeDisabled}</option>
            <option value="cached">{copy.modeCached}</option>
            <option value="live">{copy.modeLive}</option>
          </select>
        </div>
        <div className="settings-inline-input">
          <label>{copy.maxUsesPerTask}</label>
          <input
            type="number"
            className="settings-input settings-input-number"
            value={settings.webSearchMaxUsesPerTask}
            onChange={(e) =>
              setSettings({
                ...settings,
                webSearchMaxUsesPerTask: parseInt(e.target.value, 10) || 1,
              })
            }
            min={1}
            max={500}
            step={1}
          />
        </div>
        <div className="settings-inline-input">
          <label>{copy.maxUsesPerStep}</label>
          <input
            type="number"
            className="settings-input settings-input-number"
            value={settings.webSearchMaxUsesPerStep}
            onChange={(e) =>
              setSettings({
                ...settings,
                webSearchMaxUsesPerStep: parseInt(e.target.value, 10) || 1,
              })
            }
            min={1}
            max={100}
            step={1}
          />
        </div>
        <p className="settings-hint">
          {copy.webSearchDefaultsHint(
            String(DEFAULTS.webSearchMaxUsesPerTask),
            String(DEFAULTS.webSearchMaxUsesPerStep),
          )}
        </p>
        <div className="settings-subsection">
          <h4>{copy.allowedDomains}</h4>
          <p className="settings-description">{copy.allowedDomainsDescription}</p>
          <div className="settings-input-group">
            <input
              type="text"
              className="settings-input"
              placeholder={copy.allowedDomainsPlaceholder}
              value={newWebSearchAllowedDomain}
              onChange={(e) => setNewWebSearchAllowedDomain(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && addWebSearchAllowedDomain()}
            />
            <button
              className="button-small button-secondary"
              onClick={addWebSearchAllowedDomain}
              disabled={!newWebSearchAllowedDomain.trim()}
            >
              {copy.add}
            </button>
          </div>
          {settings.webSearchAllowedDomains.length > 0 ? (
            <div className="pattern-list">
              {settings.webSearchAllowedDomains.map((domain, index) => (
                <span key={index} className="pattern-tag domain">
                  {domain}
                  <button
                    className="pattern-remove"
                    onClick={() => removeWebSearchAllowedDomain(domain)}
                    title={copy.removeDomain}
                  >
                    x
                  </button>
                </span>
              ))}
            </div>
          ) : (
            <p className="settings-hint">{copy.noAllowlist}</p>
          )}
        </div>
        <div className="settings-subsection">
          <h4>{copy.blockedDomains}</h4>
          <p className="settings-description">{copy.blockedDomainsDescription}</p>
          <div className="settings-input-group">
            <input
              type="text"
              className="settings-input"
              placeholder={copy.blockedDomainsPlaceholder}
              value={newWebSearchBlockedDomain}
              onChange={(e) => setNewWebSearchBlockedDomain(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && addWebSearchBlockedDomain()}
            />
            <button
              className="button-small button-secondary"
              onClick={addWebSearchBlockedDomain}
              disabled={!newWebSearchBlockedDomain.trim()}
            >
              {copy.add}
            </button>
          </div>
          {settings.webSearchBlockedDomains.length > 0 ? (
            <div className="pattern-list">
              {settings.webSearchBlockedDomains.map((domain, index) => (
                <span key={index} className="pattern-tag custom">
                  {domain}
                  <button
                    className="pattern-remove"
                    onClick={() => removeWebSearchBlockedDomain(domain)}
                    title={copy.removeDomain}
                  >
                    x
                  </button>
                </span>
              ))}
            </div>
          ) : (
            <p className="settings-hint">{copy.noBlockedDomains}</p>
          )}
        </div>
        <p className="settings-hint">{copy.domainPrecedenceHint}</p>
      </div>

      {/* Network Domain Allowlist Section */}
      <div className="settings-section">
        <div className="settings-section-header">
          <h3>{copy.networkAllowlistHeading}</h3>
          <label className="settings-toggle">
            <input
              type="checkbox"
              checked={settings.enforceAllowedDomains}
              onChange={(e) =>
                setSettings({ ...settings, enforceAllowedDomains: e.target.checked })
              }
            />
            <span className="toggle-slider"></span>
          </label>
        </div>
        <p className="settings-description">{copy.networkAllowlistDescription}</p>

        {settings.enforceAllowedDomains && (
          <div className="settings-subsection">
            <div className="settings-input-group">
              <input
                type="text"
                className="settings-input"
                placeholder={copy.networkAllowlistPlaceholder}
                value={newDomain}
                onChange={(e) => setNewDomain(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && addDomain()}
              />
              <button
                className="button-small button-secondary"
                lang={language}
                onClick={addDomain}
                disabled={!newDomain.trim()}
              >
                {copy.add}
              </button>
            </div>
            {settings.allowedDomains.length > 0 ? (
              <div className="pattern-list">
                {settings.allowedDomains.map((domain, index) => (
                  <span key={index} className="pattern-tag domain">
                    {domain}
                    <button
                      className="pattern-remove"
                      onClick={() => removeDomain(domain)}
                      title={copy.removeDomain}
                    >
                      x
                    </button>
                  </span>
                ))}
              </div>
            ) : (
              <p className="settings-hint warning" lang={language}>
                {copy.noDomainsWarning}
              </p>
            )}
            <p className="settings-hint" lang={language}>
              {copy.networkAllowlistHint}
            </p>
          </div>
        )}
      </div>

      {/* Behavior Adaptation */}
      <div className="settings-section">
        <div className="settings-section-header">
          <h3>{copy.behaviorAdaptationHeading}</h3>
        </div>
        <p className="settings-description">{copy.behaviorAdaptationDescription}</p>

        <div className="settings-form-group">
          <div className="settings-section-header">
            <label>{copy.adaptiveStyle}</label>
            <label className="settings-toggle">
              <input
                type="checkbox"
                checked={settings.adaptiveStyleEnabled}
                onChange={(e) =>
                  setSettings({ ...settings, adaptiveStyleEnabled: e.target.checked })
                }
              />
              <span className="toggle-slider" />
            </label>
          </div>
          <p className="settings-hint">{copy.adaptiveStyleHint}</p>

          <div className="settings-inline-input">
            <label>{copy.maxStyleDrift}</label>
            <input
              type="number"
              className="settings-input settings-input-number"
              value={settings.adaptiveStyleMaxDriftPerWeek}
              onChange={(e) =>
                setSettings({
                  ...settings,
                  adaptiveStyleMaxDriftPerWeek: Math.max(0, parseInt(e.target.value) || 1),
                })
              }
              min={0}
              max={10}
              step={1}
              disabled={!settings.adaptiveStyleEnabled}
            />
          </div>

          <div style={{ marginTop: "8px" }}>
            <button
              className="button-small button-secondary"
              onClick={async () => {
                try {
                  await window.electronAPI.resetAdaptiveStyle();
                } catch (error) {
                  console.error("Failed to reset adaptive style:", error);
                }
              }}
              disabled={!settings.adaptiveStyleEnabled}
            >
              {copy.resetLearnedStyle}
            </button>
          </div>
        </div>

        <div className="settings-form-group">
          <div className="settings-section-header">
            <label>{copy.channelPersona}</label>
            <label className="settings-toggle">
              <input
                type="checkbox"
                checked={settings.channelPersonaEnabled}
                onChange={(e) =>
                  setSettings({ ...settings, channelPersonaEnabled: e.target.checked })
                }
              />
              <span className="toggle-slider" />
            </label>
          </div>
          <p className="settings-hint">{copy.channelPersonaHint}</p>
        </div>
      </div>

      {/* Actions */}
      <div className="settings-actions">
        <button className="button-secondary" onClick={handleReset} disabled={saving}>
          {copy.resetToDefaults}
        </button>
        <button className="button-primary" onClick={handleSave} disabled={saving}>
          {saving ? common.saving : common.saveSettings}
        </button>
      </div>
    </>
  );
}
