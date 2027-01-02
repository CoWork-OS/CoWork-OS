/**
 * Follows render jobs on the machines: their state, the frames that really lie in the folder,
 * and the copies here. The records are kept in memory and written through to the store, so that
 * looks, copies and the person's clicks never overwrite one another's news.
 *
 * A machine that does not answer says nothing about its jobs: they become "unreachable" and stay
 * open until it answers again.
 */
import { createHash } from "crypto";
import * as path from "path";
import { gpuJobName, type GpuMachine } from "../../../shared/gpu-machines";
import {
  STUDIO_LIMITS,
  type StudioJob,
  type StudioProject,
  type StudioJobState,
} from "../../../shared/studio";
import { readJobStatus, workFolderFor, type GpuJobStatus } from "../../gpu-machines/remote";
import { type RemoteRunner } from "../../gpu-machines/ssh";
import { createLogger } from "../../utils/logger";
import type { FilmPort, StoredJob, StudioBase } from "../contracts";
import { stillTheSame, syncFrames, type SyncProgress } from "./frame-sync";
import { HashLedger } from "./hash-ledger";
import {
  listRemoteFrames,
  secondsPerFrame,
  areScattered,
  slowerThanBefore,
  spanOf,
  type RemoteFrame,
  type RemoteFrames,
} from "./remote-frames";

const log = createLogger("StudioJobs");

const DAY_MS = 24 * 60 * 60_000;
const LOOK_MS = 60_000;
const LOOK_WATCHED_MS = 15_000;
/** An ended job whose frames are not all here is looked at again, in case workers go on. */
const LOOK_ENDED_MS = 5 * 60_000;
const RETRY_MS = [15_000, 30_000, 60_000, 120_000, 300_000];
/** A machine may be out of reach this long before its jobs are shown so. */
const UNREACHABLE_AFTER_MS = 45_000;
/** Nothing is called complete while the job's own frames or passes still change. */
const QUIET_SECONDS = 60;
/** The two clocks and the last frame's writing leave a few seconds of doubt. */
const AFTER_END_MS = 15_000;
const STALL_SECONDS = 10 * 60;
/** Without three frames nobody knows how long one takes; the first also loads the scene. */
const STALL_UNKNOWN_SECONDS = 30 * 60;
const MAX_CONFLICTS = 500;
const UNANNOUNCED_KEY = "machines.unannounced-jobs";
// Already persisted on old jobs. A "lost" result from the command itself must stay terminal.
const MACHINE_ENDED = "The machine was ended.";
const endedWithMachine = (job: StoredJob) =>
  !job.frames && job.state === "lost" && job.error === MACHINE_ENDED;

export function isOver(state: StudioJobState): boolean {
  return state !== "starting" && state !== "running" && state !== "unreachable";
}

/** Failed or stopped before anything ran on the machine. */
export function neverRan(job: StoredJob): boolean {
  return (job.state === "failed" || job.state === "stopped") && job.exitCode === undefined;
}

export const frameTotal = (job: Pick<StoredJob, "frames">) =>
  job.frames ? Math.max(0, job.frames.end - job.frames.start + 1) : 0;

interface JobRecord {
  job: StoredJob;
  /** The start is under way in this process; the tracker leaves the job alone. */
  starting: boolean;
  nextLookAt: number;
  failures: number;
  failingSince?: number;
  /** What the last look saw, by name, to tell files that no longer change. */
  seen: Map<string, string>;
  frames?: RemoteFrames;
  /** The command is over, but workers it left behind still add frames. */
  goesOn: boolean;
  /** Most of its frames lie far apart. Worked out again after a restart, too. */
  scattered?: boolean;
  /** Much slower than it was. Worked out from the frames again after a restart. */
  slower?: StudioJob["slower"];
  /** All frames that count are older than the job. Absent until the first look. */
  drewNothing?: boolean;
  /** The frames the last complete copy was made from. */
  syncedFrom?: string;
  nextSyncAt: number;
  syncFailures: number;
  /** An interrupted copy gets a fresh retry window even if the app was closed for days. */
  resumeUntil?: number;
}

export interface JobTrackerDeps {
  base: StudioBase;
  films: FilmPort;
  run: RemoteRunner;
  getMachine: (id: string) => GpuMachine | undefined;
  listMachines: () => GpuMachine[];
  /** How many cards a job has that names none. */
  cardsOf: (machine: GpuMachine) => number;
  rentalReturned: (job: StoredJob) => boolean;
  /** Removes keys and tokens from what a program printed. */
  redact: (text: string) => string;
  onJobEnded: (job: StoredJob) => void | Promise<void>;
  onChange: (job: StoredJob, important: boolean) => void;
}

