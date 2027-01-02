/**
 * The Studio as a whole: builds its parts and joins them, answers the window's requests, tells
 * the windows what changed, and closes the parts in order. Closing ends nothing on a machine:
 * renders, agents on servers and rented machines go on, and the next start finds them again.
 *
 * Parts that need one another get functions that look the other part up when they are called.
 */
import { randomUUID } from "node:crypto";
import * as path from "node:path";
import type { GpuMachine } from "../../shared/gpu-machines";
import {
  STUDIO_IPC_CHANNELS,
  STUDIO_LIMITS,
  type StudioAlert,
  type StudioChange,
  isFilmProject,
  requireFilm,
  NEW_FILM_PICTURE,
  type StudioProject,
  type StudioProjectInput,
  type StudioProjectStart,
  type StudioProjectSnapshot,
  type StudioProjectSummary,
  type StudioFilmSnapshot,
  type StudioFilmSummary,
  type StudioJob,
  type StudioMachinesSnapshot,
  type StudioMethodName,
  type StudioMethods,
} from "../../shared/studio";
import type { AgentConfig, SSHHostKeyScanResult } from "../../shared/types";
import { workFolderFor } from "../gpu-machines/remote";
import type { RemoteRunner } from "../gpu-machines/ssh";
import type { StartPersonTask } from "../ipc/start-person-task";
import type { StudioWorkspaceRemoval } from "../ipc/workspace-removal";
import { createLogger } from "../utils/logger";
import type { RentedMachinesCost } from "../utils/quit-confirmation";
import type {
  PersonPermit,
  SessionUpdate,
  StoredSeat,
  StudioBase,
  StudioPart,
  StudioStore,
  StudioToolCall,
  StudioWorkspace,
} from "./contracts";
import { setStudioBridge } from "./crew/bridge";
import { CrewService } from "./crew/crew-service";
import { jobEndNotices } from "./crew/message-text";
import { StudioMcpServer } from "./crew/mcp-server";
import { createStudioBridge } from "./crew/studio-bridge";
import { messagePicturePath } from "./projects/message-pictures";
import { makeProjectFolder } from "./projects/new-folder";
import { outputPath } from "./projects/output-files";
import { ProjectWork } from "./projects/project-work";
import { FilmService, type FilmServiceDeps } from "./films/film-service";
import { within } from "./projects/patient-reads";
import { MachineService } from "./machines/machine-service";
import { MachineActivity } from "./machines/machine-activity";
import type { RunKeygen } from "./rentals/machine-key";
import type { ProviderKeyStore } from "./rentals/provider-keys";
import type { FetchLike } from "./rentals/providers/http";
import { RentalService } from "./rentals/rental-service";
import { TaskFiles } from "./rentals/task-files";
import { createTaskRentals, setTaskRentals } from "./rentals/task-rentals";
import type { RentalMachineSettings } from "./rentals/rented-machines";
import { updatesOfTurns } from "./crew/session-updates";
import { ServerAgentService } from "./servers/server-agent-service";
import { StudioSessions, type SessionDaemon } from "./session-port";

const logger = createLogger("Studio");

const DAY_MS = 24 * 60 * 60_000;
/** Older renders are in the list of their film; the page of machines shows what is recent. */
const FILM_JOBS_SHOWN = 200;
/** What the agents did, on the crew page. */
const UPDATES_SHOWN = 80;
/** A part that could not start is tried again after this, then less and less often. */
const START_AGAIN_MS = 30_000;
const START_AGAIN_MAX_MS = 10 * 60_000;
/** A request of the window tries it sooner, but not each of them. */
const START_AGAIN_FOR_REQUEST_MS = 5_000;
/** The app gives the Studio ten seconds to close, and skips other work when they are over. */
const CLOSE_MS = { starting: 1_500, crew: 2_500, machines: 2_500, films: 1_000 };
/** Chosen folders that are no workspace yet; the window saves its film soon or never. */
const MAX_PICKED = 20;

/** What only the window's request handler can hand over. */
export interface StudioWindowRequest {
  /** Proof of the person's click for one seat. */
  permit: (seatId: string) => PersonPermit;
  /** The system's folder dialog; null when it was cancelled. */
  pickFolder: () => Promise<string | null>;
  /** The system's dialog for a private key file; null when it was cancelled. */
  pickKeyFile?: () => Promise<string | null>;
  /** The system's dialog for videos and pictures; empty when it was cancelled. */
  pickOutput?: (startIn: string) => Promise<string | null>;
  reveal?: (file: string) => void;
  pickMedia: (startIn: string) => Promise<string[]>;
}

/** The person's own workspaces, without temporary ones. */
export interface StudioWorkspaces {
  get(id: string): Promise<StudioWorkspace | null>;
  list(): Promise<StudioWorkspace[]>;
  /** Throws why a folder can't become one. */
  check(folder: string): void;
  /** Makes one of a folder the person chose, or gives the one it lies in by now. */
  create(folder: string): Promise<StudioWorkspace>;
}

