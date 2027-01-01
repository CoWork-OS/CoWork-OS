/**
 * Agents that work on the person's own Linux servers, in the program and with the account the
 * person signed in there. A turn is a job on the server: it goes on when the connection breaks
 * and when CoWork is closed, and CoWork catches up later from the program's own output.
 *
 * Every turn spends a permit: a `PersonPermit`, which only a click in the window makes, or a
 * `ProjectPermit`, for a message in a project where the person allowed messages to start agents.
 * CoWork never moves an agent to another account.
 */
import { createHmac, randomBytes, randomUUID } from "crypto";
import * as fs from "fs/promises";
import * as path from "path";
import { z } from "zod";
import { isFilmProject } from "../../../shared/studio";
import { ProjectWork } from "../projects/project-work";
import { assertAvailable } from "../store/claim-targets";
import { findShot, readToolInput } from "../crew/tool-input";
import type { GpuMachine } from "../../../shared/gpu-machines";
import type {
  StudioProject,
  StudioPullResult,
  StudioRemoteFiles,
  StudioRuntime,
  StudioSeatState,
  StudioServerAccount,
  StudioServerAccountInput,
  StudioTurn,
} from "../../../shared/studio";
import {
  createJobId,
  readJobStatus,
  startJob,
  stopJob,
  workFolderFor,
} from "../../gpu-machines/remote";
import { machineScript, type RemoteRunner } from "../../gpu-machines/ssh";
import { AsyncMutex } from "../../security/concurrency";
import { createLogger } from "../../utils/logger";
import type {
  FilmPort,
  PersonPermit,
  ProjectPermit,
  ServerAgentPort,
  StoredAccount,
  StoredSeat,
  StoredTurn,
  StudioBase,
  StudioPart,
  StudioToolCall,
  StudioToolResult,
} from "../contracts";
import { accountFromInput, checkProgram, readReply, signInCommand } from "./accounts";
import type { MachineActivity } from "../machines/machine-activity";
import { conversationToGoOn } from "./conversation";
import { filmPlace, ServerFilmFiles, type FilmPlace } from "./film-files";
import {
  FOLLOWER_TIMING,
  MachineFollower,
  type FollowerListener,
  type FollowerTiming,
  type TurnEnd,
} from "./follower";
import { TurnMailbox } from "./mailbox";
import { OpenTurn, type TurnOutcome } from "./open-turn";
import { explain, type ProblemPlace } from "./problems";
import { studioCommand, STUDIO_NOTE, STUDIO_WRAPPER } from "./studio-command";
import { PROGRAM_NAMES } from "./turn-events";
import {
  INTERRUPT_TURN,
  launchCommand,
  LAUNCH_TURN,
  PREPARE_TURN,
  RUN_PYTHON,
  turnArguments,
  type TurnPlan,
} from "./turn-script";

const log = createLogger("StudioServers");

/** Longest a turn may take, waiting for messages and renders included. */
const TURN_LIMIT_SECONDS = 24 * 60 * 60;
const PREPARE_TIMEOUT_MS = 90_000;
const TURNS_SHOWN = 40;
/** When a turn that could not be picked up at the start is tried again. */
const RESUME_AGAIN_MS = 30_000;
const MAX_PROMPT_BYTES = 1024 * 1024;
const MODEL_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:/[\]-]{0,99}$/;

type ServerRuntime = Extract<StudioRuntime, { kind: "server" }>;

export interface ServerAgentLinks {
  activity: MachineActivity;
  run: RemoteRunner;
  machine: (id: string) => GpuMachine | undefined;
  machineList: () => GpuMachine[];
  /** A closing machine can still have outstanding results, but cannot take new work. */
  assertCanStart: (machineId: string) => void;
  /** Checked at startup too. Null means missing from the provider but not confirmed gone. */
  rentalEndedAt?: (machineId: string) => number | null | undefined;
  /** Ends in the crew's one place for tool calls; the seat comes from the signed request. */
  callTool: (call: StudioToolCall) => Promise<StudioToolResult>;
  seatChanged: (seatId: string) => void;
  seatWithFilm: (seatId: string) => Promise<{ seat: StoredSeat; film: StudioProject } | null>;
}

export interface ServerAgentTiming {
  follower: FollowerTiming;
  /** How long a lost connection may take to come back before it is shown. */
  reconnectShownMs: number;
  /** Seconds the program gets to end its turn before it is ended the hard way. */
  interruptSeconds: number;
  /** Seconds the studio command waits for a connection. */
  commandGraceSeconds: number;
}

const DEFAULT_TIMING: ServerAgentTiming = {
  follower: FOLLOWER_TIMING,
  reconnectShownMs: 8_000,
  interruptSeconds: 12,
  commandGraceSeconds: 12,
};

interface Connection {
  follower: MachineFollower;
  /** Shown as lost. */
  lost: boolean;
  problem?: string;
  timer?: NodeJS.Timeout;
}

const prepareSchema = z.object({
  ok: z.boolean(),
  problem: z.string().optional(),
  detail: z.string().optional(),
  launcher: z.string().optional(),
  turn: z.string().optional(),
});

/** The turn certainly did not start, and why. */
class NotStarted extends Error {}