const identity = (frame: RemoteFrame) => `${frame.bytes}:${frame.stamp}`;

/** Whether a frame is written to the end, as far as names, sizes and times can tell. */
function isSettled(frame: RemoteFrame, atRest: boolean, seen: Map<string, string>): boolean {
  if (atRest || frame.age >= 30) return true;
  return frame.age >= 5 && seen.get(frame.name) === identity(frame);
}

export class JobTracker {
  private readonly records = new Map<string, JobRecord>();
  private readonly looking = new Map<string, Promise<void>>();
  private readonly syncing = new Map<string, Promise<void>>();
  private readonly syncQueue = new Map<string, Array<{ id: string; replace: boolean }>>();
  private readonly unannounced = new Set<string>();
  private readonly stop = new AbortController();
  private writes: Promise<void> = Promise.resolve();
  private watchedFilm: string | null = null;
  private watchAll = false;

  constructor(private readonly deps: JobTrackerDeps) {}

  private get ledgerDir(): string {
    return path.join(this.deps.base.dataDir, "sums");
  }

  async load(): Promise<void> {
    const { store, now } = this.deps.base;
    const since = now() - DAY_MS;
    const [unannounced, recent, ...jobs] = await Promise.all([
      store.getValue(UNANNOUNCED_KEY),
      // Settings may still lack the rental at startup. A command can outlive a day's absence.
      store.listJobs({ since: since - STUDIO_LIMITS.jobHours * 3_600_000 }),
      // Older ones too, while their machine exists: it may hold frames that are nowhere else.
      ...this.deps.listMachines().map(({ id }) => store.listJobs({ machineId: id })),
    ]);
    for (const job of recent) {
      if (job.endedAt === undefined || job.endedAt >= since || endedWithMachine(job)) {
        this.record(job);
      }
    }
    for (const job of jobs.flat()) this.record(job);
    for (const id of (unannounced ?? "").split(",").filter(Boolean)) {
      if ((await this.find(id)) !== null) this.unannounced.add(id);
    }
    await HashLedger.removeOld(this.ledgerDir, now());
    for (const record of this.records.values()) {
      const { job } = record;
      if (job.sync.state !== "copying") continue;
      // The old process no longer owns a transfer. The first tick retries it without permission
      // to replace conflicts, and the person can retry too if the machine no longer answers.
      record.resumeUntil = now() + DAY_MS;
      await this.patch(job.id, { sync: { ...job.sync, state: "partial", error: undefined } });
    }
  }

  setWatched(filmId: string | null, all: boolean): void {
    this.watchedFilm = filmId;
    this.watchAll = all;
    const soon = this.deps.base.now() + 2_000;
    for (const record of this.records.values()) {
      if (this.isWatched(record.job) && record.failures === 0 && !isOver(record.job.state)) {
        record.nextLookAt = Math.min(record.nextLookAt, soon);
      }
    }
  }

  // ---- Records -------------------------------------------------------------------------------

  /** While waiting for the first poll, neither a stale Run again click nor another run of the
   * same command may assume that the job on the restored machine has stopped. */
  private current(job: StoredJob): StoredJob {
    if (
      !endedWithMachine(job) ||
      !this.deps.getMachine(job.machineId) ||
      !this.deps.rentalReturned(job)
    ) {
      return job;
    }
    return { ...job, state: "unreachable", endedAt: undefined, error: undefined };
  }

  /** Open and recent jobs, possible returns, and all jobs of machines in Settings. */
  known(): StoredJob[] {
    return [...this.records.values()].map((record) => this.current(record.job));
  }

  /** This process still sends its files or waits for the machine to begin it. */
  isStarting(id: string): boolean {
    return this.records.get(id)?.starting === true;
  }

  /** It ended, and the crew was not told yet. */
  isUnannounced(id: string): boolean {
    return this.unannounced.has(id);
  }

  async find(id: string): Promise<StoredJob | null> {
    const known = this.records.get(id);
    if (known) return this.current(known.job);
    const stored = await this.deps.base.store.getJob(id);
    return stored ? this.current(this.record(stored).job) : null;
  }

  /** The stored jobs with this process's newer news over them. */
  merge(stored: readonly StoredJob[]): StoredJob[] {
    return stored.map((entry) => {
      const job = this.records.get(entry.id)?.job ?? entry;
      const current = this.current(job);
      // Older jobs requested explicitly may be outside the startup window. If shown as
      // open, they need a poll too.
      if (current !== job) this.record(job);
      return current;
    });
  }

