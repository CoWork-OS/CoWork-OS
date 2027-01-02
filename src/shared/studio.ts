/** Shared Studio project, agent, job and optional film contracts. */
import type {
  StudioProject,
  StudioFilm,
  StudioFilmInput,
  StudioWorkProject,
  StudioProjectInput,
  StudioProjectStart,
  StudioItem,
  StudioItemInput,
  StudioOutput,
  StudioOutputInput,
  StudioOutputReview,
  StudioOutputPreview,
} from "./studio-projects";
export * from "./studio-projects";
import type { GpuJobState, GpuMachineHostKeyReview } from "./gpu-machines";

export const STUDIO_IPC_CHANNELS = {
  REQUEST: "studio:request",
  CHANGED: "studio:changed",
} as const;

export const STUDIO_LIMITS = {
  films: 200,
  itemsPerProject: 1000,
  outputsPerProject: 1000,
  outputBytes: 64 * 1024 * 1024,
  shotsPerFilm: 400,
  seatsPerFilm: 24,
  name: 80,
  brief: 8_000,
  notes: 4_000,
  handle: 24,
  role: 2_000,
  message: 8_000,
  /** Pictures in one message of the person. */
  messagePictures: 5,
  pictureBytes: 20 * 1024 * 1024,
  messagesShown: 200,
  path: 1_000,
  command: 20_000,
  claimMinutes: 240,
  /** Longest an agent may wait for a message inside one tool call. */
  waitSeconds: 300,
  /** Agent-to-agent messages that may start one another before the person has to step in. */
  wakeHops: 6,
  /** Turns the Studio may start by itself, per agent and hour. */
  wakesPerHour: 12,
  jobHours: 72,
  /** What "Send the film's code" sends at most, in files and bytes. */
  codeFiles: 2_000,
  codeBytes: 50_000_000,
  /** A larger file is data, not code. */
  codeFileBytes: 2_000_000,
  serverAccounts: 40,
} as const;

// ---- Films and shots -------------------------------------------------------------------------

export interface StudioFilmSummary extends StudioFilm {
  workspaceName: string;
  shotCount: number;
  approvedShots: number;
  /** Finished frames of the shots that were counted. */
  framesDone: number;
  framesTotal: number;
  /** Shots whose frames could not be counted, so `framesDone` may be too low. */
  uncountedShots: number;
  seatCount: number;
  workingSeats: number;
  /**
   * Agents that wait for an approval or an answer. The film page adds the open notes to the
   * person; which of those are done is known only in the window.
   */
  needsYou: number;
  runningJobs: number;
}

export const STUDIO_SHOT_STATUSES = ["todo", "working", "review", "approved"] as const;
export type StudioShotStatus = (typeof STUDIO_SHOT_STATUSES)[number];

export interface StudioShot {
  id: string;
  filmId: string;
  /** Short name used by people and agents, such as `s3`; unique in the film. */
  code: string;
  title: string;
  notes: string;
  /** First and last frame, both included. */
  frameStart: number;
  frameEnd: number;
  /** Folder of the finished frames, relative to the film's folder; empty when none is set. */
  framesDir: string;
  status: StudioShotStatus;
  ownerSeatId: string | null;
  position: number;
  updatedAt: number;
}

export interface StudioShotInput {
  id?: string;
  filmId: string;
  code: string;
  title: string;
  notes: string;
  frameStart: number;
  frameEnd: number;
  framesDir: string;
  status: StudioShotStatus;
  ownerSeatId: string | null;
}

/** A change of a shot that is there. A field that is left out keeps what is stored. */
export type StudioShotChange = Pick<StudioShot, "id" | "filmId"> &
  Partial<Omit<StudioShotInput, "id" | "filmId">>;

/** What is on disk for a shot, counted by CoWork and not reported by an agent. */
export interface StudioShotProgress {
  shotId: string;
  done: number;
  total: number;
  /** First and last finished frame; absent while none is finished. */
  first?: number;
  last?: number;
  /** Missing frame ranges between those two, in the order of the film: the first 50. */
  gaps: Array<[number, number]>;
  /** How many there are, with those that are not listed. */
  gapCount: number;
  /** Empty files: a worker claimed the frame, or it stopped while writing. */
  empty: number;
  newest?: { frame: number; path: string; at: number };
  /** Frames finished per minute over the last minutes; absent when nothing is being written. */
  perMinute?: number;
  /** 60 values from 0 to 1: how much of each stretch of the shot is finished. */
  coverage: number[];
  /** Newer frames in another file type that the count leaves out, in words. */
  uncounted?: string;
  /** Why the folder could not be read. */
  error?: string;
}

/** A folder of numbered frames found in a film's folder. */
export interface StudioDetectedShot {
  framesDir: string;
  code: string;
  frameStart: number;
  frameEnd: number;
  frames: number;
  extension: string;
  modifiedAt: number;
}

// ---- Crew ------------------------------------------------------------------------------------

export const STUDIO_SERVER_PROGRAMS = ["claude", "codex"] as const;
export type StudioServerProgram = (typeof STUDIO_SERVER_PROGRAMS)[number];

export type StudioServerAccess = "edit" | "full";

/** The program and account a seat works with. */
export type StudioRuntime =
  /** CoWork's own agent with a model of one of the person's providers. */
  | { kind: "provider"; providerType: string; modelKey: string }
  /** The person's own Claude Code on this computer. */
  | { kind: "claude_code"; model?: string; effort?: string }
  /** An agent added under Settings > AI & Models > Agents. */
  | { kind: "agent"; agentId: string; options?: Record<string, string> }
  /** A program signed in on one of the person's own Linux servers. */
  | {
      kind: "server";
      accountId: string;
      model?: string;
      access: StudioServerAccess;
      /** Folder on the server; empty uses the film's own folder there. */
      folder?: string;
    };