export interface StudioServiceDeps {
  store: StudioStore;
  /** `<user data>/studio`. */
  dataDir: string;
  /** Where projects without a chosen folder get theirs. */
  projectsFolder: string;
  now?: () => number;
  /** Sends to the app's windows. */
  send: (channel: string, change: StudioChange) => void;
  workspaces: StudioWorkspaces;
  daemon: SessionDaemon;
  assertAgentAccess: (workspaceId: string, config: AgentConfig, name: string) => Promise<void>;
  run: RemoteRunner;
  scanHostKey: (machine: GpuMachine) => Promise<SSHHostKeyScanResult>;
  machineSettings: RentalMachineSettings;
  fetch: FetchLike;
  keyStore: ProviderKeyStore;
  runKeygen: RunKeygen;
  onResume?: (listener: () => void) => () => void;
  /** Whether a session is over: finished, failed, cancelled or deleted, and not at work again. */
  taskOver?: (taskId: string) => Promise<boolean>;
  /** Tells the person about a machine a session rented, outside of the Studio. */
  tellPerson?: (taskId: string, alert: StudioAlert) => void;
  imageThumbnail: FilmServiceDeps["imageThumbnail"];
  findProgram: FilmServiceDeps["findProgram"];
}

type Methods = {
  [K in StudioMethodName]: (
    input: StudioMethods[K]["input"],
    request: StudioWindowRequest,
  ) => Promise<StudioMethods[K]["output"]>;
};

export class StudioService implements StudioPart {
  private readonly now: () => number;
  private readonly store: StudioStore;
  private readonly sessions: StudioSessions;
  private readonly films: FilmService;
  private readonly work: ProjectWork;
  private readonly machines: MachineService;
  private readonly rentals: RentalService;
  private readonly servers: ServerAgentService;
  private readonly crew: CrewService;
  private readonly mcp: StudioMcpServer;
  private readonly methods: Methods;
  private startPersonTask: StartPersonTask | null = null;
  private starting: Promise<void> | null = null;
  private startsNow = false;
  /** Parts that still have to start, in their order. */
  private notStarted: Array<[string, StudioPart]> = [];
  private startTries = 0;
  private triedAt = 0;
  private startTimer: NodeJS.Timeout | undefined;
  /** By the id the window got for it. */
  private readonly picked = new Map<string, string>();
  private closing: Promise<void> | null = null;

