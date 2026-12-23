import { useCallback, useEffect, useRef, useState } from "react";
import {
  MAX_CRON_EXPRESSION_LENGTH,
  type CronSchedule,
  type CronSchedulePreview,
  type CronSchedulerObservation,
} from "../../../shared/cron-schedule";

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
          error: `Shorten the cron expression to ${MAX_CRON_EXPRESSION_LENGTH} characters or fewer.`,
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
          error: "Couldn’t reach the scheduler. Check the connection and try again.",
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

const runnerNames = { desktop: "Desktop app", daemon: "Daemon", unknown: "Unknown runner" };
const runnerStates = {
  running: "Running",
  disabled: "Scheduler disabled",
  not_started: "Scheduler has not started",
  unavailable: "Scheduler unavailable",
};

function RunnerStatus({ scheduler }: { scheduler: CronSchedulerObservation | null }) {
  if (!scheduler) return <p>Scheduler status unknown.</p>;
  const checkedAt = new Date(scheduler.observedAtMs);
  return (
    <p>
      {runnerNames[scheduler.runnerKind]}
      {scheduler.runnerHost && ` on ${scheduler.runnerHost}`}
      {" · "}
      {runnerStates[scheduler.state]}
      {" · Checked "}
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
  const next =
    preview && preview.nextRunAtMs !== null && preview.timeZone
      ? new Date(preview.nextRunAtMs)
      : null;
  return (
    <section className="task-automation-preview" aria-label="Schedule preview" aria-live="polite">
      <h3>{next && preview?.status === "unavailable" ? "Scheduled time" : "Next run"}</h3>
      {manual ? (
        <p>On demand. Start this routine manually.</p>
      ) : !schedule ? (
        <p>
          Enter a five-field cron expression, for example <code>0 9 * * 1-5</code> for weekdays at
          09:00.
        </p>
      ) : !preview ? (
        <p>Checking the schedule…</p>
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
                ? "Enable the scheduler"
                : "Start the scheduler"}{" "}
              and retry to save this schedule.
            </p>
          )}
          {next && (
            <p>
              If the scheduler is off at that time, it may run one overdue occurrence when it
              restarts.
            </p>
          )}
          {preview.status === "invalid" && schedule.kind === "cron" && (
            <p>
              Use five fields, for example <code>0 9 * * 1-5</code> for weekdays at 09:00.
            </p>
          )}
          {preview.status === "unavailable" && (
            <button type="button" onClick={onRetry}>
              Retry preview
            </button>
          )}
        </>
      )}
    </section>
  );
}
