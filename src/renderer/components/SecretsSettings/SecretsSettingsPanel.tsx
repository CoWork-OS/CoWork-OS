import { useCallback, useEffect, useState } from "react";
import type { ProtectedCredentialSummary } from "../../../shared/types";
import type { SupportedLanguage } from "../../i18n";
import { resolveRef, translate, type CatalogRef } from "../../i18n/catalog";
import { useTranslation } from "../../i18n/useTranslation";
import { hasHostMethods } from "../../host/browser-capabilities";
import "./secrets-settings.css";

/** Hosts typed as a list: commas, spaces or new lines between them; addresses are reduced. */
export function parseHostList(text: string): string[] {
  const hosts: string[] = [];
  for (const raw of text.split(/[\s,]+/)) {
    const entry = raw.trim();
    if (!entry) continue;
    try {
      const host = new URL(entry.includes("://") ? entry : `https://${entry}`).hostname;
      if (host && !hosts.includes(host.toLowerCase())) hosts.push(host.toLowerCase());
    } catch {
      hosts.push(entry);
    }
  }
  return hosts;
}

export function when(value: number | undefined, language: SupportedLanguage): string {
  return value
    ? new Date(value).toLocaleDateString(language)
    : translate(language, "settings.secrets.never");
}

type Message = { ok: boolean; text?: string; ref?: CatalogRef };

function errorContent(error: unknown): { text: string } | { ref: CatalogRef } {
  return error instanceof Error
    ? { text: error.message }
    : { ref: { key: "settings.secrets.error" } };
}

/**
 * Settings > Secrets: API keys and tokens the agent can use without seeing them. Each is sent
 * only to the hosts listed for it. Values are written once and never shown again.
 */