  constructor(private readonly deps: StudioServiceDeps) {
    this.now = deps.now ?? Date.now;
    this.store = deps.store;
    const base: StudioBase = {
      store: deps.store,
      publish: (change) => this.publish(change),
      now: this.now,
      dataDir: deps.dataDir,
      workspace: (id) => deps.workspaces.get(id),
    };
    this.sessions = new StudioSessions({
      daemon: deps.daemon,
      startPersonTask: async (request, origin) => {
        if (!this.startPersonTask) throw new Error("CoWork OS is still starting. Try again.");
        return this.startPersonTask(request, origin);
      },
      assertAgentAccess: deps.assertAgentAccess,
    });
    this.films = new FilmService({
      ...base,
      imageThumbnail: deps.imageThumbnail,
      findProgram: deps.findProgram,
    });
    this.work = new ProjectWork(base, this.films);
    const activity = new MachineActivity();
    this.machines = new MachineService({
      activity,
      base,
      films: this.films,
      run: deps.run,
      scanHostKey: deps.scanHostKey,
      settings: deps.machineSettings,
      rentalOfMachine: (machineId) => this.rentals.rentalOfMachine(machineId),
      isPastAgreedEnd: (machineId) => this.rentals.isPastAgreedEnd(machineId),
      onJobEnded: async (job, left) => {
        for (const notice of jobEndNotices(job, left)) await this.crew.system(notice);
      },
      onMachinesChanged: () => this.publish({ scope: "machines" }),
    });
    const taskFiles = new TaskFiles(deps.store, deps.run);
    this.rentals = new RentalService({
      ...base,
      taskOver: deps.taskOver,
      tellPerson: deps.tellPerson,
      taskLeft: async (rentalId, machineId, taskId) => {
        const machine = this.machines.machine(machineId);
        if (!machine) throw new Error("That GPU machine is no longer in the list.");
        return taskFiles.left(rentalId, machine, taskId);
      },
      rentalEnded: (rentalId) => taskFiles.forget(rentalId),
      activity,
      fetch: deps.fetch,
      settings: deps.machineSettings,
      unfinishedOn: (machineId) => this.machines.unfinishedOn(machineId),
      lastBusyAt: (machineId) => this.machines.lastBusyAt(machineId),
      idleAt: (machineId) => this.machines.idleAt(machineId),
      leftOn: (machineId) => this.machines.leftOn(machineId),
      activeOn: (machineId) => this.machines.activeOn(machineId),
      progress: (filmId) => this.films.progress(filmId),
      machineMissing: (machineId, at) => this.machines.machineEnded(machineId, at),
      machineEnded: async (machineId, at) => {
        await Promise.all([
          this.machines.machineEnded(machineId, at),
          this.servers.machineEnded(machineId, at),
        ]);
      },
      checkMachine: async (machineId) => {
        await this.machines.check(machineId);
        return this.machines.machines().find((machine) => machine.id === machineId)?.reachable;
      },
      machineReady: (machineId) => this.tellCrewsOf(machineId),
      hasBooted: (machineId) => this.machines.hasBooted(machineId),
      keyStore: deps.keyStore,
      runKeygen: deps.runKeygen,
      ...(deps.onResume ? { onResume: deps.onResume } : {}),
    });
    this.servers = new ServerAgentService(base, this.films, {
      activity,
      run: deps.run,
      machine: (id) => this.machines.machine(id),
      machineList: () => this.machines.list(),
      assertCanStart: (id) => this.machines.assertCanStart(id),
      rentalEndedAt: (id) => this.rentals.rentalEndedAt(id),
      callTool: (call) => this.crew.call(call),
      seatChanged: (seatId) => this.crew.seatChanged(seatId),
      seatWithFilm: (seatId) => this.crew.seatWithFilm(seatId),
    });
    this.crew = new CrewService({
      ...base,
      films: this.films,
      machines: this.machines,
      servers: this.servers,
      sessions: this.sessions,
      rentals: this.rentals,
      notes: this.films,
      onSeatRemoved: (seatId) => this.mcp.revoke(seatId),
    });
    // A session can go on before the window asks for anything, as right after the app's start.
    const call = async (request: StudioToolCall) => {
      await this.start();
      return this.crew.call(request);
    };
    this.mcp = new StudioMcpServer({ call });
    this.methods = this.answers();
    // Machines know their jobs before rentals ask whether the work on one is done, and the crew
    // moves messages on only when everything it may start is there.
    this.notStarted = [
      ["films", this.films],
      ["machines", this.machines],
      ["rentals", this.rentals],
      ["agents on servers", this.servers],
      ["crew", this.crew],
    ];
    // Before `start`, so that a session of the crew that goes on right away has its tools.
    setStudioBridge(
      createStudioBridge({
        crew: {
          call,
          seatForTask: (taskId) => this.crew.seatForTask(taskId),
          briefing: (seat, project) => this.crew.wholeBriefing(seat, project),
        },
        mcp: this.mcp,
      }),
    );
    setTaskRentals(
      createTaskRentals({
        rentals: this.rentals,
        files: taskFiles,
        machine: (id) => this.machines.machine(id),
        start: () => this.start(),
        now: this.now,
      }),
    );
  }

  /** A session's machine on a cloud that ends nothing itself is open: the computer stays awake. */
  rentalNeedsAwake(): boolean {
    return this.rentals.needsAwake();
  }

  /** The window's own way of starting a session. Its handlers are set up after the Studio. */
  setSessionStarter(start: StartPersonTask): void {
    this.startPersonTask = start;
  }

  // ---- Start and end ---------------------------------------------------------------------------

  /**
   * Once, however often it is called; the first request of the window starts it as well. Parts
   * that failed are tried again: a rented machine that nobody watches goes on costing money.
   */
  start(): Promise<void> {
    if (this.closing) return Promise.reject(new Error("CoWork OS is closing."));
    const again =
      this.notStarted.length > 0 &&
      !this.startsNow &&
      this.now() - this.triedAt >= START_AGAIN_FOR_REQUEST_MS;
    if (!this.starting || again) this.starting = this.startParts();
    return this.starting;
  }

  /** For an app that was started without background work: open rentals are watched all the same. */
  async startIfRented(): Promise<void> {
    const rentals = await this.store.listRentals(this.now());
    if (rentals.some(({ state }) => state !== "ended" && state !== "failed")) await this.start();
  }

  private async startParts(): Promise<void> {
    this.startsNow = true;
    this.triedAt = this.now();
    clearTimeout(this.startTimer);
    const failed: Array<[string, StudioPart]> = [];
    for (const [name, part] of this.notStarted) {
      if (this.closing) return;
      try {
        await part.start();
      } catch (error) {
        // The other parts still help; above all a rented machine must stay in sight.
        logger.error(`The Studio's ${name} could not start:`, error);
        failed.push([name, part]);
      }
    }
    this.notStarted = failed;
    this.startsNow = false;
    if (failed.length > 0 && !this.closing) {
      const delay = Math.min(START_AGAIN_MS * 2 ** this.startTries, START_AGAIN_MAX_MS);
      this.startTries += 1;
      this.startTimer = setTimeout(() => void this.start().catch(() => undefined), delay);
      this.startTimer.unref?.();
    }
  }

  close(): Promise<void> {
    this.closing ??= this.closeParts();
    return this.closing;
  }

