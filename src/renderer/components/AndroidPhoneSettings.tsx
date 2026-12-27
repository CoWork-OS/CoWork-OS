import { useCallback, useEffect, useState } from "react";
import type { AndroidPhoneStatus } from "../../shared/android-phone";
import { hasHostMethods } from "../host/browser-capabilities";
import { useTranslation } from "../i18n/useTranslation";

export function AndroidPhoneSettings() {
  const { t, language } = useTranslation();
  const [status, setStatus] = useState<AndroidPhoneStatus>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(async () => {
    try {
      setStatus(await window.electronAPI.getAndroidPhoneStatus());
      setError("");
    } catch (e) {
      setError(String(e));
    }
  }, []);
  useEffect(() => {
    if (hasHostMethods("getAndroidPhoneStatus")) void refresh();
  }, [refresh]);
  if (!hasHostMethods("getAndroidPhoneStatus")) return null;
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    try {
      await fn();
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section
      className="settings-section"
      aria-label={t("settings.androidPhone.aria")}
      lang={language}
    >
      <h3>{t("settings.androidPhone.title")}</h3>
      <p className="settings-description">{t("settings.androidPhone.description")}</p>
      <p className="settings-description">{t("settings.androidPhone.connectionDescription")}</p>
      {(error || status?.error) && (
        <div className="settings-error" role="alert">
          {error || status?.error}
        </div>
      )}
      <div className="settings-field">
        <label htmlFor="android-phone-device">{t("settings.androidPhone.selectedDevice")}</label>
        <select
          id="android-phone-device"
          disabled={busy || !status}
          value={status?.settings.deviceId ?? ""}
          onChange={(e) =>
            void run(() =>
              window.electronAPI.saveAndroidPhoneSettings({
                enabled: false,
                ...(e.target.value ? { deviceId: e.target.value } : {}),
              }),
            )
          }
        >
          <option value="">{t("settings.androidPhone.chooseDevice")}</option>
          {status?.settings.deviceId &&
            !status.devices.some((d) => d.id === status.settings.deviceId) && (
              <option value={status.settings.deviceId}>
                {status.settings.deviceId} — {t("settings.androidPhone.disconnected")}
              </option>
            )}
          {status?.devices.map((d) => (
            <option key={d.id} value={d.id}>
              {d.model} · {d.id} — {d.state}
            </option>
          ))}
        </select>
      </div>
      <label className="settings-description">
        <input
          type="checkbox"
          checked={status?.settings.enabled ?? false}
          disabled={busy || !status?.settings.deviceId || !status.runtimeInstalled}
          onChange={(e) =>
            void run(() =>
              window.electronAPI.saveAndroidPhoneSettings({
                ...status!.settings,
                enabled: e.target.checked,
              }),
            )
          }
        />{" "}
        {t("settings.androidPhone.enableControl")}
      </label>
      <p className="settings-description">
        {t(
          status?.runtimeInstalled
            ? "settings.androidPhone.runtimeInstalled"
            : "settings.androidPhone.runtimeNotInstalled",
        )}{" "}
        {t("settings.androidPhone.runtimeDetails")}
      </p>
      <div className="computer-use-active-actions">
        <button
          type="button"
          className="button-secondary"
          disabled={busy}
          onClick={() => void run(() => window.electronAPI.installAndroidPhoneRuntime())}
        >
          {busy ? t("settings.androidPhone.working") : t("settings.androidPhone.installRepair")}
        </button>
        <button
          type="button"
          className="button-secondary"
          disabled={busy}
          onClick={() => void refresh()}
        >
          {t("settings.androidPhone.refreshDevices")}
        </button>
        <button
          type="button"
          className="button-secondary"
          onClick={() => void run(() => window.electronAPI.stopAndroidPhone())}
        >
          {t("settings.androidPhone.stopActivity")}
        </button>
      </div>
      <p className="settings-description">{t("settings.androidPhone.stopNote")}</p>
    </section>
  );
}
