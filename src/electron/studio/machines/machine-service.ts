/**
 * Machines and render jobs of the Studio: what the person's machines do now, starting and
 * stopping jobs on them, and bringing the frames home. Everything shown comes from the machines
 * and from files. Closing the Studio ends nothing on a machine.
 */
import { randomUUID } from "crypto";
import * as fs from "fs";
import * as path from "path";
import {
  estimateGpuCostUsd,
  gpuMachineAddress,
  type GpuMachine,
} from "../../../shared/gpu-machines";
import { isFilmProject, rentalPriceUnknown } from "../../../shared/studio";
import type {
  StudioAlert,
  StudioCodePreview,
  StudioProject,
  StudioJob,
  StudioJobInput,
  StudioMachine,
} from "../../../shared/studio";
import type { SSHHostKeyScanResult } from "../../../shared/types";
import {
  createJobId,
  MAX_LOG_BYTES,
  readJobStatus,
  startJob as startRemoteJob,
  stopJob as stopRemoteJob,
  workFolderFor,
} from "../../gpu-machines/remote";
import type { GpuMachineSettingsManager } from "../../gpu-machines/settings";
import { remoteScript, type RemoteRunner } from "../../gpu-machines/ssh";
import { redactShellOutput } from "../../agent/tools/shell-tools";
import { createLogger } from "../../utils/logger";
import type {
  FilmPort,
  MachinePort,
  StoredJob,
  StoredRental,
  StudioBase,
  StudioPart,
} from "../contracts";
import { filmPlace, type FilmPlace } from "../servers/film-files";
import { buildAlerts, type AlertMachine } from "./alerts";
import { collectFilmCode, type FilmCode } from "./film-code";
import { commandFor, parseJobInput, sendJobFiles } from "./job-start";
import { frameTotal, isOver, JobTracker, neverRan, remoteFolderOf } from "./job-tracker";
import { withSentRecord } from "./sent-record";
import { filesOnlyThere, type FilesLeft } from "./left-behind";
import { fetchFiles, mayHoldKeys, remoteManifest } from "./remote-files";
import { resultsOnlyThere, type JobResults } from "./job-results";
import { clearEmptyFrames, listRemoteFrames } from "./remote-frames";
import { BUSY_PERCENT, MachineTelemetry } from "./telemetry";
import type { MachineActivity } from "./machine-activity";

const log = createLogger("StudioMachines");

const TICK_MS = 5_000;
/** Several changes at once reach the window as one. */
const PUBLISH_MS = 300;
const BOOT_QUESTION_MS = 30_000;
const DISMISSED_KEY = "machines.dismissed-alerts";
const MAX_DISMISSED = 300;
const MAX_PREVIEW_BYTES = 1024 ** 3;
const CLOSED = "The Studio was closed.";
const FRESH_READING_MS = 20_000;
/** Readings come once a minute; an older one says nothing about now. */
const AT_REST_MS = 3 * 60_000;
const TURNS_SEARCHED = 50;
/** The end of a job is told even when its other files can't be listed by then. */
const RESULTS_MS = 30_000;

/** Jobs of these states can have left files. */
const WROTE = new Set<StoredJob["state"]>(["finished", "stopped", "failed", "timed_out"]);
/** Of a card-less machine, or one not read yet. Too many only makes a warning later. */
const UNKNOWN_CARDS = 8;

/** What the crew heard of the files that jobs of one project left on one machine. */
interface JobReports {
  /** Files that a notice named. */
  told: Set<string>;
  /** Jobs that ended and whose notice is not out yet. */
  telling: Set<string>;
  /** Jobs whose files no notice named yet, and when they were written. */
  heldBack: Array<{ name: string; seatId: string | null; from: number; to: number }>;
  /** The notice being written. */
  last: Promise<void>;
}

const machineRate = (machine: GpuMachine, rental?: StoredRental) =>
  rental && rentalPriceUnknown(rental) ? undefined : (rental?.hourlyUsd ?? machine.hourlyUsd);

export interface MachineServiceDeps {
  activity: MachineActivity;
  base: StudioBase;
  films: FilmPort;
  run: RemoteRunner;
  scanHostKey: (machine: GpuMachine) => Promise<SSHHostKeyScanResult>;
  settings: Pick<typeof GpuMachineSettingsManager, "list" | "get" | "trustHostKey">;
  rentalOfMachine?: (machineId: string) => StoredRental | undefined;
  /** It only waits for its last work, and is then ended as the person agreed. */
  isPastAgreedEnd?: (machineId: string) => boolean;
  /** Once per job, when its command ended and no new frames come. The crew tells the agent. */
  onJobEnded: (job: StudioJob, left?: JobResults) => void | Promise<void>;
  /** A machine or job changed state, was found idle, or frames were brought back. */
  onMachinesChanged: () => void;
}

type JobPicture = { dataUrl: string; frame: number } | { problem: string };
/** The last frame of a job that came here only to be looked at. */
interface Preview {
  file: string;
  frame: number;
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

export class MachineService implements MachinePort, StudioPart {
  private readonly telemetry: MachineTelemetry;
  private readonly tracker: JobTracker;
  /** By machine and project. */
  private readonly reports = new Map<string, JobReports>();
  private readonly closing = new AbortController();
  /** Starts under way, so that Stop can end one that still sends files. */
  private readonly starts = new Map<string, AbortController>();
  /** Renders of which another run is being started, by the id of their first run. */
  private readonly repeating = new Set<string>();
  private readonly work = new Set<Promise<unknown>>();
  /** Answers under way, so that a row asking every few seconds never opens a second connection. */
  private readonly logs = new Map<string, Promise<{ log: string; bytes: number }>>();
  private readonly pictures = new Map<string, Promise<JobPicture>>();
  /** One frame per machine comes here for a look; the other connections are for the work. */
  private readonly previewing = new Map<string, string>();
  private readonly previews = new Map<string, Preview>();
  private readonly dismissed = new Set<string>();
  private readonly changedFilms = new Set<string>();
  private changedImportantly = false;
  private publishTimer?: NodeJS.Timeout;
  private timer?: NodeJS.Timeout;