const isOpen = (turn: StoredTurn) => turn.state === "starting" || turn.state === "running";

const sameSignIn = (a: StoredAccount, b: StoredAccount) =>
  a.machineId === b.machineId && a.program === b.program && a.configDir === b.configDir;

export class ServerAgentService implements ServerAgentPort, StudioPart {
  /** Open turns by seat; null while one is being created. */
  private readonly open = new Map<string, OpenTurn | null>();
  /** Stops received before the opening row is ready to hold its AbortController. */
  private readonly cancelledStarts = new Set<string>();
  private readonly connections = new Map<string, Connection>();
  private readonly checks = new Map<string, Promise<StudioServerAccount>>();
  /** Serialize read-modify-write only. A slow check on a server never holds this lock. */
  private readonly accountWrites = new AsyncMutex();
  /** Work that goes on after a call returned, such as writing down the end of a turn. */
  private readonly background = new Set<Promise<unknown>>();
  private readonly timers = new Set<NodeJS.Timeout>();
  private readonly closing = new AbortController();
  private readonly files: ServerFilmFiles;
  private readonly work: ProjectWork;
  private readonly timing: ServerAgentTiming;
  private secret: Promise<Buffer> | null = null;
  /** Tells this CoWork from another one on the same server. Known once the secret was read. */
  private clientId = "";

  constructor(
    private readonly base: StudioBase,
    films: FilmPort,
    private readonly links: ServerAgentLinks,
    timing: Partial<ServerAgentTiming> = {},
  ) {
    this.timing = { ...DEFAULT_TIMING, ...timing };
    this.work = new ProjectWork(base, films);
    this.files = new ServerFilmFiles({ run: links.run, films, dataDir: base.dataDir });
  }

  // ---- Start and end of CoWork ---------------------------------------------------------------

  /** Picks up the turns that went on while CoWork was closed. */
  async start(): Promise<void> {
    // Files that were being copied when CoWork ended are asked for again, never continued.
    await fs.rm(path.join(this.base.dataDir, "incoming"), { recursive: true, force: true });
    for (const stored of await this.base.store.openTurns()) {
      await this.pickUp(stored);
    }
  }

  /** Tried until it works: without it the turn would count as working for ever. */
  private async pickUp(stored: StoredTurn): Promise<void> {
    try {
      await this.resume(stored);
    } catch (error) {
      if (this.closing.signal.aborted) return;
      log.warn("Could not pick up a turn on a server:", error);
      const timer = setTimeout(() => {
        this.timers.delete(timer);
        this.later(
          (async () => {
            const turns = await this.base.store.openTurns();
            const still = turns.find((turn) => turn.id === stored.id);
            if (still && !this.open.has(still.seatId)) await this.pickUp(still);
          })(),
        );
      }, RESUME_AGAIN_MS);
      timer.unref?.();
      this.timers.add(timer);
    }
  }

  async close(): Promise<void> {
    this.closing.abort();
    for (const timer of this.timers) clearTimeout(timer);
    for (const connection of this.connections.values()) clearTimeout(connection.timer);
    const turns = [...this.open.values()].filter((turn) => turn !== null);
    for (const turn of turns) {
      turn.launching.abort();
      // Before any waiting: "CoWork is closing" must not become the answer to a request that is
      // asked again after the next start.
      turn.mailbox.abort();
    }
    await Promise.all([...this.connections.values()].map(({ follower }) => follower.close()));
    await Promise.all(turns.flatMap((turn) => [turn.mailbox.close(), turn.launched]));
    await Promise.allSettled(this.background);
  }

  private async resume(stored: StoredTurn): Promise<void> {
    const seat = await this.base.store.getSeat(stored.seatId);
    const account =
      seat?.runtime.kind === "server" ? await this.findAccount(seat.runtime.accountId) : undefined;
    const turn = await this.openTurn(stored, account);
    turn.restore(await this.base.store.turnEvents(stored.id));
    // Picked up by "stop" in the meantime, or CoWork closes.
    if (this.open.has(stored.seatId) || this.closing.signal.aborted) return;
    this.open.set(stored.seatId, turn);
    const endedAt = this.links.rentalEndedAt?.(stored.machineId);
    if (typeof endedAt === "number") await this.machineEnded(stored.machineId, endedAt);
    else this.follow(turn);
  }

  private later(work: Promise<unknown>): void {
    const tracked = work
      .catch((error: unknown) => log.warn("Work for an agent on a server failed:", error))
      .finally(() => this.background.delete(tracked));
    this.background.add(tracked);
  }

  // ---- Accounts ------------------------------------------------------------------------------

  async accounts(): Promise<StudioServerAccount[]> {
    return (await this.base.store.listAccounts()).map((account) => this.shownAccount(account));
  }

  async saveAccount(input: StudioServerAccountInput): Promise<StudioServerAccount> {
    return this.accountWrites.withLock(async () => {
      const accounts = await this.base.store.listAccounts();
      const account = accountFromInput(input, accounts, this.links.machine);
      const before = accounts.find((entry) => entry.id === account.id);
      const moved = before && !sameSignIn(before, account);
      if (moved) await this.assertNoLinkedAgent(account.id);
      if (!before || moved) this.links.assertCanStart(account.machineId);
      await this.base.store.putAccount(account);
      if (moved) this.checks.delete(account.id);
      this.base.publish({ scope: "machines" });
      return this.shownAccount(account);
    });
  }

