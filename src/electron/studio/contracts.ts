/**
 * How the parts of the Studio in the main process use each other. Each part is a class with its
 * dependencies handed in, so tests need no network, no SSH, no window and no model.
 *
 *   StudioService        opens the parts, answers the window's requests, closes them in order
 *   FilmService          films, shots, frames on disk, cuts and notes
 *   CrewService          seats, messages, claims, and the tools the agents call
 *   MachineService       readings of machines, render jobs, bringing frames back
 *   RentalService        offers, renting, the ledger, ending
 *   ServerAgentService   programs signed in on servers and their turns
 *   SessionPort          the CoWork sessions of agents on this computer
 */
import type { GpuMachine } from "../../shared/gpu-machines";
import type {
  StudioAlert,
  StudioChange,
  StudioClaim,
  StudioCloudAccount,
  StudioCloudId,
  StudioCloudMachines,
  StudioCut,
  StudioDelivery,
  StudioEndConfirmation,
  StudioEndReview,
  StudioProject,
  StudioItem,
  StudioOutput,
  StudioJob,
  StudioJobInput,
  StudioMachine,
  StudioMessage,
  StudioNewPicture,
  StudioNote,
  StudioOffer,
  StudioRemoteFiles,
  StudioPullResult,
  StudioRental,
  StudioRentalStartup,
  StudioRentInput,
  StudioRuntime,
  StudioSeat,
  StudioSeatState,
  StudioServerAccount,
  StudioServerAccountInput,
  StudioShot,
  StudioShotProgress,
  StudioTurn,
  StudioUpdate,
  StudioUpdatePicture,
  StudioTurnEvent,
  StudioSoundAnswer,
  StudioUpdateSound,
} from "../../shared/studio";
import type { StudioToolName } from "./tools";

// ---- Storage ---------------------------------------------------------------------------------

/** A seat as it is stored; its state, label and counts are worked out when it is read. */
export interface StoredSeat {
  id: string;
  filmId: string;
  handle: string;
  role: string;
  color: number;
  runtime: StudioRuntime;
  accessProfileId?: string;
  taskId: string | null;
  /** A deleted session must not be started again by another agent. */
  sessionDeleted?: true;
  createdAt: number;
  /** Removed seats stay, so that their messages keep a name. */
  removedAt?: number;
}

export type NewMessage = Omit<StudioMessage, "seq" | "deliveries"> & {
  /** Seats that get a delivery, worked out by the sender's service (never the sender itself). */
  recipients: string[];
  /** How many agent messages led to this one; 0 when the person wrote it. */
  hop: number;
};

export type UnreadMessage = StudioMessage & { hop: number };

export interface StoredTurn extends Omit<StudioTurn, "events" | "reconnecting"> {
  filmId: string;
  machineId: string;
  remoteJobId: string;
  /** Id of the conversation in the program, used to go on with it. */
  sessionId?: string;
  /** Keep the program's unmodified reading alongside this turn's cost, in the same JSON. */
  usage?: NonNullable<StudioTurn["usage"]> & { sessionTotalUsd?: number };
  /** Lines of the program's output that were already read. */
  linesRead: number;
}

export type StoredAccount = Omit<StudioServerAccount, "machineName">;

export type StoredRental = Omit<StudioRental, "costUsd"> & {
  instanceId?: string;
  /** Written at the provider, so a lost answer can be matched: `cowork-<first 12 of id>`. */
  tag: string;
  filmId?: string;
  /** Last time a card worked or a job ran. */
  lastBusyAt?: number;
};

export type StoredJob = Omit<StudioJob, "machineName" | "costUsd"> & {
  hourlyUsd?: number;
  /** Files of the film that the agent's session may not read, so "again" does not send them. */
  keptHere?: string[];
  bringBack: boolean;
};

/** Without what is looked up on disk. */
export type StoredCut = Omit<
  StudioCut,
  "missing" | "fileVersion" | "changed" | "versionUnverified" | "decision"
> & {
  /** Reviewed version, with a content check for large files. Absent for older decisions. */
  decidedVersion?: string;
};