  constructor(private readonly deps: MachineServiceDeps) {
    const { base, films, run, settings } = deps;
    this.tracker = new JobTracker({
      base,
      films,
      run,
      getMachine: (id) => settings.get(id),
      listMachines: () => settings.list(),
      cardsOf: (machine) => this.telemetry.view(machine).gpus.length || UNKNOWN_CARDS,
      rentalReturned: (job) => {
        // Settings restores an old id only for the same provider instance. A new rental may
        // instead inherit its address, in which case it did not exist when the job started.
        const rental = deps.rentalOfMachine?.(job.machineId);
        return (
          rental?.machineId === job.machineId &&
          rental.instanceId !== undefined &&
          rental.requestedAt <= job.startedAt &&
          (rental.state === "starting" || rental.state === "ready")
        );
      },
      redact: redactShellOutput,
      onJobEnded: async (job) => {
        const machine = settings.get(job.machineId);
        if (machine) this.telemetry.noteBusy(machine, job.endedAt ?? base.now());
        const report = this.reportsOf(job);
        report.telling.add(job.id);
        const told = report.last
          .then(async () => {
            const others = this.jobsBeside(job, report);
            const results = await this.resultsOf(job, report, others);
            const to = base.now();
            await deps.onJobEnded(this.jobView(job), ...(results?.left ? [results.left] : []));
            if (!results) return;
            for (const key of results.keys) report.told.add(key);
            // Kept when the files could not be listed: the next notice names them then.
            if (results.listed && others.length === 0) report.heldBack = [];
            if (results.held && !neverRan(job)) {
              const { name, seatId, startedAt: from } = job;
              report.heldBack.push({ name, seatId, from, to });
            }
          })
          .finally(() => report.telling.delete(job.id));
        report.last = told.catch(() => undefined);
        await told;
      },
      onChange: (job, important) => this.changed(important, job.filmId),
    });
    this.telemetry = new MachineTelemetry({
      run,
      scanHostKey: deps.scanHostKey,
      listMachines: () => settings.list(),
      trustHostKey: (id, key) => settings.trustHostKey(id, key),
      now: base.now,
      mattersNow: (machine) =>
        Boolean(machine.hourlyUsd) ||
        deps.rentalOfMachine?.(machine.id) !== undefined ||
        this.tracker.hasOpenJobs(machine.id),
      hasOpenJobs: (id) => this.tracker.hasOpenJobs(id),
      onChange: (important) => this.changed(important),
    });
  }

  async start(): Promise<void> {
    const stored = await this.deps.base.store.getValue(DISMISSED_KEY);
    for (const id of (stored ?? "").split("\n").filter(Boolean)) this.dismissed.add(id);
    await this.tracker.load();
    for (const job of this.tracker.known()) {
      const machine = this.machine(job.machineId);
      if (machine && job.endedAt !== undefined && !neverRan(job)) {
        this.telemetry.noteBusy(machine, job.endedAt);
      }
    }
    this.timer = setInterval(() => this.tick(), TICK_MS);
    this.timer.unref?.();
    this.tick();
  }

  async close(): Promise<void> {
    clearInterval(this.timer);
    clearTimeout(this.publishTimer);
    this.closing.abort();
    for (const start of this.starts.values()) start.abort();
    await Promise.all([
      Promise.allSettled(this.work),
      this.telemetry.close(),
      this.tracker.close(),
    ]);
    await this.tracker.settled();
  }

  /** The films were deleted with their workspace, and their jobs with them. */
  forgetFilms(filmIds: ReadonlySet<string>): void {
    this.tracker.forgetFilms(filmIds);
    this.changed(true);
  }

  private tick(): void {
    this.telemetry.tick();
    this.tracker.tick();
  }

  /** The window shows a film or the machines: both are read more often while it does. */
  setWatched(input: { filmId: string | null; machines: boolean }): void {
    this.telemetry.setWatched(input.machines);
    this.tracker.setWatched(input.filmId, input.machines);
  }

  // ---- Machines ------------------------------------------------------------------------------

  machine(id: string): GpuMachine | undefined {
    return this.deps.settings.get(id);
  }

  list(): GpuMachine[] {
    return this.deps.settings.list();
  }

  /** A provider can spend several minutes closing a rental while its SSH entry still exists.
   * Keep the entry for reads and stops. Check new work again after each preparation step. */
  private startProblem(rental: StoredRental | undefined): string | undefined {
    switch (rental?.state) {
      case "ending":
        return "This machine is shutting down. Choose another machine.";
      case "stopped":
        return "This machine is switched off. Choose another machine.";
      case "ended":
      case "failed":
        return "This rental is no longer available. Choose another machine.";
      default:
        return undefined;
    }
  }

  /** New work would keep a paid machine past the end that was agreed for it. */
  private startBlocked(machineId: string, rental: StoredRental | undefined): string | undefined {
    const problem = this.startProblem(rental);
    if (problem || !this.deps.isPastAgreedEnd?.(machineId)) return problem;
    return "This machine is past its planned end and ends when its last work is over. To go on with it, the person has to move that end.";
  }

