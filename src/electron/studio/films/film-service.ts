/**
 * Films, shots and what is on disk for them. A film is a folder that already exists: nothing in
 * it is moved, renamed or written here. Counts come from the files and never from an agent.
 */
import { randomUUID } from "node:crypto";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import {
  isShotCounted,
  isFilmProject,
  requireFilm,
  STUDIO_LIMITS,
  type StudioCut,
  type StudioDetectedShot,
  type StudioFilm,
  type StudioFilmSnapshot,
  type StudioFilmSummary,
  type StudioMessage,
  type StudioNote,
  type StudioSeenCut,
  type StudioShot,
  type StudioShotProgress,
} from "../../../shared/studio";
import { ProjectService } from "../projects/project-service";
import { soundUrl } from "../projects/sound-files";
import { createLogger } from "../../utils/logger";
import type {
  CheckCut,
  FilmPort,
  StoredCut,
  StudioBase,
  StudioPart,
  StudioWorkspace,
} from "../contracts";
import { FilmCuts, withFile, type CutFiles, type FilmPlace, type SendNotes } from "./film-cuts";
import {
  filmInputSchema,
  idsSchema,
  parseInput,
  pictureInputSchema,
  shotChangeSchema,
  shotChangesSchema,
  shotInputSchema,
  withChange,
} from "./film-input";
import {
  describePathProblem,
  realPath,
  resolveInside,
  toStoredPath,
} from "../projects/project-paths";
import { FilmWatcher } from "./film-watcher";
import { FramePictures, type FramePicture, type SpawnPictureProcess } from "./frame-picture";
import { FrameFolders, framesOfShot, measureShot, unmeasuredShot } from "./frame-scan";
import { PatientReads } from "../projects/patient-reads";
import { detectShots } from "./shot-detect";

const logger = createLogger("StudioFilms");

const PROGRESS_MAX_AGE_MS = 10_000;
/** The list of films needs no exact counts. */
const LIST_MAX_AGE_MS = 60_000;
/** Films appear after this time, also when a drive is slow; what is on it follows. */
const DISK_WAIT_MS = 1_500;
const STILL_READING = "This folder has not answered yet. What you see here may be old.";
/** Films of which what was last seen is kept for the time their drive does not answer. */
const MAX_REMEMBERED = 20;
const WATCH_INTERVAL_MS = 5_000;

export interface FilmServiceDeps extends StudioBase {
  /** A JPEG (or PNG) of a picture file through the system, or null when it cannot make one. */
  imageThumbnail: (path: string, width: number) => Promise<Buffer | null>;
  /** Absolute path of a program, or null; `findProgram` of `find-program.ts`. */
  findProgram: (name: string) => Promise<string | null>;
  spawn?: SpawnPictureProcess;
  watchIntervalMs?: number;
  diskWaitMs?: number;
}

/** A film in the list, without what the crew and the machines know. */
export type FilmListing = Omit<
  StudioFilmSummary,
  "seatCount" | "workingSeats" | "needsYou" | "runningJobs"
>;

/** The parts of the film page that come from here. */
export type FilmParts = Pick<
  StudioFilmSnapshot,
  "film" | "workspaceName" | "workspacePath" | "shots" | "progress" | "cuts" | "notes"
>;

export class FilmService extends ProjectService implements FilmPort, StudioPart {
  private readonly closing = new AbortController();

  private readonly folders: FrameFolders;
  private readonly pictures: FramePictures;
  private readonly watcher: FilmWatcher;
  private readonly cuts: FilmCuts;
  /** Folders that were read for a film, so that they can be forgotten together. */
  private readonly foldersOf = new Map<string, Set<string>>();
  /** What the list shows of a film's frames, as last counted. */
  private readonly tallies = new Map<string, FrameTally>();
  private readonly lastCounts = new Map<string, StudioShotProgress[]>();
  private readonly lastFiles = new Map<string, CutFiles>();
  private readonly reads: PatientReads;
  private readonly detecting = new Map<string, Promise<StudioDetectedShot[]>>();

