import { useEffect, useState } from "react";
import { browserAppUrl, readBrowserAppSignInCode } from "../../shared/browser-app-link";
import type {
  BrowserAppSignInLink,
  BrowserAppStatus,
} from "../../host/services/browser-app-control";
import type { ManagedDevice } from "../../shared/types";

type SchedulerStatus = {
  runtime: string;
  scheduler?: string;
  producers?: Array<{ id: string; state: string }>;
};

async function request<T>(deviceId: string, method: string, params?: unknown): Promise<T> {
  const response = await window.electronAPI.deviceProxyRequest({ deviceId, method, params });
  if (!response.ok) throw new Error(response.error || "The host did not respond.");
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
    throw new Error("The host did not return a valid HTTPS pairing link.");
  }
  return url.href;
}

export function AlwaysOnDeviceBrowser({ device }: { device: ManagedDevice }) {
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
        text: error instanceof Error ? error.message : "The host action failed.",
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
      text: "One-use link copied. Open it in the browser you want to pair within 90 seconds.",
    });
  }

  async function setBrowserAccess(enabled: boolean) {
    setStatus(await request<BrowserAppStatus>(device.id, "web.setEnabled", { enabled }));
  }

  return (
    <section className="dp-support-card" aria-label="Always-on automations">
      <div className="dp-support-header">
        <div>
          <span className="dp-support-eyebrow">Always-on automations</span>
          <h3>{device.name}</h3>
        </div>
      </div>
      <p>
        {ownsSchedule
          ? "This host owns its schedules and keeps running when Desktop quits."
          : "This host is connected, but it did not report an active scheduler."}
      </p>
      {canPair ? (
        <p>
          In the paired browser, open Automations and choose Daily unread email recap. Activity
          shows the review and delivery for each run.
        </p>
      ) : status?.enabled ? (
        <p>Configure the host’s HTTPS address to pair a browser on another device.</p>
      ) : status && !status.canChangeEnabled ? (
        <p>Enable browser access and an HTTPS address in the host’s configuration.</p>
      ) : null}
      <div className="dp-device-actions">
        {canPair && (
          <button
            type="button"
            className="dp-ghost-btn"
            disabled={busy}
            onClick={() => void run(copyPairingLink)}
          >
            Copy browser pairing link
          </button>
        )}
        {status?.canChangeEnabled && (
          <button
            type="button"
            className="dp-ghost-btn"
            disabled={busy}
            onClick={() => void run(() => setBrowserAccess(!status.enabled))}
          >
            {status.enabled ? "Turn off browser access" : "Turn on browser access"}
          </button>
        )}
      </div>
      {feedback && <p role={feedback.error ? "alert" : "status"}>{feedback.text}</p>}
    </section>
  );
}