  assertCanStart(machineId: string): void {
    this.requireMachine(machineId);
    const problem = this.startBlocked(machineId, this.deps.rentalOfMachine?.(machineId));
    if (problem) throw new Error(problem);
  }

  machines(): StudioMachine[] {
    return this.list().map((machine) => this.machineView(machine));
  }

  private machineView(machine: GpuMachine): StudioMachine {
    const { jobs, failingSince: _, ...view } = this.telemetry.view(machine);
    const rental = this.deps.rentalOfMachine?.(machine.id);
    const hourlyUsd = machineRate(machine, rental);
    const startBlocked = this.startBlocked(machine.id, rental);
    return {
      id: machine.id,
      name: machine.name,
      address: gpuMachineAddress(machine),
      ...(hourlyUsd === undefined ? {} : { hourlyUsd }),
      ...(rental ? { rentalId: rental.id } : {}),
      ...(startBlocked ? { startBlocked } : {}),
      ...view,
      runningJobs: Math.max(jobs, this.openJobsOn(machine.id).length),
    };
  }

  async check(machineId: string): Promise<void> {
    await this.during(this.telemetry.check(this.requireMachine(machineId)));
  }

  /** Asks over a connection of its own. Rented machines set themselves up with cloud-init. */
  async hasBooted(machineId: string): Promise<boolean> {
    const { stdout } = await this.deps.run(
      this.requireMachine(machineId),
      remoteScript(
        "command -v cloud-init >/dev/null 2>&1 || exit 0; cloud-init status 2>/dev/null | head -n 1",
      ),
      { timeoutMs: BOOT_QUESTION_MS, signal: this.closing.signal },
    );
    return !/^status: *(running|not started|not run)\b/im.test(stdout);
  }

  async trust(machineId: string, fingerprint: string): Promise<void> {
    await this.during(this.telemetry.trust(this.requireMachine(machineId), fingerprint));
  }

  lastBusyAt(machineId: string): number | undefined {
    return this.telemetry.lastBusyAt(machineId);
  }

  /** When a reading last said clearly that nothing works there. */
  idleAt(machineId: string): number | undefined {
    return this.telemetry.idleAt(machineId);
  }

  /** What works on a machine besides the jobs in the list, in words for the person. */
  async activeOn(
    machineId: string,
  ): Promise<Array<{ id: string; name: string; turnIds?: string[] }>> {
    const { base } = this.deps;
    const machine = this.requireMachine(machineId);
    const { reachable, checkedAt } = this.telemetry.view(machine);
    if (reachable === "yes" && base.now() - (checkedAt ?? 0) > FRESH_READING_MS) {
      await this.check(machineId);
    }
    const { jobs, gpus } = this.telemetry.view(machine);
    const turns = (await base.store.openTurns()).filter((turn) => turn.machineId === machineId);
    const active: Array<{ id: string; name: string; turnIds?: string[] }> = [];
    if (turns.length > 0) {
      const name = turns.length === 1 ? "An agent" : `${turns.length} agents`;
      active.push({
        id: "agents",
        name: `${name} at work on this machine`,
        turnIds: turns.map((turn) => turn.id).sort(),
      });
    }
    const others = jobs - turns.length - this.openJobsOn(machineId).length;
    if (others > 0) {
      const name = others === 1 ? "Another command" : `${others} other commands`;
      active.push({ id: "commands", name: `${name} that CoWork OS started there` });
    }
    const busy = gpus.filter((gpu) => (gpu.utilization ?? 0) >= BUSY_PERCENT).length;
    if (busy > 0 && jobs === 0) {
      const name = busy === 1 ? "Work on 1 card" : `Work on ${busy} cards`;
      active.push({ id: "cards", name: `${name} that CoWork OS did not start` });
    }
    return active;
  }

  /**
   * Compares a machine with this computer before its disk is erased. Jobs whose frames are no
   * longer here lose the word "verified", and files of its films that are only there are named.
   * Throws when the machine or a film's folder can't be read.
   */
  async leftOn(machineId: string): Promise<{
    files: Array<{ id: string } & FilesLeft>;
    frameVersion: string;
    unchecked: string[];
  }> {
    const { run, films } = this.deps;
    const machine = this.requireMachine(machineId);
    const { reachable, error } = this.telemetry.view(machine);
    if (reachable === "no") throw new Error(error ?? `${machine.name} does not answer.`);
    return this.during(
      (async () => {
        const { counted, frameVersion } = await this.tracker.recheck(machine);
        const recovered = this.deps.rentalOfMachine?.(machineId)?.recovered === true;
        const unchecked: string[] = [];
        const left: Array<{ id: string } & FilesLeft> = [];
        for (const { film, folder, relativeTo } of await this.foldersOn(machineId, recovered)) {
          const id = `files:${film.id}:${relativeTo}:${folder}`;
          try {
            const found = await filesOnlyThere(run, machine, {
              folder,
              relativeTo,
              root: await films.projectPath(film),
              includeLogs: !isFilmProject(film),
              counted: (relativeTo === "base" ? counted.get(film.id) : undefined) ?? new Set(),
              signal: this.closing.signal,
            });
            if (found) left.push({ id, ...found });
          } catch (error) {
            // An archived project on an offline disk must not hide another project's files.
            if (!recovered || this.closing.signal.aborted) throw error;
            unchecked.push(id);
          }
        }
        return { files: left, frameVersion, unchecked };
      })(),
    );
  }

  private reportsOf({ machineId, filmId }: StoredJob) {
    const place = `${machineId}:${filmId}`;
    const found: JobReports = this.reports.get(place) ?? {
      told: new Set(),
      telling: new Set(),
      heldBack: [],
      last: Promise.resolve(),
    };
    this.reports.set(place, found);
    return found;
  }