export type StudioSeatState =
  /** Added, not started yet. */
  | "new"
  | "working"
  /** Waits for an approval or an answer from the person. */
  | "needs_you"
  | "idle"
  | "stopped"
  | "failed"
  /** Its server or session cannot be reached. */
  | "offline";

export interface StudioSeat {
  id: string;
  filmId: string;
  /** Unique in the film, lower case: `light`, `opus`, `checker`. Written as @light. */
  handle: string;
  /** What this agent does in the film. */
  role: string;
  /** 0 to 7, the colour of the agent in the Studio. */
  color: number;
  runtime: StudioRuntime;
  /** Such as "Claude Code · Opus 5.6" or "Codex on Lambda 1 · Work account". */
  runtimeLabel: string;
  /** Icon key: a provider type, "claude-code", a connected agent program, "codex". */
  icon: string;
  /** The session on this computer; null for a seat on a server or one never started. */
  taskId: string | null;
  state: StudioSeatState;
  /** The step it is at, or why it failed. */
  detail?: string;
  /** Messages it has not read yet. */
  waiting: number;
  /**
   * True when messages start its next turn by themselves. Agents that run on the person's own
   * sign-in (Claude Code, added agents, programs on servers) or on a plan of a provider take a
   * turn only when the person asks for it, unless the project has `planStarts` on.
   */
  wakesItself: boolean;
  /** Reason this seat's current queue cannot start an automatic turn. */
  wakeHold?: "paused" | "hops" | "rate" | "broadcast" | "retry";
  /** The crew is paused, and this agent was asked to end its turn after its present step. */
  pausing?: boolean;
  lastActiveAt?: number;
  createdAt: number;
}

/** Optional optimistic checks on a project handover. Sending remains explicit. */
export interface StudioHandover {
  handle: string;
  runtimeLabel: string;
  item?: { id: string; revision: number };
  output?: { id: string; revision: number };
}
export interface StudioSeatInput {
  filmId: string;
  handle: string;
  role: string;
  runtime: StudioRuntime;
  /** The server sign-in shown when adding this agent. Used only while adding the seat. */
  expectedServerSignIn?: string;
  /** The access of a session on this computer, as in the message box. */
  accessProfileId?: string;
  /** The first task. Empty adds the agent without starting it. */
  firstMessage: string;
}

/** `null` in `from` is the person; the Studio itself writes `system` messages. */
export interface StudioMessage {
  id: string;
  filmId: string;
  seq: number;
  /** A review has notes from the person and a file name or label that another agent may have picked. */
  kind: "message" | "system" | "review";
  fromSeatId: string | null;
  /** Seats it is for. Empty with `toEveryone` false: a note to the person. */
  toSeatIds: string[];
  toEveryone: boolean;
  /** An agent wrote to the person and waits for an answer or a decision. */
  forDirector: boolean;
  /** Empty only when the person sent nothing but pictures. */
  body: string;
  /** Names of the pictures the person put in. The window asks for them by name, never by a path. */
  pictures?: string[];
  shotId?: string;
  replyToId?: string;
  createdAt: number;
  deliveries: StudioDelivery[];
}

/** The words of a message, or what was sent in place of words. */
export function messageWords({ body, pictures = [] }: Pick<StudioMessage, "body" | "pictures">) {
  return body || (pictures.length === 1 ? "1 picture" : `${pictures.length} pictures`);
}

/** A picture on its way into a message. */
export interface StudioNewPicture {
  /** Base64. */
  data: string;
}

export interface StudioDelivery {
  seatId: string;
  /** waiting: not handed over yet. delivered: part of a turn. read: the agent fetched it. */
  state: "waiting" | "delivered" | "read";
  at: number;
}

export interface StudioClaim {
  id: string;
  filmId: string;
  seatId: string;
  /** `shot:s3`, `path:src/scene.py` or `mac-gpu`. */
  target: string;
  note: string;
  createdAt: number;
  expiresAt: number;
}

/** The one heavy job this computer should run at a time. */
export const STUDIO_MAC_GPU_CLAIM = "mac-gpu";

// ---- Programs on servers ---------------------------------------------------------------------

/** One sign-in of one program on one machine. CoWork stores no credentials of it. */
export interface StudioServerAccount {
  id: string;
  machineId: string;
  machineName: string;
  program: StudioServerProgram;
  /** The person's own name for it: "Work Max", "Second account". */
  label: string;
  /**
   * Folder on the server that holds this sign-in, below the home folder. Empty uses the
   * program's own default, so one server can hold several accounts.
   */
  configDir: string;
  status: StudioServerAccountStatus;
  machineMissing?: boolean;
}

/** Renaming an entry leaves its sign-in unchanged. A new machine, program or folder does not. */
export const serverSignInKey = ({
  id,
  machineId,
  program,
  configDir,
}: Pick<StudioServerAccount, "id" | "machineId" | "program" | "configDir">) =>
  JSON.stringify([id, machineId, program, configDir]);

export interface StudioServerAccountStatus {
  checkedAt?: number;
  installed?: boolean;
  version?: string;
  signedIn?: boolean;
  /** "Claude Max", "ChatGPT", "API key": what the program itself reports. */
  plan?: string;
  error?: string;
}

export interface StudioServerAccountInput {
  id?: string;
  machineId: string;
  program: StudioServerProgram;
  label: string;
  configDir: string;
}