  /** An idle agent can still resume its conversation, including after a project is restored. */
  private async assertNoLinkedAgent(accountId: string): Promise<void> {
    this.assertUnused(accountId);
    for (const archived of [false, true]) {
      for (const project of await this.base.store.listFilms(archived)) {
        const seats = await this.base.store.listSeats(project.id, false);
        if (
          seats.some(({ runtime }) => runtime.kind === "server" && runtime.accountId === accountId)
        ) {
          throw new Error(
            "A project agent uses this sign-in. Add a new sign-in to change the machine, program or account folder.",
          );
        }
      }
    }
  }

  /** Forgets the entry here. The sign-in on the server stays as it is. */
  async removeAccount(accountId: string): Promise<void> {
    await this.accountWrites.withLock(async () => {
      this.assertUnused(accountId);
      await this.base.store.deleteAccount(accountId);
      this.checks.delete(accountId);
      this.base.publish({ scope: "machines" });
    });
  }

  checkAccount(accountId: string): Promise<StudioServerAccount> {
    const running = this.checks.get(accountId);
    if (running) return running;
    const current = (): boolean => this.checks.get(accountId) === check;
    const check = this.checkNow(accountId, current).finally(() => {
      if (current()) this.checks.delete(accountId);
    });
    this.checks.set(accountId, check);
    return check;
  }

