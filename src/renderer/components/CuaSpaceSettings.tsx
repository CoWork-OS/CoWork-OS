import { useCallback, useEffect, useState } from "react";
import type { CuaSpaceConnectionResult, CuaSpaceDisplaySettings } from "../../shared/cua-space";
import { hasHostMethods } from "../host/browser-capabilities";
import { useTranslation } from "../i18n/useTranslation";

function originOf(url: string | undefined): string | null {
  try {
    return new URL((url ?? "").trim()).origin;
  } catch {
    return null;
  }
}

const CUA_SPACE_METHODS = [
  "getCuaSpaceSettings",
  "saveCuaSpaceSettings",
  "testCuaSpaceConnection",
] as const;

/**
 * Optional Computer Use backend: drive a Cua Space instead of this computer. The
 * token field is write-only; the main process reports only whether one is stored.
 */
export function CuaSpaceSettings({
  onEnabledChange,
}: {
  onEnabledChange?: (enabled: boolean) => void;
}) {
  const { t, language } = useTranslation();
  const [settings, setSettings] = useState<CuaSpaceDisplaySettings>();
  const [url, setUrl] = useState("");
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [test, setTest] = useState<CuaSpaceConnectionResult>();
  const available = hasHostMethods(...CUA_SPACE_METHODS);

  const apply = useCallback(
    (next: CuaSpaceDisplaySettings) => {
      setSettings(next);
      setUrl(next.url);
      setToken("");
      onEnabledChange?.(next.enabled);
    },
    [onEnabledChange],
  );

  useEffect(() => {
    if (!available) return;
    window.electronAPI
      .getCuaSpaceSettings()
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

  const save = (update: { enabled?: boolean; token?: string | null }) =>
    run(async () => {
      setTest(undefined);
      apply(
        await window.electronAPI.saveCuaSpaceSettings({
          url: url.trim(),
          ...(token.trim() ? { token: token.trim() } : {}),
          ...update,
        }),
      );
    });

  const testConnection = () =>
    run(async () => {
      setTest(await window.electronAPI.testCuaSpaceConnection());
    });

  const dirty = url.trim() !== (settings?.url ?? "") || token.trim().length > 0;
  // The main process drops the saved token when the Space's origin changes.
  const dropsToken =
    Boolean(settings?.tokenConfigured) &&
    !token.trim() &&
    originOf(url) !== originOf(settings?.url);

  return (
    <section className="settings-section" aria-label="Cua Space" lang={language}>
      <h3>Cua Space</h3>
      <p className="settings-description">{t("settings.computerUse.cuaDescription")}</p>
      {error ? (
        <div className="settings-error" role="alert">
          {error}
        </div>
      ) : null}
      <div className="settings-field">
        <label htmlFor="cua-space-url">{t("settings.computerUse.spaceUrl")}</label>
        <input
          id="cua-space-url"
          type="url"
          className="settings-input"
          placeholder="http://127.0.0.1:3211"
          value={url}
          disabled={busy || !settings}
          onChange={(e) => setUrl(e.target.value)}
        />
      </div>
      <div className="settings-field">
        <label htmlFor="cua-space-token">{t("settings.computerUse.spaceToken")}</label>
        <input
          id="cua-space-token"
          type="password"
          className="settings-input"
          autoComplete="off"
          placeholder={
            settings?.tokenConfigured ? t("settings.computerUse.savedTokenPlaceholder") : ""
          }
          value={token}
          disabled={busy || !settings}
          onChange={(e) => setToken(e.target.value)}
        />
      </div>
      {dropsToken ? (
        <p className="settings-description" role="status">
          {t("settings.computerUse.dropsTokenNote")}
        </p>
      ) : null}
      <p className="settings-description">{t("settings.computerUse.tokenNote")}</p>
      <label className="settings-description">
        <input
          type="checkbox"
          checked={settings?.enabled ?? false}
          disabled={busy || !settings || (!settings.enabled && !url.trim())}
          onChange={(e) => void save({ enabled: e.target.checked })}
        />{" "}
        {t("settings.computerUse.runInSpace")}
      </label>
      <div className="computer-use-active-actions">
        <button
          type="button"
          className="button-secondary"
          disabled={busy || !settings || !dirty}
          onClick={() => void save({})}
        >
          {busy ? t("settings.computerUse.saving") : t("settings.computerUse.save")}
        </button>
        <button
          type="button"
          className="button-secondary"
          disabled={busy || !settings?.url || dirty}
          onClick={() => void testConnection()}
        >
          {t("settings.computerUse.testConnection")}
        </button>
        {settings?.tokenConfigured ? (
          <button
            type="button"
            className="button-secondary"
            disabled={busy}
            onClick={() => void save({ token: null })}
          >
            {t("settings.computerUse.removeToken")}
          </button>
        ) : null}
      </div>
      {test ? (
        test.reachable ? (
          <p className="settings-description" role="status">
            {t("settings.computerUse.connected")}
          </p>
        ) : (
          <div className="settings-error" role="alert">
            {test.error ?? t("settings.computerUse.noAnswer")}
          </div>
        )
      ) : null}
    </section>
  );
}
