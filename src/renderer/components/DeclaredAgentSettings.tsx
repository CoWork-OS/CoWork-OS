import { useEffect, useState } from "react";
import {
  normalizeDeclaredAgentSettings,
  normalizeHttpsOrigin,
  type AgentIdentityDirectoryResult,
  type DeclaredAgentSettings,
} from "../../shared/browser-settings";
import { translate } from "../i18n/catalog";
import { getLanguage } from "../i18n";
import { renderRichTemplate } from "../i18n/renderRichTemplate";
import { useTranslation } from "../i18n/useTranslation";

const DIRECTORY_PATH = "/.well-known/http-message-signatures-directory";

/**
 * Settings > Browser > Agent identity: whether CoWork labels and signs the requests it makes
 * for you, the key directory origin, and the domains that keep a browser user agent.
 */
export function DeclaredAgentSettingsGroup({
  value,
  onChange,
}: {
  value: DeclaredAgentSettings;
  onChange: (next: DeclaredAgentSettings) => void;
}) {
  const { t, language } = useTranslation();
  const [origin, setOrigin] = useState(value.signatureAgent);
  const [domains, setDomains] = useState(value.compatibleUserAgentDomains.join("\n"));
  const [directory, setDirectory] = useState<{ keyid: string; directory: string } | null>(null);
  const [keyError, setKeyError] = useState("");
  const [message, setMessage] = useState("");

  const applyDirectory = (result: AgentIdentityDirectoryResult) => {
    if (result && "error" in result) {
      setDirectory(null);
      setKeyError(result.error);
      return;
    }
    setKeyError("");
    setDirectory(result);
  };

  useEffect(() => setOrigin(value.signatureAgent), [value.signatureAgent]);
  useEffect(
    () => setDomains(value.compatibleUserAgentDomains.join("\n")),
    [value.compatibleUserAgentDomains],
  );
  useEffect(() => {
    if (!value.enabled || !window.electronAPI?.getAgentIdentityDirectory) return;
    void window.electronAPI
      .getAgentIdentityDirectory()
      .then(applyDirectory)
      .catch(() => setDirectory(null));
  }, [value.enabled]);

  const save = (partial: Partial<DeclaredAgentSettings>) =>
    onChange(normalizeDeclaredAgentSettings({ ...value, ...partial }));

  const saveOrigin = () => {
    const normalized = normalizeHttpsOrigin(origin);
    if (origin.trim() && !normalized) {
      setMessage(translate(getLanguage(), "settings.browser.invalidOriginMessage"));
      return;
    }
    setMessage("");
    save({ signatureAgent: normalized });
  };

  const rotate = async () => {
    if (!window.electronAPI?.rotateAgentIdentityKey) return;
    // Null: the user cancelled the confirmation.
    const next = await window.electronAPI.rotateAgentIdentityKey().catch(() => null);
    if (!next) return;
    applyDirectory(next);
    setMessage(
      "error" in next ? "" : translate(getLanguage(), "settings.browser.newKeyCreatedMessage"),
    );
  };

  return (
    <div className="settings-group" lang={language}>
      <h3 className="settings-label">{t("settings.browser.declaredHeading")}</h3>
      <p className="settings-description">{t("settings.browser.declaredDescription")}</p>
      <div className="settings-field browser-settings-toggle-row">
        <div>
          <span className="settings-label">{t("settings.browser.declaredToggle")}</span>
          <p className="settings-description">{t("settings.browser.declaredToggleDescription")}</p>
        </div>
        <label className="settings-toggle">
          <input
            type="checkbox"
            aria-label={t("settings.browser.declaredToggle")}
            checked={value.enabled}
            onChange={(event) => save({ enabled: event.target.checked })}
          />
          <span className="toggle-slider" />
        </label>
      </div>
      {value.enabled && (
        <>
          <div className="settings-field">
            <label className="settings-label" htmlFor="declared-agent-origin">
              {t("settings.browser.declaredOriginLabel")}
            </label>
            <p className="settings-description">
              {renderRichTemplate(t("settings.browser.declaredOriginDescription"), {
                directoryPath: DIRECTORY_PATH,
              })}
            </p>
            <input
              id="declared-agent-origin"
              className="settings-input"
              type="url"
              placeholder="https://agent.example.com"
              value={origin}
              onChange={(event) => setOrigin(event.target.value)}
              onBlur={saveOrigin}
            />
          </div>
          <div className="settings-field">
            <label className="settings-label" htmlFor="declared-agent-domains">
              {t("settings.browser.declaredDomainsLabel")}
            </label>
            <p className="settings-description">
              {t("settings.browser.declaredDomainsDescription")}
            </p>
            <textarea
              id="declared-agent-domains"
              className="settings-input"
              rows={3}
              value={domains}
              onChange={(event) => setDomains(event.target.value)}
              onBlur={() => save({ compatibleUserAgentDomains: domains.split(/\s+/) })}
            />
          </div>
          {directory && (
            <div className="settings-field">
              <span className="settings-label">{t("settings.browser.declaredDirectoryLabel")}</span>
              <p className="settings-description">
                {renderRichTemplate(t("settings.browser.declaredDirectoryDescription"), {
                  directoryPath: DIRECTORY_PATH,
                  keyId: directory.keyid,
                })}
              </p>
              <pre className="browser-settings-code">{directory.directory}</pre>
              <div className="settings-actions">
                <button
                  type="button"
                  className="button-secondary"
                  onClick={() => void navigator.clipboard?.writeText(directory.directory)}
                >
                  {t("settings.browser.copyDirectory")}
                </button>
                <button type="button" className="button-secondary" onClick={() => void rotate()}>
                  {t("settings.browser.replaceKey")}
                </button>
              </div>
            </div>
          )}
          {keyError && (
            <div className="settings-field">
              <p className="settings-description" role="alert">
                {keyError} {t("settings.browser.replaceKeyNote")}
              </p>
              <div className="settings-actions">
                <button type="button" className="button-secondary" onClick={() => void rotate()}>
                  {t("settings.browser.replaceKey")}
                </button>
              </div>
            </div>
          )}
          {message && (
            <p className="settings-description" role="status">
              {message}
            </p>
          )}
        </>
      )}
    </div>
  );
}