  private async closeParts(): Promise<void> {
    setStudioBridge(null);
    setTaskRentals(null);
    clearTimeout(this.startTimer);
    // One request or drive without an answer must not hold up the end of the app. What it was
    // about is known again at the next start: rows are written before anything is asked for.
    const close = async (limitMs: number, parts: Record<string, () => Promise<void> | void>) => {
      const open = new Set(Object.keys(parts));
      const all = Object.entries(parts).map(async ([name, end]) => {
        try {
          await end();
        } catch (error) {
          logger.warn(`The Studio's ${name} did not close cleanly:`, error);
        }
        open.delete(name);
      });
      if (!(await within(Promise.all(all), limitMs))) {
        logger.warn(`The Studio's ${[...open].join(" and ")} did not close in time.`);
      }
    };
    await close(CLOSE_MS.starting, { start: () => this.starting?.catch(() => undefined) });
    // Together: the crew waits for starts on a server, and those end when the servers close.
    await close(CLOSE_MS.crew, {
      crew: () => this.crew.close(),
      servers: () => this.servers.close(),
      tools: () => this.mcp.close(),
    });
    await close(CLOSE_MS.machines, {
      rentals: () => this.rentals.close(),
      machines: () => this.machines.close(),
    });
    await close(CLOSE_MS.films, {
      films: () => this.films.close(),
      sessions: () => this.sessions.close(),
    });
  }

  // ---- What the app asks ------------------------------------------------------------------------

  /** Rented machines that go on costing money, from memory: quitting can't wait for an answer. */
  openRentalCost(): RentedMachinesCost | null {
    return this.rentals.openCost();
  }

  /** Called with the app's start: quitting must know of open rentals before anything else runs. */
  readRentals(): Promise<void> {
    return this.rentals.readLedger();
  }

  /** The window that watched a film is gone. */
  async unwatch(): Promise<void> {
    if (this.closing || !this.starting) return;
    this.films.watch(null);
    this.machines.setWatched({ filmId: null, machines: false });
  }

  /** A session was deleted; it may have been one of the crew. */
  sessionDeleted(taskId: string): void {
    if (!this.closing) this.crew.taskDeleted(taskId);
  }

  /**
   * Asked before a workspace is taken out of CoWork. Its films go with it, and a render or an
   * agent on a server would go on with nobody left to stop it or to bring its frames back.
   */
  async workspaceRemoval(workspaceId: string): Promise<StudioWorkspaceRemoval> {
    const [open, archived] = await Promise.all([
      this.store.listFilms(false),
      this.store.listFilms(true),
    ]);
    const films = new Map(
      [...open, ...archived]
        .filter((film) => film.workspaceId === workspaceId)
        .map((film) => [film.id, film.name]),
    );
    if (films.size === 0) return { problem: null, removed: () => undefined };
    const working: string[] = [];
    // Of a machine that is no longer in the list nobody will ever hear again.
    const [jobs, turns] = await Promise.all([
      this.store.listJobs({ openOnly: true }),
      this.store.openTurns(),
    ]);
    for (const { filmId, machineId, name } of jobs) {
      const film = films.get(filmId);
      if (film && this.machines.machine(machineId)) working.push(`the job "${name}" of ${film}`);
    }
    for (const { seatId, machineId } of turns) {
      const seat = await this.store.getSeat(seatId);
      const film = seat && films.get(seat.filmId);
      if (film && this.machines.machine(machineId)) working.push(`@${seat.handle} of ${film}`);
    }
    const more = working.length - 5;
    return {
      problem:
        working.length === 0
          ? null
          : `Projects in this folder still have work on a GPU machine: ${working.slice(0, 5).join(", ")}${more > 0 ? ` and ${more} more` : ""}. Stop it in the Studio first.`,
      removed: () => {
        const ids = new Set(films.keys());
        this.films.forgetFilms(ids);
        this.machines.forgetFilms(ids);
        this.publish({ scope: "films" });
      },
    };
  }

  private publish(change: StudioChange): void {
    if (this.closing) return;
    this.deps.send(STUDIO_IPC_CHANNELS.CHANGED, change);
  }

  // ---- Requests of the window --------------------------------------------------------------------

  /** `input` has passed the schema of its method in `studio-handlers.ts`. */
  async request<K extends StudioMethodName>(
    method: K,
    input: StudioMethods[K]["input"],
    request: StudioWindowRequest,
  ): Promise<StudioMethods[K]["output"]> {
    // Asked for every session that is opened, and only reads the store: that must not start the
    // Studio's work in an app that runs without it.
    if (method !== "seats.ofSession" && method !== "rentals.ofTask") await this.start();
    if (
      "filmId" in input &&
      typeof input.filmId === "string" &&
      (/^(shots|cuts|notes)\./.test(method) ||
        ["jobs.frame", "jobs.sync", "jobs.preview"].includes(method) ||
        (method === "messages.send" && "shotId" in input && input.shotId))
    ) {
      requireFilm(await this.films.project(input.filmId));
    }
    return this.methods[method](input, request);
  }