  private async checkNow(accountId: string, current: () => boolean): Promise<StudioServerAccount> {
    const account = await this.requireAccount(accountId);
    const machine = this.requireMachine(account);
    const { installed, version } = account.status;
    const found = await checkProgram(this.links.run, machine, account, this.closing.signal).catch(
      (error: unknown) => ({
        // Nothing is known about the sign-in now; what is installed there hardly changed.
        ...(installed === undefined ? {} : { installed }),
        ...(version === undefined ? {} : { version }),
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    this.closing.signal.throwIfAborted();
    return this.accountWrites.withLock(async () => {
      const now = await this.requireAccount(accountId);
      if (!current() || !sameSignIn(now, account)) return this.shownAccount(now);
      const checked = { ...now, status: { ...found, checkedAt: this.base.now() } };
      await this.base.store.putAccount(checked);
      this.base.publish({ scope: "machines" });
      return this.shownAccount(checked);
    });
  }

  async signInCommand(accountId: string): Promise<{ command: string }> {
    const account = await this.requireAccount(accountId);
    return { command: signInCommand(account, this.requireMachine(account)) };
  }

  async runtimeLabel(runtime: ServerRuntime): Promise<string> {
    const account = await this.findAccount(runtime.accountId);
    if (!account) return "Program on a server · sign-in removed";
    return `${PROGRAM_NAMES[account.program]} on ${this.machineName(account.machineId)} · ${account.label}`;
  }

  private shownAccount(account: StoredAccount): StudioServerAccount {
    const machine = this.links.machine(account.machineId);
    if (!machine)
      return {
        ...account,
        machineName: "a removed machine",
        machineMissing: true,
        status: { error: "This machine is no longer in CoWork OS. Choose another sign-in." },
      };
    return { ...account, machineName: machine.name };
  }

  private machineName(id: string): string {
    return this.links.machine(id)?.name ?? "a removed machine";
  }

  private async findAccount(id: string): Promise<StoredAccount | undefined> {
    return (await this.base.store.listAccounts()).find((account) => account.id === id);
  }

  private async requireAccount(id: string): Promise<StoredAccount> {
    const account = await this.findAccount(id);
    if (!account)
      throw new Error("This sign-in was removed. Add the agent again with another one.");
    return account;
  }

  private requireMachine(account: Pick<StoredAccount, "machineId">): GpuMachine {
    const machine = this.links.machine(account.machineId);
    if (!machine) throw new Error("The machine of this sign-in is no longer in CoWork OS's list.");
    return machine;
  }

  private assertUnused(accountId: string): void {
    for (const turn of this.open.values()) {
      if (turn?.deps.accountId === accountId) {
        throw new Error("An agent is working with this sign-in. Stop it or wait until it is done.");
      }
    }
  }

  private async noteSignedOut(accountId: string): Promise<void> {
    await this.accountWrites.withLock(async () => {
      const account = await this.findAccount(accountId);
      if (!account) return;
      const { plan: _plan, ...status } = account.status;
      await this.base.store.putAccount({
        ...account,
        status: { ...status, signedIn: false, checkedAt: this.base.now() },
      });
      this.base.publish({ scope: "machines" });
    });
  }

  // ---- Turns ---------------------------------------------------------------------------------

  async startTurn(input: {
    seat: StoredSeat;
    film: StudioProject;
    prompt: string;
    permit: PersonPermit | ProjectPermit;
  }): Promise<StudioTurn> {
    const { seat, film, prompt } = input;
    // First of all, and before any waiting: one permit is one turn.
    input.permit.spend(seat.id);
    if (this.closing.signal.aborted) throw new Error("CoWork OS is closing.");
    const { runtime } = seat;
    if (runtime.kind !== "server") throw new Error("This agent does not work on a server.");
    if (this.open.has(seat.id)) throw this.stillWorking(seat);
    this.open.set(seat.id, null);
    try {
      const account = await this.requireAccount(runtime.accountId);
      return await this.links.activity.write(account.machineId, async () => {
        const turn = await this.create(seat, runtime, film, prompt, account);
        this.open.set(seat.id, turn);
        if (this.cancelledStarts.delete(seat.id) || this.closing.signal.aborted) {
          turn.stopping = true;
          turn.finishing = true;
          await this.finish(turn, {
            state: "missing",
            stopped: true,
            timedOut: false,
            lines: 0,
            stderr: "",
          });
          return this.shownTurn(turn.stored);
        }
        const endedAt = this.links.rentalEndedAt?.(turn.stored.machineId);
        if (typeof endedAt === "number") {
          await this.machineEnded(turn.stored.machineId, endedAt);
          return this.shownTurn(turn.stored);
        }
        this.turnChanged(turn);
        this.links.seatChanged(seat.id);
        const launch = this.launch(turn, seat, runtime, film);
        turn.launched = launch.then(
          () => undefined,
          () => undefined,
        );
        await launch;
        return this.shownTurn(turn.stored);
      });
    } catch (error) {
      if (this.open.get(seat.id) === null) {
        this.open.delete(seat.id);
        this.cancelledStarts.delete(seat.id);
      }
      throw error;
    }
  }

  private stillWorking(seat: StoredSeat): Error {
    return new Error(`@${seat.handle} is still working. Wait until it is done, or stop it first.`);
  }

  /** Writes the turn down before the server hears of it, so that none can run unseen. */
  private async create(
    seat: StoredSeat,
    runtime: ServerRuntime,
    film: StudioProject,
    prompt: string,
    account: StoredAccount,
  ): Promise<OpenTurn> {
    if (!prompt.trim()) throw new Error("Write what the agent should do.");
    if (prompt.includes("\0") || Buffer.byteLength(prompt, "utf8") > MAX_PROMPT_BYTES) {
      throw new Error("The message is too long.");
    }
    if (runtime.model && !MODEL_PATTERN.test(runtime.model)) {
      throw new Error("The name of the model has characters that can't be used.");
    }
    filmPlace(film, runtime.folder);
    const machine = this.requireMachine(account);
    this.links.assertCanStart(machine.id);
    if ((await this.base.store.openTurns()).some((turn) => turn.seatId === seat.id))
      throw this.stillWorking(seat);
    const sessionId = await conversationToGoOn(this.base.store, seat.id, machine.id);
    const stored: StoredTurn = {
      id: randomUUID(),
      seatId: seat.id,
      filmId: film.id,
      machineId: machine.id,
      remoteJobId: createJobId(seat.id, `turn-${seat.handle}`),
      ...(sessionId ? { sessionId } : {}),
      prompt,
      state: "starting",
      startedAt: this.base.now(),
      linesRead: 0,
    };
    await this.base.store.putTurn(stored);
    return this.openTurn(stored, account);
  }

  private async openTurn(
    stored: StoredTurn,
    account: StoredAccount | undefined,
  ): Promise<OpenTurn> {
    const place: ProblemPlace = {
      program: account?.program ?? "claude",
      account: account?.label ?? "removed sign-in",
      machine: this.machineName(stored.machineId),
    };
    const mailbox = new TurnMailbox({
      turnId: stored.id,
      seatId: stored.seatId,
      pass: await this.pass(stored.id),
      store: this.base.store,
      now: this.base.now,
      callTool: (call) => this.callTool(call),
      answer: (name, result) =>
        this.connections.get(stored.machineId)?.follower.answer(stored.id, name, result),
    });
    return new OpenTurn(stored, {
      store: this.base.store,
      now: this.base.now,
      place,
      accountId: account?.id ?? "",
      mailbox,
    });
  }

  private async launch(
    turn: OpenTurn,
    seat: StoredSeat,
    runtime: ServerRuntime,
    film: StudioProject,
  ): Promise<void> {
    const { signal } = turn.launching;
    let asked = false;
    try {
      const account = await this.requireAccount(runtime.accountId);
      const machine = this.requireMachine(account);
      const command = await this.prepareTurn(turn, seat, runtime, film, account, machine, signal);
      if (signal.aborted) return;
      this.links.assertCanStart(machine.id);
      asked = true;
      await this.startOnServer(turn, machine, film, command, signal);
      await turn.markRunning();
    } catch (error) {
      // After "stop" the caller of it decides; after closing CoWork, the next start does.
      if (signal.aborted) return;
      if (error instanceof NotStarted || !asked) {
        const text = error instanceof Error ? error.message : String(error);
        await turn.conclude({ state: "failed", error: text });
        this.forget(turn);
        throw new Error(text);
      }
      // The server may be at work, so it is followed; what is there tells the rest.
      log.warn("A turn was started, but that could not be written down:", error);
    }
    if (signal.aborted) return;
    this.follow(turn);
    this.turnChanged(turn);
  }

  private async prepareTurn(
    turn: OpenTurn,
    seat: StoredSeat,
    runtime: ServerRuntime,
    film: StudioProject,
    account: StoredAccount,
    machine: GpuMachine,
    signal: AbortSignal,
  ): Promise<string> {
    const place = filmPlace(film, runtime.folder);
    const { sessionId, id, prompt } = turn.stored;
    const plan: TurnPlan = {
      seat: seat.id,
      turn: id,
      program: account.program,
      config: account.configDir,
      folder: place.folder,
      home: place.relativeTo === "home",
      args: turnArguments({
        program: account.program,
        access: runtime.access,
        model: runtime.model,
        sessionId,
      }),
      prompt,
      // Codex can start a fresh login shell on every command, losing the seat's PATH.
      note:
        account.program === "codex"
          ? "\n\nUse the full path @STUDIO@ for every studio command, even in a new shell."
          : sessionId
            ? ""
            : `\n\n${STUDIO_NOTE}`,
      pass: await this.pass(id),
      grace: this.timing.commandGraceSeconds,
      command: studioCommand(isFilmProject(film)),
      wrapper: STUDIO_WRAPPER,
      launcher: LAUNCH_TURN,
    };
    this.links.assertCanStart(machine.id);
    let reply: z.infer<typeof prepareSchema>;
    try {
      const result = await this.links.run(
        machine,
        machineScript(machine, RUN_PYTHON, [PREPARE_TURN, "login"]),
        { input: JSON.stringify(plan), timeoutMs: PREPARE_TIMEOUT_MS, signal },
      );
      const parsed = prepareSchema.safeParse(readReply(result.stdout));
      if (!parsed.success) {
        log.warn(`Preparing a turn failed (exit ${result.exitCode}).`);
        throw new Error(`${machine.name} gave no readable answer. Try again.`);
      }
      reply = parsed.data;
    } catch (error) {
      throw new NotStarted(error instanceof Error ? error.message : String(error));
    }
    if (!reply.ok || !reply.launcher || !reply.turn) {
      const text =
        reply.problem === "python"
          ? `Install python3 on ${machine.name}. CoWork OS needs it to work with programs there.`
          : reply.problem === "not_installed"
            ? explain("not_installed", turn.deps.place)
            : `The turn could not be prepared on ${machine.name}${reply.detail ? `: ${reply.detail}` : "."}`;
      throw new NotStarted(text);
    }
    return launchCommand(reply.launcher, reply.turn);
  }

  private async startOnServer(
    turn: OpenTurn,
    machine: GpuMachine,
    film: StudioProject,
    command: string,
    signal: AbortSignal,
  ): Promise<void> {
    const jobId = turn.stored.remoteJobId;
    try {
      await startJob(this.links.run, machine, {
        jobId,
        command,
        workFolder: workFolderFor(film.id),
        limitSeconds: TURN_LIMIT_SECONDS,
        signal,
      });
    } catch (error) {
      if (signal.aborted) throw error;
      // The answer may have been lost on the way while the turn is already running. It must not
      // be called failed then, and never be started twice.
      const status = await readJobStatus(this.links.run, machine, jobId, {
        logBytes: 1,
        signal,
      }).catch(() => null);
      if (status?.state === "missing") {
        throw new NotStarted(error instanceof Error ? error.message : String(error));
      }
      log.warn("The start of a turn gave no clear answer; it is looked for on the server.");
    }
  }

  /** A dropped connection is recoverable. Only a closed rental can finish a turn this way. */
  async machineEnded(machineId: string, at: number): Promise<void> {
    const turns = [...this.open.values()].filter(
      (turn): turn is OpenTurn => turn?.stored.machineId === machineId,
    );
    for (const turn of turns) {
      turn.machineEndedAt ??= Math.max(turn.stored.startedAt, Math.min(at, this.base.now()));
      turn.launching.abort();
    }
    // Let any lines already being saved finish before writing the terminal state.
    const connection = this.connections.get(machineId);
    if (connection) {
      clearTimeout(connection.timer);
      await connection.follower.close();
      if (this.connections.get(machineId) === connection) this.connections.delete(machineId);
    }
    await Promise.all(
      turns.map(async (turn) => {
        await turn.launched;
        if (
          turn.finishing ||
          this.open.get(turn.stored.seatId) !== turn ||
          this.closing.signal.aborted
        )
          return;
        turn.finishing = true;
        // The provider cannot tell us which inbox answers were read. The mailbox keeps
        // unconfirmed deliveries waiting. A result already received still takes precedence.
        await this.finish(turn, {
          state: "lost",
          stopped: false,
          timedOut: false,
          lines: turn.stored.linesRead,
          stderr: "",
        });
      }),
    );
  }

  async stopTurn(seatId: string): Promise<void> {
    if (!this.open.has(seatId)) {
      // One that could not be picked up after the start of CoWork still runs there.
      const stored = (await this.base.store.openTurns()).find((entry) => entry.seatId === seatId);
      if (stored) await this.resume(stored);
    }
    const turn = this.open.get(seatId);
    if (turn === null) this.cancelledStarts.add(seatId);
    if (!turn) return;
    if (this.links.rentalEndedAt?.(turn.stored.machineId) === null) {
      throw new Error("The rented machine is missing. CoWork OS cannot confirm a stop yet.");
    }
    turn.stopping = true;
    turn.launching.abort();
    await turn.launched;
    if (this.open.get(seatId) !== turn || turn.finishing || turn.machineEndedAt !== undefined)
      return;
    if (this.links.rentalEndedAt?.(turn.stored.machineId) === null) {
      turn.stopping = false;
      this.follow(turn);
      throw new Error("The rented machine is missing. CoWork OS cannot confirm a stop yet.");
    }
    const machine = this.links.machine(turn.stored.machineId);
    if (!machine) {
      turn.finishing = true;
      try {
        await turn.mailbox.finish();
        await turn.conclude({
          state: "lost",
          error: "The machine is no longer in CoWork OS's list. The program may go on there.",
        });
        this.forget(turn);
      } finally {
        turn.finishing = false;
      }
      return;
    }
    try {
      await this.interrupt(turn, machine);
    } catch (error) {
      // The follower must confirm the remote outcome even if there is no job yet.
      turn.stopping = false;
      throw error;
    } finally {
      // What it said until then is still read. A turn that never began has nothing to read, and
      // the connection finds that out as well.
      this.follow(turn);
    }
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([
      turn.closed,
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, 10_000);
      }),
    ]);
    clearTimeout(timer);
  }

