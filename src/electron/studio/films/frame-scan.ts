/**
 * Counts the finished frames of a shot from what is on disk. Folders can hold a hundred thousand
 * files and a render writes into them all the time, so names are read in small batches, only
 * files that may have changed are looked at again, and a folder two shots share is read once.
 */
import { isMissing } from "../projects/project-paths";
import type { Dirent } from "node:fs";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import {
  STUDIO_LIMITS,
  shotFrameCount,
  type StudioShot,
  type StudioShotProgress,
} from "../../../shared/studio";
import { SequenceCollector, sequenceOfShot, type FrameSequence } from "./frame-names";

export const MAX_FOLDER_FILES = 300_000;
const COVERAGE_STEPS = 60;
const MAX_GAPS = 50;
const NAME_BATCH = 512;
const STAT_BATCH = 16;
/** A file this young may still be written, so its size is read again. */
const SETTLED_AFTER_MS = 30_000;
/** Every so often everything is read again: some network drives do not update folder dates. */
const FULL_READ_AFTER_MS = 60_000;
/** Dates of folders are exact to a second or two on some drives. */
const FOLDER_DATE_EXACT_MS = 2_000;
const MAX_CACHED_FOLDERS = STUDIO_LIMITS.shotsPerFilm * 2;

const RATE_WINDOW_MS = 10 * 60_000;
const RATE_MIN_FRAMES = 3;
/** Frames copied here all at once say nothing about the speed of a render. */
const RATE_MIN_SPAN_MS = 20_000;
const RATE_SILENCE_MS = 2 * 60_000;

// ---- Names -----------------------------------------------------------------------------------

export interface FolderNames {
  sequences: FrameSequence[];
  folders: string[];
  /** Files that `keep` asked for. */
  files: string[];
  /** The folder has more files than are read. */
  truncated: boolean;
}

/** Reads the names in one folder, a batch at a time. Symbolic links to folders are left out. */
export async function readFolderNames(
  folder: string,
  options: { signal?: AbortSignal; keep?: (name: string) => boolean; maxFiles?: number } = {},
): Promise<FolderNames> {
  options.signal?.throwIfAborted();
  const collector = new SequenceCollector();
  const folders: string[] = [];
  const files: string[] = [];
  const maxFiles = options.maxFiles ?? MAX_FOLDER_FILES;
  let read = 0;
  let truncated = false;
  // Leaving the loop, also by an error, closes the folder.
  for await (const entry of await fs.opendir(folder, { bufferSize: NAME_BATCH })) {
    if (read % NAME_BATCH === 0) options.signal?.throwIfAborted();
    if (++read > maxFiles) {
      truncated = true;
      break;
    }
    if (entry.isDirectory()) folders.push(entry.name);
    else if (mayBeFile(entry)) {
      const isFrame = collector.add(entry.name);
      if (!isFrame && options.keep?.(entry.name)) files.push(entry.name);
    }
  }
  return { sequences: collector.all(), folders, files, truncated };
}

/** Some network drives do not say what an entry is; reading its size will. */
function mayBeFile(entry: Dirent): boolean {
  return (
    !entry.isFIFO() && !entry.isSocket() && !entry.isBlockDevice() && !entry.isCharacterDevice()
  );
}

// ---- Sizes and dates -------------------------------------------------------------------------

export interface MeasuredFrame {
  number: number;
  name: string;
  size: number;
  mtimeMs: number;
}

export type MeasuredSequence = FrameSequence<MeasuredFrame>;

export interface FolderReading {
  /** False when there is no such folder. */
  exists: boolean;
  sequences: MeasuredSequence[];
  truncated: boolean;
  /** When the reading was made, in the clock of this computer. */
  at: number;
}

interface CachedFolder {
  reading: FolderReading;
  folderMtimeMs: number;
  fullReadAt: number;
  sizes: Map<string, { size: number; mtimeMs: number; checkedAt: number }>;
}

export interface FrameFoldersDeps {
  now: () => number;
  signal?: AbortSignal;
  /** Folders read at the same time. */
  concurrency?: number;
}

export class FrameFolders {
  private readonly cached = new Map<string, CachedFolder>();
  private readonly running = new Map<string, Promise<FolderReading>>();
  /**
   * Per drive, as far as the caller can tell them apart: folders of one that does not answer
   * keep their places, and must not take those of the others.
   */
  private readonly slots = new Map<string, Slots>();

  constructor(private readonly deps: FrameFoldersDeps) {}

  /** The frames in an absolute folder, at most `maxAgeMs` old. */
  async read(folder: string, maxAgeMs: number, drive = ""): Promise<FolderReading> {
    const known = this.cached.get(folder);
    if (known && this.deps.now() - known.reading.at < maxAgeMs) return known.reading;
    const running = this.running.get(folder);
    if (running) return running;
    const slots = this.slots.get(drive) ?? new Slots(this.deps.concurrency ?? 3);
    this.slots.set(drive, slots);
    const reading = slots
      .run(() => this.update(folder, known))
      .then((next) => {
        // `forget` was called meanwhile: this reading may be older than what it was called for.
        if (this.running.get(folder) === reading) this.keep(folder, next);
        return next.reading;
      })
      .finally(() => {
        if (this.running.get(folder) === reading) this.running.delete(folder);
      });
    this.running.set(folder, reading);
    return reading;
  }