  private answers(): Methods {
    const { films, crew, machines, rentals, servers } = this;
    return {
      "projects.list": ({ archived }) => this.listProjects(archived),
      "projects.get": ({ projectId }) => this.getProject(projectId),
      "projects.save": (input) => this.saveProject(input),
      "projects.start": (input) => this.startProject(input),
      "items.save": (input) => this.work.save(input),
      "items.remove": ({ projectId, id, revision }) => this.work.remove(projectId, id, revision),
      "outputs.pick": async ({ projectId }, request) => {
        if (!request.pickOutput)
          throw new Error("Open Studio in the desktop app to choose a file.");
        const project = await films.project(projectId);
        const root = await films.projectPath(project);
        const chosen = await request.pickOutput(root);
        if (!chosen) return null;
        const name = outputPath(path.relative(root, chosen).split(path.sep).join("/"));
        await films.pathInProject(project, name);
        return name;
      },
      "outputs.add": (input) => this.work.add(input),
      "outputs.review": (input) => this.work.review(input),
      "outputs.preview": ({ projectId, id }) => this.work.preview(projectId, id),
      "outputs.reveal": async ({ projectId, id }, request) => {
        if (!request.reveal) throw new Error("Open Studio in the desktop app to show this file.");
        request.reveal(await this.work.reveal(projectId, id));
      },
      "jobs.remoteFiles": ({ projectId, jobId }) => servers.jobFiles(projectId, jobId),
      "jobs.pullFiles": async ({ projectId, jobId, paths, replace, reviewId }) => {
        const result = await servers.pullJobFiles(projectId, jobId, paths, replace, reviewId);
        this.publish({ scope: "film", filmId: projectId });
        return result;
      },
      "films.list": ({ archived }) => this.listFilms(archived),
      "films.get": ({ filmId }) => this.getFilm(filmId),
      "films.save": async (input) =>
        requireFilm(await this.saveProject({ ...input, kind: "film" })),
      "films.archive": async ({ filmId, archived }) => {
        await films.archive(filmId, archived);
        crew.filmChanged(filmId);
      },
      "films.pickFolder": (_input, request) => this.pickFolder(request),
      "films.pause": async ({ filmId, paused }, request) => {
        await films.pause(filmId, paused);
        crew.filmChanged(filmId);
        await crew.pauseChanged(filmId, paused, request.permit);
      },
      "films.planStarts": async ({ filmId, on }) => {
        await films.setPlanStarts(filmId, on);
        if (!on) this.sessions.revokeProjectStarts(filmId);
        crew.filmChanged(filmId);
      },
      "films.crewMachines": ({ filmId, machineIds }) => this.setCrewMachines(filmId, machineIds),
      "films.watch": async (input) => {
        films.watch(
          input.filmId && isFilmProject(await films.project(input.filmId)) ? input.filmId : null,
        );
        machines.setWatched(input);
      },

      "shots.detect": ({ filmId }) => films.detect(filmId),
      "shots.save": (input) => films.saveShot(input),
      "shots.saveMany": ({ filmId, shots }) => films.saveShots(filmId, shots),
      "shots.remove": ({ filmId, shotId }) => films.removeShot(filmId, shotId),
      "shots.reorder": ({ filmId, shotIds }) => films.reorderShots(filmId, shotIds),
      "shots.frame": ({ filmId, ...picture }) => films.frame(filmId, picture),

      "seats.add": (input, request) => crew.addSeat(input, request.permit),
      "seats.update": (input) => crew.updateSeat(input),
      "seats.remove": ({ filmId, seatId }) => crew.removeSeat(filmId, seatId),
      "seats.stop": ({ filmId, seatId }) => crew.stopSeat(filmId, seatId),
      "seats.startOver": ({ filmId, seatId }) => crew.startOver(filmId, seatId),
      "seats.deliver": ({ filmId, seatIds }, request) =>
        crew.deliver(filmId, seatIds, request.permit),
      "seats.turns": async ({ filmId, seatId }) =>
        servers.turns((await this.seat(filmId, seatId)).id),
      "seats.updates": async ({ filmId }) => {
        const seats = await this.store.listSeats(filmId, false);
        const updates = await Promise.all(
          seats.map(async (seat) =>
            (await this.updatesOf(seat)).map(({ pictures, sounds, ...update }) => ({
              ...update,
              seatId: seat.id,
              pictures: pictures.map(({ file: _file, ...picture }) => picture),
              ...(sounds ? { sounds: sounds.map(({ others: _others, ...sound }) => sound) } : {}),
            })),
          ),
        );
        return updates
          .flat()
          .sort((a, b) => b.at - a.at)
          .slice(0, UPDATES_SHOWN);
      },
      "seats.picture": async ({ filmId, seatId, pictureId, width }) => {
        const updates = await this.updatesOf(await this.seat(filmId, seatId));
        const picture = updates
          .flatMap(({ pictures }) => pictures)
          .find(({ id }) => id === pictureId);
        if (!picture) return { problem: "The agent has a newer version of this picture." };
        return films.workspacePicture(filmId, picture.file, width, picture.inText);
      },
      "seats.sound": async ({ filmId, seatId, soundId }) => {
        const updates = await this.updatesOf(await this.seat(filmId, seatId));
        const sound = updates.flatMap(({ sounds = [] }) => sounds).find(({ id }) => id === soundId);
        if (!sound) return { problem: "The agent has a newer version of this sound." };
        const answer = await films.workspaceSound(filmId, sound.name, sound.inText);
        if ("url" in answer) return answer;
        for (const { name, inText } of sound.others ?? []) {
          const other = await films.workspaceSound(filmId, name, inText);
          if ("url" in other) return other;
        }
        return answer;
      },
      "seats.ofSession": async ({ taskId }) => {
        const found = await crew.seatForTask(taskId);
        if (!found) return null;
        const { film, seat } = found;
        return { filmId: film.id, filmName: film.name, handle: seat.handle, paused: film.paused };
      },
      "seats.pushFiles": async ({ filmId, seatId, paths }) =>
        servers.pushFiles(await this.seat(filmId, seatId), await films.project(filmId), paths),
      "seats.remoteFiles": async ({ filmId, seatId }) =>
        servers.remoteFiles(await this.seat(filmId, seatId), await films.project(filmId)),
      "seats.pullFiles": async ({ filmId, seatId, paths, replace, reviewId }) => {
        const seat = await this.seat(filmId, seatId);
        const project = await films.project(filmId);
        const result = await servers.pullFiles(seat, project, paths, replace, reviewId);
        if (isFilmProject(project)) {
          films.refreshProgress(filmId);
          this.publish({ scope: "progress", filmId });
        } else this.publish({ scope: "film", filmId });
        return result;
      },

      "messages.send": (input, request) => crew.sendMessage(input, request.permit),
      "messages.picture": async ({ filmId, messageId, name, width }) => {
        const message = await this.store.getMessage(messageId);
        if (message?.filmId !== filmId || !message.pictures?.includes(name)) {
          return { problem: "This picture is not there anymore." };
        }
        return films.workspacePicture(filmId, messagePicturePath(messageId, name), width);
      },
      "messages.older": ({ filmId, beforeSeq }) => crew.olderMessages(filmId, beforeSeq),
      "claims.release": ({ filmId, claimId }) => crew.releaseClaim(filmId, claimId),

      "cuts.add": async ({ filmId, shotId }, request) => {
        const files = await request.pickMedia(await films.projectPath(await films.project(filmId)));
        return files.length > 0 ? films.addCutFiles(filmId, files, shotId) : [];
      },
      "cuts.picture": ({ filmId, cutId, width }) => films.cutPicture(filmId, cutId, width),
      "cuts.detect": ({ filmId }) => films.detectCuts(filmId),
      "cuts.addPaths": ({ filmId, paths, shotId }) => films.addCutPaths(filmId, paths, shotId),
      "cuts.state": ({ filmId, cutId, state, ...seen }) =>
        films.setCutState(filmId, cutId, state, seen),
      "cuts.remove": ({ filmId, cutId }) => films.removeCut(filmId, cutId),
      "notes.save": ({ filmId, ...note }) => films.saveNote(filmId, note),
      "notes.remove": ({ filmId, noteId }) => films.removeNote(filmId, noteId),
      "notes.send": (input, request) => crew.sendNotes(input, request.permit),

      "machines.get": () => this.machinesSnapshot(),
      "machines.check": ({ machineId }) => machines.check(machineId),
      "machines.trust": ({ machineId, fingerprint }) => machines.trust(machineId, fingerprint),
      "machines.dismissAlert": async ({ alertId }) => {
        // The alert of a countdown is its stop button: the machine is kept, not only the alert.
        if (!(await rentals.dismissAlert(alertId))) await machines.dismissAlert(alertId);
      },
      "machines.inClouds": ({ machineId }) => rentals.inClouds(machineId),
      "machines.follow": ({ machineId, cloud, instanceId }) =>
        rentals.follow(machineId, cloud, instanceId),
      "machines.monthLimit": ({ usd }) => rentals.setMonthLimit(usd),

      "jobs.start": (input) => machines.startJob(input, null),
      "jobs.preview": ({ filmId }) => machines.previewCode(filmId),
      "jobs.stop": ({ filmId, jobId }) => machines.stopJob(jobId, filmId),
      "jobs.log": ({ filmId, jobId }) => machines.jobLog(jobId, filmId),
      "jobs.frame": ({ filmId, jobId, width }) => machines.jobFrame(jobId, width, filmId),
      "jobs.sync": ({ filmId, jobId, replace }) => machines.syncJob(jobId, replace, filmId),
      "jobs.again": ({ filmId, jobId }) => machines.againJob(jobId, filmId),

      "clouds.saveKey": ({ cloud, key }) => rentals.saveKey(cloud, key),
      "clouds.removeKey": ({ cloud }) => rentals.removeKey(cloud),
      "clouds.offers": () => rentals.offers(),
      "clouds.sshKeys": async () => rentals.sshKeyCandidates(),
      "clouds.setSshKey": async ({ cloud, from }, request) => {
        if (from === "own") return rentals.setSshKey(cloud, null);
        if (from === "file") {
          const file = await request.pickKeyFile?.();
          return file ? rentals.setSshKey(cloud, file) : null;
        }
        const found = rentals.sshKeyCandidates().find((one) => one.machineId === from.machineId);
        if (!found) throw new Error("That GPU machine has no key file any more.");
        return rentals.setSshKey(cloud, found.file);
      },
      "rentals.ofTask": ({ taskId }) => rentals.ofTask(taskId),
      "rentals.rent": (input) => rentals.rent(input),
      "rentals.reviewEnd": ({ rentalId }) => rentals.reviewEnd(rentalId),
      "rentals.end": ({ rentalId, confirmation }) => rentals.end(rentalId, confirmation),
      "rentals.update": (input) => rentals.update(input),
      "rentals.forget": ({ rentalId }) => rentals.forget(rentalId),

      "accounts.save": (input) => servers.saveAccount(input),
      "accounts.remove": ({ accountId }) => servers.removeAccount(accountId),
      "accounts.check": ({ accountId }) => servers.checkAccount(accountId),
      "accounts.signIn": ({ accountId }) => servers.signInCommand(accountId),
    };
  }