  goesOn(id: string): boolean {
    return this.records.get(id)?.goesOn ?? false;
  }

  isScattered(id: string): boolean {
    return this.records.get(id)?.scattered === true;
  }

  slower(id: string): StudioJob["slower"] {
    const record = this.records.get(id);
    return record?.job.state === "running" && !record.job.stalled ? record.slower : undefined;
  }

  frames(id: string): RemoteFrames | undefined {
    return this.records.get(id)?.frames;
  }

  hasOpenJobs(machineId: string): boolean {
    for (const { job, goesOn } of this.records.values()) {
      if (job.machineId === machineId && (!isOver(this.current(job).state) || goesOn)) return true;
    }
    return false;
  }

  /** Adds a job that this process is about to start. */
  async add(job: StoredJob): Promise<void> {
    const record = this.record(job);
    record.starting = true;
    await this.write(job);
    this.deps.onChange(job, true);
  }

  /** The start is decided: from here on the machine is asked. */
  begun(id: string): void {
    const record = this.records.get(id);
    if (!record) return;
    record.starting = false;
    record.nextLookAt = this.deps.base.now() + 5_000;
  }

  /** Their jobs are gone from the store, so nothing may be written about them anymore. */
  forgetFilms(filmIds: ReadonlySet<string>): void {
    for (const [id, { job }] of this.records) {
      if (!filmIds.has(job.filmId)) continue;
      this.records.delete(id);
      this.unannounced.delete(id);
    }
  }

  /** Changes a job here at once and in the store in order. */
  async patch(id: string, change: Partial<StoredJob>, important = true): Promise<StoredJob | null> {
    const record = this.records.get(id);
    if (!record) return null;
    const before = record.job;
    record.job = { ...before, ...change };
    // While it is being started, whoever asked for the start hears how it went.
    const ended = isOver(record.job.state) && !isOver(before.state) && !record.starting;
    if (ended) {
      // Written first: if CoWork is closed now, the agent still hears of the end next time.
      this.unannounced.add(id);
      await this.writeUnannounced();
    }
    await this.write(record.job);
    this.deps.onChange(record.job, important || ended);
    return record.job;
  }

  private record(job: StoredJob): JobRecord {
    const existing = this.records.get(job.id);
    if (existing) return existing;
    const record: JobRecord = {
      job,
      starting: false,
      nextLookAt: 0,
      failures: 0,
      seen: new Map(),
      goesOn: false,
      nextSyncAt: 0,
      syncFailures: 0,
    };
    this.records.set(job.id, record);
    return record;
  }

  private write(job: StoredJob): Promise<void> {
    const done = this.writes.then(() => this.deps.base.store.putJob(job));
    this.writes = done.catch((error) => log.error(`Could not save job ${job.id}:`, error));
    return done;
  }

  private writeUnannounced(): Promise<void> {
    const value = [...this.unannounced].join(",") || null;
    const done = this.writes.then(() => this.deps.base.store.setValue(UNANNOUNCED_KEY, value));
    this.writes = done.catch((error) => log.error("Could not save the ended jobs:", error));
    return done;
  }

  // ---- Looking at the machines ---------------------------------------------------------------

  tick(): void {
    if (this.stop.signal.aborted) return;
    const now = this.deps.base.now();
    const due = new Map<string, JobRecord[]>();
    for (const record of this.records.values()) {
      if (record.starting || now < record.nextLookAt || !this.isFollowed(record)) continue;
      const list = due.get(record.job.machineId) ?? [];
      list.push(record);
      due.set(record.job.machineId, list);
    }
    for (const [machineId, records] of due) void this.lookAt(machineId, records);
  }

  /** Looks at one job now and waits for the answer. */
  async look(id: string): Promise<void> {
    const record = this.records.get(id);
    if (!record || record.starting) return;
    const { machineId } = record.job;
    for (let other = this.looking.get(machineId); other; other = this.looking.get(machineId)) {
      await other;
    }
    await this.lookAt(machineId, [record]);
  }

  private isWatched(job: StoredJob): boolean {
    return this.watchAll || job.filmId === this.watchedFilm;
  }