  /**
   * Other jobs in the same folder that still run, or whose own notice comes later. One that this
   * app is only starting wrote nothing yet, and may never begin.
   */
  private jobsBeside(job: StoredJob, { telling }: JobReports): StoredJob[] {
    return this.tracker
      .known()
      .filter(
        (other) =>
          other.id !== job.id &&
          other.filmId === job.filmId &&
          other.machineId === job.machineId &&
          ((!isOver(other.state) && !this.tracker.isStarting(other.id)) ||
            (WROTE.has(other.state) &&
              !neverRan(other) &&
              (telling.has(other.id) || this.tracker.isUnannounced(other.id)))),
      );
  }

  /**
   * Files the job wrote that stay on the machine, and those that earlier notices left out; nothing
   * when there is nothing to look for. Nobody knows which job wrote a file, so those that one of
   * the `others` can have written wait for its notice.
   */
  private async resultsOf(
    job: StoredJob,
    { told, heldBack }: JobReports,
    others: readonly StoredJob[],
  ) {
    const { run, films, base } = this.deps;
    const machine = this.machine(job.machineId);
    const ran = !neverRan(job);
    // Nobody else would name what earlier jobs left to one that was lost or never began.
    const wanted = (WROTE.has(job.state) && ran) || heldBack.length > 0;
    if (!machine || !wanted) return undefined;
    const secondsSince = (at: number) => (base.now() - at) / 1000;
    try {
      const film = await films.project(job.filmId);
      const folders = this.tracker
        .known()
        .filter((other) => other.filmId === job.filmId && other.machineId === job.machineId)
        .flatMap((other) => (other.frames && other.bringBack ? [other.frames.remoteDir] : []));
      const found = await resultsOnlyThere(run, machine, {
        ...filmPlace(film, undefined),
        root: await films.projectPath(film),
        ...(ran ? { startedAgoSeconds: secondsSince(job.startedAt) } : {}),
        ...(others.length > 0
          ? { othersStartedAgoSeconds: secondsSince(Math.min(...others.map((o) => o.startedAt))) }
          : {}),
        frameFolders: new Set(
          folders.map((folder) => path.posix.normalize(folder).replace(/\/+$/, "")),
        ),
        told,
        // The machine tells its time a little later than now, at most when the listing gives up.
        heldBack: heldBack.map(({ from, to, ...earlier }) => ({
          ...earlier,
          fromAgo: secondsSince(from) + RESULTS_MS / 1000,
          toAgo: secondsSince(to),
        })),
        signal: AbortSignal.any([this.closing.signal, AbortSignal.timeout(RESULTS_MS)]),
      });
      return { ...found, listed: true };
    } catch (error) {
      log.warn(`Could not look for other files of ${job.name}:`, error);
      return { left: undefined, keys: [], held: true, listed: false };
    }
  }

  /** After recovery the old machine id and its job history may no longer be available. */
  private async foldersOn(
    machineId: string,
    recovered: boolean,
  ): Promise<Array<{ film: StudioProject } & FilmPlace>> {
    const { store } = this.deps.base;
    let linkedAccounts: Set<string> | undefined;
    const [open, archived, stored] = await Promise.all([
      store.listFilms(false),
      store.listFilms(true),
      store.listJobs({ machineId }),
    ]);
    const jobs = this.tracker.merge(stored).filter((job) => !neverRan(job));
    const folders = new Map<string, { film: StudioProject } & FilmPlace>();
    const add = (film: StudioProject, place: FilmPlace) =>
      folders.set(`${film.id}:${place.relativeTo}:${place.folder}`, { film, ...place });
    for (const film of new Map([...open, ...archived].map((one) => [one.id, one])).values()) {
      if (recovered || jobs.some((job) => job.filmId === film.id))
        add(film, filmPlace(film, undefined));
      for (const seat of await store.listSeats(film.id, true)) {
        if (seat.runtime.kind !== "server") continue;
        const { accountId } = seat.runtime;
        if (recovered && !linkedAccounts) {
          linkedAccounts = new Set(
            (await store.listAccounts()).filter((a) => a.machineId === machineId).map((a) => a.id),
          );
        }
        const turns = await store.listTurns(seat.id, TURNS_SEARCHED);
        const place = filmPlace(film, seat.runtime.folder);
        const used =
          linkedAccounts?.has(accountId) ||
          turns.some((turn) => turn.machineId === machineId) ||
          (await withSentRecord(
            this.deps.base.dataDir,
            { filmId: film.id, machineId, ...place },
            async (record) => Object.keys(record).length > 0,
          ));
        if (used) add(film, place);
      }
    }
    return [...folders.values()];
  }

  /** The rented machine is gone for good. Its jobs end with it instead of running on for days. */
  async machineEnded(machineId: string, at: number): Promise<void> {
    for (const job of this.openJobsOn(machineId)) this.starts.get(job.id)?.abort();
    await this.tracker.machineEnded(machineId, at);
  }

  // ---- Alerts --------------------------------------------------------------------------------