/**
 * Every method is one transaction. `StudioSqlStore` implements it synchronously over a
 * connection; the services use the async facade `StudioStore`.
 */
export interface StudioStoreMethods {
  listFilms(archived: boolean): StudioProject[];
  getFilm(id: string): StudioProject | null;
  putFilm(film: StudioProject, expectedUpdatedAt?: number): void;

  listItems(projectId: string): StudioItem[];
  /** Returns the stored revision. A new item may reuse a retired code. */
  putItem(item: StudioItem): number;
  deleteItem(projectId: string, id: string, revision: number): void;
  listOutputs(projectId: string): StudioOutput[];
  putOutput(output: StudioOutput, itemRevision?: number): void;
  workCounts(projectId: string): { itemCount: number; doneItems: number; pendingOutputs: number };

  listShots(filmId: string): StudioShot[];
  /** Adds or replaces them in one step. Fails when a code is used twice in the film. */
  putShots(shots: StudioShot[]): void;
  deleteShot(filmId: string, shotId: string): void;
  reorderShots(filmId: string, shotIds: string[], now: number): void;

  /** Without removed seats unless asked. */
  listSeats(filmId: string, withRemoved: boolean): StoredSeat[];
  getSeat(id: string): StoredSeat | null;
  seatByTask(taskId: string): StoredSeat | null;
  putSeat(seat: StoredSeat, expectedServerSignIn?: string): void;

  appendMessage(message: NewMessage): StudioMessage;
  /** Newest `limit` messages before `beforeSeq` (or the newest), in ascending order. */
  listMessages(filmId: string, beforeSeq: number | null, limit: number): StudioMessage[];
  getMessage(id: string): UnreadMessage | null;
  /** Messages whose delivery to the seat is not `read`, oldest first. */
  unreadFor(seatId: string, states: StudioDelivery["state"][]): UnreadMessage[];
  setDeliveries(
    seatId: string,
    messageIds: string[],
    state: StudioDelivery["state"],
    at: number,
  ): void;
  /** Number of `waiting` deliveries per seat of a film. */
  waitingCounts(filmId: string): Record<string, number>;
  recordWake(seatId: string, at: number): void;
  countWakes(seatId: string, since: number): number;

  /** `mac-gpu` is one per computer, so it is looked up across films. Own claims are renewed. */
  tryClaim(claim: StudioClaim, now: number): { claim: StudioClaim } | { holder: StudioClaim };
  releaseClaim(filmId: string, by: { id: string } | { seatId: string; target: string }): boolean;
  /** Claims that have not run out, and those of `mac-gpu` from every film. */
  listClaims(filmId: string, now: number): StudioClaim[];

  putJob(job: StoredJob): void;
  getJob(id: string): StoredJob | null;
  listJobs(filter: {
    filmId?: string;
    machineId?: string;
    openOnly?: boolean;
    since?: number;
    /** The newest ones only. */
    limit?: number;
  }): StoredJob[];

  /** Fails when the id exists: a rental is written once before the provider is asked. */
  insertRental(rental: StoredRental): void;
  putRental(rental: StoredRental, expectedBudget?: string): void;
  getRental(id: string): StoredRental | null;
  listRentals(since: number): StoredRental[];

  putAccount(account: StoredAccount): void;
  listAccounts(): StoredAccount[];
  deleteAccount(id: string): void;

  putTurn(turn: StoredTurn): void;
  getTurn(id: string): StoredTurn | null;
  /** Newest `limit` turns of a seat, oldest first. */
  listTurns(seatId: string, limit: number): StoredTurn[];
  /** Amount to deduct from a conversation total, accounting for old rows and counter resets. */
  earlierTurnCost(turnId: string, sessionId: string, reportedUsd?: number): number;
  openTurns(): StoredTurn[];
  /** Adds events and moves `linesRead` on, only when it still is `fromLine`. */
  appendTurnEvents(
    turnId: string,
    fromLine: number,
    toLine: number,
    events: StudioTurnEvent[],
  ): boolean;
  turnEvents(turnId: string): StudioTurnEvent[];

