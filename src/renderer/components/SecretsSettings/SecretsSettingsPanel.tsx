import { useCallback, useEffect, useState } from "react";
import type { ProtectedCredentialSummary } from "../../../shared/types";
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

function when(value?: number): string {
  return value ? new Date(value).toLocaleDateString() : "never";
}

/**
 * Settings > Security > Secrets: API keys and tokens the agent can use without seeing them. Each is sent
 * only to the hosts listed for it. Values are written once and never shown again.
 */
export function SecretsSettingsPanel() {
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
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    if (!available) return;
    const all = await window.electronAPI.listProtectedCredentials();
    setSecrets(all.filter((secret) => !secret.revokedAt));
  }, [available]);

  useEffect(() => {
    void load().catch((error) =>
      setMessage({ ok: false, text: error instanceof Error ? error.message : String(error) }),
    );
  }, [load]);

  const run = async (action: () => Promise<unknown>, success?: string) => {
    setBusy(true);
    setMessage(null);
    try {
      await action();
      await load();
      if (success) setMessage({ ok: true, text: success });
    } catch (error) {
      setMessage({ ok: false, text: error instanceof Error ? error.message : String(error) });
    } finally {
      setBusy(false);
    }
  };

  if (!available) {
    return (
      <div className="settings-section">
        <h3>Secrets</h3>
        <p className="settings-description">Secrets are kept by the CoWork OS desktop app.</p>
      </div>
    );
  }

  const addHosts = parseHostList(hosts);

  return (
    <div className="secrets-settings">
      <div className="settings-section">
        <h3>Secrets</h3>
        <p className="settings-description">
          API keys and tokens the agent can use without ever seeing them. Each one is only sent to
          the sites you list for it, and CoWork OS asks you before each use. A task that needs one
          you haven't added asks for it in the session.
        </p>
      </div>

      <div className="settings-section">
        <h3>Add a secret</h3>
        <form
          className="secrets-add"
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              await window.electronAPI.addProtectedCredential({
                name: name.trim(),
                value,
                destinationAllowlist: addHosts,
              });
              setName("");
              setValue("");
              setHosts("");
            }, "Saved. The value can't be shown again.");
          }}
        >
          <label className="settings-field">
            <span>Name</span>
            <input
              className="settings-input"
              value={name}
              placeholder="GitHub token"
              maxLength={200}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <label className="settings-field">
            <span>Value</span>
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
            <span>Sites it may be sent to</span>
            <input
              className="settings-input"
              value={hosts}
              placeholder="api.github.com"
              onChange={(event) => setHosts(event.target.value)}
            />
            <span className="settings-hint">
              Exact hosts, separated by commas. No wildcards: a key for api.github.com is never sent
              to any other site.
            </span>
          </label>
          <button
            type="submit"
            className="settings-button settings-button-primary"
            disabled={busy || !name.trim() || !value || addHosts.length === 0}
          >
            Save secret
          </button>
        </form>
      </div>

      {message && (
        <div className={`settings-status ${message.ok ? "success" : "error"}`}>{message.text}</div>
      )}

      <div className="settings-section">
        <h3>Saved secrets</h3>
        {secrets === null ? (
          <div className="settings-loading">Loading secrets…</div>
        ) : secrets.length === 0 ? (
          <p className="settings-hint">No secrets yet.</p>
        ) : (
          <div className="settings-list">
            {secrets.map((secret) => (
              <div key={secret.id} className="settings-list-item secrets-item">
                <div className="secrets-item-body">
                  <strong>{secret.name}</strong>
                  {editing?.id === secret.id ? (
                    <input
                      className="settings-input"
                      aria-label={`Sites for ${secret.name}`}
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
                  <div className="settings-hint">
                    Added {when(secret.createdAt)} · last used {when(secret.lastUsedAt)}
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
                        Cancel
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
                        Save sites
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
                      Change sites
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
                    {confirmDelete === secret.id ? "Delete for good" : "Delete"}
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