  alerts(): StudioAlert[] {
    const now = this.deps.base.now();
    const jobs = this.tracker.known();
    // A closing machine is expected to stop answering. Rental alerts track its final state.
    const machines = this.list()
      .filter((machine) => !this.startProblem(this.deps.rentalOfMachine?.(machine.id)))
      .map((machine): AlertMachine => {
        const own = jobs.filter((job) => job.machineId === machine.id && !neverRan(job));
        const saved = own.filter((job) => job.sync.state === "verified").map((job) => job.endedAt);
        return {
          machine: this.machineView(machine),
          failingSince: this.telemetry.view(machine).failingSince,
          endsItself: this.deps.rentalOfMachine?.(machine.id)?.endWhenDone ?? false,
          running: this.openJobsOn(machine.id).length,
          atRest: now - (this.telemetry.idleAt(machine.id) ?? 0) < AT_REST_MS,
          unsaved: own.filter((job) => this.isUnsaved(job, jobs)).length,
          ...(saved.length > 0 ? { savedAt: Math.max(...saved.map((at) => at ?? 0)) } : {}),
        };
      });
    const alertJobs = jobs.map((job) => ({
      job: this.jobView(job),
      repeated: jobs.some((other) => other.againOf === job.id),
    }));
    return buildAlerts(machines, alertJobs, now).filter((alert) => !this.dismissed.has(alert.id));
  }

  /** Also answers for alerts of other parts that were dismissed here. */
  isDismissed(alertId: string): boolean {
    return this.dismissed.has(alertId);
  }

  async dismissAlert(alertId: string): Promise<void> {
    if (!alertId || alertId.length > 300 || alertId.includes("\n")) {
      throw new Error("Unknown alert.");
    }
    this.dismissed.delete(alertId);
    this.dismissed.add(alertId);
    for (const id of this.dismissed) {
      if (this.dismissed.size <= MAX_DISMISSED) break;
      this.dismissed.delete(id);
    }
    await this.deps.base.store.setValue(DISMISSED_KEY, [...this.dismissed].join("\n"));
    this.changed(false);
  }

  // ---- Jobs ----------------------------------------------------------------------------------

  async jobs(filter: { filmId?: string; since?: number; limit?: number }): Promise<StudioJob[]> {
    const stored = await this.deps.base.store.listJobs(filter);
    return this.tracker.merge(stored).map((job) => this.jobView(job));
  }

  private jobView(stored: StoredJob): StudioJob {
    const { hourlyUsd, bringBack, keptHere: _kept, ...job } = stored;
    const { base, settings, rentalOfMachine } = this.deps;
    const seconds = ((job.endedAt ?? base.now()) - job.startedAt) / 1000;
    const slower = this.tracker.slower(job.id);
    const costUsd = neverRan(stored) ? undefined : estimateGpuCostUsd({ hourlyUsd }, seconds);
    return {
      ...job,
      bringsBack: bringBack,
      machineName:
        settings.get(job.machineId)?.name ??
        rentalOfMachine?.(job.machineId)?.name ??
        "A machine no longer in Settings",
      ...(costUsd === undefined ? {} : { costUsd }),
      ...(slower ? { slower } : {}),
      ...(this.tracker.isScattered(job.id) ? { scattered: true } : {}),
      ...(this.tracker.goesOn(job.id)
        ? {
            lastLine: `The command is over, but new frames still appear: ${job.framesDone ?? 0} of ${frameTotal(stored)}.`,
          }
        : {}),
    };
  }

  async startJob(
    rawInput: StudioJobInput,
    bySeatId: string | null,
    mayRead?: (absolutePath: string) => boolean,
  ): Promise<StudioJob> {
    const input = parseJobInput(rawInput);
    return this.during(
      this.deps.activity.write(input.machineId, () =>
        this.beginJob(input, bySeatId, undefined, mayRead),
      ),
    );
  }