  forget(folder: string): void {
    this.cached.delete(folder);
    this.running.delete(folder);
  }

  private keep(folder: string, next: CachedFolder): void {
    this.cached.delete(folder);
    this.cached.set(folder, next);
    for (const oldest of this.cached.keys()) {
      if (this.cached.size <= MAX_CACHED_FOLDERS) break;
      this.cached.delete(oldest);
    }
  }

  private async update(folder: string, known: CachedFolder | undefined): Promise<CachedFolder> {
    const { signal } = this.deps;
    signal?.throwIfAborted();
    const startedAt = this.deps.now();
    let folderMtimeMs: number;
    try {
      const stats = await fs.stat(folder);
      if (!stats.isDirectory()) throw new Error("This is a file, not a folder.");
      folderMtimeMs = stats.mtimeMs;
    } catch (error) {
      if (!isMissing(error)) throw error;
      return emptyFolder(startedAt);
    }

    const full = !known?.reading.exists || startedAt - known.fullReadAt >= FULL_READ_AFTER_MS;
    const sameNames =
      !full &&
      known.folderMtimeMs === folderMtimeMs &&
      known.reading.at - folderMtimeMs > FOLDER_DATE_EXACT_MS;
    let sequences: FrameSequence[];
    let truncated: boolean;
    if (sameNames) {
      ({ sequences, truncated } = known.reading);
    } else {
      try {
        ({ sequences, truncated } = await readFolderNames(folder, { signal }));
      } catch (error) {
        if (!isMissing(error)) throw error;
        return emptyFolder(startedAt);
      }
    }

    const sizes: CachedFolder["sizes"] = new Map();
    const unknown: string[] = [];
    for (const sequence of sequences) {
      for (const { name } of sequence.frames.values()) {
        const before = full ? undefined : known.sizes.get(name);
        // An empty file is a claim that gets filled without a change of the folder's date.
        if (before && before.size > 0 && before.checkedAt - before.mtimeMs > SETTLED_AFTER_MS) {
          sizes.set(name, before);
        } else {
          unknown.push(name);
        }
      }
    }
    await inBatches(unknown, STAT_BATCH, signal, async (name) => {
      try {
        const stats = await fs.stat(path.join(folder, name));
        if (!stats.isFile()) return;
        sizes.set(name, { size: stats.size, mtimeMs: stats.mtimeMs, checkedAt: startedAt });
      } catch (error) {
        // Renamed or removed since the names were read, or a link that leads nowhere.
        if (!isMissing(error)) throw error;
      }
    });

    const measured = sequences.map((sequence): MeasuredSequence => {
      const frames = new Map<number, MeasuredFrame>();
      for (const { number, name } of sequence.frames.values()) {
        const size = sizes.get(name);
        if (size) frames.set(number, { number, name, size: size.size, mtimeMs: size.mtimeMs });
      }
      return { ...sequence, frames };
    });
    return {
      reading: { exists: true, sequences: measured, truncated, at: startedAt },
      folderMtimeMs,
      fullReadAt: full ? startedAt : known.fullReadAt,
      sizes,
    };
  }
}

function emptyFolder(at: number): CachedFolder {
  return {
    reading: { exists: false, sequences: [], truncated: false, at },
    folderMtimeMs: 0,
    fullReadAt: at,
    sizes: new Map(),
  };
}

export async function inBatches<T>(
  items: readonly T[],
  size: number,
  signal: AbortSignal | undefined,
  work: (item: T) => Promise<void>,
): Promise<void> {
  for (let start = 0; start < items.length; start += size) {
    signal?.throwIfAborted();
    await Promise.all(items.slice(start, start + size).map(work));
  }
}

/** Lets a few jobs run at a time, in the order they came. */
export class Slots {
  private free: number;
  private readonly waiting: Array<() => void> = [];

  constructor(count: number) {
    this.free = count;
  }

  async run<T>(work: () => Promise<T>): Promise<T> {
    if (this.free > 0) this.free -= 1;
    else await new Promise<void>((resolve) => this.waiting.push(resolve));
    try {
      return await work();
    } finally {
      const next = this.waiting.shift();
      // The slot goes straight to the next job, so nobody can take it in between.
      if (next) next();
      else this.free += 1;
    }
  }
}

// ---- What it means for a shot ----------------------------------------------------------------

type ShotRange = Pick<StudioShot, "id" | "frameStart" | "frameEnd">;

/** The frames of the shot in a folder, by number; the folder may hold other shots as well. */
export function framesOfShot(reading: FolderReading, shot: ShotRange): MeasuredFrame[] {
  return framesInRange(countedFrames(reading, shot).sequence, shot);
}

