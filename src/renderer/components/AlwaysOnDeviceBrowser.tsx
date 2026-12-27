import { useEffect, useState } from "react";
import { browserAppUrl, readBrowserAppSignInCode } from "../../shared/browser-app-link";
import type {
  BrowserAppSignInLink,
  BrowserAppStatus,
} from "../../host/services/browser-app-control";
import type { ManagedDevice } from "../../shared/types";
import { getLanguage } from "../i18n";
import { translate } from "../i18n/catalog";
import { useTranslation } from "../i18n/useTranslation";

type SchedulerStatus = {
  runtime: string;
  scheduler?: string;
  producers?: Array<{ id: string; state: string }>;
};

async function request<T>(deviceId: string, method: string, params?: unknown): Promise<T> {
  const response = await window.electronAPI.deviceProxyRequest({ deviceId, method, params });
  if (!response.ok) {
    throw new Error(
      response.error || translate(getLanguage(), "devices.alwaysOn.error.noResponse"),
    );
  }
  return response.payload as T;
}

function pairingUrl(status: BrowserAppStatus, link: BrowserAppSignInLink): string {
  const url = new URL(link.url);
  const expected = browserAppUrl(url.origin);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.search ||
    status.appUrl !== expected ||
    link.appUrl !== expected ||
    url.pathname !== new URL(expected).pathname ||
    !readBrowserAppSignInCode(url.hash) ||
    link.expiresAt <= Date.now()
  ) {
    throw new Error(translate(getLanguage(), "devices.alwaysOn.error.invalidLink"));
  }
  return url.href;
}

export function AlwaysOnDeviceBrowser({ device }: { device: ManagedDevice }) {
  const { t, language } = useTranslation();
  const [scheduler, setScheduler] = useState<SchedulerStatus>();
  const [status, setStatus] = useState<BrowserAppStatus>();
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ error: boolean; text: string }>();

  useEffect(() => {
    let active = true;
    void request<SchedulerStatus>(device.id, "automation.runtime.status")
      .then(async (runtime) => {
        if (!active || runtime.runtime !== "node") return;
        setScheduler(runtime);
        const browser = await request<BrowserAppStatus>(device.id, "web.status");
        if (active) setStatus(browser);
      })
      .catch((error: unknown) => {
        if (active && error instanceof Error) setFeedback({ error: true, text: error.message });
      });
    return () => {
      active = false;
    };
  }, [device.id]);

  if (!scheduler) return null;
  const canPair = status?.enabled && status.remote && status.appUrl;
  const ownsSchedule =
    scheduler.scheduler === "owned" &&
    scheduler.producers?.some((producer) => producer.id === "cron" && producer.state === "running");

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setFeedback(undefined);
    try {
      await action();
    } catch (error) {
      setFeedback({
        error: true,
        text:
          error instanceof Error
            ? error.message
            : translate(getLanguage(), "devices.alwaysOn.error.actionFailed"),
      });
    } finally {
      setBusy(false);
    }
  }

  async function copyPairingLink() {
    if (!status) return;
    const link = await request<BrowserAppSignInLink>(device.id, "web.signInLink");
    await navigator.clipboard.writeText(pairingUrl(status, link));
    setFeedback({
      error: false,
      text: translate(getLanguage(), "devices.alwaysOn.linkCopied"),
    });
  }

  async function setBrowserAccess(enabled: boolean) {
    setStatus(await request<BrowserAppStatus>(device.id, "web.setEnabled", { enabled }));
  }

  return (
    <section className="dp-support-card" aria-label={t("devices.alwaysOn.aria")} lang={language}>
      <div className="dp-support-header">
        <div>
          <span className="dp-support-eyebrow">{t("devices.alwaysOn.eyebrow")}</span>
          <h3>{device.name}</h3>
        </div>
      </div>
      <p>{ownsSchedule ? t("devices.alwaysOn.hostOwns") : t("devices.alwaysOn.noScheduler")}</p>
      {canPair ? (
        <p>{t("devices.alwaysOn.pairHint")}</p>
      ) : status?.enabled ? (
        <p>{t("devices.alwaysOn.configureAddress")}</p>
      ) : status && !status.canChangeEnabled ? (
        <p>{t("devices.alwaysOn.enableAccess")}</p>
      ) : null}
      <div className="dp-device-actions">
        {canPair && (
          <button
            type="button"
            className="dp-ghost-btn"
            disabled={busy}
            onClick={() => void run(copyPairingLink)}
          >
            {t("devices.alwaysOn.copyLink")}
          </button>
        )}
        {status?.canChangeEnabled && (
          <button
            type="button"
            className="dp-ghost-btn"
            disabled={busy}
            onClick={() => void run(() => setBrowserAccess(!status.enabled))}
          >
            {status.enabled ? t("devices.alwaysOn.turnOff") : t("devices.alwaysOn.turnOn")}
          </button>
        )}
      </div>
      {feedback && <p role={feedback.error ? "alert" : "status"}>{feedback.text}</p>}
    </section>
  );
}