  constructor(deps: FilmServiceDeps) {
    super(deps);
    this.folders = new FrameFolders({ now: deps.now, signal: this.closing.signal });
    this.reads = new PatientReads(deps.diskWaitMs ?? DISK_WAIT_MS, (filmId) => {
      if (!this.closing.signal.aborted) deps.publish({ scope: "progress", filmId });
    });
    this.pictures = new FramePictures({
      dir: path.join(deps.dataDir, "pictures"),
      now: deps.now,
      imageThumbnail: deps.imageThumbnail,
      findProgram: deps.findProgram,
      spawn: deps.spawn,
    });
    this.watcher = new FilmWatcher({
      scan: async (filmId) => {
        if (this.reads.isLate(filmId)) throw new Error("The last look has not come back yet.");
        const progress = await this.measure(filmId, 0);
        const cuts = await deps.store.listCuts(filmId);
        const { workspaceId } = await this.mediaProject(filmId);
        await this.lookAtCuts(filmId, cuts, await deps.workspace(workspaceId));
        return onDisk(progress, this.asLastSeen(filmId, cuts));
      },
      changed: (filmId) => deps.publish({ scope: "progress", filmId }),
      intervalMs: deps.watchIntervalMs ?? WATCH_INTERVAL_MS,
    });
    this.cuts = new FilmCuts({
      store: deps.store,
      publish: deps.publish,
      now: deps.now,
      place: (filmId) => this.place(filmId),
      shot: async (filmId, shotId) =>
        (await deps.store.listShots(filmId)).find((shot) => shot.id === shotId) ?? null,
      lock: (filmId, work) => this.locks.withLock(filmId, work),
      signal: this.closing.signal,
    });
  }

  async start(): Promise<void> {
    // Everything here is read when it is asked for.
  }

  async close(): Promise<void> {
    this.closing.abort();
    await Promise.allSettled([
      this.watcher.stop(),
      this.pictures.close(),
      ...this.detecting.values(),
    ]);
  }

  // ---- Films ---------------------------------------------------------------------------------

  private async mediaProject(filmId: string): Promise<StudioFilm> {
    return requireFilm(await this.project(filmId));
  }

  /** `films.list` without the numbers of the crew and the machines. */
  async list(archived: boolean): Promise<FilmListing[]> {
    const films = await this.deps.store.listFilms(archived);
    return Promise.all(films.filter(isFilmProject).map((film) => this.listing(film)));
  }

  async listing(film: StudioFilm): Promise<FilmListing> {
    const [workspace, shots, tally] = await Promise.all([
      this.deps.workspace(film.workspaceId),
      this.deps.store.listShots(film.id),
      this.tallySoon(film.id),
    ]);
    return {
      ...film,
      workspaceName: workspace?.name ?? "",
      shotCount: shots.length,
      approvedShots: shots.filter((shot) => shot.status === "approved").length,
      framesTotal: shots.reduce(
        (total, shot) => total + Math.max(0, shot.frameEnd - shot.frameStart + 1),
        0,
      ),
      // Nothing was ever heard of its drive: then no shot is counted.
      ...(tally ?? { framesDone: 0, uncountedShots: shots.length }),
    };
  }

  /** The counts, or the last known ones when the drive is slow; the news follow. */
  private async tallySoon(filmId: string): Promise<FrameTally | undefined> {
    try {
      await this.reads.soon(filmId, () => this.measure(filmId, LIST_MAX_AGE_MS));
    } catch (error) {
      if (!this.closing.signal.aborted) logger.debug("A film could not be counted:", error);
    }
    return this.tallies.get(filmId);
  }

  /** The counts, or the last known ones with a word about it while the drive does not answer. */
  private async measureSoon(filmId: string): Promise<StudioShotProgress[]> {
    const answer = await this.reads.soon(filmId, () => this.measure(filmId, PROGRESS_MAX_AGE_MS));
    if (answer) return answer.value;
    const last = new Map(this.lastCounts.get(filmId)?.map((entry) => [entry.shotId, entry]));
    return (await this.deps.store.listShots(filmId)).map((shot) => ({
      ...(last.get(shot.id) ?? unmeasuredShot(shot)),
      ...(shot.framesDir ? { error: STILL_READING } : {}),
    }));
  }