const countedFrames = (reading: FolderReading, shot: ShotRange) =>
  sequenceOfShot(
    reading.sequences,
    { start: shot.frameStart, end: shot.frameEnd },
    ({ size, mtimeMs }) => (size > 0 ? mtimeMs : undefined),
  );

const framesInRange = (sequence: MeasuredSequence | null, shot: ShotRange) =>
  [...(sequence?.frames.values() ?? [])]
    .filter(({ number }) => number >= shot.frameStart && number <= shot.frameEnd)
    .sort((a, b) => a.number - b.number);

/** Says which frames the count leaves out although they may be the ones that matter. */
function describeUncounted({ extension, frames }: { extension: string; frames: number }): string {
  const type = extension.toUpperCase();
  return frames === 1
    ? `1 newer ${type} frame in this folder is not counted.`
    : `${frames} newer ${type} frames in this folder are not counted.`;
}

export function measureShot(
  shot: ShotRange,
  reading: FolderReading,
  /** Turns the name of a frame into the path that is shown. */
  pathOf: (name: string) => string,
  now: number,
): StudioShotProgress {
  const { sequence, uncounted } = countedFrames(reading, shot);
  const frames = framesInRange(sequence, shot);
  const finished = frames.filter((frame) => frame.size > 0);
  const total = shotFrameCount(shot);

  const gaps: Array<[number, number]> = [];
  let gapCount = 0;
  const filled = Array.from({ length: COVERAGE_STEPS }, () => 0);
  let newest: MeasuredFrame | undefined;
  let previous: MeasuredFrame | undefined;
  for (const frame of finished) {
    if (previous && frame.number > previous.number + 1) {
      gapCount += 1;
      if (gaps.length < MAX_GAPS) gaps.push([previous.number + 1, frame.number - 1]);
    }
    previous = frame;
    // Of two frames finished in the same moment the later one of the film is the newer one.
    if (!newest || frame.mtimeMs >= newest.mtimeMs) newest = frame;
    addToSteps(filled, frame.number - shot.frameStart, total);
  }
  const perMinute = framesPerMinute(finished, now);
  return {
    shotId: shot.id,
    done: finished.length,
    total,
    ...(previous ? { first: finished[0].number, last: previous.number } : {}),
    gaps,
    gapCount,
    empty: frames.length - finished.length,
    ...(newest
      ? {
          newest: {
            frame: newest.number,
            path: pathOf(newest.name),
            at: Math.round(newest.mtimeMs),
          },
        }
      : {}),
    ...(perMinute === undefined ? {} : { perMinute }),
    coverage: filled.map((count, step) => {
      const [from, to] = stepRange(step, total);
      return to > from ? Math.min(1, count / (to - from)) : 0;
    }),
    ...(uncounted ? { uncounted: describeUncounted(uncounted) } : {}),
    ...(reading.truncated
      ? { error: "This folder holds too many files; only a part of them was counted." }
      : {}),
  };
}

export function unmeasuredShot(shot: ShotRange, error?: string): StudioShotProgress {
  return {
    shotId: shot.id,
    done: 0,
    total: shotFrameCount(shot),
    gaps: [],
    gapCount: 0,
    empty: 0,
    coverage: Array.from({ length: COVERAGE_STEPS }, () => 0),
    ...(error ? { error } : {}),
  };
}

/** The frames a step stands for. In a shot of fewer than 60 frames several steps share one. */
function stepRange(step: number, total: number): [number, number] {
  if (total <= 0) return [0, 0];
  const from = Math.floor((step * total) / COVERAGE_STEPS);
  return [from, Math.max(from + 1, Math.floor(((step + 1) * total) / COVERAGE_STEPS))];
}

function addToSteps(filled: number[], index: number, total: number): void {
  const first = Math.max(0, Math.floor((index * COVERAGE_STEPS) / total) - 1);
  for (let step = first; step < COVERAGE_STEPS; step += 1) {
    const [from, to] = stepRange(step, total);
    if (from > index) break;
    if (index < to) filled[step] += 1;
  }
}

function framesPerMinute(finished: MeasuredFrame[], now: number): number | undefined {
  // A clock that runs ahead on a network drive must not hide the frames.
  const recent = finished.map((frame) => frame.mtimeMs).filter((at) => now - at < RATE_WINDOW_MS);
  if (recent.length < RATE_MIN_FRAMES) return undefined;
  let first = Number.POSITIVE_INFINITY;
  let last = 0;
  for (const at of recent) {
    first = Math.min(first, at);
    last = Math.max(last, at);
  }
  const span = last - first;
  if (span < RATE_MIN_SPAN_MS) return undefined;
  const perFrame = span / (recent.length - 1);
  if (now - last > Math.max(RATE_SILENCE_MS, perFrame * 3)) return undefined;
  return Math.round((60_000 / perFrame) * 100) / 100;
}