  private isFollowed(record: JobRecord): boolean {
    const { job, goesOn, drewNothing, syncFailures, syncedFrom, resumeUntil } = record;
    if (!isOver(this.current(job).state) || this.unannounced.has(job.id) || goesOn) return true;
    if (!job.frames || !job.bringBack || neverRan(job)) return false;
    // It found all frames there, or it left workers behind that still load the scene. Then the
    // frames of an older render, all of them saved here, are not the last word.
    const sinceEnd = this.deps.base.now() - (job.endedAt ?? job.startedAt);
    if (job.exitCode === 0 && drewNothing !== false && sinceEnd < STALL_UNKNOWN_SECONDS * 1000) {
      return true;
    }
    if (job.sync.state === "verified") return false;
    // The last copy may have read all frames before they came to rest. An announcement to
    // the crew must not stop that last comparison, even if another render uses the same folder.
    if (job.sync.state === "partial" && job.sync.same === frameTotal(job)) {
      return this.deps.getMachine(job.machineId) !== undefined;
    }
    const until = Math.max((job.endedAt ?? job.startedAt) + DAY_MS, resumeUntil ?? 0);
    if (this.deps.base.now() > until) return false;
    if (syncFailures > 0 || syncedFrom === undefined) return true;
    // A command that ended well without all its frames may have left workers behind.
    const { same, conflicts } = job.sync;
    return job.exitCode === 0 && same + conflicts.length < frameTotal(job);
  }

  /** One look per machine at a time, job after job: connections to a machine are few. */
  private lookAt(machineId: string, records: JobRecord[]): Promise<void> {
    const running = this.looking.get(machineId);
    if (running) return running;
    const work = (async () => {
      const machine = this.deps.getMachine(machineId);
      let lost: unknown = machine ? null : new Error("The machine is no longer in Settings.");
      for (const record of records) {
        if (this.stop.signal.aborted) return;
        const current = this.current(record.job);
        if (current !== record.job) {
          // Persist before asking. A restart or failed connection now follows the regular
          // unreachable-job backoff, even if a different job on this machine already failed.
          record.failures = 0;
          record.failingSince = undefined;
          await this.patch(current.id, current);
        }
        if (!lost && machine) {
          try {
            await this.lookAtJob(record, machine);
            record.failures = 0;
            record.failingSince = undefined;
            continue;
          } catch (error) {
            if (this.stop.signal.aborted) return;
            lost = error;
          }
        }
        // The others on this machine would only wait for the same silence.
        await this.noAnswer(record, lost);
      }
    })()
      .catch((error) => log.error("Looking at jobs failed:", error))
      .finally(() => this.looking.delete(machineId));
    this.looking.set(machineId, work);
    return work;
  }

  private async noAnswer(record: JobRecord, error: unknown): Promise<void> {
    const now = this.deps.base.now();
    record.failures += 1;
    record.failingSince ??= now;
    record.nextLookAt = now + RETRY_MS[Math.min(record.failures, RETRY_MS.length) - 1];
    const { job } = record;
    if (isOver(job.state)) return this.announce(record);
    const reason = error instanceof Error ? error.message : String(error);
    if (now > job.startedAt + job.limitSeconds * 1000 + DAY_MS) {
      // Past its time limit it cannot run any more, and nobody will ever say how it went.
      await this.patch(job.id, { state: "lost", endedAt: now, error: reason });
    } else if (now - record.failingSince >= UNREACHABLE_AFTER_MS || record.failures > 2) {
      // A start whose answer was lost stays "starting": whether it runs is not known yet.
      const state = job.state === "starting" ? "starting" : "unreachable";
      if (job.state !== state || job.error !== reason) {
        await this.patch(job.id, { state, error: reason });
      }
    }
  }

  private async lookAtJob(record: JobRecord, machine: GpuMachine): Promise<void> {
    const { base, run, redact } = this.deps;
    const signal = this.stop.signal;
    const wasOver = isOver(record.job.state);
    if (!wasOver) {
      const status = await readJobStatus(run, machine, record.job.remoteJobId, {
        logBytes: 2_000,
        signal,
      });
      // The rental can disappear while this request is in flight.
      if (isOver(record.job.state)) return;
      const change = describeStatus(record.job, status, machine, base.now(), redact);
      const important = change.state !== record.job.state;
      if (important || change.lastLine !== record.job.lastLine) {
        await this.patch(record.job.id, change, important);
      }
    }
    if (record.job.frames && !neverRan(record.job)) {
      try {
        await this.lookAtFrames(record, machine);
      } catch (error) {
        // The state is known all the same; only a later look can say more about the frames.
        if (wasOver) throw error;
        log.warn(`Could not count the frames of ${record.job.name}:`, error);
      }
    }
    await this.announce(record);
    record.nextLookAt = base.now() + this.pause(record);
  }