  /** While the drive does not answer, the files of the cuts are as they were last seen. */
  private async cutsOf(filmId: string, workspace: StudioWorkspace | null): Promise<StudioCut[]> {
    const cuts = await this.deps.store.listCuts(filmId);
    await this.reads.soon(filmId, () => this.lookAtCuts(filmId, cuts, workspace));
    return this.asLastSeen(filmId, cuts);
  }

  private async lookAtCuts(
    filmId: string,
    cuts: readonly StoredCut[],
    workspace: StudioWorkspace | null,
  ): Promise<void> {
    if (!workspace || cuts.length === 0) return;
    const files = await this.cuts.files(cuts, workspace.path);
    if (files) remember(this.lastFiles, filmId, files);
  }

  private asLastSeen(filmId: string, cuts: readonly StoredCut[]): StudioCut[] {
    const files = this.lastFiles.get(filmId);
    return cuts.map((cut) => withFile(cut, files));
  }

  /** `films.get` without the parts of the crew and the machines. */
  async get(filmId: string): Promise<FilmParts> {
    const film = await this.mediaProject(filmId);
    const workspace = await this.deps.workspace(film.workspaceId);
    const { store } = this.deps;
    // One after the other: a drive that does not answer the first question gets no second one.
    const progress = await this.measureSoon(filmId);
    const [shots, cuts, notes] = await Promise.all([
      store.listShots(filmId),
      this.cutsOf(filmId, workspace),
      store.listNotes(filmId),
    ]);
    this.watcher.seen(filmId, onDisk(progress, cuts));
    return {
      film,
      workspaceName: workspace?.name ?? "",
      workspacePath: workspace?.path ?? "",
      shots,
      progress,
      cuts,
      notes,
    };
  }

  async save(value: unknown): Promise<StudioFilm> {
    const input = parseInput(filmInputSchema, value);
    const film = requireFilm(await this.saveProject({ ...input, kind: "film" }));
    this.refreshProgress(film.id);
    return film;
  }

  /** The films were deleted with their workspace. */
  forgetFilms(filmIds: ReadonlySet<string>): void {
    for (const filmId of filmIds) {
      this.watcher.forget(filmId);
      this.refreshProgress(filmId);
      this.tallies.delete(filmId);
      this.lastCounts.delete(filmId);
      this.lastFiles.delete(filmId);
    }
  }

  /** The film page is open, or null when none is. */
  watch(filmId: string | null): void {
    if (!this.closing.signal.aborted) this.watcher.watch(filmId || null);
  }

  private async place(filmId: string): Promise<FilmPlace> {
    const film = await this.mediaProject(filmId);
    const filmRoot = await this.projectPath(film);
    const workspaceRoot = await realPath((await this.workspaceOf(film.workspaceId)).path);
    return { film, filmRoot, workspaceRoot };
  }

  // ---- Shots ---------------------------------------------------------------------------------

  async shotByCode(filmId: string, code: string): Promise<StudioShot | null> {
    const shots = await this.deps.store.listShots(filmId);
    const wanted = code.trim();
    return (
      shots.find((shot) => shot.code === wanted) ??
      shots.find((shot) => shot.code.toLowerCase() === wanted.toLowerCase()) ??
      null
    );
  }

  async detect(filmId: string): Promise<StudioDetectedShot[]> {
    const running = this.detecting.get(filmId);
    if (running) return running;
    const search = (async () => {
      const film = await this.mediaProject(filmId);
      return detectShots({
        root: await this.projectPath(film),
        folders: { read: (folder, maxAgeMs) => this.readFolder(film, folder, maxAgeMs) },
        existing: await this.deps.store.listShots(filmId),
        now: this.deps.now,
        signal: this.closing.signal,
      });
    })()
      .catch((error: unknown) => {
        this.closing.signal.throwIfAborted();
        throw new Error(describePathProblem(error), { cause: error });
      })
      .finally(() => this.detecting.delete(filmId));
    this.detecting.set(filmId, search);
    return search;
  }

  async saveShot(value: unknown): Promise<StudioShot> {
    const change = parseInput(shotChangeSchema, value);
    const [shot] = await this.saveShots(change.filmId, [change]);
    return shot;
  }

