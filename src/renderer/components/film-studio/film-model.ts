/**
 * What the pages read out of a film's snapshot: totals, finished and missing frames, who waits
 * for the person, what runs. Pure functions; nothing here is an estimate unless it says so.
 */
import {
  isShotCode,
  isShotCounted,
  shotFrameCount,
  STUDIO_LIMITS,
  type StudioCut,
  type StudioDetectedShot,
  type StudioFilmSnapshot,
  type StudioJob,
  type StudioJobState,
  type StudioMachine,
  type StudioMachinesSnapshot,
  type StudioSeat,
  type StudioShot,
  type StudioShotInput,
  type StudioShotProgress,
} from "../../../shared/studio";
import { openQuestions, type SettledMessages } from "./crew-model";

export type FrameRange = [number, number];

export function progressOf(
  snapshot: Pick<StudioFilmSnapshot, "progress">,
  shotId: string,
): StudioShotProgress | undefined {
  return snapshot.progress.find((entry) => entry.shotId === shotId);
}

/** What was counted for a shot, or undefined when nothing was (`isShotCounted`). */
export function countedProgress(
  shot: Pick<StudioShot, "framesDir">,
  progress: StudioShotProgress | undefined,
): StudioShotProgress | undefined {
  return isShotCounted(shot, progress) ? progress : undefined;
}

/**
 * Names the state of the files behind a picture. The newest frame changes with its own date. Any
 * other one can be drawn again without a word about it, so with `anyFrame` it goes by all the
 * frames of the shot.
 */
export function pictureVersion(
  shot: Pick<StudioShot, "framesDir">,
  progress: StudioShotProgress | undefined,
  anyFrame = false,
): string {
  const files = `${shot.framesDir}@${progress?.newest?.at ?? 0}`;
  return anyFrame ? `${files}/${progress?.done ?? 0}` : files;
}

export function seatOf(
  snapshot: Pick<StudioFilmSnapshot, "seats">,
  seatId: string | null | undefined,
): StudioSeat | undefined {
  return seatId ? snapshot.seats.find((seat) => seat.id === seatId) : undefined;
}

export function shotsInOrder(snapshot: Pick<StudioFilmSnapshot, "shots">): StudioShot[] {
  return [...snapshot.shots].sort((a, b) => a.position - b.position);
}

/**
 * The videos a shot without a frames folder was handed in as, newest first. Such a shot, the
 * soundtrack for example, has nothing to count. With a folder, its frames are what it shows.
 */
export function shotVersions(
  shot: Pick<StudioShot, "id" | "framesDir">,
  cuts: readonly StudioCut[],
): StudioCut[] {
  if (shot.framesDir) return [];
  return cuts.filter((cut) => cut.shotId === shot.id).sort((a, b) => b.createdAt - a.createdAt);
}

/**
 * How wide each shot is in the strip: as wide as it is long. One without a frames folder gets
 * the usual width of the others, or a soundtrack as long as the film would fill the strip.
 */
export function stripWidths(shots: readonly StudioShot[]): Map<string, number> {
  const drawn = shots.filter((shot) => shot.framesDir).map(shotFrameCount);
  const usual = drawn.length
    ? Math.round(drawn.reduce((sum, frames) => sum + frames, 0) / drawn.length)
    : null;
  return new Map(
    shots.map((shot) => [
      shot.id,
      Math.max(1, shot.framesDir ? shotFrameCount(shot) : (usual ?? shotFrameCount(shot))),
    ]),
  );
}

export interface FilmTotals {
  frames: number;
  /** Finished frames of the shots that were counted. */
  done: number;
  approved: number;
  /** Shots whose frames are not counted, so `done` may be too low. */
  uncounted: number;
}

export function filmTotals(snapshot: Pick<StudioFilmSnapshot, "shots" | "progress">): FilmTotals {
  const known = new Map(snapshot.progress.map((entry) => [entry.shotId, entry]));
  const totals: FilmTotals = { frames: 0, done: 0, approved: 0, uncounted: 0 };
  for (const shot of snapshot.shots) {
    const frames = shotFrameCount(shot);
    const progress = countedProgress(shot, known.get(shot.id));
    totals.frames += frames;
    totals.done += Math.min(frames, progress?.done ?? 0);
    if (shot.status === "approved") totals.approved += 1;
    if (!progress) totals.uncounted += 1;
  }
  return totals;
}

const OPEN_JOB_STATES: ReadonlySet<StudioJobState> = new Set(["starting", "running"]);

/** Starting or running as far as CoWork knows. One that cannot be reached may still run. */
export const isJobRunning = (job: Pick<StudioJob, "state">) => OPEN_JOB_STATES.has(job.state);
export const isJobOpen = (job: Pick<StudioJob, "state">) =>
  isJobRunning(job) || job.state === "unreachable";

