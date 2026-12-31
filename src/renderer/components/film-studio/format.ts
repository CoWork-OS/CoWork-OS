/**
 * Numbers and states of the Studio in words. Unknown values are shown as "–", never as 0.
 * Digits stand in `.fs-num` elements (tabular numbers), so live values do not move the text.
 */
import {
  formatFrameTime,
  type StudioCut,
  type StudioCutState,
  type StudioJobState,
  type StudioSeatState,
  type StudioShotStatus,
} from "../../../shared/studio";

export const UNKNOWN = "–";

/** Colour meaning shared by chips, dots, bars and meters. `attention` waits for the person. */
export type StudioTone =
  | "neutral"
  | "working"
  | "success"
  | "attention"
  | "warning"
  | "error"
  | "accent";

const NUMBER = new Intl.NumberFormat("en-US");

export function formatNumber(value: number | null | undefined): string {
  return typeof value === "number" && Number.isFinite(value) ? NUMBER.format(value) : UNKNOWN;
}

/** `96 / 144` */
export function formatOf(done: number, total: number): string {
  return `${formatNumber(done)} / ${formatNumber(total)}`;
}

/** Whole percent. Never 100 before everything is done, nor 0 once something is. */
export function formatPercent(done: number, total: number): string {
  if (!(total > 0)) return UNKNOWN;
  if (done >= total) return "100%";
  if (done <= 0) return "0%";
  return `${Math.min(99, Math.max(1, Math.round((done / total) * 100)))}%`;
}

/** A card's load or memory as reported, from 0 to 100. */
export function formatLoad(percent: number | null | undefined): string {
  return typeof percent === "number" && Number.isFinite(percent)
    ? `${Math.round(percent)}%`
    : UNKNOWN;
}

/** `$4.36` */
export function formatUsd(value: number | null | undefined): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return UNKNOWN;
  return value.toLocaleString("en-US", { style: "currency", currency: "USD" });
}

/** `$4.36/h` */
export function formatHourly(value: number | null | undefined): string {
  const usd = formatUsd(value);
  return usd === UNKNOWN ? UNKNOWN : `${usd}/h`;
}

export function formatBytes(bytes: number | null | undefined): string {
  if (typeof bytes !== "number" || !Number.isFinite(bytes)) return UNKNOWN;
  if (bytes < 1_000) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1_000;
  let unit = 0;
  while (value >= 999.5 && unit < units.length - 1) {
    value /= 1_000;
    unit += 1;
  }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}