  private async interrupt(turn: OpenTurn, machine: GpuMachine): Promise<void> {
    const { id, seatId, remoteJobId } = turn.stored;
    const { interruptSeconds } = this.timing;
    const result = await this.links.run(
      machine,
      machineScript(machine, INTERRUPT_TURN, [remoteJobId, seatId, id, String(interruptSeconds)]),
      { timeoutMs: (interruptSeconds + 45) * 1_000, signal: this.closing.signal },
    );
    if (result.exitCode !== 0) throw new Error(`Could not confirm the stop on ${machine.name}.`);
    if (result.stdout.trim().split("\n").at(-1) === "running") {
      await stopJob(this.links.run, machine, remoteJobId, this.closing.signal);
    }
  }

  async turns(seatId: string): Promise<StudioTurn[]> {
    const turns = await this.base.store.listTurns(seatId, TURNS_SHOWN);
    return Promise.all(turns.map((turn) => this.shownTurn(turn)));
  }

  private async shownTurn(turn: StoredTurn): Promise<StudioTurn> {
    const { sessionTotalUsd: _total, ...usage } = turn.usage ?? {};
    return {
      id: turn.id,
      seatId: turn.seatId,
      prompt: turn.prompt,
      state: turn.state,
      startedAt: turn.startedAt,
      ...(turn.endedAt === undefined ? {} : { endedAt: turn.endedAt }),
      // Until the turn is over this is only what the program said last.
      ...(turn.error === undefined || isOpen(turn) ? {} : { error: turn.error }),
      events: await this.base.store.turnEvents(turn.id),
      ...(turn.usage ? { usage } : {}),
      ...(isOpen(turn) && this.connections.get(turn.machineId)?.lost ? { reconnecting: true } : {}),
    };
  }