  putCut(cut: StoredCut): void;
  listCuts(filmId: string): StoredCut[];
  deleteCut(filmId: string, cutId: string): void;
  putNote(filmId: string, note: StudioNote): void;
  listNotes(filmId: string): StudioNote[];
  deleteNote(filmId: string, noteId: string): void;

  /** Small values of the Studio itself: month limit, dismissed alerts, last ledger check. */
  getValue(key: string): string | null;
  setValue(key: string, value: string | null): void;
}

export type StudioStore = {
  [K in keyof StudioStoreMethods]: (
    ...args: Parameters<StudioStoreMethods[K]>
  ) => Promise<ReturnType<StudioStoreMethods[K]>>;
};

// ---- What every part gets --------------------------------------------------------------------

/** A workspace folder of the person, as the workspace repository knows it. */
export interface StudioWorkspace {
  id: string;
  name: string;
  path: string;
}

export interface StudioBase {
  store: StudioStore;
  publish: (change: StudioChange) => void;
  now: () => number;
  /** `<user data>/studio`: small pictures and the key for rented machines. */
  dataDir: string;
  workspace: (id: string) => Promise<StudioWorkspace | null>;
}

// ---- Ports between the parts -----------------------------------------------------------------

/** No film or frame support is required for work, assignments and file review. */
export interface ProjectPort {
  project(projectId: string): Promise<StudioProject>;
  /** Absolute path inside the workspace after resolving links. */
  projectPath(project: StudioProject): Promise<string>;
  pathInProject(project: StudioProject, relative: string): Promise<string>;
  /** Keeps the pictures of a message in the workspace and answers their names. All or none. */
  savePictures(
    project: StudioProject,
    messageId: string,
    pictures: readonly StudioNewPicture[],
  ): Promise<string[]>;
  removePictures(project: StudioProject, messageId: string): Promise<void>;
  /** Absolute paths, for the agents on this computer. */
  picturePaths(project: StudioProject, messageId: string, names: string[]): Promise<string[]>;
  /** Serialize changes to the same project, including its optional media. Never nest. */
  exclusively<T>(projectId: string, change: () => Promise<T>): Promise<T>;
}

/**
 * Throws to refuse a cut. It gets the shot the cut will belong to, which can come from an earlier
 * entry, while nothing else can change the film.
 */
export type CheckCut = (shot: StudioShot | null) => Promise<void>;

export interface FilmPort extends ProjectPort {
  shotByCode(filmId: string, code: string): Promise<StudioShot | null>;
  progress(filmId: string): Promise<StudioShotProgress[]>;
  /** Forgets cached counts, after frames were brought back. */
  refreshProgress(filmId: string): void;
  addCut(input: {
    film: StudioProject;
    /** Relative to the film's folder. */
    path: string;
    label: string;
    shotId: string | null;
    fromSeatId: string | null;
    check?: CheckCut;
  }): Promise<StudioCut>;
  /** A small JPEG of a picture file as a data URL; the result is kept on disk. */
  picture(absolutePath: string, width: number): Promise<{ dataUrl: string } | { problem: string }>;
  /**
   * The same for a picture of a session, which may lie anywhere in the project's workspace. With
   * `inProject` the project's own folder is tried first: agents write names from there or from
   * the workspace.
   */
  workspacePicture(
    filmId: string,
    file: string,
    width: number,
    inProject?: boolean,
  ): Promise<{ dataUrl: string } | { problem: string }>;
  /** A sound of a session, found in the same way. */
  workspaceSound(filmId: string, file: string, inProject?: boolean): Promise<StudioSoundAnswer>;
}

/**
 * What the session behind a call may do on its own. The Studio's permission for a machine or a
 * folder never widens it. Left out for programs that run only with Full access.
 */
export interface StudioToolLimits {
  mayUse(absolutePath: string, operation: "read" | "write"): boolean;
  /** Throws, in words for the agent, when the session may not connect to this machine. */
  reach(machine: GpuMachine): Promise<void>;
}