  private async listProjects(archived: boolean): Promise<StudioProjectSummary[]> {
    const [projects, recent] = await Promise.all([
      this.store.listFilms(archived),
      this.machines.jobs({ since: this.now() }),
    ]);
    return Promise.all(
      projects.map(async (project) => {
        const [crew, counts] = await Promise.all([
          this.crew.counts(project.id),
          this.store.workCounts(project.id),
        ]);
        const shared = {
          ...crew,
          ...counts,
          runningJobs: recent.filter((job) => job.filmId === project.id && isRunning(job)).length,
        };
        if (isFilmProject(project)) {
          return { ...(await this.films.listing(project)), ...shared };
        }
        return {
          ...project,
          ...shared,
          workspaceName: (await this.deps.workspaces.get(project.workspaceId))?.name ?? "",
        };
      }),
    );
  }

  private async getProject(projectId: string): Promise<StudioProjectSnapshot> {
    const project = await this.films.project(projectId);
    const serverFolder = workFolderFor(projectId);
    const [items, outputs, shared] = await Promise.all([
      this.store.listItems(projectId),
      this.store.listOutputs(projectId),
      this.participants(projectId),
    ]);
    if (isFilmProject(project)) {
      const { film, workspaceName, workspacePath, ...media } = await this.films.get(projectId);
      return {
        serverFolder,
        project: film,
        workspaceName,
        workspacePath,
        items,
        outputs,
        media,
        ...shared,
      };
    }
    const workspace = await this.deps.workspaces.get(project.workspaceId);
    return {
      serverFolder,
      project,
      workspaceName: workspace?.name ?? "",
      workspacePath: workspace?.path ?? "",
      items,
      outputs,
      media: null,
      ...shared,
    };
  }