  async seatState(
    seatId: string,
  ): Promise<{ state: StudioSeatState; detail?: string; lastActiveAt?: number }> {
    const open = this.open.get(seatId);
    if (open) {
      const { stored, step, lastActiveAt } = open;
      const connection = this.connections.get(stored.machineId);
      if (connection?.lost) {
        return {
          state: "offline",
          detail: `${connection.problem ?? "The connection is lost."} The agent goes on there, and CoWork OS catches up later.`,
          lastActiveAt,
        };
      }
      const detail = open.stopping ? "Stopping" : stored.state === "starting" ? "Starting" : step;
      return { state: "working", ...(detail ? { detail } : {}), lastActiveAt };
    }
    if (open === null) return { state: "working", detail: "Starting" };
    const last = (await this.base.store.listTurns(seatId, 1)).at(-1);
    if (!last) return { state: "new" };
    const lastActiveAt = last.endedAt ?? last.startedAt;
    if (last.state === "done") return { state: "idle", lastActiveAt };
    if (last.state === "stopped") return { state: "stopped", lastActiveAt };
    if (isOpen(last)) return { state: "working", lastActiveAt };
    return {
      state: "failed",
      ...(last.error ? { detail: last.error } : {}),
      lastActiveAt,
    };
  }

  // ---- Following -----------------------------------------------------------------------------

  private follow(turn: OpenTurn): void {
    if (
      this.closing.signal.aborted ||
      turn.machineEndedAt !== undefined ||
      this.open.get(turn.stored.seatId) !== turn
    )
      return;
    const { id, seatId, machineId, remoteJobId } = turn.stored;
    this.connection(machineId).follower.follow({
      turnId: id,
      seatId,
      jobId: remoteJobId,
      cancelIfMissing: turn.stored.state === "starting",
    });
  }

  private connection(machineId: string): Connection {
    const known = this.connections.get(machineId);
    if (known) return known;
    const connection: Connection = {
      lost: false,
      follower: new MachineFollower({
        run: async (machine, command, options) => this.links.run(machine, command, options),
        machine: () =>
          this.links.rentalEndedAt?.(machineId) === null
            ? undefined
            : this.links.machine(machineId),
        clientId: this.clientId,
        listener: this.listener(machineId),
        timing: this.timing.follower,
        now: this.base.now,
      }),
    };
    this.connections.set(machineId, connection);
    return connection;
  }