  private pause(record: JobRecord): number {
    const { job, frames, goesOn } = record;
    const usual = this.isWatched(job) ? LOOK_WATCHED_MS : LOOK_MS;
    if (!isOver(job.state) || goesOn || this.unannounced.has(job.id)) return usual;
    return frames && !isQuiet(frames, job) ? LOOK_WATCHED_MS : LOOK_ENDED_MS;
  }

  private async lookAtFrames(record: JobRecord, machine: GpuMachine): Promise<void> {
    const listing = await this.listFrames(record.job, machine);
    if (!listing) return;
    const { job } = record;
    const now = this.deps.base.now();
    const over = isOver(job.state);
    const total = frameTotal(job);
    const usual = secondsPerFrame(listing.frames);
    const newest = listing.frames.reduce<RemoteFrame | undefined>(
      (best, frame) => (!best || frame.age < best.age ? frame : best),
      undefined,
    );
    const missing = listing.frames.length < total;
    record.drewNothing = !newest || now - newest.age * 1000 < job.startedAt;
    record.goesOn =
      over &&
      missing &&
      newest !== undefined &&
      now - newest.age * 1000 > (job.endedAt ?? now) + AFTER_END_MS &&
      newest.age < Math.max(QUIET_SECONDS, 3 * (usual ?? 0));
    const waited = Math.min(newest?.age ?? Infinity, (now - job.startedAt) / 1000);
    const patience = usual === undefined ? STALL_UNKNOWN_SECONDS : 5 * usual;
    record.scattered = areScattered(listing.frames);
    const stalled =
      job.state === "running" && missing && waited > Math.max(STALL_SECONDS, patience);
    if (
      job.framesDone !== listing.frames.length ||
      job.newestFrame !== newest?.frame ||
      Boolean(job.stalled) !== stalled
    ) {
      await this.patch(
        job.id,
        { framesDone: listing.frames.length, newestFrame: newest?.frame, stalled },
        Boolean(job.stalled) !== stalled,
      );
    }
    const wasSlower = record.slower !== undefined;
    record.slower = slowerThanBefore(listing.frames, {
      startedAgo: (now - job.startedAt) / 1000,
      cards: job.gpus.length || this.deps.cardsOf(machine),
    });
    if (wasSlower !== (record.slower !== undefined) && !over) this.deps.onChange(record.job, true);
    // Looked at before `seen` moves on: a frame counts as written once two looks agree.
    const atRest = over && isQuiet(listing, job);
    const files = [...listing.frames, ...listing.beside];
    const ready = files.filter((frame) => isSettled(frame, atRest, record.seen));
    const signature = signatureOf(ready, atRest);
    record.seen = new Map(files.map((frame) => [frame.name, identity(frame)]));
    record.frames = listing;
    if (
      job.bringBack &&
      (ready.length > 0 || over) &&
      signature !== record.syncedFrom &&
      now >= record.nextSyncAt
    ) {
      this.requestSync(job.id, false);
    }
  }

  private async listFrames(job: StoredJob, machine: GpuMachine): Promise<RemoteFrames | null> {
    if (!job.frames) return null;
    const { remoteDir, start, end } = job.frames;
    return listRemoteFrames(this.deps.run, machine, {
      workFolder: workFolderFor(job.filmId),
      remoteDir,
      start,
      end,
      job: this.frameSpan(job),
      signal: this.stop.signal,
    });
  }

  /** Progress, previews and clearing empty claims must all choose the same sequence. */
  frameSpan(job: StoredJob) {
    return {
      ...spanOf({ ...job, nextAt: this.nextStartAfter(job) }, this.deps.base.now()),
      interrupted: isOver(job.state) && job.state !== "finished",
    };
  }

  /** Workers may outlive their command. Only a separate render of overlapping frames
   * ends the window in which those workers (or a continuation) can write here. */
  private nextStartAfter(job: StoredJob): number | undefined {
    if (!job.frames) return undefined;
    const folder = remoteFolderOf(job);
    let nextAt: number | undefined;
    for (const { job: other, starting } of this.records.values()) {
      if (
        starting ||
        neverRan(other) ||
        other.machineId !== job.machineId ||
        other.startedAt <= job.startedAt ||
        (nextAt !== undefined && other.startedAt >= nextAt) ||
        !other.frames ||
        other.frames.start > job.frames.end ||
        other.frames.end < job.frames.start ||
        remoteFolderOf(other) !== folder
      )
        continue;
      const seen = new Set<string>();
      let earlier = other.againOf;
      while (earlier && earlier !== job.id && !seen.has(earlier)) {
        seen.add(earlier);
        earlier = this.records.get(earlier)?.job.againOf;
      }
      if (earlier !== job.id) nextAt = other.startedAt;
    }
    return nextAt;
  }