/** One step of a turn on a server, in the order the program reported it. */
export type StudioTurnEvent =
  | { type: "text"; text: string }
  | { type: "thinking"; text: string }
  | { type: "tool"; id: string; name: string; summary: string }
  | { type: "tool_done"; id: string; ok: boolean; summary?: string }
  | { type: "notice"; text: string }
  | { type: "error"; text: string };

export type StudioTurnState = "starting" | "running" | "done" | "failed" | "stopped" | "lost";

/** Between the rules an agent gets before its first task and that task. */
export const STUDIO_FIRST_TASK = "\n\nYour first task:\n";

export interface StudioTurn {
  id: string;
  seatId: string;
  prompt: string;
  state: StudioTurnState;
  startedAt: number;
  endedAt?: number;
  error?: string;
  events: StudioTurnEvent[];
  /** What the program itself reported for the turn. */
  usage?: { inputTokens?: number; outputTokens?: number; costUsd?: number; turns?: number };
  /** The connection is lost; the turn goes on there and CoWork catches up later. */
  reconnecting?: boolean;
}

/** Files that an agent's updates show as pictures. */
export const STUDIO_PICTURE_FILE = /\.(png|jpe?g|webp|gif|bmp|tiff?|exr)$/i;

/** Files that the window plays as sound. */
export const STUDIO_SOUND_FILE = /\.(mp3|wav|m4a|flac|ogg|aac)$/i;

/** A sound file that an agent wrote or named. The window asks for it by its id. */
export interface StudioUpdateSound {
  id: string;
  /** The path as the agent gave it. */
  name: string;
  /** The agent names it in the text of the update. It may not be there. */
  inText?: boolean;
}

/** The address of a sound for the window's player. */
export type StudioSoundAnswer = { url: string } | { problem: string };

/** A picture of an agent's session. The window asks for it by its id, never by a path. */
export interface StudioUpdatePicture {
  id: string;
  /** The file, such as `stills/ridge.png`. */
  name: string;
  /** The agent looked at it; otherwise it made it. */
  seen: boolean;
  /** The agent shows it in the text of the update, as `![A ridge](stills/ridge.png)`. */
  inText?: boolean;
}

/** A file of the given kind that a text names. Null for an address on the web and other files. */
function fileOf(address: string, kind: RegExp): string | null {
  let file = address.trim();
  try {
    file = decodeURIComponent(file);
  } catch {
    // A plain % in the name of a file.
  }
  file = file.replace(/^(?:\.\/)+/, "");
  // One letter before the colon is a drive on Windows, more are a protocol.
  if (/^(?:[a-z][a-z0-9+.-]+:|\/\/|\\\\)/i.test(file)) return null;
  return kind.test(file) ? file : null;
}

/** The file that a Markdown picture names, as in `StudioUpdatePicture.name`. */
export const pictureFileOf = (address: string) => fileOf(address, STUDIO_PICTURE_FILE);
/** The sound file that a text names, as in `StudioUpdateSound.name`. */
export const soundFileOf = (address: string) => fileOf(address, STUDIO_SOUND_FILE);

/** The crew of one session, as its own screen shows it. */
export interface StudioSessionCrew {
  filmId: string;
  filmName: string;
  /** The agent whose session it is. */
  handle: string;
  paused: boolean;
}

/** What an agent wrote about its own work, and what it did until it wrote again. */
export interface StudioUpdate {
  id: string;
  seatId: string;
  at: number;
  /** Missing while an agent works without a word. */
  text?: string;
  commands: number;
  /** Files it read, without pictures. */
  reads: number;
  /** Steps on the web. */
  pages: number;
  /** Names of the files it wrote, without pictures. */
  files: string[];
  pictures: StudioUpdatePicture[];
  /** Each file only in the newest update that wrote or named it. */
  sounds?: StudioUpdateSound[];
}

/** A file that differs between the film's folder here and the one on a server. */
export interface StudioRemoteFile {
  path: string;
  bytes: number;
  /** new: only there. changed: differs, and only the server's copy changed. both: both changed. */
  change: "new" | "changed" | "both";
}

export interface StudioRemoteFiles {
  files: StudioRemoteFile[];
  /** How many more differ than are listed. */
  more: number;
}

export interface StudioPullResult {
  files: number;
  conflicts: string[];
  incomplete?: string[];
  /** The versions of both copies of every conflict. Only those copies can be replaced. */
  reviewId?: string;
}

type PullFiles = { paths: string[]; replace: boolean; reviewId?: string };

// ---- Machines and jobs -----------------------------------------------------------------------

export interface StudioGpuSample {
  index: number;
  name: string;
  memoryTotalMb: number;
  memoryUsedMb: number;
  /** Null when the card does not report it. */
  utilization: number | null;
  temperatureC: number | null;
  powerW: number | null;
}

export interface StudioMachine {
  id: string;
  name: string;
  /** Such as `ubuntu@203.0.113.5`. */
  address: string;
  hourlyUsd?: number;
  rentalId?: string;
  /** New jobs and turns must not be sent here. Existing files can still be fetched if reachable. */
  startBlocked?: string;
  reachable: "unknown" | "yes" | "no" | "needs_trust";
  error?: string;
  hostKeyReview?: GpuMachineHostKeyReview;
  checkedAt?: number;
  gpus: StudioGpuSample[];
  /** Mean utilisation of all cards for the last 60 samples, oldest first; null = no reading. */
  history: Array<number | null>;
  cpuCount?: number;
  load1?: number;
  memoryTotalMb?: number;
  memoryUsedMb?: number;
  diskFreeGb?: number;
  os?: string;
  tools: string[];
  runningJobs: number;
  /** Since when no card has worked and no job has run; absent while busy or unknown. */
  idleSince?: number;
}