export interface StudioToolCall {
  /** The agent, known from its session or connection. Never taken from the call's input. */
  seatId: string;
  tool: StudioToolName;
  input: unknown;
  /** Captured by Studio during the server copy. Never supplied by the agent. */
  transfer?:
    | { kind: "output"; itemId: string | null; itemRevision?: number; digest: string }
    | { kind: "cut"; shotId: string | null };
  signal?: AbortSignal;
  limits?: StudioToolLimits;
}

export interface StudioToolResult {
  ok: boolean;
  text: string;
  /** Messages in the text that count as read only once an agent on a server took the answer. */
  messageIds?: string[];
}

export interface CrewPort {
  call(call: StudioToolCall): Promise<StudioToolResult>;
  seatForTask(taskId: string): Promise<{ seat: StoredSeat; film: StudioProject } | null>;
  /** What an agent needs to know before its first task: film, role, crew, rules, tools. */
  briefing(seat: StoredSeat, film: StudioProject): Promise<string>;
  /** Messages waiting for a seat as one text, marked as delivered. Null when there are none. */
  takeWaiting(seatId: string): Promise<{ text: string; messageIds: string[]; hop: number } | null>;
  system(input: {
    /** Stable for retries of one persisted event. Ordinary notices get a fresh id. */
    eventId?: string;
    filmId: string;
    body: string;
    toSeatIds?: string[];
    shotId?: string;
    forDirector?: boolean;
  }): Promise<void>;
  /** A seat's program started or ended a turn: states are read again and messages move on. */
  seatChanged(seatId: string): void;
}

export interface MachinePort {
  machine(id: string): GpuMachine | undefined;
  list(): GpuMachine[];
  /** Readings of all machines, from memory; nothing here waits for a machine. */
  machines(): StudioMachine[];
  jobs(filter: { filmId?: string; since?: number }): Promise<StudioJob[]>;
  /** Files that `mayRead` refuses are not sent; without it every file of the film may be. */
  startJob(
    input: StudioJobInput,
    bySeatId: string | null,
    mayRead?: (absolutePath: string) => boolean,
  ): Promise<StudioJob>;
  stopJob(jobId: string): Promise<void>;
  jobLog(jobId: string): Promise<{ log: string; bytes: number }>;
  /** Open jobs of a machine, and ended ones whose frames are not all here and the same. */
  unfinishedOn(machineId: string): Promise<{ running: StudioJob[]; unsaved: StudioJob[] }>;
  /** Last time a card worked or a job ran, as far as CoWork saw it. */
  lastBusyAt(machineId: string): number | undefined;
  /** Reads a machine now, for example right after it was rented. */
  check(machineId: string): Promise<void>;
  alerts(): StudioAlert[];
}

/** A rented machine as the agents of a project may know it: no address, key or cost. */
export interface CrewRental {
  name: string;
  /** Once it was saved as a GPU machine. */
  machineId?: string;
  state: "starting" | "ready" | "ending";
  startup?: StudioRentalStartup;
  endsAt: number;
  /** What ends it then: nothing at all where the provider keeps no end and a person rented it. */
  endedBy: "time" | "cost" | "nobody";
}