  /** Tells the crew that a job ended, once its frames stopped coming too. */
  private async announce(record: JobRecord, now = false): Promise<void> {
    const { job, frames, goesOn } = record;
    if (!this.unannounced.has(job.id) || !isOver(job.state) || goesOn) return;
    const waited = this.deps.base.now() - (job.endedAt ?? 0) > 10 * 60_000;
    const settled = !job.frames || neverRan(job) || (frames !== undefined && isQuiet(frames, job));
    if (!settled && !waited && !now) return;
    this.unannounced.delete(job.id);
    try {
      await this.deps.onJobEnded(job);
      await this.writeUnannounced();
    } catch (error) {
      this.unannounced.add(job.id);
      log.warn(`Could not report the end of ${job.name}:`, error);
    }
  }

  // ---- Bringing frames back ------------------------------------------------------------------

  /** Copies the job's frames soon. Copies on one machine run one after another. */
  requestSync(id: string, replace: boolean): void {
    const record = this.records.get(id);
    if (!record || this.stop.signal.aborted) return;
    const { machineId } = record.job;
    const queue = this.syncQueue.get(machineId) ?? [];
    this.syncQueue.set(machineId, queue);
    const waiting = queue.find((entry) => entry.id === id);
    if (waiting) waiting.replace ||= replace;
    else queue.push({ id, replace });
    if (this.syncing.has(machineId)) return;
    const work = (async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        if (this.stop.signal.aborted) return;
        await this.sync(next.id, next.replace);
      }
    })()
      .catch((error) => log.error("Copying frames failed:", error))
      .finally(() => this.syncing.delete(machineId));
    this.syncing.set(machineId, work);
  }

  private async sync(id: string, replace: boolean): Promise<void> {
    const record = this.records.get(id);
    if (!record?.job.frames) return;
    const { base, films, run } = this.deps;
    const total = frameTotal(record.job);
    const show = (change: Partial<StoredJob["sync"]>, important = false) =>
      this.patch(id, { sync: { ...record.job.sync, total, ...change } }, important);
    try {
      const machine = this.deps.getMachine(record.job.machineId);
      if (!machine) throw new Error("The machine is no longer in Settings.");
      const film = await films.project(record.job.filmId);
      const place = await this.placeHere(film, record.job);
      const listing = await this.listFrames(record.job, machine);
      if (!listing) return;
      const over = isOver(record.job.state);
      const atRest = over && isQuiet(listing, record.job);
      const settled = (frames: RemoteFrame[]) =>
        frames.filter((frame) => isSettled(frame, atRest, record.seen));
      const frames = settled(listing.frames);
      const beside = settled(listing.beside);
      const ready = [...frames, ...beside];
      if (ready.length > 0 && signatureOf(ready, false).slice(1) !== record.syncedFrom?.slice(1)) {
        await show({ state: "copying", error: undefined });
      }
      let shownAt = base.now();
      const copy = {
        run,
        machine,
        remoteFolder: remoteFolderOf(record.job),
        targetRoot: place.target,
        oldFolder: place.old,
        replace,
        ledgerDir: this.ledgerDir,
        signal: this.stop.signal,
      };
      const copyBeside = (part: RemoteFrame[]) =>
        syncFrames({ ...copy, frames: part, onProgress: () => undefined });
      // An earlier render in another file type comes first, so that the newer one is newer here too.
      const [older, newer] = splitByAge(beside, frames);
      const before = await copyBeside(older);
      const result = await syncFrames({
        ...copy,
        frames,
        onProgress: (progress) => {
          if (base.now() - shownAt < 2_000) return;
          shownAt = base.now();
          films.refreshProgress(film.id);
          show(countsOf(progress)).catch(() => undefined); // logged where it is written
        },
      });
      const after = await copyBeside(newer);
      const besideSame = before.same + after.same;
      const conflicts = [...result.conflicts, ...before.conflicts, ...after.conflicts];
      let same = result.same;
      const candidate =
        !conflicts.length && same === total && besideSame === listing.beside.length && atRest;
      let verified = false;
      if (candidate) {
        // A mask or depth pass can take minutes to copy. Recheck both sides together
        // before reporting that this entire sequence is safe to leave behind.
        const latest = await this.listFrames(record.job, machine);
        if (!latest) return;
        const files = [...latest.frames, ...latest.beside];
        const matches = await stillTheSame({ ...copy, frames: files });
        same = latest.frames.filter((frame) => matches.has(frame.name)).length;
        verified =
          same === total &&
          matches.size === files.length &&
          isQuiet(latest, record.job) &&
          signatureOf(ready, true) === signatureOf(files, true);
      }
      const state =
        conflicts.length > 0
          ? "conflict"
          : verified
            ? "verified"
            : same === 0 && !over
              ? "none"
              : "partial";
      const counts = countsOf({ same, conflicts });
      await show({ ...counts, state, at: base.now(), error: undefined }, true);
      const complete = candidate ? verified : same + besideSame + conflicts.length >= ready.length;
      record.syncedFrom = complete ? signatureOf(ready, atRest) : undefined;
      // The job looked finished, but the copies diverged. Use the normal active
      // check interval for the next comparison, without another replacement.
      if (candidate && !verified)
        record.nextLookAt = Math.min(record.nextLookAt, base.now() + LOOK_MS);
      record.syncFailures = 0;
      record.nextSyncAt = 0;
      films.refreshProgress(film.id);
      base.publish({ scope: "progress", filmId: film.id });
    } catch (error) {
      // Closing is no failure; the next start goes on where this one stopped.
      if (this.stop.signal.aborted) return;
      record.syncFailures += 1;
      const wait = RETRY_MS[Math.min(record.syncFailures + 1, RETRY_MS.length - 1)];
      record.nextSyncAt = base.now() + wait;
      record.nextLookAt = Math.min(record.nextLookAt, record.nextSyncAt);
      record.syncedFrom = undefined;
      log.warn(`Could not bring back the frames of ${record.job.name}:`, error);
      await show(
        { state: "failed", error: error instanceof Error ? error.message : String(error) },
        true,
      );
    }
  }

  /**
   * Looks at both sides of every job on a machine that counts as saved. One whose frames are gone
   * here, or changed on either side, loses that state and is copied again. Answers with the files
   * the machine's jobs account for, by film and relative to the film's folder there. Throws when
   * the machine can't be read.
   */
  async recheck(machine: GpuMachine): Promise<{
    counted: Map<string, Set<string>>;
    frameVersion: string;
  }> {
    const counted = new Map<string, Set<string>>();
    const versions: string[] = [];
    for (const { id } of this.known().filter((job) => job.machineId === machine.id)) {
      const record = this.records.get(id);
      if (!record?.job.frames || neverRan(record.job)) continue;
      const { job } = record;
      const listing = await this.listFrames(job, machine);
      if (!listing) continue;
      const files = [...listing.frames, ...listing.beside];
      // The general file comparison skips these names. Bind the review to the actual
      // versions even when copying is off and the saved/expected counts never change.
      files.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
      versions.push(
        JSON.stringify([id, job.filmId, job.frames?.remoteDir, signatureOf(files, false)]),
      );
      if (job.sync.state === "verified" && files.length > 0) {
        const film = await this.deps.films.project(job.filmId);
        const same = await stillTheSame({
          machine,
          remoteFolder: remoteFolderOf(job),
          targetRoot: (await this.placeHere(film, job)).target,
          frames: files,
          ledgerDir: this.ledgerDir,
        });
        const lost = files.filter((frame) => !same.has(frame.name)).length;
        if (lost > 0 && record.job.sync.state === "verified") {
          log.warn(`${lost} frames of ${job.name} are no longer here as they were copied.`);
          record.syncedFrom = undefined;
          const { sync } = record.job;
          const left = Math.max(0, sync.same - lost);
          await this.patch(id, { sync: { ...sync, state: "partial", same: left } });
          this.requestSync(id, false);
        }
      }
      const folder = path.posix.normalize(`${job.frames?.remoteDir || "."}/`);
      const names = counted.get(job.filmId) ?? new Set<string>();
      for (const frame of files) names.add(path.posix.join(folder, frame.name));
      counted.set(job.filmId, names);
    }
    return {
      counted,
      frameVersion: createHash("sha256").update(JSON.stringify(versions.sort())).digest("hex"),
    };
  }

  /** The machine is gone: nothing there runs any more, and nobody will say how it went. */
  async machineEnded(machineId: string, at: number): Promise<void> {
    for (const record of this.records.values()) {
      const { job } = record;
      if (job.machineId !== machineId || record.starting) continue;
      if (isOver(job.state) && !record.goesOn && job.sync.state !== "copying") continue;
      record.goesOn = false;
      if (!job.frames) record.nextLookAt = 0;
      const copying = job.sync.state === "copying";
      await this.patch(job.id, {
        ...(isOver(job.state)
          ? {}
          : {
              state: "lost" as const,
              endedAt: Math.max(job.startedAt, Math.min(at, this.deps.base.now())),
              error: MACHINE_ENDED,
              stalled: false,
            }),
        ...(copying
          ? {
              sync: {
                ...job.sync,
                state: "failed" as const,
                error: "The machine was ended before all frames were here.",
              },
            }
          : {}),
      });
      await this.announce(record, true);
    }
  }

  /**
   * The same folder as on the machine, which is the shot's own for its final frames. Trial frames
   * in another folder stay out of the shot's.
   */
  async placeHere(film: StudioProject, job: StoredJob): Promise<{ target: string; old: string }> {
    const { base, films } = this.deps;
    const relative = path.posix.normalize(job.frames?.remoteDir || ".").replace(/\/+$/, "");
    const time = new Date(base.now()).toISOString().slice(0, 19).replace(/[-:]/g, "");
    const old = `${relative === "." ? "frames" : relative}_old-${time.replace("T", "-")}`;
    return {
      target: await films.pathInProject(film, relative),
      old: await films.pathInProject(film, old),
    };
  }

  /** Stops looking and copying here. The jobs go on where they are. */
  async close(): Promise<void> {
    this.stop.abort();
    await Promise.all([...this.looking.values(), ...this.syncing.values()]);
    await this.writes;
  }

  /** Waits for what is under way; used when the app closes and in tests. */
  async settled(): Promise<void> {
    while (this.looking.size > 0 || this.syncing.size > 0) {
      await Promise.all([...this.looking.values(), ...this.syncing.values()]);
    }
    await this.writes;
  }
}

