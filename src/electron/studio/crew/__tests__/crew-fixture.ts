/** A crew over the real store in memory, with fakes for sessions, servers, films and machines. */
import * as path from "node:path";
import Database from "better-sqlite3";
import { requireFilm, serverSignInKey } from "../../../../shared/studio";
import type { GpuMachine } from "../../../../shared/gpu-machines";
import type {
  StudioChange,
  StudioFilm,
  StudioJob,
  StudioJobInput,
  StudioRuntime,
  StudioSeat,
  StudioSeatState,
  StudioServerAccount,
} from "../../../../shared/studio";
import {
  type CrewRental,
  type FilmPort,
  type MachinePort,
  PersonPermit,
  type ServerAgentPort,
  type SessionPort,
  type StoredTurn,
  type StudioStore,
} from "../../contracts";
import { NamedMutexManager } from "../../../security/concurrency";
import { STUDIO_SCHEMA } from "../../store/studio-schema";
import { StudioSqlStore } from "../../store/studio-sql";
import { type CrewDeps, CrewService } from "../crew-service";

export const PROVIDER: StudioRuntime = { kind: "provider", providerType: "openai", modelKey: "m" };
export const CLAUDE_CODE: StudioRuntime = { kind: "claude_code" };
export const SERVER: StudioRuntime = { kind: "server", accountId: "acc", access: "edit" };
export const permitFor = (seatId: string) => new PersonPermit(seatId);

type Handed = { taskId: string; text: string; messageId: string; fromAgents?: boolean };