export interface RentalPort {
  /** Open rentals for a project, and those of machines that were opened to its crew. */
  forCrew(projectId: string, machineIds: readonly string[]): CrewRental[];
  rentals(): Promise<StudioRental[]>;
  rentalOfMachine(machineId: string): StoredRental | undefined;
  clouds(): Promise<StudioCloudAccount[]>;
  saveKey(cloud: StudioCloudId, key: string): Promise<StudioCloudAccount>;
  removeKey(cloud: StudioCloudId): Promise<void>;
  /** Where a machine the person added could be now. */
  inClouds(machineId: string): Promise<StudioCloudMachines>;
  /** Gives a machine the person added the address of one in their cloud account. */
  follow(machineId: string, cloud: StudioCloudId, instanceId: string): Promise<void>;
  offers(): Promise<{
    offers: StudioOffer[];
    problems: Array<{ cloud: StudioCloudId; message: string }>;
    at: number;
  }>;
  rent(
    input: StudioRentInput,
  ): Promise<{ rental: StudioRental } | { priceChanged: { hourlyUsd: number } }>;
  reviewEnd(rentalId: string): Promise<StudioEndReview>;
  end(rentalId: string, confirmation: StudioEndConfirmation): Promise<void>;
  update(input: {
    rentalId: string;
    hours?: number;
    capUsd?: number;
    endWhenDone?: boolean;
    endOnTime?: boolean;
  }): Promise<StudioRental>;
  forget(rentalId: string): Promise<void>;
  costs(): Promise<{ todayUsd: number; monthUsd: number; runningHourlyUsd: number }>;
  monthLimit(): Promise<number | undefined>;
  setMonthLimit(usd: number | null): Promise<void>;
  alerts(): StudioAlert[];
}

export interface ServerAgentPort {
  accounts(): Promise<StudioServerAccount[]>;
  saveAccount(input: StudioServerAccountInput): Promise<StudioServerAccount>;
  removeAccount(accountId: string): Promise<void>;
  checkAccount(accountId: string): Promise<StudioServerAccount>;
  signInCommand(accountId: string): Promise<{ command: string }>;
  /** Only with the person's yes, for this turn or for the project; each permit is used once. */
  startTurn(input: {
    seat: StoredSeat;
    film: StudioProject;
    prompt: string;
    permit: PersonPermit | ProjectPermit;
  }): Promise<StudioTurn>;
  stopTurn(seatId: string): Promise<void>;
  turns(seatId: string): Promise<StudioTurn[]>;
  /** From memory and the ledger of turns; never waits for a server. */
  seatState(seatId: string): Promise<{
    state: StudioSeatState;
    detail?: string;
    lastActiveAt?: number;
  }>;
  runtimeLabel(runtime: Extract<StudioRuntime, { kind: "server" }>): Promise<string>;
  pushFiles(
    seat: StoredSeat,
    film: StudioProject,
    paths: string[],
  ): Promise<{ files: number; bytes: number; skipped: string[] }>;
  remoteFiles(seat: StoredSeat, film: StudioProject): Promise<StudioRemoteFiles>;
  pullFiles(
    seat: StoredSeat,
    film: StudioProject,
    paths: string[],
    replace: boolean,
    reviewId?: string,
  ): Promise<StudioPullResult>;
}

/** The person's yes for one turn of one seat. It is spent when the turn starts. */
abstract class SeatPermit {
  private spent = false;

  constructor(readonly seatId: string) {}

  spend(seatId: string): void {
    if (this.spent || seatId !== this.seatId) {
      throw new Error("Only you can start this agent. Send it a message or deliver what waits.");
    }
    this.spent = true;
  }
}

/**
 * Proof that the person asked for a turn in the app's own window. Only the request handler makes
 * one. Agents' messages never carry one.
 */
export class PersonPermit extends SeatPermit {
  readonly from = "person";
}

/**
 * The same yes, given in advance for a whole project: the person switched on that messages may
 * start agents on their own sign-ins and plans (`planStarts`). Only `CrewService.wakeSeat` makes
 * one, after it read that switch and the rules of `wake.ts` let the messages through.
 */
export class ProjectPermit extends SeatPermit {
  readonly from = "project";

  constructor(
    seatId: string,
    readonly projectId: string,
    /** Whether the project changed since, as when the person switched it off. */
    readonly withdrawn: () => boolean = () => false,
  ) {
    super(seatId);
  }
}

export type LocalRuntime = Exclude<StudioRuntime, { kind: "server" }>;

/** An update with the files of its pictures, relative to the workspace or absolute. */
export type SessionUpdate = Omit<StudioUpdate, "seatId" | "pictures" | "sounds"> & {
  pictures: Array<StudioUpdatePicture & { file: string }>;
  sounds?: SessionSound[];
};