export interface StudioJobFrames {
  /** Folder of the frames on the machine, relative to the job's work folder. */
  remoteDir: string;
  start: number;
  end: number;
}

export type StudioJobState = "starting" | GpuJobState | "unreachable";

export interface StudioJob {
  id: string;
  filmId: string;
  shotId: string | null;
  /** Null when the person started it. */
  seatId: string | null;
  machineId: string;
  machineName: string;
  remoteJobId: string;
  name: string;
  command: string;
  gpus: number[];
  /** What was sent with it, as `StudioJobInput` has it. */
  upload: string[];
  sendCode: boolean;
  /** Continues an earlier job with the same command and the same files. */
  againOf?: string;
  frames?: StudioJobFrames;
  state: StudioJobState;
  startedAt: number;
  endedAt?: number;
  limitSeconds: number;
  exitCode?: number;
  lastLine?: string;
  error?: string;
  costUsd?: number;
  framesDone?: number;
  newestFrame?: number;
  /** Its frames so far lie far apart, as of a job that draws only some frames of its range. */
  scattered?: boolean;
  /** It draws much slower than it did before: seconds per frame then and now. */
  slower?: { before: number; now: number };
  /** The machine still draws it, but no new frame came for much longer than usual. */
  stalled?: boolean;
  /** Finished frames are brought back by themselves. False: only when the person asks for them. */
  bringsBack?: boolean;
  /** Bringing the frames back to the shot's folder. */
  sync: StudioJobSync;
}

export interface StudioJobSync {
  state: "none" | "copying" | "partial" | "verified" | "conflict" | "failed";
  /** Frames whose contents are the same on both sides. */
  same: number;
  total: number;
  /** Files here that differ from the machine's; they are never replaced without a yes. */
  conflicts: string[];
  at?: number;
  error?: string;
}

export interface StudioJobInput {
  filmId: string;
  shotId: string | null;
  machineId: string;
  name: string;
  command: string;
  gpus: number[];
  hours: number;
  /** Film-relative files and folders to send first. */
  upload: string[];
  /** Sends the film's scripts and settings too. What the machine has already is not sent again. */
  sendCode: boolean;
  frames?: StudioJobFrames;
  /** Copy finished frames back while it runs. */
  bringBack: boolean;
}

/** What `sendCode` would send now. */
export interface StudioCodePreview {
  files: number;
  bytes: number;
  /** Code that stays here, because it is too large, is a link or may hold keys. */
  leftOut?: { files: number; example: string };
}

// ---- Renting ---------------------------------------------------------------------------------

export const STUDIO_CLOUDS = ["lambda", "shadeform", "runpod"] as const;
export type StudioCloudId = (typeof STUDIO_CLOUDS)[number];

export const STUDIO_CLOUD_LABELS: Record<StudioCloudId, string> = {
  lambda: "Lambda",
  shadeform: "Shadeform",
  runpod: "Runpod",
};

/** Where the person creates the key for each provider. */
export const STUDIO_CLOUD_KEY_PAGES: Record<StudioCloudId, string> = {
  lambda: "https://cloud.lambda.ai/api-keys",
  shadeform: "https://platform.shadeform.ai/settings/api",
  runpod: "https://console.runpod.io/user/settings",
};

export interface StudioCloudAccount {
  cloud: StudioCloudId;
  hasKey: boolean;
  /** The provider can end the machine itself at a set time or cost. */
  endsItself: boolean;
  error?: string;
  checkedAt?: number;
  /** The private key file new machines of this account are reached with; absent: CoWork OS's own. */
  sshKey?: StudioCloudSshKey;
}

export interface StudioCloudSshKey {
  /** Path on this computer. The key itself is never read into the app. */
  file: string;
  /** The name under which the cloud knows its public half, where keys are registered there. */
  name?: string;
}

/** A key file that one of the person's GPU machines uses already. */
export interface StudioSshKeyCandidate {
  machineId: string;
  machineName: string;
  file: string;
}

export interface StudioOffer {
  /** Names the offer to the main process, which looks the price up again. */
  id: string;
  cloud: StudioCloudId;
  /** "4 × RTX A6000". */
  title: string;
  gpuModel: string;
  gpuCount: number;
  vramGb: number;
  /** Cards with ray tracing cores; those without draw Cycles pictures more slowly. */
  rayTracing: boolean | null;
  vcpus?: number;
  memoryGb?: number;
  diskGb?: number;
  region: string;
  regionLabel: string;
  /** For the whole machine. */
  hourlyUsd: number;
  available: boolean;
  /** Runs as a container without its own system, instead of a full machine. */
  container: boolean;
  /** The company behind it when the cloud is a marketplace. */
  soldBy?: string;
}

/** A machine in one of the person's cloud accounts that CoWork did not rent. */
export interface StudioCloudMachine {
  cloud: StudioCloudId;
  /** Names it to the main process, which asks the provider for its address again. */
  instanceId: string;
  name: string;
  title?: string;
  region?: string;
  /** Such as `ubuntu@203.0.113.5`; absent while it starts. */
  address?: string;
  hourlyUsd?: number;
}

/** Where a machine the person added could be now, as their cloud accounts have it. */
export interface StudioCloudMachines {
  /** Those that are not in CoWork's list yet. */
  machines: StudioCloudMachine[];
  /**
   * What the accounts say about its present address. `gone`: every connected account answered and
   * none has a machine there. `unknown`: that can't be told, as with a name instead of a number.
   */
  present:
    | { state: "running" | "stopped" | "broken"; cloud: StudioCloudId }
    | { state: "gone" | "unknown" };
  /** The accounts that answered. */
  searched: StudioCloudId[];
  problems: Array<{ cloud: StudioCloudId; message: string }>;
}