export const remoteFolderOf = (job: StoredJob) =>
  path.posix.join(workFolderFor(job.filmId), job.frames?.remoteDir ?? ".");

function isQuiet(listing: RemoteFrames, job: StoredJob): boolean {
  if (listing.newestAge === undefined || listing.newestAge >= QUIET_SECONDS) return true;
  // Once a range is whole, a log or another card drawing a different range can't keep it open.
  return (
    listing.frames.length === frameTotal(job) &&
    listing.frames.every((frame) => frame.age >= QUIET_SECONDS) &&
    listing.beside.every((frame) => frame.age >= QUIET_SECONDS)
  );
}

const countsOf = ({ same, conflicts }: SyncProgress) => ({
  same,
  conflicts: conflicts.slice(0, MAX_CONFLICTS),
});

/** Changes when any frame does, and once more when the folder came to rest. */
function signatureOf(frames: readonly RemoteFrame[], final: boolean): string {
  const hash = createHash("sha256");
  for (const frame of frames) hash.update(`${frame.name}\0${identity(frame)}\0`);
  return `${final ? "f" : "-"}${hash.digest("hex")}`;
}

/** Which files were finished before most of the frames, and which after. */
function splitByAge(
  files: readonly RemoteFrame[],
  frames: readonly RemoteFrame[],
): [older: RemoteFrame[], newer: RemoteFrame[]] {
  const ages = frames.map(({ age }) => age).sort((a, b) => a - b);
  const middle = ages[Math.floor(ages.length / 2)] ?? Infinity;
  return [files.filter(({ age }) => age > middle), files.filter(({ age }) => age <= middle)];
}