  private async listFilms(archived: boolean): Promise<StudioFilmSummary[]> {
    const [listed, recent] = await Promise.all([
      this.films.list(archived),
      this.machines.jobs({ since: this.now() }),
    ]);
    return Promise.all(
      listed.map(async (film) => {
        return {
          ...film,
          ...(await this.crew.counts(film.id)),
          runningJobs: recent.filter((job) => job.filmId === film.id && isRunning(job)).length,
        };
      }),
    );
  }

  private async getFilm(filmId: string): Promise<StudioFilmSnapshot> {
    // First on its own, so that a film that is gone gives one clear answer.
    const parts = await this.films.get(filmId);
    return { ...parts, ...(await this.participants(filmId)) };
  }

  private async participants(filmId: string) {
    const [seats, messages, claims, jobs] = await Promise.all([
      this.crew.seats(filmId),
      this.crew.messages(filmId),
      this.crew.claims(filmId),
      this.machines.jobs({ filmId, limit: FILM_JOBS_SHOWN }),
    ]);
    const planProviders = this.sessions.planProviders();
    return { seats, messages, claims, jobs, planProviders };
  }

  /**
   * The folder's own workspace or the one around it. Outside of all of them it becomes a
   * workspace when the film is saved, not while the person may still choose another folder.
   */
  private async pickFolder(
    request: StudioWindowRequest,
  ): Promise<StudioMethods["films.pickFolder"]["output"]> {
    const folder = await request.pickFolder();
    if (!folder) return null;
    const found = await this.films.locateFolder(folder, await this.deps.workspaces.list());
    if (found) return found;
    this.deps.workspaces.check(folder);
    const workspaceId = randomUUID();
    this.picked.set(workspaceId, folder);
    if (this.picked.size > MAX_PICKED) {
      const [oldest] = this.picked.keys();
      this.picked.delete(oldest);
    }
    const name = path.basename(folder).slice(0, STUDIO_LIMITS.name);
    return { workspaceId, workspaceName: name, folder: "", suggestedName: name };
  }