  private async beginJob(
    input: StudioJobInput,
    seatId: string | null,
    again?: StoredJob,
    mayRead?: (absolutePath: string) => boolean,
  ): Promise<StudioJob> {
    const { base, films, run } = this.deps;
    if (this.closing.signal.aborted) throw new Error(CLOSED);
    const film = await films.project(input.filmId);
    if (film.archivedAt !== undefined)
      throw new Error("Restore the archived project before starting a job.");
    if (!isFilmProject(film) && (input.shotId || input.frames || input.bringBack || input.sendCode))
      throw new Error("Use a job without frames and list the project files to send explicitly.");
    const machine = this.requireMachine(input.machineId);
    if (seatId !== null) {
      const seat = await base.store.getSeat(seatId);
      if (!seat || seat.filmId !== film.id || seat.removedAt !== undefined) {
        throw new Error(
          isFilmProject(film)
            ? "Only an agent of this film can start a job for it."
            : "Only an agent of this project can start a job for it.",
        );
      }
      if (!film.crewMachineIds.includes(machine.id)) {
        throw new Error(`The crew of this project may not use ${machine.name}.`);
      }
    }
    if (input.shotId !== null) {
      const shots = await base.store.listShots(film.id);
      if (!shots.some((shot) => shot.id === input.shotId)) {
        throw new Error("This shot is no longer in the film.");
      }
    }
    this.assertCanStart(machine.id);
    const rental = this.deps.rentalOfMachine?.(machine.id);
    const hourlyUsd = machineRate(machine, rental);
    const job: StoredJob = {
      id: randomUUID(),
      filmId: film.id,
      shotId: input.shotId,
      seatId,
      machineId: machine.id,
      remoteJobId: createJobId(film.id, input.name),
      name: input.name,
      command: input.command,
      gpus: input.gpus,
      upload: input.upload,
      sendCode: input.sendCode,
      ...(input.frames ? { frames: input.frames } : {}),
      state: "starting",
      startedAt: base.now(),
      limitSeconds: Math.max(60, Math.round(input.hours * 3600)),
      sync: { state: "none", same: 0, total: frameTotal(input), conflicts: [] },
      ...(hourlyUsd === undefined ? {} : { hourlyUsd }),
      ...(again ? { againOf: again.id } : {}),
      bringBack: input.bringBack && input.frames !== undefined,
    };
    // Written down before the machine is asked: a job nobody knows of would hold its cards.
    await this.tracker.add(job);
    const stop = new AbortController();
    this.starts.set(job.id, stop);
    const kept = new Set(again?.keptHere);

    try {
      const root = await films.projectPath(film);
      const maySend = (file: string) => {
        const name = path.relative(root, file);
        // An agent on a server has no local session access callback. Apply the same
        // exclusions to exact paths it names as to files found while walking folders.
        if (
          (seatId !== null && name.split(path.sep).some(mayHoldKeys)) ||
          (mayRead && !mayRead(file))
        ) {
          kept.add(name);
        }
        return !kept.has(name);
      };
      const code = input.sendCode ? await this.codeOf(film, maySend, stop.signal) : null;
      this.assertCanStart(machine.id);
      const { skipped, keptThere } = await sendJobFiles(run, machine, {
        filmId: film.id,
        root,
        command: input.command,
        paths: input.upload,
        code: code?.files ?? [],
        ...(again?.frames ? { drawn: again.frames } : {}),
        mayRead: maySend,
        signal: stop.signal,
        onStep: (lastLine) => void this.tracker.patch(job.id, { lastLine }).catch(() => undefined),
        dataDir: base.dataDir,
        now: base.now(),
      });
      if (keptThere.length > 0) {
        log.warn(`Kept ${keptThere.length} files on ${machine.name} that were changed there.`);
      }
      if (skipped.length > 0) {
        log.info(`Left out ${skipped.length} files that belong to this computer or hold keys.`);
      }
      if (again?.frames) {
        this.assertCanStart(machine.id);
        await this.clearClaims(machine, again, stop.signal);
      }
      if (stop.signal.aborted) throw new Error("Cancelled.");
      await this.tracker.patch(job.id, {
        startedAt: base.now(),
        lastLine: undefined,
        ...(kept.size > 0 ? { keptHere: [...kept] } : {}),
      });
      // Still before the first launch attempt. A refusal here must never look like a lost reply.
      this.assertCanStart(machine.id);
    } catch (error) {
      if (kept.size > 0) await this.tracker.patch(job.id, { keptHere: [...kept] });
      await this.notStarted(job.id, stop.signal, error);
      throw stop.signal.aborted ? new Error("The job was stopped before it began.") : error;
    }
    try {
      await startRemoteJob(run, machine, {
        jobId: job.remoteJobId,
        command: commandFor(input),
        workFolder: workFolderFor(film.id),
        limitSeconds: job.limitSeconds,
        gpus: input.gpus,
        signal: stop.signal,
      });
      await this.tracker.patch(job.id, { state: "running" });
    } catch (error) {
      if (!(await this.didStart(job, machine))) {
        await this.notStarted(job.id, stop.signal, error);
        throw stop.signal.aborted ? new Error("The job was stopped before it began.") : error;
      }
      if (stop.signal.aborted && !this.closing.signal.aborted) {
        await stopRemoteJob(run, machine, job.remoteJobId).catch((reason) =>
          log.warn("Could not end a job that was stopped while it began:", reason),
        );
      }
    } finally {
      this.starts.delete(job.id);
      this.tracker.begun(job.id);
    }
    return this.jobView((await this.tracker.find(job.id)) ?? job);
  }

  /** What a render of the film would send now without any file being named. */
  async previewCode(filmId: string): Promise<StudioCodePreview> {
    const film = await this.deps.films.project(filmId);
    const code = await this.during(this.codeOf(film, undefined, this.closing.signal));
    return {
      files: code.files.length,
      bytes: code.bytes,
      ...(code.leftOut.length > 0
        ? { leftOut: { files: code.leftOut.length, example: code.leftOut[0] } }
        : {}),
    };
  }

  private async codeOf(
    film: StudioProject,
    mayRead: ((absolutePath: string) => boolean) | undefined,
    signal: AbortSignal,
  ): Promise<FilmCode> {
    const { base, films } = this.deps;
    const shots = await base.store.listShots(film.id);
    return collectFilmCode(await films.projectPath(film), {
      frameFolders: shots.map((shot) => shot.framesDir),
      ...(mayRead ? { mayRead } : {}),
      now: base.now,
      signal,
    });
  }

  private async notStarted(jobId: string, signal: AbortSignal, error: unknown): Promise<void> {
    this.starts.delete(jobId);
    // When the app closes, the next start asks the machine what became of the job.
    if (this.closing.signal.aborted) return;
    await this.tracker.patch(jobId, {
      state: signal.aborted ? "stopped" : "failed",
      endedAt: this.deps.base.now(),
      ...(signal.aborted ? {} : { error: errorText(error) }),
    });
    this.tracker.begun(jobId);
  }

  /**
   * The connection can break after the job began. False only when the machine says that it does
   * not have the job; without an answer the job stays "starting" and is asked for again.
   */
  private async didStart(job: StoredJob, machine: GpuMachine): Promise<boolean> {
    if (this.closing.signal.aborted) return true;
    const status = await readJobStatus(this.deps.run, machine, job.remoteJobId, {
      logBytes: 1,
      signal: this.closing.signal,
    }).catch(() => null);
    if (!status) return true;
    if (status.state === "missing" || (status.state === "lost" && status.logBytes === 0)) {
      return false;
    }
    await this.tracker.patch(job.id, { state: "running" });
    return true;
  }