  /**
   * Saves all of them or none. New shots go to the end, in the order given. One that is there is
   * read in here, so what an agent wrote a moment before stays unless this changes the same field.
   */
  async saveShots(filmId: string, values: unknown): Promise<StudioShot[]> {
    const changes = parseInput(shotChangesSchema, values);
    if (changes.some((change) => change.filmId !== filmId)) {
      throw new Error("These shots belong to another film.");
    }
    const { store, now } = this.deps;
    const saved = await this.locks.withLock(filmId, async () => {
      const film = await this.mediaProject(filmId);
      const known = new Map((await store.listShots(filmId)).map((shot) => [shot.id, shot]));
      let position = Math.max(-1, ...[...known.values()].map((shot) => shot.position));
      const at = now();
      const shots: StudioShot[] = [];
      for (const change of changes) {
        const before = change.id ? known.get(change.id) : undefined;
        if (change.id && !before) throw new Error("This shot is not in the film anymore.");
        const input = parseInput(shotInputSchema, withChange(before, change));
        const framesDir = input.framesDir ? toStoredPath(input.framesDir) : "";
        // Only what changes is checked: a title can be edited while the drive is not connected.
        if (framesDir && framesDir !== before?.framesDir) await this.pathInProject(film, framesDir);
        if (input.ownerSeatId && input.ownerSeatId !== before?.ownerSeatId) {
          const seat = await store.getSeat(input.ownerSeatId);
          if (!seat || seat.filmId !== filmId || seat.removedAt) {
            throw new Error("This agent is not in the crew anymore.");
          }
        }
        const shot: StudioShot = {
          id: before?.id ?? randomUUID(),
          filmId,
          code: input.code,
          title: input.title,
          notes: input.notes,
          frameStart: input.frameStart,
          frameEnd: input.frameEnd,
          framesDir,
          status: input.status,
          ownerSeatId: input.ownerSeatId,
          position: before ? before.position : (position += 1),
          updatedAt: at,
        };
        shots.push(shot);
        known.set(shot.id, shot);
      }
      if (known.size > STUDIO_LIMITS.shotsPerFilm) {
        throw new Error(`A film holds up to ${STUDIO_LIMITS.shotsPerFilm} shots.`);
      }
      const codes = new Set<string>();
      for (const { code } of known.values()) {
        const key = code.toLowerCase();
        if (codes.has(key)) throw new Error(`There is already a shot called ${code}.`);
        codes.add(key);
      }
      await store.putShots(shots);
      return shots;
    });
    this.deps.publish({ scope: "film", filmId });
    return saved;
  }

  /** Takes a shot off the list. Its frames stay on disk. */
  async removeShot(filmId: string, shotId: string): Promise<void> {
    await this.locks.withLock(filmId, () => this.deps.store.deleteShot(filmId, shotId));
    this.deps.publish({ scope: "film", filmId });
  }

  async reorderShots(filmId: string, value: unknown): Promise<void> {
    const shotIds = parseInput(idsSchema, value);
    await this.locks.withLock(filmId, async () => {
      const known = new Set((await this.deps.store.listShots(filmId)).map((shot) => shot.id));
      const wanted = new Set(shotIds);
      if (
        wanted.size !== shotIds.length ||
        wanted.size !== known.size ||
        shotIds.some((id) => !known.has(id))
      ) {
        throw new Error("The shots changed meanwhile. Try it again.");
      }
      await this.deps.store.reorderShots(filmId, shotIds, this.deps.now());
    });
    this.deps.publish({ scope: "film", filmId });
  }

  // ---- Frames --------------------------------------------------------------------------------

  async progress(filmId: string): Promise<StudioShotProgress[]> {
    await this.mediaProject(filmId);
    return this.measureSoon(filmId);
  }

  refreshProgress(filmId: string): void {
    for (const folder of this.foldersOf.get(filmId) ?? []) this.folders.forget(folder);
    this.foldersOf.delete(filmId);
  }