export type StudioRentalState =
  /** Written down before the provider was asked, so a crash cannot hide a paid machine. */
  | "requested"
  | "starting"
  | "ready"
  /** Stopped, but its disk may still cost money. */
  | "stopped"
  | "ending"
  | "ended"
  | "failed"
  /** The provider gave no clear answer; it is looked for by its tag and never asked twice. */
  | "unknown";

/**
 * address      the provider has not given it an address yet
 * booting      it has one, and the provider still reports that it boots
 * connecting   the provider reports it as running; CoWork OS waits for a steady connection
 */
export type StudioRentalStartup = "address" | "booting" | "connecting";

export interface StudioRental {
  id: string;
  cloud: StudioCloudId;
  name: string;
  title: string;
  region: string;
  hourlyUsd: number;
  state: StudioRentalState;
  machineId?: string;
  requestedAt: number;
  readyAt?: number;
  endedAt?: number;
  /** While it is starting: how far it is. */
  startup?: StudioRentalStartup;
  /** Planned end and most it may cost. */
  endsAt: number;
  capUsd: number;
  /** End it once all jobs are over and their frames are here and the same. */
  endWhenDone: boolean;
  /** False when a rental belongs to a project without frame verification. */
  canEndWhenDone?: boolean;
  /** What keeps `endWhenDone` from ending it now, in words for the person. */
  notDoneBecause?: string;
  /** CoWork OS ends it at the planned end, where the provider doesn't, also without any render. */
  endOnTime?: boolean;
  /** Past that end: what it still waits for. */
  lateBecause?: string;
  costUsd: number;
  error?: string;
  /** Found at the provider with CoWork's tag, but not in CoWork's own list. */
  recovered?: boolean;
  /** A session rented it, after the person agreed to a budget. */
  task?: StudioRentalTask;
  /** A disk of the person's account that was attached. It stays when the machine is ended. */
  disk?: { name: string; mountPoint: string };
}

/** What the person agreed to when a session asked for a machine, and where that stands. */
export interface StudioRentalTask {
  taskId: string;
  estimateUsd: number;
  estimateMinutes: number;
  /** CoWork OS ends it then, whatever still runs there; moves when the budget does. */
  stopsAt: number;
  /** From here on the session is told to bring its files back. */
  warnsAt: number;
  /** The session is over and nothing is left to save, so it ends then unless the person stops it. */
  endingAt?: number;
  /** The session is over and the machine was kept, and why. */
  kept?: string;
}

/**
 * A job with only some frames of its range. Only the first and the last frame are known, so a job
 * for frames 125, 165 and 250 looks like one that stopped early. It is none when its command ended
 * well, or when its frames lie far apart.
 */
export function pickedFrames(
  job: Pick<StudioJob, "frames" | "framesDone" | "state" | "scattered">,
): { done: number; start: number; end: number } | undefined {
  const { frames, framesDone: done } = job;
  if ((job.state !== "finished" && !job.scattered) || !frames || !done) return undefined;
  return done < frames.end - frames.start + 1
    ? { done, start: frames.start, end: frames.end }
    : undefined;
}

/** Recovered rows have no agreed price to fall back on. Zero is also used by older ledgers. */
export function rentalPriceUnknown(rental: Pick<StudioRental, "recovered" | "hourlyUsd">): boolean {
  return rental.recovered === true && !(rental.hourlyUsd > 0);
}

/** Before recovery could store an empty cap it used one cent. Neither value authorizes deletion. */
export function rentalCapMissing(
  rental: Pick<StudioRental, "recovered" | "hourlyUsd" | "capUsd">,
): boolean {
  return !(rental.capUsd > 0) || (rentalPriceUnknown(rental) && rental.capUsd <= 0.01);
}

export interface StudioRentInput {
  offerId: string;
  name: string;
  hours: number;
  capUsd: number;
  endWhenDone: boolean;
  /** Only where the provider keeps no end itself. */
  endOnTime?: boolean;
  /** The price the person saw; a higher one is refused and shown again. */
  shownHourlyUsd: number;
  filmId?: string;
}

/** A review is tied to what would be lost, not to the running price. A failed check
 * has a separate, explicit choice so a paid machine can still be stopped. */
export type StudioEndConfirmation = { reviewId: string } | { withoutReview: true };

/** What ending a machine would lose. */
export interface StudioEndReview {
  reviewId: string;
  rentalId: string;
  /** Jobs of the list by their id, and below `agents`, `commands` or `cards` what else works. */
  runningJobs: Array<{ id: string; name: string }>;
  /**
   * Jobs whose frames are not all here, or here but not compared yet (`missing` 0). With an id
   * that starts with `files`, `name` says which files are only there or can't be compared.
   */
  unsaved: Array<{ id: string; name: string; missing: number }>;
  costUsd: number;
}

export interface StudioAlert {
  id: string;
  level: "info" | "warning" | "urgent";
  kind:
    | "idle_machine"
    | "rental_ending"
    | "rental_over_cap"
    | "rental_unknown"
    | "rental_failed"
    | "job_failed"
    | "job_stalled"
    | "job_slower"
    | "safe_to_end"
    | "machine_unreachable";
  title: string;
  detail: string;
  machineId?: string;
  rentalId?: string;
  jobId?: string;
  filmId?: string;
  at: number;
}

export interface StudioMachinesSnapshot {
  machines: StudioMachine[];
  accounts: StudioServerAccount[];
  rentals: StudioRental[];
  clouds: StudioCloudAccount[];
  alerts: StudioAlert[];
  /** Jobs of all films that are running or ended in the last day. */
  jobs: StudioJob[];
  runningHourlyUsd: number;
  todayUsd: number;
  monthUsd: number;
  /** Most the rented machines may cost in a month; absent without a limit. */
  monthLimitUsd?: number;
}

