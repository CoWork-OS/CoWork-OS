import { useCallback, useEffect, useState } from "react";
import {
  CAMOFOX_LOOPBACK_PLUGIN_CONFIG,
  CAMOFOX_LOOPBACK_PLUGIN_PATH,
  CAMOFOX_LOOPBACK_PLUGIN_SOURCE,
  camofoxStartCommand,
  type CamofoxConnectionResult,
  type CamofoxDisplaySettings,
  type CamofoxSettingsUpdate,
} from "../../shared/camofox";
import { hasHostMethods } from "../host/browser-capabilities";
import { renderRichTemplate } from "../i18n/renderRichTemplate";
import { useTranslation } from "../i18n/useTranslation";

const CAMOFOX_METHODS = [
  "getCamofoxSettings",
  "saveCamofoxSettings",
  "testCamofoxConnection",
] as const;

function originOf(url: string | undefined): string | null {
  try {
    return new URL((url ?? "").trim()).origin;
  } catch {
    return null;
  }
}

/**
 * Settings > Browser > Camofox: an opt-in browser the user runs on this Mac. The key fields
 * are write-only; the main process reports only whether a key is stored.
 */
export function CamofoxSettingsGroup() {
  const { t, language } = useTranslation();
  const [settings, setSettings] = useState<CamofoxDisplaySettings>();
  const [serverUrl, setServerUrl] = useState("");
  const [proxyPort, setProxyPort] = useState("");
  const [accessKey, setAccessKey] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [test, setTest] = useState<CamofoxConnectionResult>();
  const [copied, setCopied] = useState(false);
  const available = hasHostMethods(...CAMOFOX_METHODS);
  const canCopy = hasHostMethods("copyCamofoxStartCommand");

  const apply = useCallback((next: CamofoxDisplaySettings) => {
    setSettings(next);
    setServerUrl(next.serverUrl);
    setProxyPort(String(next.proxyPort));
    setAccessKey("");
    setApiKey("");
  }, []);

  useEffect(() => {
    if (!available) return;
    window.electronAPI
      .getCamofoxSettings()
      .then(apply)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, [available, apply]);

  if (!available) return null;

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const save = (update: CamofoxSettingsUpdate) =>
    run(async () => {
      setTest(undefined);
      setCopied(false);
      const port = Number(proxyPort.trim());
      apply(
        await window.electronAPI.saveCamofoxSettings({
          serverUrl: serverUrl.trim(),
          ...(Number.isInteger(port) ? { proxyPort: port } : {}),
          ...(accessKey.trim() ? { accessKey: accessKey.trim() } : {}),
          ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
          ...update,
        }),
      );
    });

  const dirty =
    serverUrl.trim() !== (settings?.serverUrl ?? "") ||
    proxyPort.trim() !== String(settings?.proxyPort ?? "") ||
    accessKey.trim().length > 0 ||
    apiKey.trim().length > 0;
  // The main process drops saved keys when the server's origin changes.
  const dropsKeys =
    Boolean(settings?.accessKeyConfigured || settings?.apiKeyConfigured) &&
    originOf(serverUrl) !== originOf(settings?.serverUrl);
  const command = settings ? camofoxStartCommand(settings.serverUrl, settings.proxyPort) : "";

  return (
    <div className="settings-group" lang={language} aria-label="Camofox">
      <h3 className="settings-label">Camofox</h3>
      <p className="settings-description">{t("settings.browser.camofoxDescription")}</p>
      {error ? (
        <div className="settings-error" role="alert">
          {error}
        </div>
      ) : null}
      <div className="settings-field">
        <label className="settings-label" htmlFor="camofox-server-url">
          {t("settings.browser.serverUrl")}
        </label>
        <input
          id="camofox-server-url"
          type="url"
          className="settings-input"
          placeholder="http://127.0.0.1:9377"
          value={serverUrl}
          disabled={busy || !settings}
          onChange={(e) => setServerUrl(e.target.value)}
        />
        <p className="settings-description">{t("settings.browser.serverUrlHint")}</p>
      </div>
      <div className="settings-field">
        <label className="settings-label" htmlFor="camofox-proxy-port">
          {t("settings.browser.policyProxyPort")}
        </label>
        <input
          id="camofox-proxy-port"
          type="number"
          className="settings-input"
          min={1024}
          max={65535}
          value={proxyPort}
          disabled={busy || !settings}
          onChange={(e) => setProxyPort(e.target.value)}
        />
        <p className="settings-description">{t("settings.browser.proxyPortDescription")}</p>
        {command ? <pre className="browser-settings-code">{command}</pre> : null}
        <p className="settings-description">{t("settings.browser.proxyPasswordDescription")}</p>
        {canCopy ? (
          <div className="computer-use-active-actions">
            <button
              type="button"
              className="button-secondary"
              disabled={busy || !settings || dirty}
              onClick={() =>
                void run(async () => {
                  setCopied(false);
                  await window.electronAPI.copyCamofoxStartCommand();
                  setCopied(true);
                })
              }
            >
              {t("settings.browser.copyStartCommand")}
            </button>
            {copied ? (
              <span className="settings-description" role="status">
                {t("settings.browser.copiedWithPassword")}
              </span>
            ) : null}
          </div>
        ) : null}
      </div>
      <div className="settings-field">
        <span className="settings-label">{t("settings.browser.loopbackPlugin")}</span>
        <p className="settings-description">
          {renderRichTemplate(t("settings.browser.loopbackPluginDescription"), {
            pluginPath: <code>{CAMOFOX_LOOPBACK_PLUGIN_PATH}</code>,
            pluginConfig: <code>{CAMOFOX_LOOPBACK_PLUGIN_CONFIG}</code>,
          })}
        </p>
        <pre className="browser-settings-code">{CAMOFOX_LOOPBACK_PLUGIN_SOURCE}</pre>
      </div>
      <div className="settings-field">
        <label className="settings-label" htmlFor="camofox-access-key">
          {t("settings.browser.accessKey")}
        </label>
        <input
          id="camofox-access-key"
          type="password"
          className="settings-input"
          autoComplete="off"
          placeholder={
            settings?.accessKeyConfigured
              ? t("settings.browser.savedKeyPlaceholder")
              : t("settings.browser.accessKeyPlaceholder")
          }
          value={accessKey}
          disabled={busy || !settings}
          onChange={(e) => setAccessKey(e.target.value)}
        />
      </div>
      <div className="settings-field">
        <label className="settings-label" htmlFor="camofox-api-key">
          {t("settings.browser.cookieImportKey")}
        </label>
        <input
          id="camofox-api-key"
          type="password"
          className="settings-input"
          autoComplete="off"
          placeholder={
            settings?.apiKeyConfigured
              ? t("settings.browser.savedKeyPlaceholder")
              : t("settings.browser.apiKeyPlaceholder")
          }
          value={apiKey}
          disabled={busy || !settings}
          onChange={(e) => setApiKey(e.target.value)}
        />
      </div>
      {dropsKeys ? (
        <p className="settings-description" role="status">
          {t("settings.browser.dropsKeysWarning")}
        </p>
      ) : null}
      <label className="settings-description">
        <input
          type="checkbox"
          checked={settings?.persistentIdentity ?? false}
          disabled={busy || !settings}
          onChange={(e) => void save({ persistentIdentity: e.target.checked })}
        />{" "}
        {t("settings.browser.persistentIdentityLabel")}
      </label>
      <p className="settings-description">{t("settings.browser.persistentIdentityDescription")}</p>
      <p className="settings-description">
        {renderRichTemplate(t("settings.browser.camofoxCookieStorageDescription"), {
          setting: (
            <code>
              &quot;persistence&quot;: {"{"} &quot;enabled&quot;: false {"}"}
            </code>
          ),
        })}
      </p>
      <label className="settings-description">
        <input
          type="checkbox"
          checked={settings?.enabled ?? false}
          disabled={
            busy ||
            !settings ||
            (!settings.enabled && !settings.accessKeyConfigured && !accessKey.trim())
          }
          onChange={(e) => void save({ enabled: e.target.checked })}
        />{" "}
        {t("settings.browser.enableCamofox")}
      </label>
      <div className="computer-use-active-actions">
        <button
          type="button"
          className="button-secondary"
          disabled={busy || !settings || !dirty}
          onClick={() => void save({})}
        >
          {busy ? t("settings.browser.saving") : t("settings.browser.save")}
        </button>
        <button
          type="button"
          className="button-secondary"
          disabled={busy || !settings?.enabled || dirty}
          onClick={() =>
            void run(async () => {
              setTest(await window.electronAPI.testCamofoxConnection());
            })
          }
        >
          {t("settings.browser.checkConnection")}
        </button>
        {settings?.accessKeyConfigured || settings?.apiKeyConfigured ? (
          <button
            type="button"
            className="button-secondary"
            disabled={busy}
            onClick={() => void save({ accessKey: null, apiKey: null, enabled: false })}
          >
            {t("settings.browser.removeKeys")}
          </button>
        ) : null}
      </div>
      {test ? (
        test.reachable && test.proxied ? (
          <p className="settings-description" role="status">
            {t("settings.browser.connectionOk")}
          </p>
        ) : (
          <div className="settings-error" role="alert">
            {test.error ?? t("settings.browser.didNotAnswer")}
          </div>
        )
      ) : null}
    </div>
  );
}
