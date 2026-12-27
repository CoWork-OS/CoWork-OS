import React, { useState, useEffect } from "react";
import { Globe, Copy, Check, ExternalLink, Link2, LogOut } from "lucide-react";
import { useTranslation } from "../i18n/useTranslation";
import { renderRichTemplate } from "../i18n/renderRichTemplate";

interface WebAccessConfig {
  enabled: boolean;
  port: number;
  host: string;
  token: string;
  allowedOrigins: string[];
  browserApp: boolean;
  publicOrigin: string;
}

interface WebAccessStatus {
  running: boolean;
  browserApplication: boolean;
  url?: string;
  port?: number;
  connectedClients: number;
  startedAt?: number;
  signedInBrowsers?: number;
  browserAppUrl?: string;
  browserAppError?: string;
}

interface SignInLink {
  url: string;
  appUrl: string;
  expiresAt: number;
}

type OpenBrowserAppResult = { opened: true; appUrl: string } | { opened: false; link: SignInLink };

function errorMessage(error: unknown, fallback: string): string {
  if (!(error instanceof Error) || !error.message) return fallback;
  // Electron prefixes errors thrown in the main process with the channel name.
  return error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "");
}

function secondsLeft(expiresAt: number): number {
  return Math.max(0, Math.round((expiresAt - Date.now()) / 1000));
}