/** `others`: what else the agent called the file, to find it when `name` leads nowhere. */
export type SessionSound = StudioUpdateSound & {
  others?: Array<Pick<StudioUpdateSound, "name" | "inText">>;
};

/**
 * CoWork sessions on this computer, as the crew needs them. The implementation creates them with
 * the same code as the window's "new session", so access, admission and limits are the same.
 */
export interface SessionPort {
  /**
   * Starts a session. The person's permit is spent for it; without one (`permit: null`) only a
   * model on an API key is started, as in `wake`.
   */
  create(input: {
    workspaceId: string;
    title: string;
    prompt: string;
    /**
     * What the agent has to know before it starts. Kept apart from the prompt, because CoWork
     * reads that as the person's request: "check" or "review" in a rule would become a duty.
     */
    briefing?: string;
    runtime: LocalRuntime;
    accessProfileId?: string;
    seatId: string;
    permit: PersonPermit | ProjectPermit | null;
    /** Runs before the first turn begins, so that it finds its seat; the session waits for it. */
    onCreated?: (taskId: string) => Promise<void>;
    /** The prompt or the briefing holds words of other agents, so the session counts as having read them. */
    fromAgents?: boolean;
  }): Promise<{ taskId: string }>;
  /** Durable admission of the original run, or of its manual retry under an exact follow-up id. */
  acceptedOpening(taskId: string, messageId?: string): boolean;
  /** The person's own message, or messages they chose to hand over; spends the permit. */
  sendAsPerson(input: {
    taskId: string;
    text: string;
    messageId: string;
    seatId: string;
    permit: PersonPermit;
    /** Record the identity before admission, including a replacement for a refused id. */
    beforeSend?: (messageId: string) => Promise<void>;
    /** As for `create`. */
    fromAgents?: boolean;
  }): Promise<void>;
  /**
   * Providers used with the person's own plan or sign-in. Without a permit, the Studio starts
   * turns by itself only for models of the others.
   */
  planProviders(): string[];
  /** What the agent wrote and did in this session, newest first. */
  updates(taskId: string): SessionUpdate[];
  /** The session's current program or pinned model. Null if unavailable or using a fallback. */
  currentRuntime(taskId: string): LocalRuntime | null;
  /** A turn started by the Studio. Without a permit only for a model on an API key. */
  wake(input: {
    taskId: string;
    text: string;
    messageId: string;
    seatId: string;
    permit: ProjectPermit | null;
    /** As for `create`. */
    fromAgents?: boolean;
  }): Promise<void>;
  /** Null when the session was deleted. `interrupted`: the app closed during its turn. */
  state(taskId: string): Promise<{
    state: StudioSeatState;
    detail?: string;
    lastActiveAt?: number;
    interrupted?: boolean;
  } | null>;
  stop(taskId: string): Promise<void>;
  /**
   * Tells a turn that runs now something, without a permit: it can't start one. Resolves to whether
   * the turn read it before its end; null when the turn takes no message. `onlyIfItWaits`: only a
   * turn that is done but for its own background commands, so nothing it works on is disturbed.
   */
  tellTurn(taskId: string, text: string, onlyIfItWaits?: boolean): Promise<boolean> | null;
  /** Whether a message is queued in this session for its next step, not for after the turn. */
  messageWaits(taskId: string): boolean;
  /** Called when a session's state or step changed. */
  onChanged(listener: (taskId: string) => void): () => void;
  /**
   * Called when the person wrote to a session in the app's own window. `afterTurn`: the message is
   * to wait until the running turn is over.
   */
  onPersonWrote(listener: (taskId: string, afterTurn: boolean) => void): () => void;
  /** How the program and model are called in the app, and the icon that goes with it. */
  describe(runtime: LocalRuntime): Promise<{ label: string; icon: string }>;
}

/** Parts with timers or connections. `close` waits for writes and ends nothing on a machine. */
export interface StudioPart {
  start(): Promise<void>;
  close(): Promise<void>;
}

export type StudioSeatView = StudioSeat;