// ---- Review ----------------------------------------------------------------------------------

export type StudioCutState = "new" | "changes" | "approved";

export interface StudioCut {
  id: string;
  filmId: string;
  shotId: string | null;
  /** Workspace-relative path of a video or picture. */
  path: string;
  label: string;
  fromSeatId: string | null;
  state: StudioCutState;
  createdAt: number;
  missing?: boolean;
  /** Which file lies there now, absent while that is not known. */
  fileVersion?: string;
  /** Another file lies there now than the one the decision was about. */
  changed?: boolean;
  /** The saved decision predates reliable file identities. Keep it as history until reviewed. */
  versionUnverified?: boolean;
  /** Names the decision and the file it was about, so that only this one is taken back. */
  decision?: string;
}

/** What of a cut was on screen when the person decided. */
export type StudioSeenCut = Pick<StudioCut, "createdAt" | "fileVersion" | "decision">;

export interface StudioNote {
  id: string;
  cutId: string;
  /** Counted from 0 at the film's frame rate. */
  frame: number;
  body: string;
  done: boolean;
  createdAt: number;
  /** The message that carried it to the crew. */
  messageId?: string;
}

export type StudioNoteInput = Pick<StudioNote, "cutId" | "frame" | "body" | "done">;

// ---- Snapshots and requests ------------------------------------------------------------------

export interface StudioFilmSnapshot {
  film: StudioFilm;
  workspaceName: string;
  workspacePath: string;
  shots: StudioShot[];
  progress: StudioShotProgress[];
  seats: StudioSeat[];
  messages: StudioMessage[];
  claims: StudioClaim[];
  jobs: StudioJob[];
  cuts: StudioCut[];
  notes: StudioNote[];
  /** Providers used with a plan or a sign-in now: see `runtimeWakesItself`. */
  planProviders: string[];
}

export type StudioProjectSummary = (
  | StudioFilmSummary
  | (StudioWorkProject &
      Pick<
        StudioFilmSummary,
        "workspaceName" | "seatCount" | "workingSeats" | "needsYou" | "runningJobs"
      >)
) & {
  itemCount: number;
  doneItems: number;
  pendingOutputs: number;
};
export type StudioMedia = Pick<StudioFilmSnapshot, "shots" | "progress" | "cuts" | "notes">;
export type StudioProjectSnapshot = Omit<StudioFilmSnapshot, "film" | keyof StudioMedia> & {
  project: StudioProject;
  /** Relative to the base directory of each machine. */
  serverFolder: string;
  items: StudioItem[];
  outputs: StudioOutput[];
  media: StudioMedia | null;
};

export type StudioChangeScope = "films" | "film" | "progress" | "turn" | "machines";

/** Something changed; the window reads it again. */
export interface StudioChange {
  scope: StudioChangeScope;
  filmId?: string;
  seatId?: string;
}

type Method<Input, Output> = { input: Input; output: Output };
type InProject = { projectId: string };
/** Existing seat, channel, job and film calls retain their original wire key for the project id. */
type InFilm = { filmId: string };

/** Everything the window can ask for, over one channel with one schema per method. */
export interface StudioMethods {
  "projects.list": Method<{ archived: boolean }, StudioProjectSummary[]>;
  "projects.get": Method<InProject, StudioProjectSnapshot>;
  "projects.save": Method<StudioProjectInput, StudioProject>;
  /** Makes a project out of a description, with a new folder unless one was chosen. */
  "projects.start": Method<StudioProjectStart, StudioProject>;
  "items.save": Method<StudioItemInput, StudioItem>;
  "items.remove": Method<InProject & { id: string; revision: number }, void>;
  "outputs.pick": Method<InProject, string | null>;
  "outputs.add": Method<StudioOutputInput, { output: StudioOutput; added: boolean }>;
  "outputs.review": Method<StudioOutputReview, StudioOutput>;
  "outputs.preview": Method<InProject & { id: string }, StudioOutputPreview>;
  "outputs.reveal": Method<InProject & { id: string }, void>;
  "jobs.remoteFiles": Method<InProject & { jobId: string }, StudioRemoteFiles>;
  "jobs.pullFiles": Method<InProject & { jobId: string } & PullFiles, StudioPullResult>;

  "films.list": Method<{ archived: boolean }, StudioFilmSummary[]>;
  "films.get": Method<InFilm, StudioFilmSnapshot>;
  "films.save": Method<StudioFilmInput, StudioFilm>;
  "films.archive": Method<InFilm & { archived: boolean }, void>;
  /** Opens the system's folder dialog and answers with a folder inside a workspace. */
  "films.pickFolder": Method<
    Record<string, never>,
    { workspaceId: string; workspaceName: string; folder: string; suggestedName: string } | null
  >;
  "films.pause": Method<InFilm & { paused: boolean }, void>;
  /** Whether messages may start agents on the person's own sign-ins and plans. */
  "films.planStarts": Method<InFilm & { on: boolean }, void>;
  "films.crewMachines": Method<InFilm & { machineIds: string[] }, void>;
  /** The film page is open: progress and machine readings are refreshed more often. */
  "films.watch": Method<{ filmId: string | null; machines: boolean }, void>;

