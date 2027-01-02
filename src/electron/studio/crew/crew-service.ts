/**
 * The crew of a film: its seats, the channel they share, and what moves a message on.
 *
 * A message is stored first and handed over later, so nothing is lost when a session is busy, a
 * server is away or CoWork closes. A local handover remains waiting until session admission.
 * An in-memory reservation keeps a concurrent inbox out of that handover.
 *
 * Turns begin in two places only. `startPersonTurn` needs the permit of the person's click.
 * `considerWake` starts turns by itself within the rules of `wake.ts`: for agents on an API key, and
 * for agents on the person's own sign-in or plan where they allowed that for the project.
 */
import { randomUUID } from "node:crypto";
import {
  describeHandleProblem,
  isFilmProject,
  messageWords,
  runtimeWakesItself,
  serverSignInKey,
  STUDIO_FIRST_TASK,
  STUDIO_LIMITS,
  type StudioClaim,
  type StudioHandover,
  type StudioNewPicture,
  type StudioProject,
  type StudioMessage,
  type StudioRuntime,
  type StudioSeat,
  type StudioSeatInput,
  type StudioServerAccount,
} from "../../../shared/studio";
import { redactSecrets } from "../../memory/sensitive-content";
import { NamedMutexManager } from "../../security/concurrency";
import { createLogger } from "../../utils/logger";
import type {
  CrewPort,
  FilmPort,
  LocalRuntime,
  MachinePort,
  PersonPermit,
  RentalPort,
  ServerAgentPort,
  SessionPort,
  StoredSeat,
  StudioBase,
  StudioPart,
  StudioToolCall,
  StudioToolResult,
  UnreadMessage,
} from "../contracts";
import { ProjectPermit } from "../contracts";
import type { SendNotes } from "../films/film-cuts";
import { conversationToGoOn, startOverKey, wasHeard } from "../servers/conversation";
import { ProjectWork } from "../projects/project-work";
import { acceptsStudioCall, STUDIO_READ_TOOLS } from "../tools";
import { briefWasCut, buildBriefing } from "./briefing";
import {
  fitMessages,
  formatMessages,
  handoverId,
  includesOutsideText,
  machineOpenedText,
  WAITING_NOTE,
  oneLine,
} from "./message-text";
import { GO_ON_MESSAGE, goesOnAfterPause, inATurn, PAUSE_NOTE, type PauseAsk } from "./pause";
import { runStudioTool, ToolProblem, type ToolHost } from "./tool-calls";
import { Waiters, type WaitOutcome } from "./waiters";
import {
  asksForTurn,
  canStartTurn,
  decideWake,
  describeDelivery,
  heldFromWaiter,
  holdNotice,
  type HoldReason,
  hopOfNewest,
  nextHop,
  readyForWaiter,
  WAKE_DEBOUNCE_MS,
  WAKE_WINDOW_MS,
} from "./wake";

const logger = createLogger("StudioCrew");

/** Text of messages that one turn begins with; what is left goes with the next one. */
const TURN_CHARACTERS = 40_000;
/** Text of messages in one answer of a tool. */
const TOOL_CHARACTERS = 5_000;
/** When an agent is looked at again that is over its hourly limit or could not be started. */
const RETRY_MS = 5 * 60_000;
/** A working agent is started by the news that its turn ended; this is in case none comes. */
const STILL_WORKING_MS = 60_000;
/** How often an agent on a server that still ends its turn for a pause is tried again after it. */
const GO_ON_RETRY_MS = 5_000;
/** After a turn could not be started, events of the same session do not try again at once. */
const FAILED_START_MS = 60_000;
const MAX_KNOWN_TASKS = 2_000;
/** The same notes to the same agents within this time are a second click, not a second message. */
const SAME_NOTES_MS = 3_000;
/** Messages that came with a turn and are named once more in the inbox. */
const MAX_REMINDED = 5;
/** These tell about waiting messages by themselves. */
const SHOW_WAITING: readonly StudioToolCall["tool"][] = [
  "studio_status",
  "studio_inbox",
  "studio_wait",
];
const STOPPED_BEFORE = "You stopped it before it began.";

/** Makes the proof of the person's click for one seat; only the window's handler has one. */
export type PermitFor = (seatId: string) => PersonPermit;

export interface CrewDeps extends StudioBase {
  films: FilmPort;
  machines: MachinePort;
  servers: ServerAgentPort;
  sessions: SessionPort;
  rentals: Pick<RentalPort, "forCrew">;
  /** Sends the open notes of a cut as one text and marks them. `FilmService` fits. */
  notes: {
    sendOpenNotes(filmId: string, cutId: string, send: SendNotes): Promise<StudioMessage>;
  };
  /** Ends the MCP access of a removed seat. */
  onSeatRemoved?: (seatId: string) => void;
}

type SeatReading = NonNullable<Awaited<ReturnType<SessionPort["state"]>>>;
type TurnStart = "started" | "nothing" | "busy" | "served";

const errorText = (error: unknown): string =>
  oneLine(redactSecrets(error instanceof Error ? error.message : String(error)).text, 300);

const hopKey = (seatId: string) => `crew.hop.${seatId}`;
const heldKey = (seatId: string) => `crew.held.${seatId}`;
/** When the person last wrote to the agent in its own session. */
const wroteKey = (seatId: string) => `crew.wrote.${seatId}`;
/** A briefing still owed, or the receipt of the initial local turn until its messages are confirmed. */
const briefKey = (seatId: string) => `crew.brief.${seatId}`;
interface LocalOpening {
  taskId: string;
  messageIds: string[];
  /** A linked session that failed to start takes its first task as a follow-up. */
  followUp?: { messageId: string; text: string };
  accepted?: boolean;
}
/** What the last turn on a server began with, until it is known that the agent read it. */
const givenKey = (seatId: string) => `crew.given.${seatId}`;
const pausedKey = (filmId: string) => `crew.paused.${filmId}`;
/** Its turn was asked to end for a pause. Kept in the store: the app can close during one. */
const cutKey = (seatId: string) => `crew.cut.${seatId}`;

interface GivenMessages {
  messageIds: string[];
  /** The newest turn before; when it still is the newest, the new one never came to be. */
  after: string | null;
  /** The briefing went with them. */
  briefing: boolean;
}

export class CrewService implements CrewPort, StudioPart {
  private readonly waiters = new Waiters();
  private readonly locks = new NamedMutexManager();
  private readonly timers = new Map<string, { due: number; timer: NodeJS.Timeout }>();
  private readonly failedUntil = new Map<string, number>();
  /** One turn per seat. Tools may read other messages while admission is still pending. */
  private readonly admitting = new Map<string, Set<string>>();
  /** First turns still awaiting confirmation. Keep them out of the agent's inbox meanwhile. */
  private readonly openings = new Map<string, LocalOpening>();
  /** The newest message that a turn waiting for its own commands was told of, by seat. */
  private readonly toldOf = new Map<string, number>();
  /** Reuse the scheduler's decision when the window reads seats, without polling every queue. */
  private readonly wakeHolds = new Map<string, NonNullable<StudioSeat["wakeHold"]>>();
  private readonly projectChanges = new Map<string, number>();
  /** Running turns that were asked to end for a pause, or will be. */
  private readonly pausing = new Map<string, PauseAsk>();
  /** Which sessions are seats. Every session of the app reports changes; most are none. */
  private readonly seatOfTask = new Map<string, string | null>();
  /** How often each agent was stopped or removed, so that a start under way notices it. */
  private readonly stops = new Map<string, number>();
  private readonly background = new Set<Promise<unknown>>();
  private readonly host: ToolHost;
  /** The notes that were sent last. */
  private lastNotes: { what: string; at: number; message: StudioMessage } | null = null;
  private detach: (() => void) | null = null;
  private closed = false;

  constructor(private readonly deps: CrewDeps) {
    this.host = {
      work: new ProjectWork(deps, deps.films),
      store: deps.store,
      films: deps.films,
      machines: deps.machines,
      rentals: deps.rentals,
      now: deps.now,
      seats: (filmId) => this.seats(filmId),
      post: (input) => this.postFromSeat(input),
      readInbox: (seat, prepare, signal) =>
        this.locks.withLock(`take:${seat.id}`, () => this.readInbox(seat, prepare, signal)),
      wait: (seat, seconds, signal) => this.wait(seat, seconds, signal),
      write: (seat, messages) => this.write(seat, messages, true),
      exclusively: (filmId, run) => deps.films.exclusively(filmId, run),
      changed: (filmId) => deps.publish({ scope: "film", filmId }),
    };
  }

  // ---- Start and end -------------------------------------------------------------------------

  async start(): Promise<void> {
    if (!this.detach) {
      const { sessions } = this.deps;
      const ends = [
        sessions.onChanged((taskId) => this.taskChanged(taskId)),
        sessions.onPersonWrote((taskId, afterTurn) => this.personWrote(taskId, afterTurn)),
      ];
      this.detach = () => ends.forEach((end) => end());
    }
    // Messages that were waiting when CoWork closed move on now.
    for (const film of await this.deps.store.listFilms(false)) {
      const waiting = await this.deps.store.waitingCounts(film.id);
      // Turns on a server can have ended while CoWork was closed.
      for (const seat of await this.deps.store.listSeats(film.id, false)) {
        if (seat.runtime.kind === "server") this.inBackground(this.settleTurn(seat));
        else if (seat.taskId && waiting[seat.id] > 0) {
          this.inBackground(this.locks.withLock(`turn:${seat.id}`, () => this.settleOpening(seat)));
        }
        if (waiting[seat.id] > 0) this.considerSoon(seat.id);
      }
    }
  }

