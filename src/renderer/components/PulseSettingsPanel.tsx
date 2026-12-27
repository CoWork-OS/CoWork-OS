import { useCallback, useEffect, useState } from "react";
import type {
  PulseMutationResult,
  PulsePreviewState,
  PulsePublicSettings,
  PulseSendOutcome,
} from "../../shared/pulse";
import { translate } from "../i18n/catalog";
import { getLanguage, type SupportedLanguage } from "../i18n";
import { useTranslation } from "../i18n/useTranslation";

function formatDate(value: number | null, language: SupportedLanguage): string {
  return value ? new Date(value).toLocaleString() : translate(language, "settings.pulse.never");
}

function formatDay(iso: string): string {
  return iso.slice(0, 10);
}

function sendOutcomeMessages(language: SupportedLanguage): Record<PulseSendOutcome, string | null> {
  return {
    sent: translate(language, "settings.pulse.outcomeSent"),
    already_sent: translate(language, "settings.pulse.outcomeAlreadySent"),
    no_eligible_day: translate(language, "settings.pulse.outcomeNoEligibleDay"),
    cancelled_by_state_change: translate(language, "settings.pulse.outcomeCancelledByStateChange"),
    error: null,
  };
}

function previewHeading(preview: PulsePreviewState, language: SupportedLanguage): string {
  switch (preview.state) {
    case "queued":
      return translate(language, "settings.pulse.previewQueued", {
        day: formatDay(preview.package.period.start),
      });
    case "candidate":
      return translate(language, "settings.pulse.previewCandidate", {
        day: formatDay(preview.package.period.start),
      });
    case "already_sent":
      return translate(language, "settings.pulse.previewAlreadySent", {
        day: formatDay(preview.periodStart),
        acknowledgedAt: formatDate(preview.acknowledgedAt, language),
      });
    case "ineligible":
      if (preview.reason === "deletion_pending") {
        return translate(language, "settings.pulse.previewIneligibleDeletionPending");
      }
      if (preview.reason === "disabled") {
        return translate(language, "settings.pulse.previewIneligibleDisabled");
      }
      return preview.eligibleFrom
        ? translate(language, "settings.pulse.previewIneligibleFrom", {
            eligibleFrom: formatDay(preview.eligibleFrom),
          })
        : translate(language, "settings.pulse.previewIneligibleGeneric");
  }
}

function describeError(code: string | undefined, language: SupportedLanguage): string {
  if (code === "deletion_pending") {
    return translate(language, "settings.pulse.errorDeletionPending");
  }
  if (code === "settings_write_refused") {
    return translate(language, "settings.pulse.errorSettingsWriteRefused");
  }
  return code || translate(language, "settings.pulse.errorOperationFailed");
}