  private turnOf(turnId: string): OpenTurn | undefined {
    for (const turn of this.open.values()) if (turn?.id === turnId) return turn;
    return undefined;
  }

  private listener(machineId: string): FollowerListener {
    return {
      linesRead: (turnId) => this.turnOf(turnId)?.stored.linesRead ?? 0,
      onLines: async (turnId, from, lines) => {
        const turn = this.turnOf(turnId);
        if (!turn || turn.finishing) return;
        const wasStarting = turn.stored.state === "starting";
        if (!(await turn.read(from, lines))) {
          return this.connections.get(machineId)?.follower.again(turnId);
        }
        this.turnChanged(turn);
        if (wasStarting) this.links.seatChanged(turn.stored.seatId);
      },
      onRunning: async (turnId) => {
        const turn = this.turnOf(turnId);
        if (!turn || !(await turn.markRunning())) return;
        this.turnChanged(turn);
        this.links.seatChanged(turn.stored.seatId);
      },
      onRequest: (turnId, name, raw) => {
        const turn = this.turnOf(turnId);
        if (turn && !this.closing.signal.aborted) turn.mailbox.receive(name, raw);
      },
      onAnswered: (turnId, name) => this.turnOf(turnId)?.mailbox.answered(name),
      onGone: (turnId, name) => this.turnOf(turnId)?.mailbox.gone(name),
      onEnd: async (turnId, end) => {
        const turn = this.turnOf(turnId);
        if (!turn || turn.finishing) return;
        // The job is over, but not everything it wrote was read: that comes first.
        if (end.lines > turn.stored.linesRead) {
          return this.connections.get(machineId)?.follower.again(turnId);
        }
        turn.finishing = true;
        // Apart from the connection: a last file can take minutes, and other turns go on.
        this.later(this.finish(turn, end));
      },
      onConnection: (connected, problem) => this.connectionChanged(machineId, connected, problem),
    };
  }

  private async finish(turn: OpenTurn, end: TurnEnd): Promise<void> {
    let outcome: TurnOutcome;
    try {
      outcome = await turn.finish(end);
    } catch (error) {
      turn.finishing = false;
      const timer = setTimeout(() => {
        this.timers.delete(timer);
        if (this.open.get(turn.stored.seatId) !== turn) return;
        if (turn.machineEndedAt !== undefined)
          this.later(this.machineEnded(turn.stored.machineId, turn.machineEndedAt));
        else if (end.stopped && end.state === "missing") {
          turn.finishing = true;
          this.later(this.finish(turn, end));
        } else this.connections.get(turn.stored.machineId)?.follower.again(turn.id);
      }, 5_000);
      this.timers.add(timer);
      if (this.closing.signal.aborted) clearTimeout(timer);
      throw error;
    }
    this.forget(turn);
    if (outcome.kind === "signed_out") await this.noteSignedOut(turn.deps.accountId);
  }

  /** The turn is over and written down. */
  private forget(turn: OpenTurn): void {
    const { seatId, machineId, id } = turn.stored;
    if (this.open.get(seatId) === turn) this.open.delete(seatId);
    this.connections.get(machineId)?.follower.drop(id);
    this.turnChanged(turn);
    this.links.seatChanged(seatId);
  }

  private connectionChanged(machineId: string, connected: boolean, problem?: string): void {
    const connection = this.connections.get(machineId);
    if (!connection || this.closing.signal.aborted) return;
    connection.problem = problem;
    if (connected) {
      clearTimeout(connection.timer);
      connection.timer = undefined;
      if (connection.lost) this.showLost(machineId, connection, false);
      return;
    }
    if (connection.lost || connection.timer) return;
    connection.timer = setTimeout(() => {
      connection.timer = undefined;
      this.showLost(machineId, connection, true);
    }, this.timing.reconnectShownMs);
  }

  private showLost(machineId: string, connection: Connection, lost: boolean): void {
    connection.lost = lost;
    for (const turn of this.open.values()) {
      if (turn?.stored.machineId !== machineId) continue;
      this.turnChanged(turn);
      this.links.seatChanged(turn.stored.seatId);
    }
  }

  private turnChanged(turn: OpenTurn): void {
    this.base.publish({
      scope: "turn",
      filmId: turn.stored.filmId,
      seatId: turn.stored.seatId,
    });
  }

  // ---- Tools ---------------------------------------------------------------------------------

