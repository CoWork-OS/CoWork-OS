import { useCallback, useEffect, useState } from "react";
import type {
  MeetingArtifactSummary,
  TeamsMeetingSettingsView,
  TeamsMeetingStatus,
} from "../../shared/types";
import { useTranslation } from "../i18n/useTranslation";
import { getLanguage } from "../i18n";
import { translate, type CatalogStringKey } from "../i18n/catalog";

export function TeamsMeetingSettings() {
  const { t, language } = useTranslation();
  const STATE_LABELS: Record<TeamsMeetingStatus["state"], string> = {
    disconnected: t("settings.channels.teamsMeeting.stateDisconnected"),
    idle: t("settings.channels.common.connected"),
    syncing: t("settings.channels.teamsMeeting.stateSyncing"),
    error: t("settings.channels.teamsMeeting.stateError"),
    auth_expired: t("settings.channels.teamsMeeting.stateAuthExpired"),
    blocked: t("settings.channels.teamsMeeting.stateBlocked"),
  };
  const formatTime = (value?: string): string =>
    value ? new Date(value).toLocaleString() : t("settings.channels.teamsMeeting.never");
  const [settings, setSettings] = useState<TeamsMeetingSettingsView | null>(null);
  const [status, setStatus] = useState<TeamsMeetingStatus | null>(null);
  const [artifacts, setArtifacts] = useState<MeetingArtifactSummary[]>([]);
  const [clientId, setClientId] = useState("");
  const [tenant, setTenant] = useState("");
  const [pollInterval, setPollInterval] = useState("15");
  const [lookback, setLookback] = useState("48");
  const [notificationUrl, setNotificationUrl] = useState("");
  const [notificationPort, setNotificationPort] = useState("3984");
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    const [nextSettings, nextStatus, nextArtifacts] = await Promise.all([
      window.electronAPI.getTeamsMeetingSettings(),
      window.electronAPI.getTeamsMeetingStatus(),
      window.electronAPI.listMeetingArtifacts({ provider: "teams", limit: 25 }),
    ]);
    setSettings(nextSettings);
    setStatus(nextStatus);
    setArtifacts(nextArtifacts);
    setClientId((current) => current || nextSettings.clientId || "");
    setTenant((current) => current || nextSettings.tenant || "");
    setPollInterval(String(nextSettings.pollIntervalMinutes));
    setLookback(String(nextSettings.lookbackHours));
    setNotificationUrl(nextSettings.notificationPublicUrl || "");
    setNotificationPort(String(nextSettings.notificationPort));
  }, []);

  useEffect(() => {
    void load().catch((error) => setMessage({ ok: false, text: String(error?.message || error) }));
    return window.electronAPI.onMeetingArtifactsChanged(() => void load().catch(() => undefined));
  }, [load]);

  const run = async (label: string, action: () => Promise<unknown>, success?: CatalogStringKey) => {
    setBusy(label);
    setMessage(null);
    try {
      await action();
      await load();
      if (success) setMessage({ ok: true, text: translate(getLanguage(), success) });
    } catch (error: Any) {
      setMessage({ ok: false, text: error?.message || String(error) });
    } finally {
      setBusy(null);
    }
  };

  if (!settings || !status) {
    return (
      <div className="settings-loading" lang={language}>
        {t("settings.channels.teamsMeeting.loadingSettings")}
      </div>
    );
  }

  const connected = settings.connected;

  return (
    <div className="googlechat-settings" lang={language}>
      <div className="settings-section">
        <h3>{t("settings.channels.teamsMeeting.heading")}</h3>
        <p className="settings-description">
          {t("settings.channels.teamsMeeting.descriptionIntro")} <code>Calendars.Read</code>,{" "}
          <code>OnlineMeetings.Read</code>, <code>OnlineMeetingTranscript.Read.All</code>{" "}
          {t("settings.channels.teamsMeeting.descriptionAnd")}{" "}
          <code>OnlineMeetingRecording.Read.All</code>{" "}
          {t("settings.channels.teamsMeeting.descriptionPermissions")}{" "}
          <code>http://localhost:18767</code>
          {t("settings.channels.teamsMeeting.descriptionSuffix")}
        </p>

        <div className="settings-status-row">
          <span
            className={`settings-badge status-${status.state === "idle" ? "connected" : status.state === "syncing" ? "connecting" : status.state === "disconnected" ? "disconnected" : "error"}`}
          >
            {STATE_LABELS[status.state]}
          </span>
          {status.account && <span className="settings-muted">{status.account}</span>}
        </div>
        {status.lastError && status.state !== "idle" && (
          <div className="settings-status error">{status.lastError}</div>
        )}

        {!connected ? (
          <>
            <div className="settings-field">
              <label>{t("settings.channels.teamsMeeting.applicationClientId")}</label>
              <input
                className="settings-input"
                value={clientId}
                placeholder="00000000-0000-0000-0000-000000000000"
                onChange={(e) => setClientId(e.target.value)}
              />
            </div>
            <div className="settings-field">
              <label>{t("settings.channels.teamsMeeting.tenant")}</label>
              <input
                className="settings-input"
                value={tenant}
                placeholder={t("settings.channels.teamsMeeting.tenantPlaceholder")}
                onChange={(e) => setTenant(e.target.value)}
              />
            </div>
            <button
              className="settings-button settings-button-primary"
              disabled={!clientId.trim() || busy !== null}
              onClick={() =>
                run(
                  "connect",
                  () =>
                    window.electronAPI.connectTeamsMeetings({
                      clientId: clientId.trim(),
                      tenant: tenant.trim() || undefined,
                    }),
                  "settings.channels.teamsMeeting.connectSuccess",
                )
              }
            >
              {busy === "connect"
                ? t("settings.channels.teamsMeeting.waitingForSignIn")
                : t("settings.channels.teamsMeeting.connectMicrosoftAccount")}
            </button>
          </>
        ) : (
          <>
            <div className="settings-hint">
              {t("settings.channels.teamsMeeting.lastSyncLine", {
                lastSync: formatTime(status.lastSyncAt),
                nextSync: formatTime(status.nextSyncAt),
                saved: status.artifactCount,
              })}
              {status.pendingJobs > 0
                ? t("settings.channels.teamsMeeting.pendingJobs", { waiting: status.pendingJobs })
                : ""}
            </div>
            {status.failedJobs.length > 0 && (
              <div className="settings-status error">
                {t(
                  status.failedJobs.length === 1
                    ? "settings.channels.teamsMeeting.failedJobs.one"
                    : "settings.channels.teamsMeeting.failedJobs.many",
                  { count: status.failedJobs.length },
                )}{" "}
                {status.failedJobs[0].lastError}
              </div>
            )}
            <div className="settings-actions">
              <button
                className="settings-button"
                disabled={busy !== null}
                onClick={() => run("sync", () => window.electronAPI.syncTeamsMeetingsNow())}
              >
                {busy === "sync"
                  ? t("settings.channels.teamsMeeting.syncingNow")
                  : t("settings.channels.teamsMeeting.syncNow")}
              </button>
              {status.failedJobs.length > 0 && (
                <button
                  className="settings-button"
                  disabled={busy !== null}
                  onClick={() => run("retry", () => window.electronAPI.retryFailedTeamsMeetings())}
                >
                  {t("settings.channels.teamsMeeting.retryFailed")}
                </button>
              )}
              {(status.state === "auth_expired" || status.state === "blocked") && (
                <button
                  className="settings-button"
                  disabled={busy !== null}
                  onClick={() =>
                    run("connect", () =>
                      window.electronAPI.connectTeamsMeetings({
                        clientId: settings.clientId || clientId,
                        tenant: settings.tenant,
                      }),
                    )
                  }
                >
                  {t("settings.channels.common.reconnect")}
                </button>
              )}
              <button
                className="settings-button settings-button-danger"
                disabled={busy !== null}
                onClick={() => {
                  if (!confirm(t("settings.channels.teamsMeeting.confirmDisconnect"))) return;
                  void run("disconnect", () => window.electronAPI.disconnectTeamsMeetings());
                }}
              >
                {t("settings.channels.common.disconnect")}
              </button>
            </div>
          </>
        )}
        {message && (
          <div className={`settings-status ${message.ok ? "success" : "error"}`}>
            {message.text}
          </div>
        )}
      </div>

      {connected && (
        <div className="settings-section">
          <h3>{t("settings.channels.teamsMeeting.syncOptionsHeading")}</h3>
          <div className="settings-field">
            <label>{t("settings.channels.teamsMeeting.pollIntervalLabel")}</label>
            <input
              type="number"
              className="settings-input"
              value={pollInterval}
              onChange={(e) => setPollInterval(e.target.value)}
            />
          </div>
          <div className="settings-field">
            <label>{t("settings.channels.teamsMeeting.lookbackLabel")}</label>
            <input
              type="number"
              className="settings-input"
              value={lookback}
              onChange={(e) => setLookback(e.target.value)}
            />
          </div>
          <div className="settings-field">
            <label>{t("settings.channels.teamsMeeting.notificationUrlLabel")}</label>
            <input
              className="settings-input"
              value={notificationUrl}
              placeholder="https://your-tunnel.example.com"
              onChange={(e) => setNotificationUrl(e.target.value)}
            />
            <p className="settings-hint">
              {t("settings.channels.teamsMeeting.notificationUrlHint", { port: notificationPort })}
            </p>
            {status.subscription && (
              <p className="settings-hint">
                {t("settings.channels.teamsMeeting.subscriptionActive", {
                  expiresAt: formatTime(status.subscription.expiresAt),
                  lastNotification: formatTime(status.subscription.lastNotificationAt),
                })}
              </p>
            )}
            {status.subscriptionError && (
              <div className="settings-status error">{status.subscriptionError}</div>
            )}
          </div>
          <div className="settings-field">
            <label>{t("settings.channels.teamsMeeting.notificationPortLabel")}</label>
            <input
              type="number"
              className="settings-input"
              value={notificationPort}
              onChange={(e) => setNotificationPort(e.target.value)}
            />
          </div>
          <button
            className="settings-button"
            disabled={busy !== null}
            onClick={() =>
              run(
                "save",
                () =>
                  window.electronAPI.updateTeamsMeetingSettings({
                    pollIntervalMinutes: Number.parseInt(pollInterval, 10) || 15,
                    lookbackHours: Number.parseInt(lookback, 10) || 48,
                    notificationPublicUrl: notificationUrl.trim(),
                    notificationPort: Number.parseInt(notificationPort, 10) || 3984,
                  }),
                "settings.channels.teamsMeeting.savedMessage",
              )
            }
          >
            {t("settings.channels.teamsMeeting.saveOptions")}
          </button>
        </div>
      )}

      {artifacts.length > 0 && (
        <div className="settings-section">
          <h3>{t("settings.channels.teamsMeeting.savedTranscriptsHeading")}</h3>
          <div className="settings-list">
            {artifacts.map((artifact) => (
              <div key={artifact.id} className="settings-list-item">
                <div>
                  <strong>{artifact.title}</strong>
                  <div className="settings-hint">
                    {formatTime(artifact.startTime)} ·{" "}
                    {t(
                      artifact.cueCount === 1
                        ? "settings.channels.teamsMeeting.artifactTurns.one"
                        : "settings.channels.teamsMeeting.artifactTurns.many",
                      { turns: artifact.cueCount },
                    )}
                    {artifact.organizer ? ` · ${artifact.organizer}` : ""}
                  </div>
                </div>
                <div className="settings-actions">
                  <button
                    className="settings-button"
                    onClick={() => void window.electronAPI.revealMeetingArtifact(artifact.id)}
                  >
                    {t("settings.channels.teamsMeeting.showFile")}
                  </button>
                  {artifact.recordings.map((recording, index) => (
                    <button
                      key={recording.id}
                      className="settings-button"
                      disabled={busy !== null}
                      onClick={() =>
                        run(
                          `recording-${recording.id}`,
                          () =>
                            window.electronAPI.downloadMeetingRecording(artifact.id, recording.id),
                          "settings.channels.teamsMeeting.recordingDownloaded",
                        )
                      }
                    >
                      {recording.localPath
                        ? t("settings.channels.teamsMeeting.recordingSaved", { index: index + 1 })
                        : busy === `recording-${recording.id}`
                          ? t("settings.channels.teamsMeeting.downloading")
                          : t("settings.channels.teamsMeeting.downloadRecording", {
                              index: index + 1,
                            })}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