  /** Frees the frames that workers of the earlier run reserved and never drew. */
  private async clearClaims(
    machine: GpuMachine,
    earlier: StoredJob,
    signal: AbortSignal,
  ): Promise<void> {
    if (!earlier.frames) return;
    const folder = remoteFolderOf(earlier);
    const shared = this.openJobsOn(machine.id).some(
      (job) => job.againOf !== earlier.id && job.frames && remoteFolderOf(job) === folder,
    );
    if (shared) return;
    const place = {
      workFolder: workFolderFor(earlier.filmId),
      remoteDir: earlier.frames.remoteDir,
      signal,
    };
    const { start, end } = earlier.frames;
    const job = this.tracker.frameSpan(earlier);
    const listing = await listRemoteFrames(this.deps.run, machine, { ...place, start, end, job });
    await clearEmptyFrames(this.deps.run, machine, { ...place, names: listing.empty });
  }

  async stopJob(jobId: string, filmId?: string): Promise<void> {
    const job = await this.requireJob(jobId, filmId);
    const start = this.starts.get(jobId);
    if (start) {
      start.abort();
      return;
    }
    if (isOver(job.state)) {
      if (!this.tracker.goesOn(jobId)) return;
      throw new Error(
        "The command is over, but workers it started still draw. CoWork OS can't reach them: end them on the machine.",
      );
    }
    const machine = this.requireMachine(job.machineId);
    await this.during(
      (async () => {
        await stopRemoteJob(this.deps.run, machine, job.remoteJobId, this.closing.signal);
        await this.tracker.look(jobId);
      })(),
    );
    const after = await this.requireJob(jobId);
    if (!isOver(after.state)) {
      throw new Error(`${machine.name} has not ended the job yet. Look again in a moment.`);
    }
  }

  async jobLog(jobId: string, filmId?: string): Promise<{ log: string; bytes: number }> {
    const job = await this.requireJob(jobId, filmId);
    if (neverRan(job)) return { log: "", bytes: 0 };
    const running = this.logs.get(jobId);
    if (running) return running;
    const work = this.during(
      readJobStatus(this.deps.run, this.requireMachine(job.machineId), job.remoteJobId, {
        logBytes: MAX_LOG_BYTES,
        signal: this.closing.signal,
      }),
    )
      .then((status) => ({ log: redactShellOutput(status.log), bytes: status.logBytes }))
      .finally(() => this.logs.delete(jobId));
    this.logs.set(jobId, work);
    return work;
  }

  /**
   * The same command again, with the files of the first start as they are now. Workers that skip
   * finished frames draw only what is missing.
   */
  async againJob(jobId: string, filmId?: string): Promise<StudioJob> {
    const job = await this.requireJob(jobId, filmId);
    if (!isOver(job.state) || this.tracker.goesOn(jobId)) {
      throw new Error("This job still runs. Stop it first.");
    }
    const input = parseJobInput({
      filmId: job.filmId,
      shotId: job.shotId,
      machineId: job.machineId,
      name: job.name,
      command: job.command,
      gpus: job.gpus,
      hours: job.limitSeconds / 3600,
      upload: job.upload,
      sendCode: job.sendCode,
      ...(job.frames ? { frames: job.frames } : {}),
      bringBack: job.bringBack,
    });
    const first = await this.firstRunOf(job);
    const busy = () => new Error("Another run of this render is still at work.");
    if (this.repeating.has(first)) throw busy();
    this.repeating.add(first);
    try {
      for (const open of this.openJobsOn(job.machineId)) {
        if ((await this.firstRunOf(open)) === first) throw busy();
      }
      return await this.during(
        this.deps.activity.write(input.machineId, () => this.beginJob(input, null, job)),
      );
    } finally {
      this.repeating.delete(first);
    }
  }

  /** The start that all runs of one render go back to. */
  private async firstRunOf(job: StoredJob): Promise<string> {
    let first = job.id;
    for (let run: StoredJob | null = job; run?.againOf; run = await this.tracker.find(first)) {
      first = run.againOf;
    }
    return first;
  }

  /**
   * Brings the frames back now, and goes on doing so while the job runs. Answers at once: how it
   * goes is in the job's `sync`. `replace` is the person's yes to move files here that differ.
   */
  async syncJob(jobId: string, replace: boolean, filmId?: string): Promise<void> {
    const job = await this.requireJob(jobId, filmId);
    if (!job.frames) throw new Error("No frames were named for this job.");
    this.requireMachine(job.machineId);
    await this.tracker.patch(jobId, {
      bringBack: true,
      sync: { ...job.sync, state: "copying", error: undefined },
    });
    this.tracker.requestSync(jobId, replace);
  }

  /** A picture of the frame that was finished last, from here or from the machine. */
  async jobFrame(jobId: string, width: number, filmId?: string): Promise<JobPicture> {
    const job = await this.requireJob(jobId, filmId);
    const key = `${jobId}:${width}`;
    const running = this.pictures.get(key);
    if (running) return running;
    const work = this.makePicture(job, width).finally(() => this.pictures.delete(key));
    this.pictures.set(key, work);
    return work;
  }

  private async makePicture(job: StoredJob, width: number): Promise<JobPicture> {
    if (!job.frames) return { problem: "No frames were named for this job." };
    try {
      const machine = this.requireMachine(job.machineId);
      const { remoteDir, start, end } = job.frames;
      const listing =
        this.tracker.frames(job.id) ??
        (await this.during(
          listRemoteFrames(this.deps.run, machine, {
            workFolder: workFolderFor(job.filmId),
            remoteDir,
            start,
            end,
            job: this.tracker.frameSpan(job),
            signal: this.closing.signal,
          }),
        ));
      const newest = listing.frames
        .filter((frame) => frame.age >= 5 || isOver(job.state))
        .sort((a, b) => a.age - b.age)[0];
      if (!newest) return { problem: "No frame is finished yet." };
      const film = await this.deps.films.project(job.filmId);
      const { target } = await this.tracker.placeHere(film, job);
      const here = path.join(target, newest.name);
      const stat = await fs.promises.stat(here).catch(() => null);
      // An older file of that name and size may be the picture of an earlier render.
      const isCopy =
        stat?.isFile() &&
        stat.size === newest.bytes &&
        !job.sync.conflicts.includes(newest.name) &&
        (stat.mtimeMs >= job.startedAt || job.sync.state === "verified");
      let shown: Preview | undefined = { file: here, frame: newest.frame };
      if (!isCopy) {
        if (newest.bytes > MAX_PREVIEW_BYTES)
          return { problem: "This frame is too large to show." };
        if (this.previewing.has(machine.id)) {
          shown = this.previews.get(job.id);
          if (!shown) return { problem: "Another picture is on its way from this machine." };
        } else shown = await this.fetchPreview(job, machine, newest);
      }
      const picture = await this.deps.films.picture(shown.file, width);
      return "problem" in picture ? picture : { ...picture, frame: shown.frame };
    } catch (error) {
      return { problem: errorText(error) };
    }
  }