  /** The file an agent submits lies on the server, so it is brought here first. */
  private async callTool(call: StudioToolCall): Promise<StudioToolResult> {
    if (call.tool !== "studio_submit") return this.links.callTool(call);
    const input = readToolInput("studio_submit", call.input);
    const found = await this.links.seatWithFilm(call.seatId);
    if ("problem" in input || !found || found.film.archivedAt !== undefined)
      return this.links.callTool(call);
    const document = !isFilmProject(found.film) || !!input.value.item;
    if (document && input.value.shot !== undefined)
      return { ok: false, text: "A project file cannot name a shot." };
    const work = document
      ? await this.work.submission(
          found.seat,
          input.value.path,
          input.value.item,
          input.value.revision,
        )
      : undefined;
    const shot = input.value.shot
      ? findShot(await this.base.store.listShots(found.film.id), input.value.shot)
      : undefined;
    if (input.value.shot && !shot) return { ok: false, text: "Choose a shot from this film." };
    if (!document) {
      // Before the copy, as for a project file. The crew checks again once it is here.
      assertAvailable(
        await this.base.store.listClaims(found.film.id, this.base.now()),
        found.film.id,
        found.seat.id,
        [`path:${input.value.path}`, ...(shot ? [`shot:${shot.code}`] : [])],
      );
    }
    const { machine, place } = await this.whereIs(found.seat, found.film);
    const file = await this.files.bring(
      found.film,
      machine,
      place,
      input.value.path,
      call.signal,
      document,
    );
    // A code can be reused and a local editor can replace a file while the copy is running.
    return this.links.callTool({
      ...call,
      input: { ...input.value, path: file.path },
      transfer: work
        ? {
            kind: "output",
            itemId: work.itemId,
            itemRevision: work.itemRevision,
            digest: file.digest,
          }
        : { kind: "cut", shotId: shot?.id ?? null },
    });
  }

  // ---- Files ---------------------------------------------------------------------------------

  /** Jobs share the project folder, including jobs run without an agent or a server sign-in.
   * Derive both machine and folder from the saved job. Never accept either from the window. */
  private async jobLocation(projectId: string, jobId: string) {
    const [project, job] = await Promise.all([
      this.base.store.getFilm(projectId),
      this.base.store.getJob(jobId),
    ]);
    if (!project || !job || job.filmId !== project.id)
      throw new Error("Choose a job in this project.");
    if (project.archivedAt !== undefined)
      throw new Error("Restore the project before transferring files.");
    return { project, machine: this.requireMachine(job), place: filmPlace(project, undefined) };
  }
  async jobFiles(projectId: string, jobId: string) {
    const { project, machine, place } = await this.jobLocation(projectId, jobId);
    return this.files.list(project, machine, place, this.closing.signal);
  }
  async pullJobFiles(
    projectId: string,
    jobId: string,
    paths: string[],
    replace: boolean,
    reviewId?: string,
  ): Promise<StudioPullResult> {
    const { project, machine, place } = await this.jobLocation(projectId, jobId);
    return this.links.activity.read(machine.id, () =>
      this.files.pull(project, machine, place, paths, replace, this.closing.signal, reviewId),
    );
  }

  private async whereIs(
    seat: StoredSeat,
    film: StudioProject,
  ): Promise<{ machine: GpuMachine; place: FilmPlace }> {
    if (seat.runtime.kind !== "server") throw new Error("This agent does not work on a server.");
    const account = await this.requireAccount(seat.runtime.accountId);
    return {
      machine: this.requireMachine(account),
      place: filmPlace(film, seat.runtime.folder),
    };
  }

  async pushFiles(
    seat: StoredSeat,
    film: StudioProject,
    paths: string[],
  ): Promise<{ files: number; bytes: number; skipped: string[] }> {
    const { machine, place } = await this.whereIs(seat, film);
    this.links.assertCanStart(machine.id);
    return this.links.activity.write(machine.id, () =>
      this.files.push(film, machine, place, paths, this.closing.signal),
    );
  }

  async remoteFiles(seat: StoredSeat, film: StudioProject): Promise<StudioRemoteFiles> {
    const { machine, place } = await this.whereIs(seat, film);
    return this.files.list(film, machine, place, this.closing.signal);
  }

  async pullFiles(
    seat: StoredSeat,
    film: StudioProject,
    paths: string[],
    replace: boolean,
    reviewId?: string,
  ): Promise<StudioPullResult> {
    const { machine, place } = await this.whereIs(seat, film);
    return this.links.activity.read(machine.id, () =>
      this.files.pull(film, machine, place, paths, replace, this.closing.signal, reviewId),
    );
  }

  // ---- The pass of a turn --------------------------------------------------------------------

  /** Proves which turn a request comes from. It opens nothing outside this one mailbox. */
  private async pass(turnId: string): Promise<string> {
    this.secret ??= this.readSecret().catch((error: unknown) => {
      this.secret = null;
      throw error;
    });
    const secret = await this.secret;
    this.clientId ||= createHmac("sha256", secret).update("client").digest("hex").slice(0, 16);
    return createHmac("sha256", secret).update(`turn ${turnId}`).digest("hex");
  }

  private async readSecret(): Promise<Buffer> {
    const file = path.join(this.base.dataDir, "server-turns.key");
    await fs.mkdir(this.base.dataDir, { recursive: true, mode: 0o700 });
    const made = randomBytes(32);
    // Written under another name first, so that a crash can't leave half a key.
    const draft = `${file}.${randomUUID()}.new`;
    await fs.writeFile(draft, made, { mode: 0o600, flag: "wx", flush: true });
    try {
      await fs.link(draft, file);
      return made;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      const known = await fs.readFile(file);
      if (known.length === 32) return known;
      // With a new one only the turns that run now lose their way to the crew.
      log.error("The key for agents on servers was damaged and is replaced.");
      await fs.rename(draft, file);
      return made;
    } finally {
      await fs.rm(draft, { force: true });
    }
  }
}
