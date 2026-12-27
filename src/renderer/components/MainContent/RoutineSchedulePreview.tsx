import { useCallback, useEffect, useRef, useState } from "react";
import {
  MAX_CRON_EXPRESSION_LENGTH,
  type CronSchedule,
  type CronSchedulePreview,
  type CronSchedulerObservation,
} from "../../../shared/cron-schedule";
import { translate, type CatalogStringKey } from "../../i18n/catalog";
import { getLanguage } from "../../i18n/index";
import { renderRichTemplate } from "../../i18n/renderRichTemplate";
import { useTranslation } from "../../i18n/useTranslation";

interface CheckedSchedule {
  request: CronSchedule;
  result: CronSchedulePreview;
  expiresAt: number;
}

/** A result belongs to one draft schedule and one upcoming occurrence. */
export function currentSchedulePreview(
  checked: CheckedSchedule | null,
  schedule: CronSchedule | null,
  now = Date.now(),
): CronSchedulePreview | null {
  return checked && checked.request === schedule && checked.expiresAt > now ? checked.result : null;
}

export function useRoutineSchedulePreview(schedule: CronSchedule | null, debounce: boolean) {
  const [checked, setChecked] = useState<CheckedSchedule | null>(null);
  const checkNow = useRef<(() => void) | null>(null);
  const retry = useCallback(() => {
    setChecked(null);
    checkNow.current?.();
  }, []);

  useEffect(() => {
    if (!schedule) return;
    const request = schedule;
    if (request.kind === "cron" && request.expr.length > MAX_CRON_EXPRESSION_LENGTH) {
      setChecked({
        request,
        expiresAt: Infinity,
        result: {
          status: "invalid",
          schedule: request,
          nextRunAtMs: null,
          scheduler: null,
          timeZone: null,
          // Resolve the language when the error is emitted, not at module load.
          error: translate(getLanguage(), "scheduling.preview.errorCronTooLong", {
            max: MAX_CRON_EXPRESSION_LENGTH,
          }),
        },
      });
      return;
    }
    let hostSchedule = request;
    let version = 0;
    let timer: ReturnType<typeof setTimeout>;

    async function check() {
      clearTimeout(timer);
      const id = ++version;
      const requestedAt = Date.now();
      setChecked((previous) => (currentSchedulePreview(previous, request) ? previous : null));
      let result: CronSchedulePreview;
      try {
        result = await window.electronAPI.previewCronSchedule(hostSchedule);
      } catch {
        result = {
          status: "unavailable",
          schedule: request,
          nextRunAtMs: null,
          timeZone: null,
          scheduler: null,
          error: translate(getLanguage(), "scheduling.preview.errorSchedulerUnreachable"),
        };
      }
      if (id !== version) return;
      // Keep the host's first interval anchor on refresh and after a rejected Save.
      if (result.schedule.kind === "every" && result.schedule.anchorMs !== undefined) {
        hostSchedule = result.schedule;
      }
      const now = Date.now();
      // Compare times from the same clock when the scheduler runs on another device.
      const expiresAt =
        result.nextRunAtMs !== null
          ? requestedAt + result.nextRunAtMs - (result.scheduler?.observedAtMs ?? requestedAt)
          : Infinity;
      setChecked({ request, result, expiresAt });
      if (result.status !== "invalid") {
        timer = setTimeout(check, Math.max(100, Math.min(60_000, expiresAt - now)));
      }
    }

    const onVisible = () => {
      if (document.visibilityState === "visible") void check();
    };
    checkNow.current = check;
    timer = setTimeout(check, debounce ? 250 : 0);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      version++;
      checkNow.current = null;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, [schedule, debounce]);

  return { checked, retry };
}

/** Stable runner kinds and states mapped to the catalog key each one renders. */
const RUNNER_NAME_KEYS: Record<CronSchedulerObservation["runnerKind"], CatalogStringKey> = {
  desktop: "scheduling.preview.runnerDesktop",
  daemon: "scheduling.preview.runnerDaemon",
  unknown: "scheduling.preview.runnerUnknown",
};

const RUNNER_STATE_KEYS: Record<CronSchedulerObservation["state"], CatalogStringKey> = {
  running: "scheduling.preview.stateRunning",
  disabled: "scheduling.preview.stateDisabled",
  not_started: "scheduling.preview.stateNotStarted",
  unavailable: "scheduling.preview.stateUnavailable",
};

function RunnerStatus({ scheduler }: { scheduler: CronSchedulerObservation | null }) {
  const { t } = useTranslation();
  if (!scheduler) return <p>{t("scheduling.preview.statusUnknown")}</p>;
  const checkedAt = new Date(scheduler.observedAtMs);
  return (
    <p>
      {t(RUNNER_NAME_KEYS[scheduler.runnerKind])}
      {scheduler.runnerHost
        ? t("scheduling.preview.runnerOnHost", { host: scheduler.runnerHost })
        : null}
      {" · "}
      {t(RUNNER_STATE_KEYS[scheduler.state])}
      {" · "}
      {t("scheduling.preview.checkedLabel")}{" "}
      <time dateTime={checkedAt.toISOString()}>
        {checkedAt.toLocaleTimeString(undefined, {
          hour: "numeric",
          minute: "2-digit",
          second: "2-digit",
          timeZone: scheduler.timeZone,
          timeZoneName: "short",
        })}
      </time>
    </p>
  );
}

export function RoutineSchedulePreview({
  manual,
  schedule,
  preview,
  onRetry,
}: {
  manual: boolean;
  schedule: CronSchedule | null;
  preview: CronSchedulePreview | null;
  onRetry: () => void;
}) {
  const { t, language } = useTranslation();
  const next =
    preview && preview.nextRunAtMs !== null && preview.timeZone
      ? new Date(preview.nextRunAtMs)
      : null;
  const cronExample = <code>0 9 * * 1-5</code>;
  return (
    <section
      className="task-automation-preview"
      aria-label={t("scheduling.preview.ariaLabel")}
      aria-live="polite"
      lang={language}
    >
      <h3>
        {next && preview?.status === "unavailable"
          ? t("scheduling.preview.scheduledTime")
          : t("scheduling.preview.nextRun")}
      </h3>
      {manual ? (
        <p>{t("scheduling.preview.manual")}</p>
      ) : !schedule ? (
        <p>{renderRichTemplate(t("scheduling.preview.cronHint"), { example: cronExample })}</p>
      ) : !preview ? (
        <p>{t("scheduling.preview.checking")}</p>
      ) : (
        <>
          {next && preview.timeZone && (
            <div className="task-automation-preview-time">
              <time dateTime={next.toISOString()}>
                {next.toLocaleString(undefined, {
                  weekday: "short",
                  year: "numeric",
                  month: "short",
                  day: "numeric",
                  hour: "numeric",
                  minute: "2-digit",
                  ...(schedule.kind === "every" ? { second: "2-digit" } : {}),
                  timeZone: preview.timeZone,
                  timeZoneName: "shortOffset",
                })}
              </time>
              {" · "}
              {preview.timeZone}
            </div>
          )}
          {(next || preview.status === "unavailable") && (
            <RunnerStatus scheduler={preview.scheduler} />
          )}
          {preview.error && <p>{preview.error}</p>}
          {preview.status === "unavailable" && !preview.error && (
            <p>
              {preview.scheduler?.state === "disabled"
                ? t("scheduling.preview.enableSchedulerAndRetry")
                : t("scheduling.preview.startSchedulerAndRetry")}
            </p>
          )}
          {next && <p>{t("scheduling.preview.overdueOccurrence")}</p>}
          {preview.status === "invalid" && schedule.kind === "cron" && (
            <p>
              {renderRichTemplate(t("scheduling.preview.invalidCronHint"), {
                example: cronExample,
              })}
            </p>
          )}
          {preview.status === "unavailable" && (
            <button type="button" onClick={onRetry}>
              {t("scheduling.preview.retry")}
            </button>
          )}
        </>
      )}
    </section>
  );
}
