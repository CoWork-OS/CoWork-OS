import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { CronSchedule, CronSchedulePreview } from "../../../../shared/cron-schedule";
import { currentSchedulePreview, RoutineSchedulePreview } from "../RoutineSchedulePreview";

const request: CronSchedule = { kind: "cron", expr: "30 1 * * *" };
const preview: CronSchedulePreview = {
  status: "scheduled",
  schedule: { ...request, tz: "America/New_York" },
  nextRunAtMs: Date.parse("2026-11-01T06:30:00Z"),
  timeZone: "America/New_York",
  scheduler: {
    runnerKind: "daemon",
    runnerHost: "scheduler-host",
    state: "running",
    observedAtMs: Date.parse("2026-11-01T06:05:00Z"),
    timeZone: "America/Los_Angeles",
    profileScope: "current_profile",
    runnerExclusivity: "not_verified",
  },
};

const render = (
  result: CronSchedulePreview | null,
  manual = false,
  schedule: CronSchedule | null = request,
) =>
  renderToStaticMarkup(
    <RoutineSchedulePreview
      manual={manual}
      schedule={schedule}
      preview={result}
      onRetry={() => {}}
    />,
  );

describe("routine next-run preview", () => {
  it("shows the second 1:30 a.m. in a DST fold in the schedule's timezone independent of the runner's timezone", () => {
    const html = render(preview);
    expect(html).toContain("America/New_York");
    expect(html).toMatch(/1:30/);
    expect(html).toContain("GMT-5");
    expect(html).toContain('dateTime="2026-11-01T06:30:00.000Z"');
    expect(html).toContain("Daemon on scheduler-host");
    expect(html).toContain('dateTime="2026-11-01T06:05:00.000Z"');
    expect(html).toContain("one overdue occurrence");
  });

  it("distinguishes a nominal time on a stopped scheduler from a runnable occurrence", () => {
    const html = render({
      ...preview,
      status: "unavailable",
      scheduler: { ...preview.scheduler!, state: "disabled" },
    });
    expect(html).toContain("Scheduled time");
    expect(html).toContain("Scheduler disabled");
    expect(html).toContain("Retry preview");
    expect(html).toContain("America/New_York");
  });

  it("handles manual, loading, missing runner, and invalid cron without showing an invented run time", () => {
    expect(render(null, true, null)).toContain("Start this routine manually");
    expect(render(null)).toContain("Checking the schedule");
    const unavailable = render({
      ...preview,
      status: "unavailable",
      nextRunAtMs: null,
      scheduler: null,
    });
    expect(unavailable).toContain("Scheduler status unknown");
    expect(unavailable).not.toContain("<time");
    const invalid = render({
      ...preview,
      status: "invalid",
      nextRunAtMs: null,
      error: "No matching date.",
    });
    expect(invalid).toContain("No matching date.");
    expect(invalid).toContain("0 9 * * 1-5");
    expect(invalid).not.toContain("<time");
    expect(render(null, false, null)).toContain("Enter a five-field cron expression");
  });

  it("returns the host-pinned schedule for the current edit and refuses expired or superseded previews", () => {
    const checked = { request, result: preview, expiresAt: 100 };
    expect(currentSchedulePreview(checked, request, 99)?.schedule).toEqual({
      ...request,
      tz: "America/New_York",
    });
    expect(currentSchedulePreview(checked, request, 100)).toBeNull();
    expect(currentSchedulePreview(checked, { ...request, expr: "0 9 * * 1" }, 90)).toBeNull();
    expect(currentSchedulePreview(checked, null, 90)).toBeNull();
  });
});