export function PulseSettingsPanel() {
  const { t, language } = useTranslation();
  const [settings, setSettings] = useState<PulsePublicSettings | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const reload = useCallback(async () => {
    setSettings(await window.electronAPI.getPulseSettings());
  }, []);

  useEffect(() => {
    void reload().catch((value) =>
      setError(value instanceof Error ? value.message : String(value)),
    );
  }, [reload]);

  const mutate = async (operation: () => Promise<PulseMutationResult>) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await operation();
      setSettings(result.settings);
      if (!result.success) setError(describeError(result.error, getLanguage()));
    } catch (value) {
      setError(value instanceof Error ? value.message : String(value));
    } finally {
      setBusy(false);
    }
  };

  const sendNow = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await window.electronAPI.flushPulse();
      setSettings(result.settings);
      const currentLanguage = getLanguage();
      if (result.outcome === "error") {
        setError(
          translate(currentLanguage, "settings.pulse.sendFailed", {
            error: result.error || translate(currentLanguage, "settings.pulse.unknownError"),
          }),
        );
      } else {
        setNotice(sendOutcomeMessages(currentLanguage)[result.outcome]);
      }
    } catch (value) {
      setError(value instanceof Error ? value.message : String(value));
    } finally {
      setBusy(false);
    }
  };

  if (!settings)
    return (
      <div className="settings-loading" lang={language}>
        {t("settings.pulse.loading")}
      </div>
    );

  const deletionPending = settings.deletion.state === "pending";
  const preview = settings.preview;
  const previewPackage =
    preview.state === "queued" || preview.state === "candidate" ? preview.package : null;
  const canSend = settings.enabled && (preview.state === "queued" || preview.state === "candidate");

  return (
    <div className="pulse-settings" lang={language}>
      <div className="settings-section">
        <h3>{t("settings.pulse.heading")}</h3>
        <p className="settings-description">{t("settings.pulse.description1")}</p>
        <p className="settings-description">{t("settings.pulse.description2")}</p>
        <p className="settings-description">{t("settings.pulse.description3")}</p>
        <div className="update-actions">
          {deletionPending ? (
            <button
              className="button-primary"
              disabled={busy}
              onClick={() => void mutate(() => window.electronAPI.deletePulseRemoteData())}
            >
              {t("settings.pulse.retryRemoteDeletion")}
            </button>
          ) : (
            <button
              className={settings.enabled ? "button-secondary" : "button-primary"}
              disabled={busy}
              onClick={() =>
                void mutate(() => window.electronAPI.setPulseEnabled(!settings.enabled))
              }
            >
              {settings.enabled
                ? t("settings.pulse.turnOffPulse")
                : t("settings.pulse.optInToPulse")}
            </button>
          )}
          {settings.enabled && (
            <button
              className="button-secondary"
              disabled={busy || !canSend}
              title={canSend ? undefined : t("settings.pulse.noEligibleDayTitle")}
              onClick={() => void sendNow()}
            >
              {t("settings.pulse.sendNow")}
            </button>
          )}
        </div>
        {deletionPending && (
          <div className="settings-error">
            {settings.deletion.lastErrorCode
              ? t("settings.pulse.deletionPendingMessageWithCode", {
                  errorCode: settings.deletion.lastErrorCode,
                })
              : t("settings.pulse.deletionPendingMessage")}
          </div>
        )}
        {error && <div className="settings-error">{error}</div>}
        {notice && <p className="settings-description">{notice}</p>}
      </div>

      <div className="settings-section">
        <h3>{t("settings.pulse.whatWouldBeSentHeading")}</h3>
        <p className="settings-description">
          {previewHeading(preview, language)} {t("settings.pulse.deletionCredentialHint")}
        </p>
        {previewPackage && (
          <pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", fontSize: 12 }}>
            {JSON.stringify(previewPackage, null, 2)}
          </pre>
        )}
      </div>

      <div className="settings-section">
        <h3>{t("settings.pulse.statusHeading")}</h3>
        <p className="settings-description">
          {t("settings.pulse.consent")} {settings.consentState} · {t("settings.pulse.lastSent")}{" "}
          {formatDate(settings.lastSentAt, language)} · {t("settings.pulse.lastError")}{" "}
          {settings.lastErrorCode || t("settings.pulse.none")}
        </p>
        <p className="settings-description">
          {t("settings.pulse.installationId")}{" "}
          {settings.installationId || t("settings.pulse.createdOnlyAfterOptIn")}
        </p>
        <p className="settings-description">
          {t("settings.pulse.collector")} {settings.endpoint}
        </p>
        <div className="update-actions">
          <button
            className="button-secondary"
            disabled={busy || !settings.installationId || deletionPending}
            onClick={() => {
              if (window.confirm(t("settings.pulse.rotateIdConfirm"))) {
                void mutate(() => window.electronAPI.resetPulseIdentity());
              }
            }}
          >
            {t("settings.pulse.rotateId")}
          </button>
          <button
            className="button-secondary"
            disabled={busy || !settings.installationId || deletionPending}
            onClick={() => {
              if (window.confirm(t("settings.pulse.deleteRemoteDataConfirm"))) {
                void mutate(() => window.electronAPI.deletePulseRemoteData());
              }
            }}
          >
            {t("settings.pulse.deleteRemoteData")}
          </button>
        </div>
      </div>
    </div>
  );
}