  async close(): Promise<void> {
    this.closed = true;
    this.detach?.();
    this.detach = null;
    for (const { timer } of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    this.waiters.close();
    await Promise.allSettled(this.background);
  }

  // ---- What the window reads -----------------------------------------------------------------

  async seats(filmId: string): Promise<StudioSeat[]> {
    const [film, stored, waiting] = await Promise.all([
      this.deps.store.getFilm(filmId),
      this.deps.store.listSeats(filmId, false),
      this.deps.store.waitingCounts(filmId),
    ]);
    const accounts = stored.some((seat) => seat.runtime.kind === "server")
      ? await this.deps.servers.accounts().catch(() => [])
      : [];
    return Promise.all(
      stored.map((seat) => this.view(seat, film, waiting[seat.id] ?? 0, accounts)),
    );
  }

  /** For the list of films: how many agents there are and what they do, without their names. */
  async counts(
    filmId: string,
  ): Promise<{ seatCount: number; workingSeats: number; needsYou: number }> {
    const stored = await this.deps.store.listSeats(filmId, false);
    const states = await Promise.all(stored.map(async (seat) => (await this.reading(seat)).state));
    return {
      seatCount: stored.length,
      workingSeats: states.filter((state) => state === "working").length,
      needsYou: states.filter((state) => state === "needs_you").length,
    };
  }

  messages(filmId: string): Promise<StudioMessage[]> {
    return this.deps.store.listMessages(filmId, null, STUDIO_LIMITS.messagesShown);
  }

  olderMessages(filmId: string, beforeSeq: number): Promise<StudioMessage[]> {
    return this.deps.store.listMessages(filmId, beforeSeq, STUDIO_LIMITS.messagesShown);
  }

  claims(filmId: string): Promise<StudioClaim[]> {
    return this.deps.store.listClaims(filmId, this.deps.now());
  }

  private async view(
    seat: StoredSeat,
    film: StudioProject | null,
    waiting: number,
    accounts: StudioServerAccount[],
  ): Promise<StudioSeat> {
    const { runtime, wakesItself, unavailable } = this.route(seat, film);
    const [reading, look] = await Promise.all([this.reading(seat), this.look(runtime, accounts)]);
    const wakeHold =
      waiting && wakesItself && (reading.state === "idle" || reading.state === "new")
        ? this.wakeHolds.get(seat.id)
        : undefined;
    return {
      id: seat.id,
      filmId: seat.filmId,
      handle: seat.handle,
      role: seat.role,
      color: seat.color,
      runtime,
      runtimeLabel: look.label,
      icon: look.icon,
      taskId: seat.taskId,
      ...reading,
      ...(unavailable && reading.state === "idle"
        ? { detail: "Reconnect the provider or choose a model in the session." }
        : {}),
      waiting,
      wakesItself,
      ...(wakeHold ? { wakeHold } : {}),
      ...(reading.state === "working" && this.pausing.get(seat.id) === "told"
        ? { pausing: true }
        : {}),
      createdAt: seat.createdAt,
    };
  }

  private route(seat: StoredSeat, film: Pick<StudioProject, "planStarts"> | null) {
    // The person can change the session's program. Show that choice and allow automated
    // messages only when both the original seat and its current route allow them.
    const current =
      seat.taskId && seat.runtime.kind !== "server"
        ? this.deps.sessions.currentRuntime(seat.taskId)
        : seat.runtime;
    const plans = this.deps.sessions.planProviders();
    return {
      runtime: current ?? seat.runtime,
      unavailable: current === null,
      wakesItself:
        !seat.sessionDeleted &&
        current !== null &&
        runtimeWakesItself(seat.runtime, plans, film?.planStarts) &&
        runtimeWakesItself(current, plans, film?.planStarts),
    };
  }

  /** One agent that cannot be read must not take the whole page with it. */
  private async reading(seat: StoredSeat): Promise<SeatReading> {
    try {
      if (seat.runtime.kind === "server") return await this.deps.servers.seatState(seat.id);
      if (!seat.taskId && !seat.sessionDeleted) return { state: "new" };
      const current = seat.taskId ? await this.deps.sessions.state(seat.taskId) : null;
      return (
        current ?? {
          state: "stopped",
          detail: "Its session was deleted. Your next message starts a new one.",
        }
      );
    } catch (error) {
      logger.warn("Could not read the state of an agent:", errorText(error));
      return { state: "offline", detail: "Its state could not be read." };
    }
  }

  private async look(
    runtime: StudioRuntime,
    accounts: StudioServerAccount[],
  ): Promise<{ label: string; icon: string }> {
    try {
      if (runtime.kind !== "server") return await this.deps.sessions.describe(runtime);
      const program = accounts.find((account) => account.id === runtime.accountId)?.program;
      return {
        label: await this.deps.servers.runtimeLabel(runtime),
        icon: program === "claude" ? "claude-code" : (program ?? "server"),
      };
    } catch (error) {
      logger.warn("Could not read the name of an agent's program:", errorText(error));
      return { label: "Unknown program", icon: "agent" };
    }
  }

  // ---- Seats ---------------------------------------------------------------------------------

  async addSeat(input: StudioSeatInput, permitFor: PermitFor): Promise<StudioSeat> {
    const film = await this.openFilm(input.filmId);
    const role = input.role.trim();
    const firstMessage = input.firstMessage.trim();
    if (role.length > STUDIO_LIMITS.role)
      throw new Error("The description of the job is too long.");
    if (firstMessage.length > STUDIO_LIMITS.message) throw new Error("The first task is too long.");
    const { runtime } = input;
    if (runtime.kind === "server") {
      const accounts = await this.deps.servers.accounts();
      const chosen = accounts.find(
        (account) => account.id === runtime.accountId && !account.machineMissing,
      );
      if (!chosen) throw new Error("This sign-in is no longer in the list. Choose another one.");
      if (serverSignInKey(chosen) !== input.expectedServerSignIn)
        throw new Error("This sign-in changed. Choose it again before adding the agent.");
    }
    const seat = await this.locks.withLock(`crew:${film.id}`, async () => {
      const seats = await this.deps.store.listSeats(film.id, false);
      if (seats.length >= STUDIO_LIMITS.seatsPerFilm) {
        throw new Error(`A project can have up to ${STUDIO_LIMITS.seatsPerFilm} agents.`);
      }
      const problem = describeHandleProblem(
        input.handle,
        seats.map((entry) => entry.handle),
      );
      if (problem) throw new Error(problem);
      const added: StoredSeat = {
        id: randomUUID(),
        filmId: film.id,
        handle: input.handle,
        role,
        color: leastUsedColor(seats),
        runtime,
        ...(input.accessProfileId ? { accessProfileId: input.accessProfileId } : {}),
        taskId: null,
        createdAt: this.deps.now(),
      };
      if (runtime.kind === "server")
        await this.deps.store.putSeat(added, input.expectedServerSignIn);
      else await this.deps.store.putSeat(added);
      return added;
    });
    this.publish(film.id, seat.id);
    if (firstMessage) {
      const first = await this.append(film, {
        fromSeatId: null,
        toSeatIds: [seat.id],
        body: firstMessage,
        hop: 0,
      });
      // The agent is in the crew whatever happens now, so a failed start is told in the channel.
      await this.startOrTell(seat, permitFor(seat.id), first.id);
    }
    const current = (await this.deps.store.getSeat(seat.id)) ?? seat;
    const waiting = await this.deps.store.waitingCounts(film.id);
    const accounts = runtime.kind === "server" ? await this.deps.servers.accounts() : [];
    return this.view(current, film, waiting[seat.id] ?? 0, accounts);
  }

  async updateSeat(input: {
    filmId: string;
    seatId: string;
    handle: string;
    role: string;
  }): Promise<StudioSeat> {
    const role = input.role.trim();
    if (role.length > STUDIO_LIMITS.role)
      throw new Error("The description of the job is too long.");
    await this.locks.withLock(`crew:${input.filmId}`, async () => {
      const seat = await this.seatInFilm(input.filmId, input.seatId);
      const others = (await this.deps.store.listSeats(input.filmId, false)).filter(
        (entry) => entry.id !== seat.id,
      );
      const problem = describeHandleProblem(
        input.handle,
        others.map((entry) => entry.handle),
      );
      if (problem) throw new Error(problem);
      await this.deps.store.putSeat({ ...seat, handle: input.handle, role });
    });
    this.publish(input.filmId, input.seatId);
    const seat = (await this.seats(input.filmId)).find((entry) => entry.id === input.seatId);
    if (!seat) throw new Error("This agent is no longer in the crew.");
    return seat;
  }

  /** Its session stays in the sidebar; its messages keep their name. */
  async removeSeat(filmId: string, seatId: string): Promise<void> {
    this.countStop(seatId);
    const seat = await this.seatInFilm(filmId, seatId);
    const { state } = await this.reading(seat);
    // Out of the crew but still working, it would change files that nobody sees it change.
    if (state === "working" || state === "needs_you" || state === "offline") {
      try {
        await this.stopWork(seat);
      } catch (error) {
        throw new Error(
          `@${seat.handle} is still in the crew, because it could not be stopped and may go on working: ${errorText(error)} Try again when it can be reached${seat.runtime.kind === "server" ? ", or take its machine off the list first" : ""}.`,
        );
      }
    }
    await this.locks.withLock(`crew:${filmId}`, async () => {
      const current = await this.seatInFilm(filmId, seatId);
      await this.deps.store.putSeat({ ...current, removedAt: this.deps.now() });
    });
    if (seat.taskId) this.seatOfTask.delete(seat.taskId);
    this.openings.delete(seatId);
    this.wakeHolds.delete(seatId);
    this.pausing.delete(seatId);
    this.dropTimer(seatId);
    this.waiters.end(seatId);
    this.deps.onSeatRemoved?.(seatId);
    for (const keyOf of [hopKey, heldKey, wroteKey, briefKey, givenKey, startOverKey, cutKey]) {
      await this.deps.store.setValue(keyOf(seatId), null);
    }
    this.publish(filmId, seatId);
  }

  async stopSeat(filmId: string, seatId: string): Promise<void> {
    // First: a session that is being made cannot be stopped yet, and must not begin after this.
    this.countStop(seatId);
    const seat = await this.seatInFilm(filmId, seatId);
    this.dropTimer(seatId);
    this.waiters.end(seatId);
    this.pausing.delete(seatId);
    await this.stopWork(seat);
    // Stopped is more than paused: the end of a pause does not start it again.
    await this.deps.store.setValue(cutKey(seatId), null);
    this.publish(filmId, seatId);
  }

  /**
   * The next turn of an agent on a server begins a new conversation, with the briefing. What was
   * said so far stays readable here, and its files stay where they are.
   */
  async startOver(filmId: string, seatId: string): Promise<void> {
    const seat = await this.seatInFilm(filmId, seatId);
    if (seat.runtime.kind !== "server") {
      throw new Error("Only an agent on a server can begin a new conversation here.");
    }
    // In the lock of its turns, so that none begins in between.
    await this.locks.withLock(`turn:${seatId}`, async () => {
      const { state } = await this.reading(seat);
      // Offline is a turn there that can't be reached now.
      if (state === "working" || state === "offline") {
        throw new Error(
          `@${seat.handle} is still working. Wait until it is done, or stop it first.`,
        );
      }
      const { store } = this.deps;
      const [last] = await store.listTurns(seatId, 1);
      const key = startOverKey(seatId);
      if (!last || (await store.getValue(key)) === last.id) return;
      await store.setValue(key, last.id);
      await this.system({
        filmId,
        body: `@${seat.handle} begins a new conversation with its next turn.`,
      });
    });
    this.publish(filmId, seatId);
  }

  private countStop(seatId: string): void {
    this.stops.set(seatId, (this.stops.get(seatId) ?? 0) + 1);
  }

  /** Whether the person stopped or removed the agent since this was called. */
  private stopWatch(seatId: string): () => boolean {
    const before = this.stops.get(seatId) ?? 0;
    return () => (this.stops.get(seatId) ?? 0) !== before;
  }

  /** Ends a turn that got going while the person stopped the agent. */
  private async stopLate(film: StudioProject, seat: StoredSeat): Promise<void> {
    try {
      await this.stopWork((await this.deps.store.getSeat(seat.id)) ?? seat);
    } catch (error) {
      logger.warn("Could not stop an agent that was just starting:", errorText(error));
      await this.system({
        filmId: film.id,
        body: `@${seat.handle} was starting when you stopped it, and it may still work: ${errorText(error)}`,
        forDirector: true,
      });
    }
  }

  private async stopWork(seat: StoredSeat): Promise<void> {
    if (seat.runtime.kind === "server") await this.deps.servers.stopTurn(seat.id);
    else if (seat.taskId) await this.deps.sessions.stop(seat.taskId);
  }

  /** Hands over what waits, because the person asked for it. */
  async deliver(filmId: string, seatIds: string[], permitFor: PermitFor): Promise<void> {
    const seats = await Promise.all(
      [...new Set(seatIds)].map((seatId) => this.seatInFilm(filmId, seatId)),
    );
    const problems: string[] = [];
    await Promise.all(
      seats.map(async (seat) => {
        try {
          if ((await this.startPersonTurn(seat.id, permitFor(seat.id))) === "busy") {
            problems.push(
              `@${seat.handle} still works. It can read its messages now, or you hand them over after this turn.`,
            );
          }
        } catch (error) {
          problems.push(`@${seat.handle} could not be started: ${errorText(error)}`);
        }
      }),
    );
    if (problems.length > 0) throw new Error(problems.join(" "));
  }

  // ---- The person's messages -----------------------------------------------------------------

  async sendMessage(
    input: {
      filmId: string;
      body: string;
      toSeatIds: string[];
      toEveryone: boolean;
      pictures?: StudioNewPicture[];
      shotId?: string;
      replyToId?: string;
      handover?: StudioHandover;
    },
    permitFor: PermitFor,
    kind: "message" | "review" = "message",
  ): Promise<StudioMessage> {
    if (input.handover) {
      const { handover, ...message } = input;
      return this.deps.films.exclusively(input.filmId, async () => {
        const { item, output } = handover;
        const invalid = () =>
          new Error("The work or recipient changed. Reopen this handover before sending.");
        if (
          (!item && !output) ||
          input.toEveryone ||
          input.toSeatIds.length !== 1 ||
          input.shotId ||
          input.replyToId
        )
          throw invalid();
        const seat = (await this.seats(input.filmId)).find((row) => row.id === input.toSeatIds[0]);
        if (!seat || seat.handle !== handover.handle || seat.runtimeLabel !== handover.runtimeLabel)
          throw invalid();
        if (item) {
          const saved = (await this.deps.store.listItems(input.filmId)).find(
            (row) => row.id === item.id,
          );
          if (
            !saved ||
            saved.revision !== item.revision ||
            (!output && (saved.ownerSeatId !== seat.id || saved.status === "done"))
          )
            throw invalid();
        }
        if (output) {
          const saved = (await this.deps.store.listOutputs(input.filmId)).find(
            (row) => row.id === output.id,
          );
          if (
            !saved ||
            saved.superseded ||
            saved.revision !== output.revision ||
            saved.itemId !== (item?.id ?? null)
          )
            throw invalid();
          if (saved.state === "approved")
            await this.host.work.assertCurrent(await this.openFilm(input.filmId), saved);
        }
        return this.sendMessage(message, permitFor, output ? "review" : "message");
      });
    }
    const film = await this.openFilm(input.filmId);
    const body = input.body.trim();
    const { pictures = [] } = input;
    if (!body && pictures.length === 0) throw new Error("Write a message first.");
    if (body.length > STUDIO_LIMITS.message) {
      throw new Error(`A message can have up to ${STUDIO_LIMITS.message} characters.`);
    }
    const crew = await this.deps.store.listSeats(film.id, false);
    const receivers = input.toEveryone
      ? crew
      : crew.filter((seat) => input.toSeatIds.includes(seat.id));
    if (!input.toEveryone && receivers.length !== new Set(input.toSeatIds).size) {
      throw new Error("One of these agents is no longer in the crew.");
    }
    if (receivers.length === 0) {
      throw new Error(
        input.toEveryone ? "Add an agent first." : "Choose which agent the message is for.",
      );
    }
    if (input.shotId) {
      const shots = await this.deps.store.listShots(film.id);
      if (!shots.some((shot) => shot.id === input.shotId)) {
        throw new Error("This shot is no longer in the film.");
      }
    }
    if (input.replyToId) {
      const answered = await this.deps.store.getMessage(input.replyToId);
      if (answered?.filmId !== film.id) throw new Error("The message you answer is not here.");
    }
    const messageId = randomUUID();
    const names =
      pictures.length > 0 ? await this.deps.films.savePictures(film, messageId, pictures) : [];
    const message = await this.append(film, {
      eventId: messageId,
      kind,
      fromSeatId: null,
      toSeatIds: input.toEveryone ? [] : receivers.map((seat) => seat.id),
      toEveryone: input.toEveryone,
      recipients: receivers.map((seat) => seat.id),
      body,
      hop: 0,
      ...(names.length > 0 ? { pictures: names } : {}),
      ...(input.shotId ? { shotId: input.shotId } : {}),
      ...(input.replyToId ? { replyToId: input.replyToId } : {}),
    }).catch(async (error: unknown) => {
      if (names.length > 0) {
        await this.deps.films
          .removePictures(film, messageId)
          .catch((problem: unknown) => logger.warn("Pictures were left behind:", problem));
      }
      throw error;
    });
    // The message is safe; the starts can take a while on a server, so the window does not wait.
    for (const seat of receivers)
      this.inBackground(this.startOrTell(seat, permitFor(seat.id), message.id));
    return message;
  }

  async sendNotes(
    input: { filmId: string; cutId: string; toSeatIds: string[] },
    permitFor: PermitFor,
  ): Promise<StudioMessage> {
    const { filmId, cutId, toSeatIds } = input;
    return this.deps.notes.sendOpenNotes(filmId, cutId, async ({ text, shotId }) => {
      const what = JSON.stringify([cutId, text, [...toSeatIds].sort()]);
      const last = this.lastNotes;
      if (last?.what === what && this.deps.now() - last.at < SAME_NOTES_MS) return last.message;
      const message = await this.sendMessage(
        { filmId, body: text, toSeatIds, toEveryone: false, ...(shotId ? { shotId } : {}) },
        permitFor,
        "review",
      );
      this.lastNotes = { what, at: this.deps.now(), message };
      return message;
    });
  }

  async releaseClaim(filmId: string, claimId: string): Promise<void> {
    await this.deps.store.releaseClaim(filmId, { id: claimId });
    this.publish(filmId);
  }

  /**
   * The film was paused, let go on, archived or opened again, or its messages may now start agents
   * on the person's plans, or no longer.
   */
  filmChanged(filmId: string): void {
    // Invalidate a pending automatic decision before the next asynchronous read.
    this.projectChanges.set(filmId, (this.projectChanges.get(filmId) ?? 0) + 1);
    this.inBackground(
      (async () => {
        const film = await this.deps.store.getFilm(filmId);
        if (!film || film.archivedAt !== undefined) return;
        if (!film.paused) await this.deps.store.setValue(pausedKey(filmId), null);
        const waiting = await this.deps.store.waitingCounts(filmId);
        for (const [seatId, count] of Object.entries(waiting)) {
          if (count === 0) continue;
          if (film.paused) this.considerSoon(seatId);
          else await this.moveOn(seatId);
        }
      })(),
    );
  }

  /**
   * The person paused the crew or let it go on, in the window. A pause asks the turns that run now
   * to end. Its end starts those agents again: that click is the person's yes for these turns.
   */
  async pauseChanged(filmId: string, paused: boolean, permitFor: PermitFor): Promise<void> {
    // One at a time: a quick on and off must not ask an agent to stop after the pause is over.
    await this.locks.withLock(`pause:${filmId}`, async () => {
      if (((await this.deps.store.getFilm(filmId))?.paused ?? false) !== paused) return;
      const seats = await this.deps.store.listSeats(filmId, false);
      if (!paused) return this.goOn(filmId, seats, permitFor);
      await Promise.all(
        seats.map(async (seat) => {
          if (this.pausing.has(seat.id) || !inATurn((await this.reading(seat)).state)) return;
          await this.askToPause(seat);
        }),
      );
    });
  }

  private async askToPause(seat: StoredSeat): Promise<void> {
    const reading =
      seat.taskId && seat.runtime.kind !== "server"
        ? this.deps.sessions.tellTurn(seat.taskId, PAUSE_NOTE)
        : null;
    this.pausing.set(seat.id, reading ? "told" : "next_call");
    if (reading) await this.deps.store.setValue(cutKey(seat.id), "1");
    // It would sit out its wait first; nothing from a colleague comes during a pause.
    this.waiters.get(seat.id)?.settle({ kind: "held", reason: "paused" });
    this.publish(seat.filmId, seat.id);
    // Not one of the works that `close` waits for: the step can take long.
    void reading?.then((read) => {
      if (read || this.closed) return;
      // The turn came to its own end first, so there is nothing to go on with.
      this.pausing.delete(seat.id);
      this.inBackground(this.deps.store.setValue(cutKey(seat.id), null));
    });
  }

  private async goOn(filmId: string, seats: StoredSeat[], permitFor: PermitFor): Promise<void> {
    const cut: StoredSeat[] = [];
    for (const seat of seats) {
      this.pausing.delete(seat.id);
      if ((await this.deps.store.getValue(cutKey(seat.id))) === null) continue;
      if (goesOnAfterPause(await this.reading(seat))) cut.push(seat);
      else await this.deps.store.setValue(cutKey(seat.id), null);
    }
    const film = await this.deps.store.getFilm(filmId);
    if (cut.length === 0 || !film || film.archivedAt !== undefined) return;
    const message = await this.append(film, {
      kind: "system",
      fromSeatId: null,
      toSeatIds: cut.map((seat) => seat.id),
      body: GO_ON_MESSAGE,
      hop: 0,
    });
    for (const seat of cut) {
      await this.deps.store.setValue(cutKey(seat.id), null);
      this.inBackground(this.goOnWith(seat, permitFor(seat.id), message.id));
    }
  }

  /** An agent on a server takes nothing while it still ends its turn, so it is tried again after. */
  private async goOnWith(
    seat: StoredSeat,
    permit: PersonPermit,
    messageId: string,
    stopped = this.stopWatch(seat.id),
  ): Promise<void> {
    if ((await this.startOrTell(seat, permit, messageId)) !== "busy") return;
    const timer = setTimeout(() => {
      this.inBackground(
        (async () => {
          if (this.closed || stopped() || !(await this.activeSeat(seat.id))) return;
          // It was handed over meanwhile, or read in the turn.
          const waiting = await this.deps.store.unreadFor(seat.id, ["waiting"]);
          if (!waiting.some((message) => message.id === messageId)) return;
          // Paused again: the end of that pause starts it.
          const film = await this.deps.store.getFilm(seat.filmId);
          if (film?.paused) return this.deps.store.setValue(cutKey(seat.id), "1");
          await this.goOnWith(seat, permit, messageId, stopped);
        })(),
      );
    }, GO_ON_RETRY_MS);
    timer.unref?.();
  }

  // ---- CrewPort ------------------------------------------------------------------------------

  async call(call: StudioToolCall): Promise<StudioToolResult> {
    if (this.closed) return { ok: false, text: "CoWork OS is closing. Try again later." };
    try {
      const seat = await this.deps.store.getSeat(call.seatId);
      const film = seat && (await this.deps.store.getFilm(seat.filmId));
      if (!seat || seat.removedAt !== undefined || !film) {
        return { ok: false, text: "You are no longer in the crew of this project. End your turn." };
      }
      if (!acceptsStudioCall(film.kind, call.tool, call.input))
        return {
          ok: false,
          text: "This tool or field is unavailable in this project. Check studio_status.",
        };
      if (film.archivedAt !== undefined && !STUDIO_READ_TOOLS.includes(call.tool)) {
        return { ok: false, text: "The owner archived this project. End your turn." };
      }
      const result = await runStudioTool(
        {
          host: this.host,
          seat,
          film,
          ...(call.signal ? { signal: call.signal } : {}),
          ...(call.transfer ? { transfer: call.transfer } : {}),
          ...(call.limits ? { limits: call.limits } : {}),
        },
        call.tool,
        call.input,
      );
      if (this.pausing.get(seat.id) === "next_call") {
        this.pausing.set(seat.id, "told");
        await this.deps.store.setValue(cutKey(seat.id), "1");
        this.publish(film.id, seat.id);
        return { ...result, text: `${result.text}\n\n${PAUSE_NOTE}` };
      }
      if (!result.ok || SHOW_WAITING.includes(call.tool)) return result;
      // Nothing is put into a running turn, so a working agent hears here that something waits.
      const waiting = await this.waitingFor(seat.id);
      const count = readyForWaiter(waiting, film.paused).length;
      if (count === 0) return result;
      const text = `${count === 1 ? "1 message waits" : `${count} messages wait`} for you: call studio_inbox.`;
      return { ...result, text: `${result.text}\n\n${text}` };
    } catch (error) {
      if (!(error instanceof ToolProblem)) logger.warn(`${call.tool} failed:`, errorText(error));
      return {
        ok: false,
        text:
          error instanceof ToolProblem
            ? error.message
            : `${call.tool} did not work: ${errorText(error)}`,
      };
    }
  }

  async seatForTask(taskId: string): Promise<{ seat: StoredSeat; film: StudioProject } | null> {
    return this.withFilm(await this.deps.store.seatByTask(taskId));
  }

  async seatWithFilm(seatId: string): Promise<{ seat: StoredSeat; film: StudioProject } | null> {
    return this.withFilm(await this.deps.store.getSeat(seatId));
  }

  private async withFilm(
    seat: StoredSeat | null,
  ): Promise<{ seat: StoredSeat; film: StudioProject } | null> {
    if (!seat || seat.removedAt !== undefined) return null;
    const film = await this.deps.store.getFilm(seat.filmId);
    return film ? { seat, film } : null;
  }

  async briefing(seat: StoredSeat, film: StudioProject): Promise<string> {
    const { runtime } = seat;
    const [seats, accounts, shots, folder, progress, items] = await Promise.all([
      this.seats(film.id),
      runtime.kind === "server" ? this.deps.servers.accounts().catch(() => []) : [],
      isFilmProject(film) ? this.deps.store.listShots(film.id) : [],
      this.deps.films.projectPath(film),
      isFilmProject(film) ? this.deps.films.progress(film.id).catch(() => []) : [],
      isFilmProject(film) ? [] : this.deps.store.listItems(film.id),
    ]);
    return buildBriefing({
      film,
      folder,
      handle: seat.handle,
      role: seat.role,
      onServer: runtime.kind === "server",
      onlyStudioCommand:
        runtime.kind === "server" &&
        runtime.access === "edit" &&
        accounts.find((account) => account.id === runtime.accountId)?.program === "claude",
      crew: seats,
      items,
      seatId: seat.id,
      shots,
      progress,
      machines: this.deps.machines
        .list()
        .filter((machine) => film.crewMachineIds.includes(machine.id))
        .map((machine) => machine.name),
    });
  }

  async takeWaiting(
    seatId: string,
  ): Promise<{ text: string; messageIds: string[]; hop: number } | null> {
    const seat = await this.activeSeat(seatId);
    if (!seat) return null;
    return this.locks.withLock(`take:${seatId}`, async () => {
      const { messages } = await this.selectMessages(seatId, () => true, TURN_CHARACTERS);
      if (messages.length === 0) return null;
      const text = await this.write(seat, messages);
      const hop = hopOfNewest(messages);
      await this.setHop(seatId, hop);
      await this.deps.store.setValue(heldKey(seatId), null);
      await this.confirmTurn(seatId, messages);
      this.publish(seat.filmId, seatId);
      return { text, messageIds: messages.map((message) => message.id), hop };
    });
  }

  async system(input: Parameters<CrewPort["system"]>[0]): Promise<void> {
    const film = await this.deps.store.getFilm(input.filmId);
    if (!film) return;
    const crew = new Set((await this.deps.store.listSeats(film.id, false)).map((seat) => seat.id));
    // An agent that was removed since gets nothing, and the line still stands in the channel.
    const toSeatIds = (input.toSeatIds ?? []).filter((seatId) => crew.has(seatId));
    const taken = await Promise.all(toSeatIds.map((seatId) => this.takenHop(seatId)));
    await this.append(film, {
      kind: "system",
      eventId: input.eventId,
      fromSeatId: null,
      toSeatIds,
      body: input.body.slice(0, STUDIO_LIMITS.message),
      forDirector: input.forDirector ?? false,
      // The end of a render goes on from the agent that started it. The person did not step in.
      hop: Math.max(0, ...taken.map(nextHop)),
      ...(input.shotId ? { shotId: input.shotId } : {}),
    });
    for (const seatId of toSeatIds) await this.tryMoveOn(seatId);
  }

  /**
   * The person opened a machine to the crew and it can take work. Every agent that has worked here
   * hears of it: nothing says which one asked for the machine. It moves on like the end of a
   * render, so a pause, the hourly limit and `planStarts` hold. One that was never started stays
   * so; its briefing names the machine.
   */
  async machineOpened(filmId: string, machineName: string): Promise<void> {
    const toSeatIds = (await this.seats(filmId))
      .filter((seat) => seat.state !== "new")
      .map((seat) => seat.id);
    await this.system({ filmId, toSeatIds, body: machineOpenedText(machineName) });
  }

  /**
   * For a message that is stored already. A receiver whose wait fails still has it unread, and
   * whoever posted it must not post it again.
   */
  private async tryMoveOn(seatId: string): Promise<boolean> {
    try {
      await this.moveOn(seatId);
      return true;
    } catch (error) {
      logger.warn("Could not hand a message to a waiting agent:", errorText(error));
      return false;
    }
  }

  seatChanged(seatId: string): void {
    if (this.closed) return;
    this.inBackground(
      (async () => {
        const seat = await this.activeSeat(seatId);
        if (!seat) return;
        this.publish(seat.filmId, seatId);
        this.considerSoon(seatId);
        if (seat.runtime.kind === "server") await this.settleTurn(seat);
      })(),
    );
  }

  /** A session was deleted. The daemon says nothing about it, and the seat has lost its id. */
  taskDeleted(taskId: string): void {
    const seatId = this.seatOfTask.get(taskId);
    this.seatOfTask.delete(taskId);
    if (seatId && this.openings.get(seatId)?.taskId === taskId) this.openings.delete(seatId);
    if (this.closed || seatId === null) return;
    if (seatId) this.seatChanged(seatId);
    // Nothing was heard of it since the start, so whose it was can't be told anymore.
    else this.deps.publish({ scope: "film" });
  }

  private taskChanged(taskId: string): void {
    const known = this.seatOfTask.get(taskId);
    if (known) this.seatChanged(known);
    if (known !== undefined || this.closed) return;
    this.inBackground(
      (async () => {
        const seat = await this.deps.store.seatByTask(taskId);
        // A session can become a seat while this was read; that entry is the newer one.
        if (!this.seatOfTask.has(taskId)) this.rememberTask(taskId, seat?.id ?? null);
        if (seat) this.seatChanged(seat.id);
      })(),
    );
  }

  /**
   * The person wrote to an agent in its session instead of the channel. They stepped in there as
   * well, so the count begins again for this agent and for what waits for it by now.
   */
  private personWrote(taskId: string, afterTurn: boolean): void {
    if (this.closed || this.seatOfTask.get(taskId) === null) return;
    const at = this.deps.now();
    this.inBackground(
      (async () => {
        const seat = await this.deps.store.seatByTask(taskId);
        if (!seat || seat.removedAt !== undefined) return;
        // What the person asks for now is theirs to end, also during a pause.
        this.pausing.delete(seat.id);
        await this.setHop(seat.id, 0);
        await this.deps.store.setValue(wroteKey(seat.id), String(at));
        await this.deps.store.setValue(heldKey(seat.id), null);
        await this.moveOn(seat.id);
        if (!afterTurn) this.waiters.get(seat.id)?.settle({ kind: "session" });
      })(),
    );
  }

  private rememberTask(taskId: string, seatId: string | null): void {
    if (this.seatOfTask.size >= MAX_KNOWN_TASKS) this.seatOfTask.clear();
    this.seatOfTask.set(taskId, seatId);
  }

  // ---- Agents' messages ----------------------------------------------------------------------

  private async postFromSeat(input: Parameters<ToolHost["post"]>[0]): Promise<string[]> {
    const { film, from } = input;
    const crew = (await this.deps.store.listSeats(film.id, false)).filter(
      (seat) => seat.id !== from.id,
    );
    const receivers = input.toEveryone
      ? crew
      : crew.filter((seat) => input.toSeatIds.includes(seat.id));
    if (
      input.toEveryone
        ? receivers.length === 0 && !input.forDirector
        : receivers.length !== new Set(input.toSeatIds).size
    )
      throw new ToolProblem(
        "Nothing was sent. The crew changed. Check the recipients and try again.",
      );
    const hop = nextHop(await this.takenHop(from.id));
    await this.append(film, {
      fromSeatId: from.id,
      toSeatIds: input.toEveryone ? [] : receivers.map((seat) => seat.id),
      toEveryone: input.toEveryone,
      recipients: receivers.map((seat) => seat.id),
      forDirector: input.forDirector,
      // A key that an agent read somewhere does not belong in the channel or the database.
      body: redactSecrets(input.body).text.slice(0, STUDIO_LIMITS.message),
      hop,
      ...(input.shotId ? { shotId: input.shotId } : {}),
    });
    const lines = await Promise.all(
      receivers.map(async (seat) => {
        const { state } = await this.reading(seat);
        const { wakesItself } = this.route(seat, film);
        const wakesLastHour =
          wakesItself && !input.toEveryone && !film.paused && hop <= STUDIO_LIMITS.wakeHops
            ? await this.deps.store
                .countWakes(seat.id, this.deps.now() - WAKE_WINDOW_MS)
                .catch(() => null)
            : 0;
        return describeDelivery({
          handle: seat.handle,
          wakesItself,
          wakesLastHour,
          state,
          waitsNow: this.waiters.get(seat.id) !== undefined,
          toEveryone: input.toEveryone,
          paused: film.paused,
          hop,
        });
      }),
    );
    for (const [index, seat] of receivers.entries()) {
      if (!(await this.tryMoveOn(seat.id))) {
        lines[index] = `@${seat.handle} has a message waiting.`;
      }
    }
    return [...lines, ...(input.forDirector ? ["The director sees it in the channel."] : [])];
  }

  private async readInbox(
    seat: StoredSeat,
    prepare: Parameters<ToolHost["readInbox"]>[1],
    signal?: AbortSignal,
  ): Promise<StudioToolResult> {
    const version = this.projectChanges.get(seat.filmId);
    const stopped = this.stopWatch(seat.id);
    const film = await this.deps.store.getFilm(seat.filmId);
    if (!film || film.archivedAt !== undefined) throw new ToolProblem("This project is closed.");
    const { paused } = film;
    const { messages, more, held } = await this.selectMessages(
      seat.id,
      (message) => readyForWaiter([message], paused).length > 0,
      TOOL_CHARACTERS,
    );
    const onServer = seat.runtime.kind === "server";
    // On a server others are on their way in an answer that nobody may have read yet.
    const given = onServer ? (await this.givenMessages(seat.id))?.messageIds : undefined;
    // What came with a turn has been in front of the agent; it is listed once as a reminder.
    const before = (await this.deps.store.unreadFor(seat.id, ["delivered"])).filter(
      ({ id }) => !onServer || given?.includes(id),
    );
    const earlier = before.slice(0, MAX_REMINDED);
    const reason = heldFromWaiter(held, paused);
    const answer = await prepare({
      messages,
      more,
      earlier,
      earlierLeft: before.length - earlier.length,
      ...(reason ? { held: { count: held.length, reason } } : {}),
    });
    const ensureActive = () => {
      if (
        this.closed ||
        stopped() ||
        signal?.aborted ||
        version !== this.projectChanges.get(seat.filmId)
      ) {
        throw new ToolProblem("This inbox read was interrupted. Messages for you are kept.");
      }
    };
    ensureActive();
    if (messages.length > 0) {
      await this.setHop(seat.id, hopOfNewest(messages));
      await this.deps.store.setValue(heldKey(seat.id), null);
      ensureActive();
    }
    const read = onServer ? earlier : [...messages, ...earlier];
    if (read.length > 0) {
      await this.deps.store.setDeliveries(
        seat.id,
        read.map((message) => message.id),
        "read",
        this.deps.now(),
      );
    }
    if (onServer && messages.length > 0) await this.confirmTurn(seat.id, messages);
    if (messages.length + earlier.length > 0) this.publish(seat.filmId, seat.id);
    return answer;
  }

  private async wait(
    seat: StoredSeat,
    seconds: number,
    signal?: AbortSignal,
  ): Promise<WaitOutcome> {
    const waiter = this.waiters.start(seat.id, seconds * 1000, signal);
    // First in the list, then a look: a message that comes in between is not missed.
    await this.serveWaiter(seat.id);
    // The session hands over what is queued in it only after this call, so do not sit on it.
    if (seat.taskId && this.deps.sessions.messageWaits(seat.taskId)) {
      waiter.settle({ kind: "session" });
    }
    return waiter.result;
  }

  /** Gives an agent inside `studio_wait` its messages. True when that happened. */
  private async serveWaiter(seatId: string, messageId?: string): Promise<boolean> {
    const waiter = this.waiters.get(seatId);
    if (!waiter) return false;
    try {
      return await this.locks.withLock(`take:${seatId}`, async () => {
        if (!waiter.open) return false;
        const seat = await this.activeSeat(seatId);
        if (!seat) return false;
        const version = this.projectChanges.get(seat.filmId);
        const film = await this.deps.store.getFilm(seat.filmId);
        if (!film || film.archivedAt !== undefined)
          throw new ToolProblem("This project is closed.");
        const { messages, more, held } = await this.selectMessages(
          seatId,
          (message) => readyForWaiter([message], film.paused).length > 0,
          TOOL_CHARACTERS,
          messageId,
        );
        if (messages.length === 0) {
          const reason = heldFromWaiter(held, film.paused);
          if (reason) waiter.settle({ kind: "held", reason });
          return false;
        }
        const text = await this.write(seat, messages, true);
        const stillWaiting = () => {
          if (version !== this.projectChanges.get(seat.filmId))
            throw new ToolProblem("The project changed during the wait.");
          return waiter.open;
        };
        if (!stillWaiting()) return false;
        await this.setHop(seatId, hopOfNewest(messages));
        await this.deps.store.setValue(heldKey(seatId), null);
        if (!stillWaiting()) return false;
        // Claim this wait before the final write. Release its answer only after the receipt.
        const receipt = this.deps.store.setDeliveries(
          seatId,
          messages.map((message) => message.id),
          seat.runtime.kind === "server" ? "delivered" : "read",
          this.deps.now(),
        );
        waiter.settle(
          receipt.then<WaitOutcome, WaitOutcome>(
            () => ({ kind: "messages", messages, more, text }),
            () => ({ kind: "ended" }),
          ),
        );
        await receipt;
        this.publish(seat.filmId, seatId);
        return true;
      });
    } catch (error) {
      waiter.settle({ kind: "ended" });
      throw error;
    }
  }

  // ---- Handing over --------------------------------------------------------------------------

  /** A message arrived for a seat: a waiting agent gets it now, others after a short pause. */
  private async moveOn(seatId: string): Promise<void> {
    if (await this.serveWaiter(seatId)) return;
    this.considerSoon(seatId);
  }

  private considerSoon(seatId: string, delay = WAKE_DEBOUNCE_MS): void {
    const due = this.deps.now() + delay;
    // News must not wait for the end of a long pause that was set before it came.
    if (this.closed || (this.timers.get(seatId)?.due ?? Infinity) <= due) return;
    this.dropTimer(seatId);
    const timer = setTimeout(() => {
      this.timers.delete(seatId);
      this.inBackground(this.considerWake(seatId));
    }, delay);
    timer.unref?.();
    this.timers.set(seatId, { due, timer });
  }

  private dropTimer(seatId: string): void {
    clearTimeout(this.timers.get(seatId)?.timer);
    this.timers.delete(seatId);
  }

  private considerWake(seatId: string): Promise<void> {
    const stopped = this.stopWatch(seatId);
    return this.locks.withLock(`turn:${seatId}`, async () => {
      if (this.closed || (await this.serveWaiter(seatId)) || this.waiters.get(seatId)) return;
      const seat = await this.activeSeat(seatId);
      if (!seat || stopped()) return;
      await this.settleOpening(seat);
      const version = this.projectChanges.get(seat.filmId);
      const cancelled = () =>
        this.closed || stopped() || this.projectChanges.get(seat.filmId) !== version;
      const film = await this.deps.store.getFilm(seat.filmId);
      if (!film || film.archivedAt !== undefined) return;
      if (!this.route(seat, film).wakesItself) return;
      // What a turn on a server was given and never read waits again before this is decided.
      if (seat.runtime.kind === "server" && (await this.settle(seat)) === "running") {
        return this.considerSoon(seatId, STILL_WORKING_MS);
      }
      const now = this.deps.now();
      const failedUntil = this.failedUntil.get(seatId) ?? 0;
      if (failedUntil > now) return this.considerSoon(seatId, failedUntil - now);
      const waiting = await this.waitingFor(seatId);
      if (waiting.length === 0) {
        this.wakeHolds.delete(seatId);
        return;
      }
      const rules = {
        wakesItself: true,
        state: (await this.reading(seat)).state,
        paused: film.paused,
        wakesLastHour: await this.deps.store.countWakes(seatId, now - WAKE_WINDOW_MS),
        waiting,
      };
      const decision = decideWake(rules);
      if (!film.paused && (await this.deps.store.getValue(pausedKey(film.id)))) {
        await this.deps.store.setValue(pausedKey(film.id), null);
      }
      if (cancelled()) return;
      if (!decision.wake) {
        const hold = decision.reason ?? "broadcast";
        if (hold === "paused" || hold === "hops" || hold === "rate" || hold === "broadcast") {
          if (this.wakeHolds.get(seatId) !== hold) {
            this.wakeHolds.set(seatId, hold);
            this.publish(film.id, seatId);
          }
        } else this.wakeHolds.delete(seatId);
        if (decision.reason) await this.tellHeld(film, seat, decision.reason);
        if (decision.reason === "rate") this.considerSoon(seatId, RETRY_MS);
        if (decision.reason === "working") {
          // Where a turn of its own would be allowed, the one that only waits may go on as well.
          if (decideWake({ ...rules, state: "idle" }).wake)
            await this.tellWaitingTurn(seat, waiting);
          this.considerSoon(seatId, STILL_WORKING_MS);
        }
        return;
      }
      this.wakeHolds.delete(seatId);
      await this.wakeSeat(film, seat, decision.wake, stopped, cancelled);
    });
  }

  /**
   * A turn stays open while a command of its own runs in the background, which can take an hour.
   * It is told that something waits, and reads that with its own tool: the note holds no words of
   * another agent. It counts as an automatic start, because the model goes on for it.
   */
  private async tellWaitingTurn(
    seat: StoredSeat,
    waiting: readonly UnreadMessage[],
  ): Promise<void> {
    if (!seat.taskId || seat.runtime.kind === "server") return;
    const newest = Math.max(...waiting.map((message) => message.seq));
    if ((this.toldOf.get(seat.id) ?? 0) >= newest) return;
    const reading = this.deps.sessions.tellTurn(seat.taskId, WAITING_NOTE, true);
    if (!reading) return;
    this.toldOf.set(seat.id, newest);
    void reading.then((read) => {
      // The turn came to its end first. The next one brings the message, or is told again.
      if (!read && this.toldOf.get(seat.id) === newest) this.toldOf.delete(seat.id);
    });
    await this.deps.store.recordWake(seat.id, this.deps.now());
  }

  private async wakeSeat(
    film: StudioProject,
    seat: StoredSeat,
    waiting: UnreadMessage[],
    stopped: () => boolean,
    cancelled: () => boolean,
  ): Promise<void> {
    const ids = new Set(waiting.map((message) => message.id));
    const { messages, more } = await this.reserveTurn(seat.id, { automatic: ids });
    if (messages.length === 0) return;
    let before: number | null | undefined;
    try {
      const text = await this.write(seat, messages);
      const fromAgents = messages.some(includesOutsideText);
      const onServer = seat.runtime.kind === "server";
      const opening = seat.taskId || onServer ? undefined : await this.prepareOpening(seat, film);
      if (cancelled() || !this.route(seat, film).wakesItself) return;
      // `cancelled` covers the switch too: once it was turned off, nothing below starts a turn.
      const permit = film.planStarts ? new ProjectPermit(seat.id, film.id, cancelled) : null;
      // Failed starts count too. Keep this inside the reservation's cleanup boundary.
      await this.deps.store.recordWake(seat.id, this.deps.now());
      before = await this.takenHop(seat.id);
      await this.setHop(seat.id, hopOfNewest(messages));
      if (cancelled()) {
        await this.setHop(seat.id, before);
        return;
      }
      if (onServer && permit) {
        await this.startServerTurn(seat, film, messages, text, permit, cancelled);
      } else if (seat.taskId) {
        await this.deps.sessions.wake({
          taskId: seat.taskId,
          text,
          messageId: handoverId(seat.id, messages, text),
          seatId: seat.id,
          permit,
          ...(fromAgents ? { fromAgents } : {}),
        });
        await this.confirmTurn(seat.id, messages);
      } else {
        // The person added it without a task, so a colleague's message is its first one.
        await this.openSession(seat, film, {
          text,
          messages,
          fromAgents,
          permit,
          stopped: cancelled,
          opening,
        });
      }
      await this.deps.store.setValue(heldKey(seat.id), null);
      if (stopped()) return await this.stopLate(film, seat);
      if (more > 0 && messages.some(asksForTurn)) this.considerSoon(seat.id);
    } catch (error) {
      // As in `startPersonTurn`: the record of the turn says whether the messages wait again.
      if (seat.runtime.kind === "server") await this.settle(seat);
      if (before !== undefined) await this.setHop(seat.id, before);
      if (cancelled()) return;
      this.wakeHolds.set(seat.id, "retry");
      this.failedUntil.set(seat.id, this.deps.now() + FAILED_START_MS);
      this.considerSoon(seat.id, RETRY_MS);
      logger.warn("Could not start an agent's turn:", errorText(error));
      await this.tellOnce(
        film,
        heldKey(seat.id),
        "failed",
        `@${seat.handle} could not be started, so its messages wait: ${errorText(error)}`,
        true,
      );
    } finally {
      this.admitting.delete(seat.id);
    }
    this.publish(film.id, seat.id);
  }

  private async tellHeld(film: StudioProject, seat: StoredSeat, reason: HoldReason): Promise<void> {
    const notice = holdNotice(reason, seat.handle);
    if (!notice) return;
    const key = reason === "paused" ? pausedKey(film.id) : heldKey(seat.id);
    await this.tellOnce(film, key, reason, notice.body, notice.forDirector);
  }

  /** One line per reason; the next one only after messages moved again. */
  private tellOnce(
    film: StudioProject,
    key: string,
    reason: string,
    body: string,
    forDirector: boolean,
  ): Promise<void> {
    return this.locks.withLock(`tell:${key}`, async () => {
      if ((await this.deps.store.getValue(key)) === reason) return;
      await this.deps.store.setValue(key, reason);
      await this.system({ filmId: film.id, body, forDirector });
    });
  }

  /** For messages: they are stored, so a failed start is told in the channel, not as an error. */
  private async startOrTell(
    seat: StoredSeat,
    permit: PersonPermit,
    messageId: string,
  ): Promise<TurnStart | undefined> {
    try {
      return await this.startPersonTurn(seat.id, permit, messageId);
    } catch (error) {
      logger.warn("Could not start an agent's turn:", errorText(error));
      const active = await this.activeSeat(seat.id);
      if (!active) return undefined;
      // Only the person may resume what the app's end cut off; a message never does.
      const interrupted = (await this.reading(active)).interrupted === true;
      await this.system({
        filmId: seat.filmId,
        body: interrupted
          ? `@${seat.handle} was interrupted when CoWork OS closed, so your message waits. Press Resume on its card in Crew.`
          : `@${seat.handle} could not be started, so your message waits: ${errorText(error)}`,
        forDirector: true,
      });
      return undefined;
    }
  }

  /** A turn the person asked for, with everything that waits for this agent. */
  private startPersonTurn(
    seatId: string,
    permit: PersonPermit,
    messageId?: string,
  ): Promise<TurnStart> {
    const stopped = this.stopWatch(seatId);
    return this.locks.withLock(`turn:${seatId}`, async () => {
      this.dropTimer(seatId);
      const seat = await this.activeSeat(seatId);
      if (!seat) throw new Error("This agent is no longer in the crew.");
      if (stopped()) throw new Error(STOPPED_BEFORE);
      const film = await this.openFilm(seat.filmId);
      await this.settleOpening(seat);
      if (await this.serveWaiter(seatId, messageId)) {
        await this.setHop(seatId, 0);
        return "served";
      }
      if (seat.runtime.kind === "server") {
        // A disconnected turn can still be working. Keep its delivery record until the
        // server tells us whether it read the first message, even if its status just changed.
        const { state } = await this.reading(seat);
        const previous = await this.settle(seat);
        if (state === "working" || state === "offline" || previous === "running") {
          const waiting = await this.deps.store.unreadFor(seatId, ["waiting"]);
          return waiting.length > 0 ? "busy" : "nothing";
        }
      }
      const { messages, more } = await this.reserveTurn(seatId, { messageId });
      if (messages.length === 0) return "nothing";
      let before: number | null | undefined;
      try {
        before = await this.takenHop(seatId);
        // A quick agent can send its first message before the start has returned.
        await this.setHop(seatId, 0);
        if (stopped()) throw new Error(STOPPED_BEFORE);
        // Nor may its first call get the note of a pause that was meant for the turn before.
        if (this.pausing.get(seatId) === "next_call") this.pausing.delete(seatId);
        await this.startTurnWith(seat, film, messages, permit, stopped);
      } catch (error) {
        // Server receipts are governed by the durable turn record; local rows still wait.
        if (seat.runtime.kind === "server") await this.settle(seat);
        else if (!stopped()) this.wakeHolds.set(seatId, "retry");
        if (before !== undefined) await this.setHop(seatId, before);
        this.publish(film.id, seatId);
        throw error;
      } finally {
        this.admitting.delete(seat.id);
      }
      if (stopped()) await this.stopLate(film, seat);
      this.failedUntil.delete(seatId);
      this.wakeHolds.delete(seatId);
      this.pausing.delete(seatId);
      if (more > 0) this.considerSoon(seat.id);
      await this.deps.store.setValue(heldKey(seatId), null);
      this.publish(film.id, seatId);
      return "started";
    });
  }

  private async startTurnWith(
    seat: StoredSeat,
    film: StudioProject,
    messages: UnreadMessage[],
    permit: PersonPermit,
    stopped: () => boolean,
  ): Promise<void> {
    const text = await this.write(seat, messages);
    const fromAgents = messages.some(includesOutsideText);
    if (seat.runtime.kind === "server") {
      return this.startServerTurn(seat, film, messages, text, permit, stopped);
    }
    if (seat.taskId && (await this.deps.sessions.state(seat.taskId))) {
      const key = briefKey(seat.id);
      const pending = await this.deps.store.getValue(key);
      const prior = pending?.startsWith("{") ? (JSON.parse(pending) as LocalOpening) : undefined;
      const retry =
        prior?.taskId === seat.taskId &&
        prior.messageIds.length === messages.length &&
        prior.messageIds.every((id, i) => id === messages[i].id)
          ? prior.followUp
          : undefined;
      const whole =
        retry?.text ?? (pending !== null ? await this.firstPrompt(seat, film, text) : text);
      const opening: LocalOpening | undefined =
        pending !== null
          ? { taskId: seat.taskId, messageIds: messages.map((message) => message.id) }
          : undefined;
      if (stopped()) throw new Error(STOPPED_BEFORE);
      await this.deps.sessions.sendAsPerson({
        taskId: seat.taskId,
        text: whole,
        messageId: retry?.messageId ?? handoverId(seat.id, messages, whole),
        beforeSend: opening
          ? async (messageId) => {
              opening.followUp = { messageId, text: whole };
              await this.deps.store.setValue(key, JSON.stringify(opening));
              if (stopped()) throw new Error(STOPPED_BEFORE);
            }
          : undefined,
        seatId: seat.id,
        permit,
        ...(fromAgents ? { fromAgents } : {}),
      });
      // The agent can have begun to wait while its session took the message.
      this.waiters.get(seat.id)?.settle({ kind: "session" });
      if (opening) await this.acceptOpening(seat.id, opening);
      else await this.confirmTurn(seat.id, messages);
      return;
    }
    await this.openSession(seat, film, { text, messages, fromAgents, permit, stopped });
  }

  private async startServerTurn(
    seat: StoredSeat,
    film: StudioProject,
    messages: readonly UnreadMessage[],
    text: string,
    permit: PersonPermit | ProjectPermit,
    stopped: () => boolean,
  ): Promise<void> {
    if (seat.runtime.kind !== "server") throw new Error("This agent does not work on a server.");
    const { accountId } = seat.runtime;
    const [accounts, [last]] = await Promise.all([
      this.deps.servers.accounts(),
      this.deps.store.listTurns(seat.id, 1),
    ]);
    const machineId = accounts.find((account) => account.id === accountId)?.machineId;
    const knowsTheFilm =
      (await conversationToGoOn(this.deps.store, seat.id, machineId)) !== undefined &&
      (await this.deps.store.getValue(briefKey(seat.id))) === null;
    const given: GivenMessages = {
      messageIds: messages.map((message) => message.id),
      after: last?.id ?? null,
      briefing: !knowsTheFilm,
    };
    await this.deps.store.setValue(givenKey(seat.id), JSON.stringify(given));
    // On restart settle() can now restore the messages even if launch never returned.
    await this.confirmTurn(seat.id, messages);
    const prompt = knowsTheFilm ? text : await this.firstPrompt(seat, film, text);
    if (stopped()) throw new Error(STOPPED_BEFORE);
    await this.deps.servers.startTurn({ seat, film, prompt, permit });
  }

  private async prepareOpening(seat: StoredSeat, film: StudioProject) {
    // The briefing shows the shots as the other agents named and described them.
    const others = (await this.deps.store.listSeats(film.id, true)).length > 1;
    return { others, briefing: await this.wholeBriefing(seat, film) };
  }

  private async openSession(
    seat: StoredSeat,
    film: StudioProject,
    first: {
      text: string;
      messages: readonly UnreadMessage[];
      fromAgents: boolean;
      permit: PersonPermit | ProjectPermit | null;
      stopped: () => boolean;
      opening?: { others: boolean; briefing: string };
    },
  ): Promise<void> {
    if (seat.runtime.kind === "server") throw new Error("This agent has no session here.");
    const { others, briefing } = first.opening ?? (await this.prepareOpening(seat, film));
    if (first.stopped()) throw new Error(STOPPED_BEFORE);
    const messageIds = first.messages.map((message) => message.id);
    const { taskId } = await this.deps.sessions.create({
      workspaceId: film.workspaceId,
      title: `@${seat.handle} · ${film.name}`,
      prompt: first.text,
      briefing,
      runtime: seat.runtime satisfies LocalRuntime,
      ...(seat.accessProfileId ? { accessProfileId: seat.accessProfileId } : {}),
      seatId: seat.id,
      permit: first.permit,
      ...(first.fromAgents || others ? { fromAgents: true } : {}),
      // Its first turn looks for the Studio's tools at once, and they are found by the seat. A
      // start that fails after this is tried again in the same session.
      onCreated: (taskId) => this.linkSession(seat, { taskId, messageIds }, first.stopped),
    });
    const opening = { taskId, messageIds };
    // The queue can release a failed start without rejecting create(). A linked
    // task alone does not mean the queue or the executor took the request.
    if (!this.openingAdmitted(seat.id, opening))
      throw new Error("The session did not queue or start its first task.");
    await this.acceptOpening(seat.id, opening);
  }

  private openingAdmitted(seatId: string, receipt: LocalOpening): boolean {
    if (receipt.accepted) return true;
    try {
      if (this.deps.sessions.acceptedOpening(receipt.taskId, receipt.followUp?.messageId))
        return true;
    } catch (error) {
      // An unreadable journal is not a refusal. Hold these rows and retry only the lookup.
      this.openings.set(seatId, receipt);
      this.considerSoon(seatId, RETRY_MS);
      throw error;
    }
    this.openings.delete(seatId);
    return false;
  }

  /** Keep the original admission identity until the channel has recorded delivery. */
  private async acceptOpening(seatId: string, opening: LocalOpening): Promise<void> {
    const receipt = { ...opening, accepted: true };
    try {
      await this.deps.store.setValue(briefKey(seatId), JSON.stringify(receipt));
    } catch (error) {
      // The session has accepted the task. Still attempt the actual delivery write.
      logger.warn("Could not save an initial task receipt:", errorText(error));
    }
    try {
      await this.confirmOpening(seatId, receipt);
    } catch (error) {
      // The session took the work. Retry its receipt, not the prompt.
      logger.warn("Could not confirm an accepted first task:", errorText(error));
    }
  }

  /** Under the turn lock. Older unfinished starts stored only a task id here. */
  private async settleOpening(seat: StoredSeat): Promise<void> {
    if (seat.runtime.kind === "server" || !seat.taskId) return;
    let receipt = this.openings.get(seat.id);
    if (!receipt) {
      const pending = await this.deps.store.getValue(briefKey(seat.id));
      if (!pending?.startsWith("{")) return;
      receipt = JSON.parse(pending) as LocalOpening;
    }
    if (receipt.taskId !== seat.taskId || !this.openingAdmitted(seat.id, receipt)) return;
    await this.confirmOpening(seat.id, { ...receipt, accepted: true });
    this.publish(seat.filmId, seat.id);
  }

  private async confirmOpening(seatId: string, receipt: LocalOpening): Promise<void> {
    const { store } = this.deps;
    try {
      await store.setDeliveries(seatId, receipt.messageIds, "delivered", this.deps.now());
      await store.setValue(briefKey(seatId), null);
      this.openings.delete(seatId);
    } catch (error) {
      this.openings.set(seatId, receipt);
      this.considerSoon(seatId, RETRY_MS);
      throw error;
    }
  }

  // ---- What became of a turn on a server -----------------------------------------------------

  private settleTurn(seat: StoredSeat): Promise<void> {
    return this.locks.withLock(`turn:${seat.id}`, async () => void (await this.settle(seat)));
  }

  /**
   * A turn on a server can end before the agent read anything: at a usage limit, without a
   * sign-in, or because the program did not start. What it was given waits again then.
   * Only called inside the lock of the seat's turn.
   */
  private async settle(seat: StoredSeat): Promise<"none" | "running" | "settled"> {
    const { store } = this.deps;
    const given = await this.givenMessages(seat.id);
    const [turn] = await store.listTurns(seat.id, 1);
    if (!given && !turn) return "none";
    if (turn && (turn.state === "starting" || turn.state === "running")) return "running";
    if (given) {
      const began = turn && turn.id !== given.after;
      if (began && (turn.state === "done" || wasHeard(await store.turnEvents(turn.id)))) {
        await store.setDeliveries(seat.id, given.messageIds, "read", this.deps.now());
        await store.setValue(briefKey(seat.id), null);
      } else {
        await this.putBack(seat.id, given.messageIds);
        if (given.briefing) await store.setValue(briefKey(seat.id), "server");
      }
    }
    // A terminal turn has settled its mailbox and the opening prompt above. A crash
    // between an inbox read and its durable receipt can still leave a delivery behind,
    // even for an older turn whose opening prompt record has already been cleared.
    const unconfirmed = await store.unreadFor(seat.id, ["delivered"]);
    if (!given && !unconfirmed.length) return "none";
    if (unconfirmed.length)
      await this.putBack(
        seat.id,
        unconfirmed.map((m) => m.id),
      );
    if (given) await store.setValue(givenKey(seat.id), null);
    this.publish(seat.filmId, seat.id);
    return "settled";
  }

  private async givenMessages(seatId: string): Promise<GivenMessages | null> {
    const value = await this.deps.store.getValue(givenKey(seatId));
    return value === null ? null : (JSON.parse(value) as GivenMessages);
  }

  private async linkSession(
    { id, filmId }: StoredSeat,
    opening: LocalOpening,
    stopped: () => boolean,
  ): Promise<void> {
    const { taskId } = opening;
    await this.locks.withLock(`crew:${filmId}`, async () => {
      // The person may have changed its name or job, or removed it, in the meantime.
      const current = await this.seatInFilm(filmId, id);
      await this.deps.store.setValue(briefKey(id), JSON.stringify(opening));
      await this.deps.store.putSeat({ ...current, taskId });
    });
    this.rememberTask(taskId, id);
    if (stopped()) throw new Error(STOPPED_BEFORE);
  }

  private async firstPrompt(seat: StoredSeat, film: StudioProject, text: string): Promise<string> {
    return `${await this.wholeBriefing(seat, film)}${STUDIO_FIRST_TASK}${text}`;
  }

  async wholeBriefing(seat: StoredSeat, film: StudioProject): Promise<string> {
    const briefing = await this.briefing(seat, film);
    return briefWasCut(briefing, film)
      ? `${briefing}\n\nThe whole description of the ${isFilmProject(film) ? "film by the director" : "project by the owner"}:\n${film.brief.trim()}`
      : briefing;
  }

  // ---- Small parts ---------------------------------------------------------------------------

  /**
   * Called under the turn lock. Select under the inbox lock but release it before starting a
   * session: a running agent can still read other messages. A restart loses the reservation,
   * not the messages, and a retried handover still uses the session's stable handover id.
   */
  private reserveTurn(
    seatId: string,
    source: { automatic: Set<string> } | { messageId?: string },
  ): Promise<{ messages: UnreadMessage[]; more: number }> {
    return this.locks.withLock(`take:${seatId}`, async () => {
      const waiting = await this.waitingFor(seatId);
      const ready =
        "automatic" in source
          ? waiting.filter((message) => source.automatic.has(message.id))
          : waiting;
      const trigger =
        "automatic" in source
          ? ready.find(canStartTurn)
          : source.messageId
            ? ready.find((message) => message.id === source.messageId)
            : (ready.find(asksForTurn) ?? ready[0]);
      // The inbox may have taken the trigger after the wake decision. News alone starts no turn.
      if (!trigger) return { messages: [], more: 0 };
      const messages = fitMessages(ready, TURN_CHARACTERS, trigger);
      this.admitting.set(seatId, new Set(messages.map((message) => message.id)));
      return { messages, more: ready.length - messages.length };
    });
  }

  private confirmTurn(seatId: string, messages: readonly UnreadMessage[]): Promise<void> {
    return this.deps.store.setDeliveries(
      seatId,
      messages.map((message) => message.id),
      "delivered",
      this.deps.now(),
    );
  }

  /** Under take:seatId. Keep the rows waiting until the full answer is ready. */
  private async selectMessages(
    seatId: string,
    pick: (message: UnreadMessage) => boolean,
    characters: number,
    preferredId?: string,
  ): Promise<{ messages: UnreadMessage[]; more: number; held: UnreadMessage[] }> {
    const waiting = await this.waitingFor(seatId);
    const ready = waiting.filter(pick);
    const preferred = preferredId ? ready.find((message) => message.id === preferredId) : undefined;
    const messages = fitMessages(ready, characters, preferred);
    return {
      messages,
      more: ready.length - messages.length,
      held: waiting.filter((message) => !ready.includes(message)),
    };
  }

  /** Messages from before the person wrote to the agent in its session count from 0 again. */
  private async waitingFor(seatId: string): Promise<UnreadMessage[]> {
    // Admission may finish while this snapshot is being read.
    const reserved = this.admitting.get(seatId);
    const opening = this.openings.get(seatId);
    const [rows, wrote] = await Promise.all([
      this.deps.store.unreadFor(seatId, ["waiting"]),
      this.deps.store.getValue(wroteKey(seatId)),
    ]);
    const waiting =
      reserved || opening
        ? rows.filter(({ id }) => !reserved?.has(id) && !opening?.messageIds.includes(id))
        : rows;
    if (wrote === null) return waiting;
    return waiting.map((message) =>
      message.createdAt <= Number(wrote) ? { ...message, hop: 0 } : message,
    );
  }

  /** What an agent has read by now stays read; the store sees to that. */
  private putBack(seatId: string, messageIds: string[]): Promise<void> {
    return this.deps.store.setDeliveries(seatId, messageIds, "waiting", this.deps.now());
  }

  /** Kept in the store: a restart must not give a chain of messages a new beginning. */
  private async takenHop(seatId: string): Promise<number | null> {
    const value = await this.deps.store.getValue(hopKey(seatId));
    return value === null ? null : Number(value) || 0;
  }

  private setHop(seatId: string, hop: number | null): Promise<void> {
    return this.deps.store.setValue(hopKey(seatId), hop === null ? null : String(hop));
  }

  private async write(
    seat: StoredSeat,
    messages: UnreadMessage[],
    inTool = false,
  ): Promise<string> {
    const withPictures = messages.filter((message) => message.pictures);
    const [seats, shots, answered, pictures] = await Promise.all([
      this.deps.store.listSeats(seat.filmId, true),
      messages.some((message) => message.shotId) ? this.deps.store.listShots(seat.filmId) : [],
      Promise.all(
        messages.map((message) =>
          message.replyToId ? this.deps.store.getMessage(message.replyToId) : null,
        ),
      ),
      withPictures.length > 0 && seat.runtime.kind !== "server"
        ? this.picturesOf(seat.filmId, withPictures)
        : null,
    ]);
    const names: Parameters<typeof formatMessages>[2] = {
      handle: (id) => seats.find((entry) => entry.id === id)?.handle ?? "removed agent",
      shotCode: (id) => shots.find((shot) => shot.id === id)?.code,
      quote: (id) => {
        const message = answered.find((entry) => entry?.id === id);
        return message ? messageWords(message) : undefined;
      },
      pictures: (id) => pictures?.get(id) ?? null,
    };
    return formatMessages(seat.id, messages, names, inTool);
  }

  private async picturesOf(
    filmId: string,
    messages: readonly UnreadMessage[],
  ): Promise<Map<string, string[]>> {
    const film = await this.deps.films.project(filmId);
    return new Map(
      await Promise.all(
        messages.map(
          async ({ id, pictures = [] }) =>
            [id, await this.deps.films.picturePaths(film, id, pictures)] as const,
        ),
      ),
    );
  }

  private async append(
    film: StudioProject,
    input: {
      eventId?: string;
      kind?: StudioMessage["kind"];
      fromSeatId: string | null;
      toSeatIds: string[];
      toEveryone?: boolean;
      recipients?: string[];
      forDirector?: boolean;
      body: string;
      hop: number;
      pictures?: string[];
      shotId?: string;
      replyToId?: string;
    },
  ): Promise<StudioMessage> {
    const { kind = "message", eventId, toEveryone = false, forDirector = false, ...rest } = input;
    const message = await this.deps.store.appendMessage({
      ...rest,
      id: eventId ?? randomUUID(),
      filmId: film.id,
      kind,
      toEveryone,
      forDirector,
      recipients: input.recipients ?? input.toSeatIds,
      createdAt: this.deps.now(),
    });
    this.publish(film.id);
    return message;
  }

  private async openFilm(filmId: string): Promise<StudioProject> {
    const film = await this.deps.films.project(filmId);
    if (film.archivedAt !== undefined)
      throw new Error("This project is archived. Open it again first.");
    return film;
  }

  private async activeSeat(seatId: string): Promise<StoredSeat | null> {
    const seat = await this.deps.store.getSeat(seatId);
    return seat && seat.removedAt === undefined ? seat : null;
  }

  private async seatInFilm(filmId: string, seatId: string): Promise<StoredSeat> {
    const seat = await this.activeSeat(seatId);
    if (!seat || seat.filmId !== filmId) throw new Error("This agent is no longer in the crew.");
    return seat;
  }

  private publish(filmId: string, seatId?: string): void {
    this.deps.publish({ scope: "film", filmId, ...(seatId ? { seatId } : {}) });
  }

  /** Work nobody waits for. `close` does, so that no write is cut off. */
  private inBackground(work: Promise<unknown>): void {
    const tracked: Promise<unknown> = work
      .catch((error: unknown) => logger.warn("Work of the crew failed:", errorText(error)))
      .finally(() => this.background.delete(tracked));
    this.background.add(tracked);
  }
}

function leastUsedColor(seats: StoredSeat[]): number {
  const used = Array.from({ length: 8 }, () => 0);
  for (const seat of seats) used[seat.color % 8] += 1;
  return used.indexOf(Math.min(...used));
}