/**
 * How many things in the film wait for the person: agents that need an approval or an answer,
 * and notes to the person that are neither answered nor marked as done (`openQuestions`).
 */
export function filmNeedsYou(
  snapshot: Pick<StudioFilmSnapshot, "seats" | "messages">,
  done?: SettledMessages,
): number {
  const waiting = snapshot.seats.filter((seat) => seat.state === "needs_you").length;
  return waiting + openQuestions(snapshot.messages, done).size;
}

/** Older snapshots use zero for an unpriced rental. An owned machine can still be free. */
export function unpricedRental(machine: StudioMachine): boolean {
  return Boolean(machine.rentalId) && !((machine.hourlyUsd ?? 0) > 0);
}

/**
 * Price per hour of the machines that work for a film right now. Null when none runs or when a
 * price is not known, because a sum without it would be too low.
 */
export function filmHourlyUsd(
  machines: StudioMachinesSnapshot | null,
  filmId: string,
): number | null {
  if (!machines) return null;
  const ids = new Set(
    machines.jobs.filter((job) => job.filmId === filmId && isJobOpen(job)).map((j) => j.machineId),
  );
  if (ids.size === 0) return null;
  let sum = 0;
  for (const id of ids) {
    const machine = machines.machines.find((item) => item.id === id);
    if (!machine || machine.hourlyUsd === undefined || unpricedRental(machine)) return null;
    sum += machine.hourlyUsd;
  }
  return sum;
}

/** Mean load of all cards that report one, from 0 to 100; null when none does. */
export function meanLoad(machines: StudioMachinesSnapshot): number | null {
  const loads = machines.machines
    .flatMap((machine) => (machine.reachable === "yes" ? machine.gpus : []))
    .map((gpu) => gpu.utilization)
    .filter((load): load is number => typeof load === "number");
  return loads.length ? loads.reduce((sum, load) => sum + load, 0) / loads.length : null;
}

// ---- Frames ----------------------------------------------------------------------------------

const rangeSize = ([first, last]: Readonly<FrameRange>) => last - first + 1;

/** With more gaps than are listed: how many are not, and the last frame before the first of them. */
function unlistedGaps({ gaps, gapCount }: StudioShotProgress) {
  const last = gaps.at(-1);
  return last && gapCount > gaps.length
    ? { gaps: gapCount - gaps.length, after: last[1] + 1 }
    : undefined;
}

/**
 * Finished frames in order, for stepping through them. Only those that are known to be there: of
 * the frames behind the last listed gap that are the newest and the last one.
 */
export function finishedFrames(progress: StudioShotProgress | undefined): number[] {
  if (progress?.first === undefined || progress.last === undefined) return [];
  const { first, last, gaps, newest } = progress;
  const end = unlistedGaps(progress)?.after ?? last;
  const frames: number[] = [];
  let gap = 0;
  for (let frame = first; frame <= end; frame += 1) {
    while (gap < gaps.length && gaps[gap][1] < frame) gap += 1;
    if (gap < gaps.length && frame >= gaps[gap][0]) continue;
    frames.push(frame);
  }
  if (newest && newest.frame > end && newest.frame < last) frames.push(newest.frame);
  if (last > end) frames.push(last);
  return frames;
}

export interface MissingFrameRanges {
  /** Before the first finished frame, the listed gaps and after the last one. */
  ranges: FrameRange[];
  /** Gaps that are not listed: how many, their frames, and that all of them lie behind `after`. */
  more?: { gaps: number; frames: number; after: number };
}

export function missingFrames(
  shot: Pick<StudioShot, "frameStart" | "frameEnd">,
  progress: StudioShotProgress | undefined,
): MissingFrameRanges {
  if (shotFrameCount(shot) === 0) return { ranges: [] };
  if (progress?.first === undefined || progress.last === undefined) {
    return { ranges: [[shot.frameStart, shot.frameEnd]] };
  }
  const { first, last, gaps, done } = progress;
  const ranges: FrameRange[] = [];
  if (first > shot.frameStart) ranges.push([shot.frameStart, first - 1]);
  ranges.push(...gaps);
  if (last < shot.frameEnd) ranges.push([last + 1, shot.frameEnd]);
  const unlisted = unlistedGaps(progress);
  if (!unlisted) return { ranges };
  const listed = gaps.reduce((sum, gap) => sum + rangeSize(gap), 0);
  return { ranges, more: { ...unlisted, frames: rangeSize([first, last]) - done - listed } };
}

// ---- Shots to save ---------------------------------------------------------------------------

/** Those of the values that are not what the shot has already. */
export function changedFields<T extends Partial<StudioShotInput>>(
  shot: StudioShot,
  values: T,
): Partial<T> {
  const known: Partial<StudioShotInput> = shot;
  const changed = Object.entries(values).filter(
    ([name, value]) => known[name as keyof StudioShotInput] !== value,
  );
  return Object.fromEntries(changed) as Partial<T>;
}