  private async measure(filmId: string, maxAgeMs: number): Promise<StudioShotProgress[]> {
    const film = await this.mediaProject(filmId);
    const shots = await this.deps.store.listShots(filmId);
    let root: string;
    try {
      root = await this.projectPath(film);
    } catch (error) {
      const problem = describePathProblem(error);
      const unknown = shots.map((shot) => unmeasuredShot(shot, problem));
      this.tallies.set(filmId, tallyOf(shots, unknown));
      return unknown;
    }
    const progress = await Promise.all(
      shots.map(async (shot) => {
        if (!shot.framesDir) return unmeasuredShot(shot);
        try {
          const reading = await this.readFrames(film, root, shot.framesDir, maxAgeMs);
          if (!reading.exists) {
            // Before the first frame is drawn, a missing folder is what one expects.
            return unmeasuredShot(
              shot,
              shot.status === "todo" ? undefined : `There is no folder ${shot.framesDir}.`,
            );
          }
          const { framesDir } = shot;
          return measureShot(
            shot,
            reading,
            (name) => (framesDir === "." ? name : `${framesDir}/${name}`),
            this.deps.now(),
          );
        } catch (error) {
          this.closing.signal.throwIfAborted();
          return unmeasuredShot(shot, describePathProblem(error));
        }
      }),
    );
    this.tallies.set(filmId, tallyOf(shots, progress));
    remember(this.lastCounts, filmId, progress);
    return progress;
  }

  private async readFrames(film: StudioFilm, root: string, framesDir: string, maxAgeMs: number) {
    return this.readFolder(film, await resolveInside(root, framesDir), maxAgeMs);
  }

  private readFolder({ id, workspaceId }: StudioFilm, folder: string, maxAgeMs: number) {
    const known = this.foldersOf.get(id) ?? new Set<string>();
    this.foldersOf.set(id, known.add(folder));
    return this.folders.read(folder, maxAgeMs, workspaceId);
  }

  /** `shots.frame`: a small picture of one finished frame. */
  async frame(filmId: string, value: unknown): Promise<FramePicture & { path?: string }> {
    const input = parseInput(pictureInputSchema, value);
    const film = await this.mediaProject(filmId);
    const shot = (await this.deps.store.listShots(filmId)).find(({ id }) => id === input.shotId);
    if (!shot) return { problem: "This shot is not in the film anymore." };
    if (!shot.framesDir) return { problem: "This shot has no folder for its frames yet." };
    // A page asks for many pictures at once; on a silent drive they wait behind one question.
    await this.reads.settled(filmId);
    try {
      const root = await this.projectPath(film);
      const find = async (maxAgeMs: number) =>
        framesOfShot(await this.readFrames(film, root, shot.framesDir, maxAgeMs), shot).find(
          ({ number }) => number === input.frame,
        );
      let frame = await find(PROGRESS_MAX_AGE_MS);
      // It may have been finished since the last count.
      if (!frame?.size) frame = await find(0);
      if (!frame) return { problem: `Frame ${input.frame} is not there yet.` };
      if (!frame.size) return { problem: `Frame ${input.frame} is still empty.` };
      // Again through the check: the file itself can be a link.
      const file = await resolveInside(root, path.join(shot.framesDir, frame.name));
      const picture = await this.pictures.get(file, input.width);
      if ("dataUrl" in picture) return picture;
      return { ...picture, path: path.posix.join(film.folder, shot.framesDir, frame.name) };
    } catch (error) {
      this.closing.signal.throwIfAborted();
      return { problem: describePathProblem(error) };
    }
  }

  /** `cuts.picture`: a small picture of a version, one frame of it when it is a video. */
  async cutPicture(filmId: string, cutId: string, width: number): Promise<FramePicture> {
    const film = await this.mediaProject(filmId);
    const cut = (await this.deps.store.listCuts(filmId)).find(({ id }) => id === cutId);
    if (!cut) return { problem: "This cut is not in the film anymore." };
    await this.reads.settled(filmId);
    try {
      const workspace = await realPath((await this.workspaceOf(film.workspaceId)).path);
      return await this.pictures.get(await resolveInside(workspace, cut.path), width);
    } catch (error) {
      this.closing.signal.throwIfAborted();
      return { problem: describePathProblem(error) };
    }
  }

  async picture(absolutePath: string, width: number): Promise<FramePicture> {
    return this.pictures.get(absolutePath, width);
  }

  /** The path comes from a session's events, so it is checked like any other. */
  async workspacePicture(
    filmId: string,
    file: string,
    width: number,
    inProject = false,
  ): Promise<FramePicture> {
    try {
      const { found } = await this.sessionFile(filmId, file, inProject, "picture");
      return await this.pictures.get(found, width);
    } catch (error) {
      this.closing.signal.throwIfAborted();
      return { problem: describePathProblem(error) };
    }
  }

