import { useCallback, useEffect, useState } from "react";
import type {
  SecretReferenceTestResult,
  SecretSourcesSettingsUpdate,
  SecretSourcesStatus,
} from "../../shared/secret-references";
import { SECRET_REFERENCE_SOURCE_LABELS } from "../../shared/secret-references";
import { hasHostMethods } from "../host/browser-capabilities";
import { settingsPasswordManagersCopy } from "../i18n/settings/password-managers";
import { useLanguage } from "../i18n/useLanguage";

const PASSWORD_MANAGER_METHODS = [
  "getSecretSourcesStatus",
  "saveSecretSources",
  "unlockBitwardenForKeys",
  "lockBitwardenForKeys",
  "testSecretReference",
] as const;

type Result = { success: boolean; status?: SecretSourcesStatus; error?: string };

/**
 * Keys from 1Password and Bitwarden. A provider key or connector secret field can hold a vault
 * reference instead of the key; the main process reads it when it is needed. Token fields are
 * write-only: the main process reports only whether one is saved.
 */
export function PasswordManagersSettings() {
  const language = useLanguage();
  const copy = settingsPasswordManagersCopy[language];
  const [status, setStatus] = useState<SecretSourcesStatus>();
  const [opToken, setOpToken] = useState("");
  const [opAccount, setOpAccount] = useState("");
  const [bwsToken, setBwsToken] = useState("");
  const [bwsServerUrl, setBwsServerUrl] = useState("");
  const [masterPassword, setMasterPassword] = useState("");
  const [reference, setReference] = useState("");
  const [test, setTest] = useState<SecretReferenceTestResult>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const available = hasHostMethods(...PASSWORD_MANAGER_METHODS);

  const cliState = (installed: boolean | undefined, name: string): string =>
    installed ? copy.cliInstalled(name) : copy.cliNotFound(name);

  const apply = useCallback(
    (result: Result) => {
      if (!result.success || !result.status) throw new Error(result.error || copy.requestFailed);
      setStatus(result.status);
      setOpAccount(result.status.onepassword.account);
      setBwsServerUrl(result.status.bitwardenSecretsManager.serverUrl);
    },
    [copy],
  );

  const refresh = useCallback(
    () => window.electronAPI.getSecretSourcesStatus().then(apply),
    [apply],
  );

  useEffect(() => {
    if (!available) return;
    refresh().catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, [available, refresh]);

  if (!available) return null;

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const save = (update: SecretSourcesSettingsUpdate, done: string) =>
    run(async () => {
      apply(await window.electronAPI.saveSecretSources(update));
      setOpToken("");
      setBwsToken("");
      setNotice(done);
    });

  const unlock = () =>
    run(async () => {
      const password = masterPassword;
      setMasterPassword("");
      const result = await window.electronAPI.unlockBitwardenForKeys(password);
      if (!result.success) throw new Error(result.error || copy.bitwardenDidNotUnlock);
      await refresh();
      setNotice(copy.bitwardenUnlockedNotice);
    });

  const lock = () =>
    run(async () => {
      await window.electronAPI.lockBitwardenForKeys();
      await refresh();
      setNotice(copy.bitwardenLockedNotice);
    });

  const testReference = () =>
    run(async () => {
      setTest(undefined);
      const response = await window.electronAPI.testSecretReference(reference.trim());
      if (!response.success || !response.result) throw new Error(response.error || copy.testFailed);
      setTest(response.result);
    });

  const op = status?.onepassword;
  const bws = status?.bitwardenSecretsManager;
  const bw = status?.bitwarden;
  const opDirty = opToken.trim().length > 0 || opAccount.trim() !== (op?.account ?? "");
  const bwsDirty = bwsToken.trim().length > 0 || bwsServerUrl.trim() !== (bws?.serverUrl ?? "");

  return (
    <div className="password-managers-settings" lang={language}>
      <p className="settings-description">{copy.description}</p>
      {error ? (
        <div className="settings-error" role="alert">
          {error}
        </div>
      ) : null}
      {notice ? (
        <p className="settings-description" role="status">
          {notice}
        </p>
      ) : null}

      <section className="settings-section" aria-label={copy.onePasswordHeading}>
        <h3>{copy.onePasswordHeading}</h3>
        <p className="settings-description">
          {cliState(op?.installed, copy.onePasswordCliName)} {copy.onePasswordDescriptionAfterCli}
        </p>
        <div className="settings-field">
          <label htmlFor="op-service-account-token">{copy.serviceAccountTokenLabel}</label>
          <input
            id="op-service-account-token"
            type="password"
            className="settings-input"
            autoComplete="off"
            placeholder={
              op?.serviceAccountConfigured ? copy.savedEnterNewToken : copy.opTokenPlaceholder
            }
            value={opToken}
            disabled={busy || !status}
            onChange={(e) => setOpToken(e.target.value)}
          />
        </div>
        <div className="settings-field">
          <label htmlFor="op-account">{copy.accountLabel}</label>
          <input
            id="op-account"
            type="text"
            className="settings-input"
            autoComplete="off"
            placeholder={copy.accountPlaceholder}
            value={opAccount}
            disabled={busy || !status}
            onChange={(e) => setOpAccount(e.target.value)}
          />
        </div>
        <div className="password-managers-actions">
          <button
            type="button"
            className="button-secondary"
            disabled={busy || !status || !opDirty}
            onClick={() =>
              void save(
                {
                  ...(opToken.trim() ? { onepasswordServiceAccountToken: opToken.trim() } : {}),
                  onepasswordAccount: opAccount.trim(),
                },
                copy.onePasswordSaved,
              )
            }
          >
            {copy.save}
          </button>
          {op?.serviceAccountConfigured ? (
            <button
              type="button"
              className="button-secondary"
              disabled={busy}
              onClick={() =>
                void save({ onepasswordServiceAccountToken: "" }, copy.serviceAccountTokenRemoved)
              }
            >
              {copy.removeToken}
            </button>
          ) : null}
        </div>
      </section>

      <section className="settings-section" aria-label={copy.bwsHeading}>
        <h3>{copy.bwsHeading}</h3>
        <p className="settings-description">
          {cliState(bws?.installed, copy.bwsCliName)} {copy.bwsDescriptionAfterCli}
        </p>
        <div className="settings-field">
          <label htmlFor="bws-access-token">{copy.accessTokenLabel}</label>
          <input
            id="bws-access-token"
            type="password"
            className="settings-input"
            autoComplete="off"
            placeholder={
              bws?.accessTokenConfigured ? copy.savedEnterNewToken : copy.bwsTokenPlaceholder
            }
            value={bwsToken}
            disabled={busy || !status}
            onChange={(e) => setBwsToken(e.target.value)}
          />
        </div>
        <div className="settings-field">
          <label htmlFor="bws-server-url">{copy.serverUrlLabel}</label>
          <input
            id="bws-server-url"
            type="url"
            className="settings-input"
            autoComplete="off"
            placeholder={copy.serverUrlPlaceholder}
            value={bwsServerUrl}
            disabled={busy || !status}
            onChange={(e) => setBwsServerUrl(e.target.value)}
          />
        </div>
        <div className="password-managers-actions">
          <button
            type="button"
            className="button-secondary"
            disabled={busy || !status || !bwsDirty}
            onClick={() =>
              void save(
                {
                  ...(bwsToken.trim()
                    ? { bitwardenSecretsManagerAccessToken: bwsToken.trim() }
                    : {}),
                  bitwardenSecretsManagerServerUrl: bwsServerUrl.trim(),
                },
                copy.bwsSaved,
              )
            }
          >
            {copy.save}
          </button>
          {bws?.accessTokenConfigured ? (
            <button
              type="button"
              className="button-secondary"
              disabled={busy}
              onClick={() =>
                void save({ bitwardenSecretsManagerAccessToken: "" }, copy.accessTokenRemoved)
              }
            >
              {copy.removeToken}
            </button>
          ) : null}
        </div>
      </section>

      <section className="settings-section" aria-label={copy.bitwardenHeading}>
        <h3>{copy.bitwardenHeading}</h3>
        <p className="settings-description">
          {cliState(bw?.installed, copy.bitwardenCliName)} {copy.bitwardenDescriptionAfterCli}
        </p>
        {bw?.unlocked ? (
          <div className="password-managers-actions">
            <span className="settings-description">{copy.unlockedForKeys}</span>
            <button
              type="button"
              className="button-secondary"
              disabled={busy}
              onClick={() => void lock()}
            >
              {copy.lock}
            </button>
          </div>
        ) : (
          <>
            <div className="settings-field">
              <label htmlFor="bw-master-password">{copy.masterPasswordLabel}</label>
              <input
                id="bw-master-password"
                type="password"
                className="settings-input"
                autoComplete="off"
                value={masterPassword}
                disabled={busy || !status}
                onChange={(e) => setMasterPassword(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && masterPassword) void unlock();
                }}
              />
            </div>
            <div className="password-managers-actions">
              <button
                type="button"
                className="button-secondary"
                disabled={busy || !status || !masterPassword}
                onClick={() => void unlock()}
              >
                {copy.unlock}
              </button>
            </div>
          </>
        )}
      </section>

      <section className="settings-section" aria-label={copy.testHeading}>
        <h3>{copy.testHeading}</h3>
        <p className="settings-description">{copy.testDescription}</p>
        <div className="settings-field">
          <label htmlFor="secret-reference-test">{copy.referenceLabel}</label>
          <input
            id="secret-reference-test"
            type="text"
            className="settings-input"
            autoComplete="off"
            placeholder={copy.referencePlaceholder}
            value={reference}
            disabled={busy}
            onChange={(e) => setReference(e.target.value)}
          />
        </div>
        <div className="password-managers-actions">
          <button
            type="button"
            className="button-secondary"
            disabled={busy || !reference.trim()}
            onClick={() => void testReference()}
          >
            {busy ? copy.testing : copy.test}
          </button>
        </div>
        {test ? (
          test.ok ? (
            <p className="settings-description" role="status">
              {copy.testSuccess(test.length, SECRET_REFERENCE_SOURCE_LABELS[test.source])}
            </p>
          ) : (
            <div className="settings-error" role="alert">
              {test.error}
            </div>
          )
        ) : null}
      </section>
    </div>
  );
}