  "shots.detect": Method<InFilm, StudioDetectedShot[]>;
  "shots.save": Method<StudioShotInput | StudioShotChange, StudioShot>;
  "shots.saveMany": Method<InFilm & { shots: StudioShotInput[] }, StudioShot[]>;
  "shots.remove": Method<InFilm & { shotId: string }, void>;
  "shots.reorder": Method<InFilm & { shotIds: string[] }, void>;
  /** A small picture of a finished frame, also for OpenEXR when ffmpeg is installed. */
  "shots.frame": Method<
    InFilm & { shotId: string; frame: number; width: number },
    /** `path` (in the workspace) when the file is there and could not be shown. */
    { dataUrl: string } | { problem: string; path?: string }
  >;

  "seats.add": Method<StudioSeatInput, StudioSeat>;
  "seats.update": Method<InFilm & { seatId: string; handle: string; role: string }, StudioSeat>;
  "seats.remove": Method<InFilm & { seatId: string }, void>;
  "seats.stop": Method<InFilm & { seatId: string }, void>;
  /** The next turn of an agent on a server begins without the conversation so far. */
  "seats.startOver": Method<InFilm & { seatId: string }, void>;
  /** Hands over the waiting messages. The person's click starts the turn. */
  "seats.deliver": Method<InFilm & { seatIds: string[] }, void>;
  "seats.turns": Method<InFilm & { seatId: string }, StudioTurn[]>;
  /** What the agents wrote and did in their own sessions, newest first. */
  "seats.updates": Method<InFilm, StudioUpdate[]>;
  "seats.picture": Method<
    InFilm & { seatId: string; pictureId: string; width: number },
    { dataUrl: string } | { problem: string }
  >;
  /** The crew that a session on this computer is in, or null. */
  "seats.sound": Method<InFilm & { seatId: string; soundId: string }, StudioSoundAnswer>;
  "seats.ofSession": Method<{ taskId: string }, StudioSessionCrew | null>;
  "seats.pushFiles": Method<
    InFilm & { seatId: string; paths: string[] },
    { files: number; bytes: number; skipped: string[] }
  >;
  "seats.remoteFiles": Method<InFilm & { seatId: string }, StudioRemoteFiles>;
  "seats.pullFiles": Method<InFilm & { seatId: string } & PullFiles, StudioPullResult>;

  "messages.send": Method<
    InFilm & {
      body: string;
      toSeatIds: string[];
      toEveryone: boolean;
      pictures?: StudioNewPicture[];
      shotId?: string;
      replyToId?: string;
      handover?: StudioHandover;
    },
    StudioMessage
  >;
  "messages.picture": Method<
    InFilm & { messageId: string; name: string; width: number },
    { dataUrl: string } | { problem: string }
  >;
  "messages.older": Method<InFilm & { beforeSeq: number }, StudioMessage[]>;
  "claims.release": Method<InFilm & { claimId: string }, void>;

  "cuts.add": Method<InFilm & { shotId: string | null }, StudioCut[]>;
  "cuts.detect": Method<InFilm, Array<{ path: string; bytes: number; modifiedAt: number }>>;
  "cuts.addPaths": Method<InFilm & { paths: string[]; shotId: string | null }, StudioCut[]>;
  /**
   * The rest says what was on screen. A decision about an older version is refused, and so is
   * taking back one that was made again since.
   */
  "cuts.state": Method<InFilm & { cutId: string; state: StudioCutState } & StudioSeenCut, void>;
  /** A small picture of a cut, one frame of it when it is a video. */
  "cuts.picture": Method<
    InFilm & { cutId: string; width: number },
    { dataUrl: string } | { problem: string }
  >;
  "cuts.remove": Method<InFilm & { cutId: string }, void>;
  /** Adds a note. With an `id` it changes that one, and only in the fields that are sent. */
  "notes.save": Method<
    InFilm & (StudioNoteInput | ({ id: string } & Partial<StudioNoteInput>)),
    StudioNote
  >;
  "notes.remove": Method<InFilm & { noteId: string }, void>;
  /** Sends the open notes of a cut to agents as one message. */
  "notes.send": Method<InFilm & { cutId: string; toSeatIds: string[] }, StudioMessage>;

  "machines.get": Method<Record<string, never>, StudioMachinesSnapshot>;
  "machines.check": Method<{ machineId: string }, void>;
  /** Trusts the key the last check read, named by its fingerprint. */
  "machines.trust": Method<{ machineId: string; fingerprint: string }, void>;
  "machines.dismissAlert": Method<{ alertId: string }, void>;
  /** Looks in the person's cloud accounts for machines this one could have been replaced by. */
  "machines.inClouds": Method<{ machineId: string }, StudioCloudMachines>;
  /** Keeps a machine the person added, and reaches it at the address of that cloud machine. */
  "machines.follow": Method<{ machineId: string; cloud: StudioCloudId; instanceId: string }, void>;
  "machines.monthLimit": Method<{ usd: number | null }, void>;

  "jobs.start": Method<StudioJobInput, StudioJob>;
  /** Counts the code that a new render would send. */
  "jobs.preview": Method<InFilm, StudioCodePreview>;
  "jobs.stop": Method<InFilm & { jobId: string }, void>;
  "jobs.log": Method<InFilm & { jobId: string }, { log: string; bytes: number }>;
  "jobs.frame": Method<
    InFilm & { jobId: string; width: number },
    { dataUrl: string; frame: number } | { problem: string }
  >;
  "jobs.sync": Method<InFilm & { jobId: string; replace: boolean }, void>;
  /** The same command and files again; workers that skip finished frames fill the gaps. */
  "jobs.again": Method<InFilm & { jobId: string }, StudioJob>;