  async workspaceSound(filmId: string, file: string, inProject = false) {
    try {
      const { found, root } = await this.sessionFile(filmId, file, inProject, "sound");
      return { url: await soundUrl(found, root) };
    } catch (error) {
      this.closing.signal.throwIfAborted();
      return { problem: describePathProblem(error) };
    }
  }

  private async sessionFile(filmId: string, file: string, inProject: boolean, kind: string) {
    const project = await this.deps.store.getFilm(filmId);
    if (!project) throw new Error("This project is not there anymore.");
    const workspace = (await this.workspaceOf(project.workspaceId)).path;
    const root = await realPath(workspace);
    const find = (folder: string) =>
      resolveInside(
        root,
        path.relative(workspace, path.resolve(workspace, folder, file)),
        `This ${kind} is outside the project's folder.`,
      );
    if (inProject) {
      const own = await find(project.folder).catch(() => null);
      if (own && (await fs.stat(own).catch(() => null))?.isFile()) return { found: own, root };
    }
    return { found: await find(""), root };
  }

  // ---- Cuts and notes ------------------------------------------------------------------------

  async addCut(input: {
    film: StudioFilm;
    path: string;
    label: string;
    shotId: string | null;
    fromSeatId: string | null;
    check?: CheckCut;
  }): Promise<StudioCut> {
    const { film, ...cut } = input;
    return this.cuts.addFromCrew({ ...cut, filmId: film.id });
  }

  /** `cuts.detect`; the paths are relative to the workspace and go to `addCutPaths` as they are. */
  detectCuts(filmId: string) {
    return this.cuts.detect(filmId);
  }

  addCutPaths(filmId: string, paths: unknown, shotId: string | null): Promise<StudioCut[]> {
    return this.cuts.addPaths(filmId, paths, shotId);
  }

  /** `cuts.add`: files the person chose in the system's dialog, as absolute paths. */
  addCutFiles(
    filmId: string,
    absolutePaths: readonly string[],
    shotId: string | null,
  ): Promise<StudioCut[]> {
    return this.cuts.addFiles(filmId, absolutePaths, shotId);
  }

  setCutState(filmId: string, cutId: string, state: unknown, seen: StudioSeenCut): Promise<void> {
    return this.cuts.setState(filmId, cutId, state, seen);
  }

  removeCut(filmId: string, cutId: string): Promise<void> {
    return this.cuts.remove(filmId, cutId);
  }

  saveNote(filmId: string, value: unknown): Promise<StudioNote> {
    return this.cuts.saveNote(filmId, value);
  }

  removeNote(filmId: string, noteId: string): Promise<void> {
    return this.cuts.removeNote(filmId, noteId);
  }

  /** For `notes.send`: hands the open notes of a cut to `send` and marks them with its message. */
  async sendOpenNotes(filmId: string, cutId: string, send: SendNotes): Promise<StudioMessage> {
    return this.cuts.sendOpenNotes(await this.mediaProject(filmId), cutId, send);
  }
}

function remember<T>(last: Map<string, T>, filmId: string, value: T): void {
  last.delete(filmId);
  last.set(filmId, value);
  if (last.size <= MAX_REMEMBERED) return;
  const [oldest] = last.keys();
  last.delete(oldest);
}

/** For the watcher: differs once a frame or the file of a cut does. */
const onDisk = (progress: StudioShotProgress[], cuts: StudioCut[]): string =>
  JSON.stringify([
    progress,
    cuts.map(({ id, missing, fileVersion }) => [id, missing ? "gone" : fileVersion]),
  ]);

type FrameTally = Pick<StudioFilmSummary, "framesDone" | "uncountedShots">;

/** `progress` has one entry for each of the shots, in their order. */
const tallyOf = (
  shots: readonly StudioShot[],
  progress: readonly StudioShotProgress[],
): FrameTally => ({
  framesDone: progress.reduce((sum, shot) => sum + shot.done, 0),
  uncountedShots: shots.filter((shot, index) => !isShotCounted(shot, progress[index])).length,
});