/** `s7` after `s6`, `sh040` after `sh030`: the last code with its number raised by one. */
export function nextShotCode(shots: ReadonlyArray<Pick<StudioShot, "code">>): string {
  const taken = new Set(shots.map((shot) => shot.code.toLowerCase()));
  const last = /^(.*?)(\d+)$/.exec(shots.at(-1)?.code ?? "s0");
  const prefix = last?.[1] ?? "s";
  const digits = last?.[2] ?? "0";
  for (let number = Number(digits) + 1; ; number += 1) {
    const code = `${prefix}${String(number).padStart(digits.length, "0")}`;
    if (!taken.has(code.toLowerCase())) return code;
  }
}

function freeCode(wanted: string, taken: ReadonlySet<string>): string {
  const base = isShotCode(wanted)
    ? wanted
    : wanted
        .replace(/[^A-Za-z0-9_-]+/g, "-")
        .replace(/^[^A-Za-z0-9]+/, "")
        .slice(0, 20) || "shot";
  if (!taken.has(base.toLowerCase())) return base;
  for (let copy = 2; ; copy += 1) {
    const code = `${base.slice(0, 20)}-${copy}`;
    if (!taken.has(code.toLowerCase())) return code;
  }
}

/** Folders that already belong to a shot of the film. */
export function knownFolders(shots: ReadonlyArray<Pick<StudioShot, "framesDir">>): Set<string> {
  return new Set(shots.map((shot) => shot.framesDir).filter(Boolean));
}

/**
 * Which found folders are checked at first: the newest one of each code that the film does not
 * have yet. Older renders of the same shot stay in the list, unchecked.
 */
export function suggestedFolders(
  found: readonly StudioDetectedShot[],
  shots: ReadonlyArray<Pick<StudioShot, "code" | "framesDir">>,
): Set<string> {
  const known = knownFolders(shots);
  const codes = new Set(shots.map((shot) => shot.code.toLowerCase()));
  const chosen = new Set<string>();
  for (const shot of [...found].sort((a, b) => b.modifiedAt - a.modifiedAt)) {
    const code = shot.code.toLowerCase();
    if (known.has(shot.framesDir) || codes.has(code)) continue;
    codes.add(code);
    chosen.add(shot.framesDir);
  }
  return chosen;
}

/** Found folders as new shots, in film order: by first frame, then by code. */
export function detectedInputs(
  filmId: string,
  found: readonly StudioDetectedShot[],
  shots: ReadonlyArray<Pick<StudioShot, "code">>,
): StudioShotInput[] {
  const taken = new Set(shots.map((shot) => shot.code.toLowerCase()));
  const byCode = (a: StudioDetectedShot, b: StudioDetectedShot) =>
    a.code.localeCompare(b.code, "en", { numeric: true });
  return [...found]
    .sort((a, b) => a.frameStart - b.frameStart || byCode(a, b))
    .slice(0, Math.max(0, STUDIO_LIMITS.shotsPerFilm - shots.length))
    .map((shot) => {
      const code = freeCode(shot.code, taken);
      taken.add(code.toLowerCase());
      return {
        filmId,
        code,
        title: "",
        notes: "",
        frameStart: shot.frameStart,
        frameEnd: shot.frameEnd,
        framesDir: shot.framesDir,
        status: "todo" as const,
        ownerSeatId: null,
      };
    });
}

/** Equal stretches of coverage next to one another as one, so a bar needs few elements. */
export function coverageRuns(
  coverage: readonly number[],
): Array<{ start: number; length: number; share: number }> {
  const runs: Array<{ start: number; length: number; share: number }> = [];
  coverage.forEach((value, index) => {
    // Quarters: a finer shade cannot be told apart. Anything started is visible, and only a
    // whole stretch is full.
    const share =
      value >= 1 ? 1 : value <= 0 ? 0 : Math.min(0.75, Math.max(0.25, Math.round(value * 4) / 4));
    const last = runs.at(-1);
    if (last && last.share === share) last.length += 1;
    else runs.push({ start: index, length: 1, share });
  });
  return runs.filter((run) => run.share > 0);
}

/**
 * Select the first shot when space allows two panes. When space shrinks, collapse only an
 * automatic selection. Return null to close the detail or undefined to keep the selection.
 */
export function shotWithoutClick(
  besideList: boolean,
  selectedId: string | undefined,
  firstId: string | undefined,
  openedByItself: string | null,
): string | null | undefined {
  if (besideList) return selectedId === undefined ? firstId : undefined;
  return selectedId !== undefined && selectedId === openedByItself ? null : undefined;
}