  /** Copies one frame into CoWork's own folder, and keeps only the newest one per job. */
  private async fetchPreview(
    job: StoredJob,
    machine: GpuMachine,
    frame: { name: string; frame: number; bytes: number; stamp: string },
  ): Promise<Preview> {
    const folder = path.join(this.deps.base.dataDir, "previews", job.id);
    const version = `${frame.bytes}-${frame.stamp}`;
    const targetRoot = path.join(folder, version);
    const preview = { file: path.join(targetRoot, frame.name), frame: frame.frame };
    const work = async () => {
      if (await fs.promises.stat(preview.file).catch(() => null)) return;
      const { signal } = this.closing;
      const place = { folder: remoteFolderOf(job) };
      const names = [frame.name];
      const facts = (await remoteManifest(this.deps.run, machine, { ...place, names, signal })).get(
        frame.name,
      );
      if (!facts) throw new Error("The newest frame is still being written.");
      const files = [{ path: frame.name, ...facts }];
      const input = { ...place, files, targetRoot, signal };
      const { written } = await fetchFiles(this.deps.run, machine, input);
      if (written.length === 0) throw new Error("The newest frame is still being written.");
    };
    this.previewing.set(machine.id, job.id);
    try {
      await this.during(work());
    } finally {
      this.previewing.delete(machine.id);
    }
    this.previews.set(job.id, preview);
    // No other copy of this job is under way, so nothing still writes into the older folders.
    for (const old of await fs.promises.readdir(folder)) {
      if (old === version) continue;
      await fs.promises.rm(path.join(folder, old), { recursive: true, force: true });
    }
    return preview;
  }

  async unfinishedOn(machineId: string): Promise<{ running: StudioJob[]; unsaved: StudioJob[] }> {
    const jobs = this.tracker.merge(await this.deps.base.store.listJobs({ machineId }));
    return {
      running: jobs
        .filter((job) => !isOver(job.state) || this.tracker.goesOn(job.id))
        .map((job) => this.jobView(job)),
      unsaved: jobs.filter((job) => this.isUnsaved(job, jobs)).map((job) => this.jobView(job)),
    };
  }

  private openJobsOn(machineId: string): StoredJob[] {
    return this.tracker
      .known()
      .filter(
        (job) => job.machineId === machineId && (!isOver(job.state) || this.tracker.goesOn(job.id)),
      );
  }

  /** Over, and not every frame it was to draw is here and the same. */
  private isUnsaved(job: StoredJob, others: readonly StoredJob[]): boolean {
    const { frames } = job;
    if (!frames || !isOver(job.state) || neverRan(job) || this.tracker.goesOn(job.id)) return false;
    if (job.sync.state === "verified") return false;
    // A later job that drew the same frames, and whose frames are here, stands for this one.
    return !others.some(
      (other) =>
        other.sync.state === "verified" &&
        other.startedAt >= job.startedAt &&
        other.machineId === job.machineId &&
        other.filmId === job.filmId &&
        other.shotId === job.shotId &&
        other.frames?.remoteDir === frames.remoteDir &&
        other.frames.start <= frames.start &&
        other.frames.end >= frames.end,
    );
  }

  // ---- Small things --------------------------------------------------------------------------

  /** Waits for looks and copies under way. */
  async settled(): Promise<void> {
    await Promise.allSettled(this.work);
    await this.tracker.settled();
  }

  private requireMachine(id: string): GpuMachine {
    const machine = this.machine(id);
    if (!machine) throw new Error("That GPU machine is no longer in the list.");
    return machine;
  }

  private async requireJob(id: string, filmId?: string): Promise<StoredJob> {
    const job = await this.tracker.find(id);
    if (!job || (filmId !== undefined && job.filmId !== filmId)) {
      throw new Error("This job is not known any more.");
    }
    return job;
  }

  /** Remembers work under way, so that closing waits for it. */
  private during<T>(work: Promise<T>): Promise<T> {
    this.work.add(work);
    const done = () => this.work.delete(work);
    work.then(done, done);
    return work;
  }

  private changed(important: boolean, filmId?: string): void {
    if (filmId) this.changedFilms.add(filmId);
    this.changedImportantly ||= important;
    if (this.publishTimer || this.closing.signal.aborted) return;
    this.publishTimer = setTimeout(() => {
      this.publishTimer = undefined;
      const films = [...this.changedFilms];
      const important = this.changedImportantly;
      this.changedFilms.clear();
      this.changedImportantly = false;
      this.deps.base.publish({ scope: "machines" });
      for (const id of films) this.deps.base.publish({ scope: "film", filmId: id });
      if (important) this.deps.onMachinesChanged();
    }, PUBLISH_MS);
    this.publishTimer.unref?.();
  }
}