  private async saveProject(input: StudioProjectInput): Promise<StudioProject> {
    const save = (value: StudioProjectInput) =>
      value.kind === "film" ? this.films.save(value) : this.films.saveProject(value);
    const picked = input.id ? undefined : this.picked.get(input.workspaceId);
    if (!picked) return save(input);
    // Saving again after a mistake in the form finds the workspace that is there by now.
    const place = await this.placeOf(picked);
    return save({
      ...input,
      workspaceId: place.workspaceId,
      folder: [place.folder, input.folder].filter(Boolean).join("/"),
    });
  }

  /** A folder's place in the workspace that holds it, which is made when there is none. */
  private async placeOf(folder: string): Promise<{ workspaceId: string; folder: string }> {
    const workspace = await this.deps.workspaces.create(folder);
    const place = await this.films.locateFolder(folder, [workspace]);
    return { workspaceId: workspace.id, folder: place?.folder ?? "" };
  }

  private async startProject({
    kind,
    name,
    brief,
    place,
  }: StudioProjectStart): Promise<StudioProject> {
    // Before a folder is made that nothing would use.
    await this.films.assertRoom();
    const at =
      place ?? (await this.placeOf(await makeProjectFolder(this.deps.projectsFolder, name)));
    const fields = { name, brief, workspaceId: at.workspaceId, folder: at.folder };
    return this.saveProject(
      kind === "film" ? { ...fields, ...NEW_FILM_PICTURE, kind } : { ...fields, kind },
    );
  }

  private async setCrewMachines(filmId: string, machineIds: string[]): Promise<void> {
    const film = await this.films.project(filmId);
    const known = new Set(this.machines.list().map((machine) => machine.id));
    // One that was taken off the list since simply drops out; any other unknown id is a mistake.
    if (machineIds.some((id) => !known.has(id) && !film.crewMachineIds.includes(id))) {
      throw new Error("That GPU machine is no longer in the list.");
    }
    await this.films.setCrewMachines(
      filmId,
      machineIds.filter((id) => known.has(id)),
    );
    for (const id of machineIds) {
      if (!film.crewMachineIds.includes(id)) await this.tellCrewOf(filmId, id);
    }
  }

  /** One that still starts is told of once it is ready (`tellCrewsOf`): nobody can use it yet. */
  private async tellCrewOf(filmId: string, machineId: string): Promise<void> {
    const machine = this.machines.machine(machineId);
    const rental = this.rentals.rentalOfMachine(machineId);
    if (!machine || (rental && rental.state !== "ready")) return;
    // The machine is open already, so a message that fails must not look like a failed change.
    await this.crew.machineOpened(filmId, machine.name).catch((error) => {
      logger.warn("The crew could not be told about a machine:", error);
    });
  }

  private async tellCrewsOf(machineId: string): Promise<void> {
    for (const film of await this.store.listFilms(false)) {
      if (film.crewMachineIds.includes(machineId)) await this.tellCrewOf(film.id, machineId);
    }
  }

  private async seat(filmId: string, seatId: string): Promise<StoredSeat> {
    const seat = await this.store.getSeat(seatId);
    if (!seat || seat.filmId !== filmId || seat.removedAt !== undefined) {
      throw new Error("This agent is no longer in the crew.");
    }
    return seat;
  }

  private async updatesOf(seat: StoredSeat): Promise<SessionUpdate[]> {
    if (seat.runtime.kind === "server") return updatesOfTurns(await this.servers.turns(seat.id));
    return seat.taskId ? this.sessions.updates(seat.taskId) : [];
  }

  private async machinesSnapshot(): Promise<StudioMachinesSnapshot> {
    const { machines, rentals, servers } = this;
    const [accounts, rented, clouds, jobs, costs, limit] = await Promise.all([
      servers.accounts(),
      rentals.rentals(),
      rentals.clouds(),
      machines.jobs({ since: this.now() - DAY_MS }),
      rentals.costs(),
      rentals.monthLimit(),
    ]);
    const alerts = [
      ...rentals.alerts().filter((alert) => !machines.isDismissed(alert.id)),
      ...machines.alerts(),
    ].sort((a, b) => LEVELS[a.level] - LEVELS[b.level] || b.at - a.at);
    return {
      machines: machines.machines(),
      accounts,
      rentals: rented,
      clouds,
      alerts,
      jobs,
      ...costs,
      ...(limit === undefined ? {} : { monthLimitUsd: limit }),
    };
  }
}

const LEVELS: Record<StudioAlert["level"], number> = { urgent: 0, warning: 1, info: 2 };

const isRunning = (job: StudioJob) =>
  job.state === "starting" || job.state === "running" || job.state === "unreachable";