export function createCrew(overrides: Partial<CrewDeps> = {}) {
  const db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  db.exec("CREATE TABLE workspaces (id TEXT PRIMARY KEY)");
  db.exec("INSERT INTO workspaces VALUES ('ws')");
  db.exec(STUDIO_SCHEMA);
  const sql = new StudioSqlStore(db);
  const store = new Proxy({} as StudioStore, {
    // A test can put its own answer in place of one method.
    get:
      (replaced, name: string) =>
      async (...args: unknown[]) => {
        await Promise.resolve();
        const own = Reflect.get(replaced, name) as ((...input: unknown[]) => unknown) | undefined;
        if (own) return own(...args);
        return (sql as unknown as Record<string, (...input: unknown[]) => unknown>)[name](...args);
      },
  });

  const film: StudioFilm = {
    id: "film",
    workspaceId: "ws",
    name: "Foundry",
    brief: "A town at noon.",
    folder: "",
    fps: 24,
    width: 1920,
    height: 1080,
    paused: false,
    crewMachineIds: [],
    createdAt: 1,
    updatedAt: 1,
  };
  sql.putFilm(film);
  const account: StudioServerAccount = {
    id: "acc",
    program: "codex",
    machineId: "m1",
    machineName: "Lambda 1",
    label: "Work",
    configDir: "",
    status: { checkedAt: 1, signedIn: true },
  };
  sql.putAccount(account);

  const states = new Map<string, StudioSeatState>();
  const listeners = new Set<(taskId: string) => void>();
  const writeListeners = new Set<(taskId: string, afterTurn: boolean) => void>();
  /** Sessions with a message that comes at their next step. */
  const queued = new Set<string>();
  const created: Array<Parameters<SessionPort["create"]>[0] & { taskId: string }> = [];
  const admitted = new Set<string>();
  const sent: Handed[] = [];
  const woken: Handed[] = [];
  /** What running turns were told; `read` says whether one read it before its end. */
  const told: Array<{ taskId: string; text: string; read: (read: boolean) => void }> = [];
  /** Sessions whose program takes no message during a turn. */
  const deaf = new Set<string>();
  /** Sessions whose turn only waits for its own background commands. */
  const waitingTurns = new Set<string>();
  // Pending and running sessions both look busy, but only a real start leaves a receipt.
  const linkSession = async (input: Parameters<SessionPort["create"]>[0]) => {
    input.permit?.spend(input.seatId);
    const taskId = `task-${created.length + 1}`;
    created.push({ ...input, taskId });
    states.set(taskId, "working");
    await input.onCreated?.(taskId);
    return { taskId };
  };
  const sessions: SessionPort = {
    async create(input) {
      const { taskId } = await linkSession(input);
      admitted.add(taskId);
      return { taskId };
    },
    acceptedOpening(taskId, messageId) {
      return messageId === undefined
        ? admitted.has(taskId)
        : sent.some((entry) => entry.taskId === taskId && entry.messageId === messageId);
    },
    async sendAsPerson({ permit, seatId, beforeSend, ...rest }) {
      permit.spend(seatId);
      if (beforeSend) await beforeSend(rest.messageId);
      sent.push(rest);
    },
    async wake(input) {
      woken.push(input);
    },
    state: async (taskId) => (states.has(taskId) ? { state: states.get(taskId)! } : null),
    async stop(taskId) {
      states.set(taskId, "stopped");
    },
    tellTurn: (taskId, text, onlyIfItWaits) =>
      deaf.has(taskId) || (onlyIfItWaits && !waitingTurns.has(taskId))
        ? null
        : new Promise((read) => void told.push({ taskId, text, read })),
    messageWaits: (taskId) => queued.has(taskId),
    onChanged(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    onPersonWrote(listener) {
      writeListeners.add(listener);
      return () => writeListeners.delete(listener);
    },
    planProviders: () => [],
    updates: () => [],
    currentRuntime: (taskId) => {
      const runtime = sql.seatByTask(taskId)?.runtime;
      return runtime && runtime.kind !== "server" ? runtime : null;
    },
    describe: async (runtime) => ({ label: runtime.kind, icon: runtime.kind }),
  };

  const turns: Array<{ seatId: string; prompt: string }> = [];
  const serverStates = new Map<string, StudioSeatState>();
  const servers = {
    accounts: async () => [account],
    runtimeLabel: async () => "Codex on Lambda 1",
    seatState: async (seatId: string) => ({ state: serverStates.get(seatId) ?? "new" }),
    async startTurn(input: Parameters<ServerAgentPort["startTurn"]>[0]) {
      input.permit.spend(input.seat.id);
      turns.push({ seatId: input.seat.id, prompt: input.prompt });
      const turn: StoredTurn = {
        id: `turn-${turns.length}`,
        seatId: input.seat.id,
        filmId: "film",
        machineId: "m1",
        remoteJobId: `job-${turns.length}`,
        prompt: input.prompt,
        state: "running",
        startedAt: Date.now() + turns.length,
        linesRead: 0,
      };
      sql.putTurn(turn);
      return turn as never;
    },
    stopTurn: async (seatId: string) => void serverStates.set(seatId, "stopped"),
  } as unknown as ServerAgentPort;

  const cuts: Array<Parameters<FilmPort["addCut"]>[0]> = [];
  const filmLocks = new NamedMutexManager();
  /** Names of the pictures that were kept, by message. */
  const savedPictures = new Map<string, string[]>();
  const films: FilmPort = {
    async project(id) {
      const found = sql.getFilm(id);
      if (!found) throw new Error("This film is gone.");
      return found;
    },
    projectPath: async () => "/films/foundry",
    async pathInProject(_film, relative) {
      const full = path.resolve("/films/foundry", relative);
      if (full !== "/films/foundry" && !full.startsWith("/films/foundry/"))
        throw new Error("This path must be inside the film's folder.");
      return full;
    },
    async savePictures(_film, messageId, pictures) {
      const names = pictures.map((_picture, index) => `picture-${index + 1}.png`);
      savedPictures.set(messageId, names);
      return names;
    },
    removePictures: async (_film, messageId) => void savedPictures.delete(messageId),
    picturePaths: async (_film, messageId, names) =>
      names.map((name) => `/films/uploads/${messageId}/${name}`),
    workspacePicture: async () => ({ problem: "none" }),
    shotByCode: async (filmId, code) =>
      sql.listShots(filmId).find((shot) => shot.code === code) ?? null,
    progress: async (filmId) =>
      sql.listShots(filmId).map((shot) => ({
        shotId: shot.id,
        done: 96,
        total: 144,
        first: 0,
        last: 98,
        gaps: [[10, 12]],
        gapCount: 1,
        empty: 0,
        coverage: [],
      })),
    refreshProgress: () => {},
    exclusively: (filmId, run) => filmLocks.withLock(filmId, run),
    async addCut(input) {
      const shots = sql.listShots(input.film.id);
      await input.check?.(shots.find((shot) => shot.id === input.shotId) ?? null);
      cuts.push(input);
      return {
        id: "cut",
        filmId: input.film.id,
        shotId: input.shotId,
        path: input.path,
        label: input.label,
        fromSeatId: input.fromSeatId,
        state: "new",
        createdAt: 1,
      };
    },
    picture: async () => ({ problem: "none" }),
  };

  const started: Array<{ input: StudioJobInput; by: string | null }> = [];
  const jobs: StudioJob[] = [];
  const stopped: string[] = [];
  const gpu: GpuMachine[] = [
    { id: "m1", name: "Lambda 1", host: "a" },
    { id: "m2", name: "Private box", host: "b" },
  ];
  const machines = {
    list: () => gpu,
    machine: (id: string) => gpu.find((entry) => entry.id === id),
    machines: () => [],
    jobs: async () => jobs,
    async startJob(input: StudioJobInput, by: string | null) {
      started.push({ input, by });
      return { id: "job-12345678", name: input.name, machineName: "Lambda 1" } as StudioJob;
    },
    stopJob: async (id: string) => void stopped.push(id),
    jobLog: async () => ({ log: "Fra:1", bytes: 5 }),
  } as unknown as MachinePort;

  /** Machines rented for the film, as the crew may know them. */
  const rentals: CrewRental[] = [];
  const changes: StudioChange[] = [];
  /** The messages the open notes were marked with. */
  const marked: string[] = [];
  const deps: CrewDeps = {
    store,
    publish: (change) => void changes.push(change),
    now: () => Date.now(),
    dataDir: "/data",
    workspace: async () => ({ id: "ws", name: "Films", path: "/films/foundry" }),
    films,
    machines,
    servers,
    sessions,
    rentals: { forCrew: () => rentals },
    notes: {
      sendOpenNotes: (filmId, _cutId, send) =>
        filmLocks.withLock(filmId, async () => {
          const message = await send({ text: "0:12.08 too dark", shotId: null });
          marked.push(message.id);
          return message;
        }),
    },
    ...overrides,
  };
  const crew = new CrewService(deps);

  return {
    crew,
    deps,
    sql,
    db,
    film,
    states,
    serverStates,
    created,
    linkSession,
    sent,
    woken,
    told,
    deaf,
    waitingTurns,
    turns,
    cuts,
    started,
    stopped,
    jobs,
    rentals,
    marked,
    changes,
    changed: (taskId: string) => listeners.forEach((listener) => listener(taskId)),
    /** The person writes to an agent in its own session. */
    queued,
    wrote: (taskId: string, afterTurn = false) =>
      writeListeners.forEach((listener) => listener(taskId, afterTurn)),
    setFilm: (change: Partial<StudioFilm>) =>
      sql.putFilm({ ...requireFilm(sql.getFilm("film")!), ...change }),
    /** An agent with a session that is idle, unless said otherwise. */
    async seat(
      handle: string,
      runtime: StudioRuntime = PROVIDER,
      state: StudioSeatState = "idle",
    ): Promise<StudioSeat> {
      const seat = await crew.addSeat(
        {
          filmId: "film",
          handle,
          role: `Does ${handle}`,
          runtime,
          ...(runtime.kind === "server" ? { expectedServerSignIn: serverSignInKey(account) } : {}),
          firstMessage: "",
        },
        permitFor,
      );
      if (runtime.kind === "server") {
        serverStates.set(seat.id, state);
        return seat;
      }
      const taskId = `task-${handle}`;
      sql.putSeat({ ...sql.getSeat(seat.id)!, taskId });
      states.set(taskId, state);
      return { ...seat, taskId };
    },
    savedPictures,
    say: (from: StudioSeat, to: string[], body: string) =>
      crew.call({ seatId: from.id, tool: "studio_send", input: { to, body } }),
    systemLines: () =>
      sql
        .listMessages("film", null, 200)
        .filter((message) => message.kind === "system")
        .map((message) => message.body),
    async close() {
      await crew.close();
      db.close();
    },
  };
}