export const WebAccessSettingsPanel: React.FC = () => {
  const { t, language } = useTranslation();
  const [config, setConfig] = useState<WebAccessConfig>({
    enabled: false,
    port: 3847,
    host: "127.0.0.1",
    token: "",
    allowedOrigins: [],
    browserApp: false,
    publicOrigin: "",
  });
  const [status, setStatus] = useState<WebAccessStatus | null>(null);
  const [copied, setCopied] = useState(false);
  const [pairing, setPairing] = useState<{ code: string; expiresAt: number } | null>(null);
  const [pairingError, setPairingError] = useState<string | null>(null);
  const [publicOriginDraft, setPublicOriginDraft] = useState("");
  const [publicOriginError, setPublicOriginError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!pairing) return;
    const timeout = setTimeout(() => setPairing(null), Math.max(0, pairing.expiresAt - Date.now()));
    return () => clearTimeout(timeout);
  }, [pairing]);

  useEffect(() => {
    loadSettings();
    const interval = setInterval(loadStatus, 5000);
    return () => clearInterval(interval);
  }, []);

  const applyLoadedConfig = (settings: WebAccessConfig) => {
    setConfig(settings);
    setPublicOriginDraft(settings.publicOrigin || "");
  };

  const loadSettings = async () => {
    try {
      const settings = await (window as Any).electronAPI.getWebAccessSettings();
      if (settings) applyLoadedConfig(settings);
      await loadStatus();
    } catch {
      // Not available
    }
  };

  const loadStatus = async () => {
    try {
      const s = await (window as Any).electronAPI.getWebAccessStatus();
      if (s) setStatus(s);
    } catch {
      // Not available
    }
  };

  const saveSettings = async (updates: Partial<WebAccessConfig>) => {
    const newConfig = { ...config, ...updates };
    setConfig(newConfig);
    try {
      const saved = await (window as Any).electronAPI.saveWebAccessSettings(updates);
      if (saved) applyLoadedConfig(saved);
      await loadStatus();
    } catch {
      // Save failed
    }
  };

  const savePublicOrigin = async () => {
    const next = publicOriginDraft.trim();
    if (next === (config.publicOrigin || "")) return;
    setPublicOriginError(null);
    try {
      const saved = await (window as Any).electronAPI.saveWebAccessSettings({
        publicOrigin: next,
      });
      if (saved) applyLoadedConfig(saved);
      await loadStatus();
    } catch (error) {
      setPublicOriginError(errorMessage(error, t("settings.webAccess.errorSavePublicOrigin")));
    }
  };

  const copyToken = () => {
    if (config.token) {
      navigator.clipboard.writeText(config.token);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const accessUrl = status?.url || `http://${config.host}:${config.port}`;
  const appUrl = status?.browserAppUrl || new URL("/app/", accessUrl).toString();
  const signedInBrowsers = status?.signedInBrowsers ?? 0;

  const runAction = async (action: () => Promise<void>, fallbackError: string) => {
    if (busy) return;
    setBusy(true);
    setNotice(null);
    setActionError(null);
    try {
      await action();
    } catch (error) {
      setActionError(errorMessage(error, fallbackError));
    } finally {
      setBusy(false);
      await loadStatus();
    }
  };

  const copySignInLink = async (link: SignInLink) => {
    await navigator.clipboard.writeText(link.url);
    setNotice(
      t("settings.webAccess.signInLinkCopiedNotice", { seconds: secondsLeft(link.expiresAt) }),
    );
  };

  const openInBrowser = () =>
    runAction(async () => {
      const result: OpenBrowserAppResult = await (
        window as Any
      ).electronAPI.openWebAccessBrowserApp();
      if (result.opened) {
        setNotice(t("settings.webAccess.openedInBrowser"));
        return;
      }
      // On this system other local accounts can read the command line a browser starts with.
      await copySignInLink(result.link);
    }, t("settings.webAccess.errorOpenBrowserApp"));

  const copyLink = () =>
    runAction(async () => {
      const link: SignInLink = await (window as Any).electronAPI.createWebAccessSignInLink();
      await copySignInLink(link);
    }, t("settings.webAccess.errorCreateSignInLink"));

  const signOutAll = () =>
    runAction(async () => {
      const result: { signedOut: number } = await (
        window as Any
      ).electronAPI.signOutWebAccessBrowsers();
      setNotice(
        result.signedOut === 1
          ? t("settings.webAccess.signedOutBrowsers.one", { count: result.signedOut })
          : t("settings.webAccess.signedOutBrowsers.many", { count: result.signedOut }),
      );
    }, t("settings.webAccess.errorSignOutBrowsers"));

  const createPairingCode = async () => {
    setPairingError(null);
    setPairing(null);
    try {
      const result = await (window as Any).electronAPI.createWebAccessPairingCode();
      if (typeof result?.code !== "string" || !Number.isFinite(result.expiresAt)) {
        throw new Error(t("settings.webAccess.errorNoPairingCode"));
      }
      setPairing(result);
    } catch (error) {
      setPairingError(errorMessage(error, t("settings.webAccess.errorCreatePairingCode")));
    }
  };

  return (
    <div className="settings-section" lang={language}>
      <h2 className="settings-title" style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <Globe size={18} />
        {t("settings.webAccess.heading")}
      </h2>
      <p className="settings-description">{t("settings.webAccess.description")}</p>

      <div className="settings-group">
        <div className="settings-section-header">
          <span className="settings-label">{t("settings.webAccess.enableLabel")}</span>
          <label className="settings-toggle">
            <input
              type="checkbox"
              aria-label={t("settings.webAccess.enableLabel")}
              checked={config.enabled}
              onChange={(e) => saveSettings({ enabled: e.target.checked })}
            />
            <span className="toggle-slider" />
          </label>
        </div>

        {config.enabled && (
          <>
            <div className="settings-field">
              <label>{t("settings.webAccess.port")}</label>
              <input
                type="number"
                value={config.port}
                min={1024}
                max={65535}
                onChange={(e) => saveSettings({ port: Number(e.target.value) })}
              />
            </div>

            <div className="settings-field">
              <label>{t("settings.webAccess.accessUrl")}</label>
              <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13 }}>
                <code
                  style={{
                    padding: "4px 8px",
                    borderRadius: 4,
                    background: "var(--color-bg-secondary)",
                    border: "1px solid var(--color-border)",
                    color: "var(--color-text)",
                  }}
                >
                  {accessUrl}
                </code>
                {status?.running && (
                  <span style={{ color: "var(--color-success)", fontSize: 11 }}>
                    {t("settings.webAccess.running")}
                  </span>
                )}
              </div>
            </div>

            {config.token && (
              <div className="settings-field">
                <label>{t("settings.webAccess.accessToken")}</label>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <code
                    style={{
                      padding: "4px 8px",
                      borderRadius: 4,
                      background: "var(--color-bg-secondary)",
                      border: "1px solid var(--color-border)",
                      color: "var(--color-text)",
                      fontSize: 12,
                      maxWidth: 200,
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                    }}
                  >
                    {config.token.slice(0, 8)}...{config.token.slice(-4)}
                  </code>
                  <button className="settings-button small" onClick={copyToken}>
                    {copied ? <Check size={12} /> : <Copy size={12} />}
                    {copied ? t("settings.webAccess.copied") : t("settings.webAccess.copy")}
                  </button>
                </div>
              </div>
            )}

            {status && (
              <div className="settings-field">
                <label>{t("settings.webAccess.status")}</label>
                <div style={{ fontSize: 12, color: "var(--color-text-muted)" }}>
                  {t("settings.webAccess.connectedClients", { count: status.connectedClients })}
                  {status.startedAt && (
                    <>
                      {" "}
                      &middot;{" "}
                      {t("settings.webAccess.startedAt", {
                        time: new Date(status.startedAt).toLocaleTimeString(),
                      })}
                    </>
                  )}
                </div>
              </div>
            )}

            <div className="settings-section-header">
              <span className="settings-label">{t("settings.webAccess.fullAppLabel")}</span>
              <label className="settings-toggle">
                <input
                  type="checkbox"
                  aria-label={t("settings.webAccess.fullAppLabel")}
                  checked={config.browserApp}
                  onChange={(e) => saveSettings({ browserApp: e.target.checked })}
                />
                <span className="toggle-slider" />
              </label>
            </div>
            <p className="settings-hint">
              {renderRichTemplate(t("settings.webAccess.fullAppHint"), {
                appPath: <code>/app/</code>,
              })}
            </p>

            {config.browserApp && (
              <>
                {status?.browserApplication && (
                  <div className="settings-field">
                    <label>{t("settings.webAccess.browserApp")}</label>
                    <div className="web-access-actions">
                      <button
                        type="button"
                        className="settings-button primary"
                        disabled={busy}
                        onClick={() => void openInBrowser()}
                      >
                        <ExternalLink size={12} />
                        {t("settings.webAccess.openInBrowser")}
                      </button>
                      <button
                        type="button"
                        className="settings-button"
                        disabled={busy}
                        onClick={() => void copyLink()}
                      >
                        <Link2 size={12} />
                        {t("settings.webAccess.copySignInLink")}
                      </button>
                      <button
                        type="button"
                        className="settings-button"
                        disabled={busy || signedInBrowsers === 0}
                        onClick={() => void signOutAll()}
                      >
                        <LogOut size={12} />
                        {t("settings.webAccess.signOutAllBrowsers")}
                      </button>
                    </div>
                    <div className="web-access-app-meta">
                      <code>{appUrl}</code> &middot;{" "}
                      {signedInBrowsers === 1
                        ? t("settings.webAccess.browsersSignedIn.one", {
                            count: signedInBrowsers,
                          })
                        : t("settings.webAccess.browsersSignedIn.many", {
                            count: signedInBrowsers,
                          })}
                    </div>
                    {notice && (
                      <p className="settings-hint" role="status">
                        {notice}
                      </p>
                    )}
                    {actionError && <p role="alert">{actionError}</p>}
                    <p className="settings-hint">{t("settings.webAccess.sessionHint")}</p>
                    <p className="settings-hint">
                      {renderRichTemplate(t("settings.webAccess.cliHint"), {
                        command: <code>cowork web</code>,
                      })}
                    </p>
                  </div>
                )}

                {status?.browserAppError && <p role="alert">{status.browserAppError}</p>}
                {status?.running && !status.browserApplication && !status.browserAppError && (
                  <p role="status">{t("settings.webAccess.browserAppStarting")}</p>
                )}

                <div className="settings-field">
                  <label htmlFor="web-access-public-origin">
                    {t("settings.webAccess.publicOrigin")}
                  </label>
                  <input
                    id="web-access-public-origin"
                    type="url"
                    inputMode="url"
                    spellCheck={false}
                    placeholder="https://my-mac.example.ts.net"
                    value={publicOriginDraft}
                    aria-invalid={Boolean(publicOriginError)}
                    onChange={(e) => setPublicOriginDraft(e.target.value)}
                    onBlur={() => void savePublicOrigin()}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void savePublicOrigin();
                    }}
                  />
                  {publicOriginError && <p role="alert">{publicOriginError}</p>}
                  <p className="settings-hint">
                    {renderRichTemplate(t("settings.webAccess.publicOriginHint"), {
                      localUrl: <code>{`http://127.0.0.1:${config.port}`}</code>,
                      serveCommand: <code>{`tailscale serve --bg ${config.port}`}</code>,
                      forwardedProto: <code>X-Forwarded-Proto: https</code>,
                      copySignInLink: t("settings.webAccess.copySignInLink"),
                    })}
                  </p>
                </div>

                {status?.browserApplication && (
                  <div className="settings-field">
                    <label>{t("settings.webAccess.pairingCode")}</label>
                    <div className="web-access-actions">
                      <button
                        type="button"
                        className="settings-button small"
                        onClick={() => void createPairingCode()}
                      >
                        {t("settings.webAccess.generatePairingCode")}
                      </button>
                    </div>
                    {pairing && (
                      <p role="status">
                        {renderRichTemplate(t("settings.webAccess.pairingCodeStatus"), {
                          code: <code>{pairing.code}</code>,
                          time: new Date(pairing.expiresAt).toLocaleTimeString(),
                        })}
                      </p>
                    )}
                    {pairingError && <p role="alert">{pairingError}</p>}
                    <p className="settings-hint">{t("settings.webAccess.pairingHint")}</p>
                  </div>
                )}
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
};