/** `45 s`, `20 min`, `1 h 20 min`, `2 d 3 h` */
export function formatDuration(seconds: number | null | undefined): string {
  if (typeof seconds !== "number" || !Number.isFinite(seconds)) return UNKNOWN;
  const whole = Math.max(0, Math.round(seconds));
  if (whole < 60) return `${whole} s`;
  const minutes = Math.round(whole / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const restMinutes = minutes % 60;
  if (hours < 24) return restMinutes ? `${hours} h ${restMinutes} min` : `${hours} h`;
  const restHours = hours % 24;
  return restHours ? `${Math.floor(hours / 24)} d ${restHours} h` : `${hours / 24} d`;
}

/** `now`, `4 min ago`, `3 h ago`, `yesterday`, `12 Dec` */
export function formatAgo(at: number | null | undefined, now: number): string {
  if (typeof at !== "number" || !Number.isFinite(at)) return UNKNOWN;
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  if (hours < 48) return "yesterday";
  return new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

/** `14:05` in the person's own clock. */
export function formatClock(at: number): string {
  return new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

/** `2.4/min`, or `18/h` for slow frames. Empty when nothing is being written. */
export function formatRate(perMinute: number | null | undefined): string {
  if (typeof perMinute !== "number" || !(perMinute > 0)) return "";
  if (perMinute >= 10) return `${Math.round(perMinute)}/min`;
  if (perMinute >= 1) return `${perMinute.toFixed(1)}/min`;
  const perHour = perMinute * 60;
  return `${perHour >= 10 ? Math.round(perHour) : perHour.toFixed(1)}/h`;
}

/** `20 min left` at the present speed; empty when it cannot be known. */
export function formatTimeLeft(
  done: number,
  total: number,
  perMinute: number | null | undefined,
): string {
  if (typeof perMinute !== "number" || !(perMinute > 0) || done >= total) return "";
  return `${formatDuration(Math.max(60, ((total - done) / perMinute) * 60))} left`;
}

export function formatRange([first, last]: readonly [number, number]): string {
  return first === last ? String(first) : `${first}–${last}`;
}

/** `12-14, 20`: plain hyphens, ready to paste into a command. */
export function formatRangesForCommand(ranges: ReadonlyArray<readonly [number, number]>): string {
  return ranges
    .map(([first, last]) => (first === last ? String(first) : `${first}-${last}`))
    .join(", ");
}

/** `24 fps · 1920 × 1080 · 0:30.00` without the parts that are not known. */
export function formatFilmFacts(
  film: { fps: number; width: number; height: number },
  frames: number,
): string {
  const parts = [`${film.fps} fps`, `${film.width} × ${film.height}`];
  if (frames > 0) parts.push(formatFrameTime(frames, film.fps));
  return parts.join(" · ");
}

export const SHOT_STATUS: Record<StudioShotStatus, { label: string; tone: StudioTone }> = {
  todo: { label: "To do", tone: "neutral" },
  working: { label: "Working", tone: "accent" },
  review: { label: "Review", tone: "attention" },
  approved: { label: "Approved", tone: "success" },
};

export const SEAT_STATE: Record<StudioSeatState, { label: string; tone: StudioTone }> = {
  new: { label: "Not started", tone: "neutral" },
  working: { label: "Working", tone: "working" },
  needs_you: { label: "Needs you", tone: "attention" },
  idle: { label: "Idle", tone: "neutral" },
  stopped: { label: "Stopped", tone: "neutral" },
  failed: { label: "Failed", tone: "error" },
  offline: { label: "Can't be reached", tone: "warning" },
};

export const JOB_STATE: Record<StudioJobState, { label: string; tone: StudioTone }> = {
  starting: { label: "Starting", tone: "accent" },
  running: { label: "Running", tone: "working" },
  finished: { label: "Finished", tone: "success" },
  failed: { label: "Failed", tone: "error" },
  timed_out: { label: "Time ran out", tone: "error" },
  stopped: { label: "Stopped", tone: "neutral" },
  lost: { label: "No result", tone: "error" },
  missing: { label: "Not on the machine", tone: "error" },
  unreachable: { label: "Can't be reached", tone: "warning" },
};

export const CUT_STATE: Record<StudioCutState, { label: string; tone: StudioTone }> = {
  new: { label: "New", tone: "attention" },
  changes: { label: "Needs changes", tone: "warning" },
  approved: { label: "Approved", tone: "success" },
};

/** What the person decided about the file that is there now. One about another file is over. */
export function decisionOn(
  cut: Pick<StudioCut, "state" | "changed" | "versionUnverified">,
): StudioCutState {
  return cut.changed || cut.versionUnverified ? "new" : cut.state;
}

/** An older entry without a valid decision, of a file handed in again since: the newer one asks. */
export function isReplaced(cut: StudioCut, cuts: readonly StudioCut[]): boolean {
  return (
    decisionOn(cut) === "new" &&
    cuts.some((other) => other.path === cut.path && other.createdAt > cut.createdAt)
  );
}

export const waitsForDecision = (cut: StudioCut, cuts: readonly StudioCut[]) =>
  decisionOn(cut) === "new" && !isReplaced(cut, cuts);

export function cutLabel(
  cut: Pick<StudioCut, "state" | "missing" | "changed" | "versionUnverified">,
): {
  label: string;
  tone: StudioTone;
} {
  if (cut.missing) return { label: "File is gone", tone: "error" };
  if (cut.versionUnverified) return { label: "Review again", tone: "attention" };
  return cut.changed ? { label: "File changed", tone: "attention" } : CUT_STATE[cut.state];
}
