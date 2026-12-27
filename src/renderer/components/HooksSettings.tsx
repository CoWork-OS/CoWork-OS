import { useState, useEffect } from "react";
import type {
  HooksSettingsData,
  HooksStatus,
  GmailHooksSettingsData,
  ResendHooksSettingsData,
} from "../../shared/types";
import { hookMappingRevision } from "./automation-library";
import { settingsCommonCopy } from "../i18n/settings/common";
import { settingsHooksCopy } from "../i18n/settings/hooks";
import { useLanguage } from "../i18n/useLanguage";

export function HooksSettings({ focusHookId }: { focusHookId?: string }) {
  const language = useLanguage();
  const copy = settingsHooksCopy[language];
  const common = settingsCommonCopy[language];
  const [settings, setSettings] = useState<HooksSettingsData | null>(null);
  const [status, setStatus] = useState<HooksStatus | null>(null);
  const [gmailStatus, setGmailStatus] = useState<{
    configured: boolean;
    running: boolean;
    account?: string;
    topic?: string;
    gogAvailable: boolean;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // Gmail configuration state
  const [gmailAccount, setGmailAccount] = useState("");
  const [gmailTopic, setGmailTopic] = useState("");
  const [resendWebhookSecret, setResendWebhookSecret] = useState("");
  const [resendAllowUnsafe, setResendAllowUnsafe] = useState(false);

  useEffect(() => {
    loadSettings();
    loadStatus();
    loadGmailStatus();
  }, []);

  const loadSettings = async () => {
    try {
      const data = await window.electronAPI.getHooksSettings();
      setSettings(data);
      if (data.gmail) {
        setGmailAccount(data.gmail.account || "");
        setGmailTopic(data.gmail.topic || "");
      }
      if (data.resend) {
        setResendWebhookSecret(data.resend.webhookSecret || "");
        setResendAllowUnsafe(Boolean(data.resend.allowUnsafeExternalContent));
      }
    } catch (err) {
      console.error("Failed to load hooks settings:", err);
      setError(copy.loadFailed);
    } finally {
      setLoading(false);
    }
  };

  const loadStatus = async () => {
    try {
      const data = await window.electronAPI.getHooksStatus();
      setStatus(data);
    } catch (err) {
      console.error("Failed to load hooks status:", err);
    }
  };

  const loadGmailStatus = async () => {
    try {
      const data = await window.electronAPI.getGmailHooksStatus();
      setGmailStatus(data);
    } catch (err) {
      console.error("Failed to load Gmail status:", err);
    }
  };

  const handleEnableHooks = async () => {
    setSaving(true);
    setError(null);
    try {
      const result = await window.electronAPI.enableHooks();
      if (result.gmailWatcherError) {
        setSuccess(copy.webhooksEnabledWatcherFailed(result.gmailWatcherError));
      } else {
        setSuccess(copy.webhooksEnabled);
      }
      await loadSettings();
      await loadStatus();
    } catch (err: Any) {
      setError(err.message || copy.failedToEnableWebhooks);
    } finally {
      setSaving(false);
    }
  };

  const handleDisableHooks = async () => {
    setSaving(true);
    setError(null);
    try {
      await window.electronAPI.disableHooks();
      setSuccess(copy.webhooksDisabled);
      await loadSettings();
      await loadStatus();
      await loadGmailStatus();
    } catch (err: Any) {
      setError(err.message || copy.failedToDisableWebhooks);
    } finally {
      setSaving(false);
    }
  };

  const handleRegenerateToken = async () => {
    if (!confirm(copy.confirmRegenerateToken)) {
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const result = await window.electronAPI.regenerateHookToken();
      // Show the new token in an alert so user can copy it (it won't be visible after refresh)
      alert(copy.newTokenAlert(result.token));
      setSuccess(copy.tokenRegenerated);
      await loadSettings();
    } catch (err: Any) {
      setError(err.message || copy.failedToRegenerateToken);
    } finally {
      setSaving(false);
    }
  };

  const handleConfigureGmail = async () => {
    if (!gmailAccount.trim()) {
      setError(copy.gmailAccountRequired);
      return;
    }
    if (!gmailTopic.trim()) {
      setError(copy.pubSubTopicRequired);
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const config: GmailHooksSettingsData = {
        account: gmailAccount.trim(),
        topic: gmailTopic.trim(),
      };
      await window.electronAPI.configureGmailHooks(config);
      setSuccess(copy.gmailHooksConfigured);
      await loadSettings();
      await loadGmailStatus();
    } catch (err: Any) {
      setError(err.message || copy.failedToConfigureGmail);
    } finally {
      setSaving(false);
    }
  };

  const handleConfigureResend = async () => {
    if (!settings?.enabled) {
      setError(copy.enableWebhooksFirst);
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const resendConfig: ResendHooksSettingsData = {
        allowUnsafeExternalContent: resendAllowUnsafe,
      };

      const secret = resendWebhookSecret.trim();
      if (secret !== "***configured***") {
        resendConfig.webhookSecret = secret;
      }

      const presetSet = new Set(settings.presets || []);
      presetSet.add("resend");

      await window.electronAPI.saveHooksSettings({
        presets: Array.from(presetSet),
        resend: resendConfig,
      });

      setSuccess(copy.resendPresetConfigured);
      await loadSettings();
      await loadStatus();
    } catch (err: Any) {
      setError(err.message || copy.failedToConfigureResend);
    } finally {
      setSaving(false);
    }
  };

  const handleStartGmailWatcher = async () => {
    setSaving(true);
    setError(null);
    try {
      const result = await window.electronAPI.startGmailWatcher();
      if (result.ok) {
        setSuccess(copy.gmailWatcherStarted);
      } else {
        setError(result.error || copy.failedToStartGmailWatcher);
      }
      await loadGmailStatus();
    } catch (err: Any) {
      setError(err.message || copy.failedToStartGmailWatcher);
    } finally {
      setSaving(false);
    }
  };

  const handleStopGmailWatcher = async () => {
    setSaving(true);
    setError(null);
    try {
      await window.electronAPI.stopGmailWatcher();
      setSuccess(copy.gmailWatcherStopped);
      await loadGmailStatus();
    } catch (err: Any) {
      setError(err.message || copy.failedToStopGmailWatcher);
    } finally {
      setSaving(false);
    }
  };

  // Clear success/error messages after delay
  useEffect(() => {
    if (success) {
      const timer = setTimeout(() => setSuccess(null), 3000);
      return () => clearTimeout(timer);
    }
  }, [success]);

  useEffect(() => {
    if (error) {
      const timer = setTimeout(() => setError(null), 5000);
      return () => clearTimeout(timer);
    }
  }, [error]);

  if (loading) {
    return (
      <div className="settings-loading" lang={language}>
        {copy.loading}
      </div>
    );
  }

  const isEnabled = settings?.enabled && status?.serverRunning;
  const focusParts = focusHookId ? /^legacy:([^:]+):(\d+)$/.exec(focusHookId) : null;
  const hookMappings = settings?.mappings || [];
  const isCurrentLegacyReference =
    Boolean(focusParts && settings) && hookMappingRevision(hookMappings) === focusParts?.[1];
  const focusedHook =
    hookMappings.find((mapping) => mapping.id === focusHookId) ||
    (isCurrentLegacyReference && focusParts
      ? hookMappings[Number(focusParts[2])]?.id
        ? undefined
        : hookMappings[Number(focusParts[2])]
      : undefined);

  return (
    <div className="settings-subsection" lang={language}>
      {focusHookId && (
        <div className="settings-message" role="status">
          {focusedHook ? (
            <>
              {copy.selectedRulePrefix} <strong>{focusedHook.name || focusHookId}</strong>
              {copy.selectedRuleSuffix(focusedHook.match?.path)}
            </>
          ) : (
            <>{copy.ruleUnavailable(focusHookId)}</>
          )}
        </div>
      )}
      {/* Status Messages */}
      {success && (
        <div className="settings-message success">
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          >
            <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
            <polyline points="22 4 12 14.01 9 11.01" />
          </svg>
          {success}
        </div>
      )}
      {error && (
        <div className="settings-message error">
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          >
            <circle cx="12" cy="12" r="10" />
            <line x1="12" y1="8" x2="12" y2="12" />
            <line x1="12" y1="16" x2="12.01" y2="16" />
          </svg>
          {error}
        </div>
      )}

      {/* Webhooks Section */}
      <div className="settings-section">
        <h3>{copy.webhooksHeading}</h3>
        <p className="settings-description">{copy.webhooksDescription}</p>

        {/* Status Indicator */}
        <div className="hooks-status">
          <div className="status-indicator">
            <span className={`status-dot ${isEnabled ? "connected" : "disconnected"}`} />
            <span>{isEnabled ? copy.serverRunning : copy.serverStopped}</span>
          </div>
          {status?.serverAddress && (
            <span className="status-address">
              http://{status.serverAddress.host}:{status.serverAddress.port}
            </span>
          )}
        </div>

        {/* Enable/Disable Button */}
        <div className="settings-row">
          <button
            className={`settings-button ${isEnabled ? "danger" : "primary"}`}
            onClick={isEnabled ? handleDisableHooks : handleEnableHooks}
            disabled={saving}
          >
            {saving ? copy.processing : isEnabled ? copy.disableWebhooks : copy.enableWebhooks}
          </button>
        </div>

        {/* Token Configuration */}
        {settings?.enabled && (
          <div className="hooks-token-section">
            <div className="settings-row">
              <label>{copy.authenticationToken}</label>
              <div className="token-display">
                <code>{settings.token || copy.notConfigured}</code>
                <button
                  className="settings-button small"
                  onClick={handleRegenerateToken}
                  disabled={saving}
                >
                  {copy.regenerate}
                </button>
              </div>
            </div>
            <p className="settings-hint">
              {copy.tokenHintPrefix} <code>Authorization: Bearer &lt;token&gt;</code>{" "}
              {copy.tokenHintMiddle} <code>X-CoWork-Token</code>
              {copy.tokenHintSuffix}
            </p>
          </div>
        )}
      </div>

      {/* Webhook Endpoints */}
      {settings?.enabled && (
        <div className="settings-section">
          <h3>{copy.availableEndpoints}</h3>
          <div className="endpoints-list">
            <div className="endpoint-item">
              <code>POST /hooks/wake</code>
              <span className="endpoint-desc">{copy.endpointWake}</span>
            </div>
            <div className="endpoint-item">
              <code>POST /hooks/agent</code>
              <span className="endpoint-desc">{copy.endpointAgent}</span>
            </div>
            {settings.presets.includes("gmail") && (
              <div className="endpoint-item">
                <code>POST /hooks/gmail</code>
                <span className="endpoint-desc">{copy.endpointGmail}</span>
              </div>
            )}
            {settings.presets.includes("resend") && (
              <div className="endpoint-item">
                <code>POST /hooks/resend</code>
                <span className="endpoint-desc">{copy.endpointResend}</span>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Gmail Pub/Sub Section */}
      <div className="settings-section">
        <h3>{copy.gmailPubSubHeading}</h3>
        <p className="settings-description">
          {copy.gmailPubSubDescriptionPrefix}{" "}
          <a href="https://gogcli.sh/" target="_blank" rel="noopener noreferrer">
            gog (gogcli)
          </a>{" "}
          {copy.gmailPubSubDescriptionSuffix}
        </p>

        {/* gog availability status */}
        <div className="hooks-status">
          <div className="status-indicator">
            <span className={`status-dot ${gmailStatus?.gogAvailable ? "connected" : "error"}`} />
            <span>{gmailStatus?.gogAvailable ? copy.gogAvailable : copy.gogNotFound}</span>
          </div>
        </div>

        {/* Gmail Watcher Status */}
        {gmailStatus?.running && (
          <div className="hooks-status">
            <div className="status-indicator">
              <span className="status-dot connected" />
              <span>{copy.gmailWatcherRunning(gmailStatus.account)}</span>
            </div>
          </div>
        )}

        {/* Gmail Configuration */}
        <div className="settings-row">
          <label>{copy.gmailAccount}</label>
          <input
            type="email"
            aria-label={copy.gmailAccount}
            value={gmailAccount}
            onChange={(e) => setGmailAccount(e.target.value)}
            placeholder="your-email@gmail.com"
            disabled={saving || !settings?.enabled}
          />
        </div>

        <div className="settings-row">
          <label>{copy.pubSubTopic}</label>
          <input
            type="text"
            aria-label={copy.pubSubTopic}
            value={gmailTopic}
            onChange={(e) => setGmailTopic(e.target.value)}
            placeholder="projects/your-project/topics/gmail-watch"
            disabled={saving || !settings?.enabled}
          />
          <p className="settings-hint">{copy.topicHint}</p>
        </div>

        {/* Gmail Actions */}
        <div className="settings-row button-row">
          <button
            className="settings-button"
            onClick={handleConfigureGmail}
            disabled={saving || !settings?.enabled || !gmailAccount.trim() || !gmailTopic.trim()}
          >
            {saving ? common.saving : copy.saveGmailConfiguration}
          </button>

          {gmailStatus?.configured && (
            <>
              {gmailStatus.running ? (
                <button
                  className="settings-button danger"
                  onClick={handleStopGmailWatcher}
                  disabled={saving}
                >
                  {copy.stopWatcher}
                </button>
              ) : (
                <button
                  className="settings-button primary"
                  onClick={handleStartGmailWatcher}
                  disabled={saving || !settings?.enabled || !gmailStatus.gogAvailable}
                >
                  {copy.startWatcher}
                </button>
              )}
            </>
          )}
        </div>

        {!settings?.enabled && (
          <p className="settings-hint warning">{copy.enableWebhooksForGmail}</p>
        )}
      </div>

      {/* Resend Inbound Section */}
      <div className="settings-section">
        <h3>{copy.resendHeading}</h3>
        <p className="settings-description">{copy.resendDescription}</p>
        <div className="hooks-status">
          <div className="status-indicator">
            <span
              className={`status-dot ${settings?.presets.includes("resend") ? "connected" : "disconnected"}`}
            />
            <span>
              {settings?.presets.includes("resend") ? copy.presetEnabled : copy.presetNotEnabled}
            </span>
          </div>
          <span className="status-address">POST /hooks/resend</span>
        </div>

        <p className="settings-hint">
          {copy.resendTokenHint}
          <br />
          <code>https://YOUR_HOST/hooks/resend?token=YOUR_TOKEN</code>
        </p>

        <div className="settings-row">
          <label>{copy.webhookSigningSecret}</label>
          <input
            type="password"
            aria-label={copy.webhookSigningSecret}
            value={resendWebhookSecret}
            onChange={(e) => setResendWebhookSecret(e.target.value)}
            placeholder="whsec_..."
            disabled={saving || !settings?.enabled}
          />
          <p className="settings-hint">{copy.resendSignatureHint}</p>
        </div>

        <div className="settings-row">
          <label className="registry-verified-checkbox">
            <input
              type="checkbox"
              checked={resendAllowUnsafe}
              onChange={(e) => setResendAllowUnsafe(e.target.checked)}
              disabled={saving || !settings?.enabled}
            />
            {copy.allowUnsafeContent}
          </label>
        </div>

        <div className="settings-row button-row">
          <button
            className="settings-button"
            onClick={handleConfigureResend}
            disabled={saving || !settings?.enabled}
          >
            {saving ? common.saving : copy.saveResendConfiguration}
          </button>
        </div>

        {!settings?.enabled && (
          <p className="settings-hint warning">{copy.enableWebhooksForResend}</p>
        )}
      </div>

      {/* Usage Examples */}
      <div className="settings-section">
        <h3>{copy.usageExamples}</h3>
        <div className="code-example">
          <p className="example-title">{copy.exampleTriggerTask}</p>
          <pre>
            {`curl -X POST http://127.0.0.1:${settings?.port || 9877}/hooks/agent \\
  -H 'Authorization: Bearer YOUR_TOKEN' \\
  -H 'Content-Type: application/json' \\
  -d '{"message": "Summarize my inbox", "name": "Email"}'`}
          </pre>
        </div>

        <div className="code-example">
          <p className="example-title">{copy.exampleWakeAgent}</p>
          <pre>
            {`curl -X POST http://127.0.0.1:${settings?.port || 9877}/hooks/wake \\
  -H 'X-CoWork-Token: YOUR_TOKEN' \\
  -H 'Content-Type: application/json' \\
  -d '{"text": "New event received", "mode": "now"}'`}
          </pre>
        </div>

        <div className="code-example">
          <p className="example-title">{copy.exampleResendWebhook}</p>
          <pre>
            {`curl -X POST "http://127.0.0.1:${settings?.port || 9877}/hooks/resend?token=YOUR_TOKEN" \\
  -H 'Content-Type: application/json' \\
  -d '{"type":"email.received","data":{"from":"sender@example.com","to":"inbox@example.com","subject":"Hello","email_id":"abc123","text":"Hi there"}}'`}
          </pre>
        </div>
      </div>

      <style>{`
        .hooks-status {
          display: flex;
          align-items: center;
          gap: 16px;
          margin-bottom: 16px;
          padding: 8px 12px;
          background: var(--color-bg-secondary);
          border-radius: 6px;
        }

        .status-indicator {
          display: flex;
          align-items: center;
          gap: 8px;
        }

        .status-dot {
          width: 8px;
          height: 8px;
          border-radius: 50%;
        }

        .status-dot.connected {
          background: #10b981;
        }

        .status-dot.disconnected {
          background: #6b7280;
        }

        .status-dot.error {
          background: #ef4444;
        }

        .status-address {
          font-family: var(--font-mono);
          font-size: 12px;
          color: var(--color-text-secondary);
        }

        .hooks-token-section {
          margin-top: 16px;
          padding: 12px;
          background: var(--color-bg-secondary);
          border-radius: 6px;
        }

        .token-display {
          display: flex;
          align-items: center;
          gap: 12px;
        }

        .token-display code {
          flex: 1;
          padding: 6px 10px;
          background: var(--color-bg-primary);
          border-radius: 4px;
          font-size: 12px;
          word-break: break-all;
        }

        .endpoints-list {
          display: flex;
          flex-direction: column;
          gap: 8px;
        }

        .endpoint-item {
          display: flex;
          align-items: center;
          gap: 12px;
          padding: 8px 12px;
          background: var(--color-bg-secondary);
          border-radius: 6px;
        }

        .endpoint-item code {
          font-family: var(--font-mono);
          font-size: 13px;
          color: var(--color-accent);
        }

        .endpoint-desc {
          font-size: 13px;
          color: var(--color-text-secondary);
        }

        .button-row {
          display: flex;
          gap: 12px;
        }

        .settings-button.small {
          padding: 4px 12px;
          font-size: 12px;
        }

        .settings-button.danger {
          background: #ef4444;
          color: white;
        }

        .settings-button.danger:hover {
          background: #dc2626;
        }

        .settings-hint.warning {
          color: #f59e0b;
        }

        .code-example {
          margin-bottom: 16px;
          padding: 12px;
          background: var(--color-bg-secondary);
          border-radius: 6px;
        }

        .example-title {
          margin-bottom: 8px;
          font-size: 13px;
          color: var(--color-text-secondary);
        }

        .code-example pre {
          margin: 0;
          padding: 10px;
          background: var(--color-bg-primary);
          border-radius: 4px;
          font-size: 12px;
          overflow-x: auto;
          white-space: pre-wrap;
          word-break: break-all;
        }

        .settings-message {
          display: flex;
          align-items: center;
          gap: 8px;
          padding: 10px 12px;
          margin-bottom: 16px;
          border-radius: 6px;
          font-size: 13px;
        }

        .settings-message.success {
          background: rgba(16, 185, 129, 0.1);
          color: #10b981;
        }

        .settings-message.error {
          background: rgba(239, 68, 68, 0.1);
          color: #ef4444;
        }
      `}</style>
    </div>
  );
}