  "clouds.saveKey": Method<{ cloud: StudioCloudId; key: string }, StudioCloudAccount>;
  "clouds.removeKey": Method<{ cloud: StudioCloudId }, void>;
  "clouds.sshKeys": Method<Record<string, never>, StudioSshKeyCandidate[]>;
  /**
   * Which key new machines are reached with. The window names a machine whose key file is used, or
   * has the system ask for a file; it never supplies a path. Null when that was cancelled.
   */
  "clouds.setSshKey": Method<
    { cloud: StudioCloudId; from: "own" | "file" | { machineId: string } },
    StudioCloudAccount | null
  >;
  "clouds.offers": Method<
    Record<string, never>,
    {
      offers: StudioOffer[];
      problems: Array<{ cloud: StudioCloudId; message: string }>;
      at: number;
    }
  >;
  /** Machines a session rented, newest first, also those that are over. Only reads the list. */
  "rentals.ofTask": Method<{ taskId: string }, StudioRental[]>;
  "rentals.rent": Method<
    StudioRentInput,
    { rental: StudioRental } | { priceChanged: { hourlyUsd: number } }
  >;
  "rentals.reviewEnd": Method<{ rentalId: string }, StudioEndReview>;
  "rentals.end": Method<{ rentalId: string; confirmation: StudioEndConfirmation }, void>;
  "rentals.update": Method<
    {
      rentalId: string;
      hours?: number;
      capUsd?: number;
      endWhenDone?: boolean;
      endOnTime?: boolean;
    },
    StudioRental
  >;
  "rentals.forget": Method<{ rentalId: string }, void>;

  "accounts.save": Method<StudioServerAccountInput, StudioServerAccount>;
  "accounts.remove": Method<{ accountId: string }, void>;
  "accounts.check": Method<{ accountId: string }, StudioServerAccount>;
  /** The command that signs in on the server, for the person's own terminal. */
  "accounts.signIn": Method<{ accountId: string }, { command: string }>;
}

export type StudioMethodName = keyof StudioMethods;

/** What the preload offers. The typed client in the renderer is built on it. */
export interface StudioAPI {
  request: <K extends StudioMethodName>(
    method: K,
    input: StudioMethods[K]["input"],
  ) => Promise<StudioMethods[K]["output"]>;
  onChanged: (listener: (change: StudioChange) => void) => () => void;
}

// ---- Small rules both sides use --------------------------------------------------------------

const HANDLE_PATTERN = /^[a-z][a-z0-9-]{0,23}$/;
const SHOT_CODE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,23}$/;
/** Words that mean the person or everyone, so no agent can take them. */
const RESERVED_HANDLES = new Set(["director", "all", "everyone", "crew", "studio", "system", "me"]);

/** A problem with a handle in words for the person, or null when it can be used. */
export function describeHandleProblem(handle: string, taken: readonly string[]): string | null {
  if (!HANDLE_PATTERN.test(handle)) {
    return "Use up to 24 lower-case letters, digits and dashes, starting with a letter.";
  }
  if (RESERVED_HANDLES.has(handle)) return `@${handle} already has a meaning in the Studio.`;
  if (taken.includes(handle)) return `There is already an agent named @${handle}.`;
  return null;
}

export function isShotCode(code: string): boolean {
  return SHOT_CODE_PATTERN.test(code);
}

/**
 * Whether the finished frames of a shot are known. Without a folder, or when it could not be read
 * and there is no older count, zero frames would be a claim.
 */
export function isShotCounted(
  shot: Pick<StudioShot, "framesDir">,
  progress: Pick<StudioShotProgress, "error" | "newest"> | undefined,
): boolean {
  return (
    Boolean(shot.framesDir) && progress !== undefined && (!progress.error || !!progress.newest)
  );
}

export function shotFrameCount(shot: Pick<StudioShot, "frameStart" | "frameEnd">): number {
  return Math.max(0, shot.frameEnd - shot.frameStart + 1);
}

/**
 * How long the film is, in frames. A try of a part of a shot, such as `s1-test` with frames 120-269
 * of `s1`, is a shot of its own in the list but adds no time. Frame numbers alone can't tell: in
 * many films every shot starts at frame 0, so a short shot always lies "inside" a longer one. The
 * code therefore has to name the other shot, too.
 */
export function filmFrameCount(
  shots: readonly Pick<StudioShot, "code" | "frameStart" | "frameEnd">[],
): number {
  const isPart = (shot: (typeof shots)[number]) =>
    shots.some(
      (whole) =>
        (shot.code.startsWith(`${whole.code}-`) || shot.code.startsWith(`${whole.code}_`)) &&
        shot.frameStart >= whole.frameStart &&
        shot.frameEnd <= whole.frameEnd,
    );
  return shots.reduce((sum, shot) => sum + (isPart(shot) ? 0 : shotFrameCount(shot)), 0);
}

/** `0:12.08`: minutes, seconds and frames, as editors write a short time. */
export function formatFrameTime(frame: number, fps: number): string {
  const rate = Math.max(1, Math.round(fps));
  const whole = Math.max(0, Math.round(frame));
  const seconds = Math.floor(whole / rate);
  const rest = whole % rate;
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}.${String(rest).padStart(2, "0")}`;
}

/**
 * Whether messages may start this agent's turns without a click by the person: always with an API
 * key, and on the person's own sign-in or plan only where they switched it on for the project
 * (`StudioProjectCore.planStarts`). `planProviders` are the providers whose models run on a plan
 * or a sign-in (`StudioFilmSnapshot`).
 */
export function runtimeWakesItself(
  runtime: StudioRuntime,
  planProviders: readonly string[],
  planStarts = false,
): boolean {
  return planStarts || !runsOnPlan(runtime, planProviders);
}

/** It works with the person's own sign-in or plan, whose limits it uses up. */
export function runsOnPlan(runtime: StudioRuntime, planProviders: readonly string[]): boolean {
  return runtime.kind !== "provider" || planProviders.includes(runtime.providerType);
}