/** What the machine says about a job, as a change of the stored one. */
export function describeStatus(
  job: StoredJob,
  status: GpuJobStatus,
  machine: GpuMachine,
  now: number,
  redact: (text: string) => string,
): Partial<StoredJob> {
  const lastLine =
    redact(status.log)
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
      .at(-1)
      ?.slice(0, 200) ?? job.lastLine;
  if (!isOver(status.state)) return { state: status.state, lastLine, error: undefined };
  const endedAt =
    status.elapsedSeconds === undefined
      ? now
      : Math.min(now, job.startedAt + status.elapsedSeconds * 1000);
  const nothingRan =
    job.state === "starting" &&
    (status.state === "missing" || (status.state === "lost" && status.logBytes === 0));
  if (nothingRan) {
    return { state: "failed", endedAt, error: `The job never began on ${machine.name}.` };
  }
  const errors: Partial<Record<StudioJobState, string>> = {
    missing: `${machine.name} no longer knows ${gpuJobName(job.remoteJobId)}.`,
    lost: "The machine restarted, or something else ended the job.",
    timed_out: "The job reached its time limit.",
  };
  return {
    state: status.state,
    endedAt,
    lastLine,
    exitCode: status.exitCode,
    error: errors[status.state],
    stalled: false,
  };
}