export function SecretsSettingsPanel() {
  const { t, language } = useTranslation();
  const available = hasHostMethods(
    "listProtectedCredentials",
    "addProtectedCredential",
    "updateProtectedCredentialDestinations",
    "deleteProtectedCredential",
  );
  const [secrets, setSecrets] = useState<ProtectedCredentialSummary[] | null>(null);
  const [name, setName] = useState("");
  const [value, setValue] = useState("");
  const [hosts, setHosts] = useState("");
  const [editing, setEditing] = useState<{ id: string; hosts: string } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message | null>(null);

  const load = useCallback(async () => {
    if (!available) return;
    const all = await window.electronAPI.listProtectedCredentials();
    setSecrets(all.filter((secret) => !secret.revokedAt));
  }, [available]);

  useEffect(() => {
    void load().catch((error) => setMessage({ ok: false, ...errorContent(error) }));
  }, [load]);

  const run = async (action: () => Promise<unknown>, success?: CatalogRef) => {
    setBusy(true);
    setMessage(null);
    try {
      await action();
      await load();
      if (success) setMessage({ ok: true, ref: success });
    } catch (error) {
      setMessage({ ok: false, ...errorContent(error) });
    } finally {
      setBusy(false);
    }
  };

  if (!available) {
    return (
      <div className="settings-section" lang={language}>
        <h3>{t("settings.secrets.heading")}</h3>
        <p className="settings-description">{t("settings.secrets.webUnsupported")}</p>
      </div>
    );
  }

  const addHosts = parseHostList(hosts);
  const messageText = message
    ? message.ref
      ? resolveRef(language, message.ref)
      : (message.text ?? "")
    : "";

  return (
    <div className="secrets-settings" lang={language}>
      <div className="settings-section">
        <h3>{t("settings.secrets.heading")}</h3>
        <p className="settings-description">{t("settings.secrets.description")}</p>
      </div>

      <div className="settings-section">
        <h3>{t("settings.secrets.addHeading")}</h3>
        <form
          className="secrets-add"
          onSubmit={(event) => {
            event.preventDefault();
            void run(
              async () => {
                await window.electronAPI.addProtectedCredential({
                  name: name.trim(),
                  value,
                  destinationAllowlist: addHosts,
                });
                setName("");
                setValue("");
                setHosts("");
              },
              { key: "settings.secrets.saved" },
            );
          }}
        >
          <label className="settings-field">
            <span>{t("settings.secrets.nameLabel")}</span>
            <input
              className="settings-input"
              value={name}
              placeholder={t("settings.secrets.namePlaceholder")}
              maxLength={200}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <label className="settings-field">
            <span>{t("settings.secrets.valueLabel")}</span>
            <input
              className="settings-input secrets-value"
              type="password"
              value={value}
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => setValue(event.target.value)}
            />
          </label>
          <label className="settings-field">
            <span>{t("settings.secrets.sitesLabel")}</span>
            <input
              className="settings-input"
              value={hosts}
              placeholder="api.github.com"
              onChange={(event) => setHosts(event.target.value)}
            />
            <span className="settings-hint">{t("settings.secrets.sitesHint")}</span>
          </label>
          <button
            type="submit"
            className="settings-button settings-button-primary"
            disabled={busy || !name.trim() || !value || addHosts.length === 0}
          >
            {t("settings.secrets.saveSecret")}
          </button>
        </form>
      </div>

      {message && (
        <div className={`settings-status ${message.ok ? "success" : "error"}`} lang={language}>
          {messageText}
        </div>
      )}

      <div className="settings-section">
        <h3>{t("settings.secrets.savedHeading")}</h3>
        {secrets === null ? (
          <div className="settings-loading" lang={language}>
            {t("settings.secrets.loading")}
          </div>
        ) : secrets.length === 0 ? (
          <p className="settings-hint" lang={language}>
            {t("settings.secrets.empty")}
          </p>
        ) : (
          <div className="settings-list">
            {secrets.map((secret) => (
              <div key={secret.id} className="settings-list-item secrets-item">
                <div className="secrets-item-body">
                  <strong>{secret.name}</strong>
                  {editing?.id === secret.id ? (
                    <input
                      className="settings-input"
                      aria-label={t("settings.secrets.sitesAria", { name: secret.name })}
                      value={editing.hosts}
                      onChange={(event) => setEditing({ id: secret.id, hosts: event.target.value })}
                    />
                  ) : (
                    <div className="secrets-hosts">
                      {secret.destinationAllowlist.map((host) => (
                        <code key={host}>{host}</code>
                      ))}
                    </div>
                  )}
                  <div className="settings-hint" lang={language}>
                    {t("settings.secrets.addedLastUsed", {
                      added: when(secret.createdAt, language),
                      lastUsed: when(secret.lastUsedAt, language),
                    })}
                  </div>
                </div>
                <div className="settings-actions">
                  {editing?.id === secret.id ? (
                    <>
                      <button
                        type="button"
                        className="settings-button"
                        onClick={() => setEditing(null)}
                      >
                        {t("settings.secrets.cancel")}
                      </button>
                      <button
                        type="button"
                        className="settings-button settings-button-primary"
                        disabled={busy || parseHostList(editing.hosts).length === 0}
                        onClick={() =>
                          void run(async () => {
                            await window.electronAPI.updateProtectedCredentialDestinations(
                              secret.id,
                              parseHostList(editing.hosts),
                            );
                            setEditing(null);
                          })
                        }
                      >
                        {t("settings.secrets.saveSites")}
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="settings-button"
                      disabled={busy}
                      onClick={() =>
                        setEditing({ id: secret.id, hosts: secret.destinationAllowlist.join(", ") })
                      }
                    >
                      {t("settings.secrets.changeSites")}
                    </button>
                  )}
                  <button
                    type="button"
                    className="settings-button settings-button-danger"
                    disabled={busy}
                    onBlur={() =>
                      setConfirmDelete((current) => (current === secret.id ? null : current))
                    }
                    onClick={() => {
                      if (confirmDelete !== secret.id) {
                        setConfirmDelete(secret.id);
                        return;
                      }
                      setConfirmDelete(null);
                      void run(() => window.electronAPI.deleteProtectedCredential(secret.id));
                    }}
                  >
                    {confirmDelete === secret.id
                      ? t("settings.secrets.deleteForGood")
                      : t("settings.secrets.delete")}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
