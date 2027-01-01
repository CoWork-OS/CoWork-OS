/**
 * Renting GPU machines, and never losing sight of one that costs money.
 *
 * - A rental is written down before the provider is asked, and the provider is asked once. When
 *   no clear answer comes, the machine is looked for by its tag; the request is not repeated.
 * - Only the provider's own word closes a rental. A failed reading changes nothing.
 * - Ending is an order that stays until the provider confirms it, across restarts.
 * - Closing CoWork ends nothing. At the next start everything is matched again.
 */
import { createHash, randomUUID } from "crypto";
import * as path from "path";
import { z } from "zod";
import { isIP } from "net";
import { gpuMachineAddress, type GpuMachine } from "../../../shared/gpu-machines";
import {
  isFilmProject,
  rentalCapMissing,
  rentalPriceUnknown,
  STUDIO_CLOUD_LABELS,
  STUDIO_CLOUDS,
  STUDIO_LIMITS,
  type StudioAlert,
  type StudioCloudAccount,
  type StudioCloudId,
  type StudioCloudMachine,
  type StudioCloudMachines,
  type StudioSshKeyCandidate,
  type StudioEndConfirmation,
  type StudioEndReview,
  type StudioMachine,
  type StudioOffer,
  type StudioRental,
  type StudioRentInput,
} from "../../../shared/studio";
import { NamedMutexManager } from "../../security/concurrency";
import { createLogger } from "../../utils/logger";
import type {
  CrewRental,
  FilmPort,
  MachinePort,
  RentalPort,
  StoredJob,
  StoredRental,
  StudioBase,
  StudioPart,
} from "../contracts";
import type { RentedMachinesCost } from "../../utils/quit-confirmation";
import { within } from "../projects/patient-reads";
import type { MachineActivity } from "../machines/machine-activity";
import { isHidden, rentalAlerts, type CloudState } from "./alerts";
import { RentalLedger, type RentalChange } from "./ledger";
import { MachineKey, type RunKeygen } from "./machine-key";
import { observe, observeMissing } from "./observe";
import {
  agreedEnd,
  billedMinutes,
  budgetHours,
  budgetIsUsedUp,
  budgetStopAt,
  budgetVersion,
  budgetWarnAt,
  MONTH_LIMIT_KEY,
  cents,
  closeBilling,
  costBetween,
  costOf,
  dayStart,
  dollars,
  END_COUNTDOWN_MS,
  isClosed,
  isPastAgreedEnd,
  LAUNCH_WINDOW_MS,
  mayCostUsd,
  mayStillBill,
  MINUTE_MS,
  missingSince,
  monthCommitted,
  monthStart,
  recoveredCapUsd,
  runningRate,
  SEARCH_MS,
  SETTLE_MS,
  STOP_AHEAD_MS,
  taskEstimate,
  type EndOrder,
  type RentalEntry,
  type RentalTask,
} from "./policy";
import { isPlausibleKey, type ProviderKeyStore } from "./provider-keys";
import { plainText, type FetchLike, type ProviderDeps } from "./providers/http";
import { LambdaProvider } from "./providers/lambda";
import { RunpodProvider } from "./providers/runpod";
import { ShadeformProvider } from "./providers/shadeform";
import {
  ProviderError,
  type CloudDisk,
  type CloudProvider,
  type InstanceAddress,
  type LaunchRequest,
  type ProviderInstance,
} from "./providers/types";
import { RentedMachines, sameAddress, type RentalMachineSettings } from "./rented-machines";
import { SshKeyChoice } from "./ssh-key-choice";
import { leftThereText, type TaskLeft } from "./task-files";

const log = createLogger("StudioRentals");

/** While something starts or ends, otherwise, and when only an old doubt is left. */
const BUSY_TICK_MS = 15_000;
const TICK_MS = 30_000;
const DOUBT_TICK_MS = 30 * MINUTE_MS;
const LIST_EVERY_MS = 3 * MINUTE_MS;
/** What a new machine has to show before it is called ready, and how long that may take. */
const STEADY_ANSWERS = 3;
const STEADY_GAP_MS = 4_000;
const STEADY_WITHIN_MS = 5 * MINUTE_MS;
/** A timer this late means that the computer slept. */
const SLEPT_MS = 90_000;
const DOUBT_MS = 24 * 60 * MINUTE_MS;
/** An accepted order to end is given again when the machine is still there after this. */
const TERMINATE_AGAIN_MS = 2 * MINUTE_MS;
const END_TOLERANCE_MS = 5 * MINUTE_MS;
const OFFERS_FRESH_MS = 20_000;
/** A card that worked this recently is not idle, whatever the list of jobs says. */
const BUSY_CARD_MS = 90_000;
/** Only a reading this fresh says that a machine rests. */
const IDLE_READING_MS = 2 * MINUTE_MS;
/** A machine that was to end by itself and rests this long without it is worth a warning. */
const HELD_MS = 10 * MINUTE_MS;
/** Nobody works with a machine whose session is over, so the person is told sooner. */
const HELD_AFTER_TASK_MS = 2 * MINUTE_MS;
/**
 * How long the agreed end waits for what may never come: frames that don't arrive, a machine that
 * can't be read. It starts over with each frame that does arrive.
 */
const LATE_WAIT_MS = 30 * MINUTE_MS;
/** Looking through all files of a machine is not done in every round. */
const LOOK_AGAIN_MS = 5 * MINUTE_MS;
/** A slow disk check must not trap a person on a machine that keeps costing money. */
const REVIEW_WAIT_MS = 15_000;
/** Closed rentals stay in the list this long. */
const SHOWN_MS = 90 * 24 * 60 * MINUTE_MS;
const MAX_USD = 100_000;
/** Well within STOP_AHEAD_MS, so that an end that fails once can be ordered again in time. */
const BUDGET_TICK_MS = 15_000;
const MAX_HOURS = 24 * 31;
const PROVIDER_NAME_LIMIT = 50;
const TAG_PATTERN = /cowork-[0-9a-f]{8}-[0-9a-f]{3}(?![0-9a-z])/;

const hours = z.number().finite().positive().max(MAX_HOURS);
const usd = z.number().finite().positive().max(MAX_USD);

const rentSchema = z.object({
  offerId: z.string().min(1).max(600),
  name: z.string().trim().max(STUDIO_LIMITS.name),
  hours,
  capUsd: usd,
  endWhenDone: z.boolean(),
  endOnTime: z.boolean().optional(),
  shownHourlyUsd: z.number().finite().nonnegative().max(MAX_USD),
  filmId: z.string().max(100).optional(),
});

const updateSchema = z.object({
  rentalId: z.string().min(1).max(100),
  hours: hours.optional(),
  capUsd: usd.optional(),
  endWhenDone: z.boolean().optional(),
  endOnTime: z.boolean().optional(),
});

/** What a session asks for. The person has agreed to every part of it before `rentForTask`. */
const taskRentSchema = z.object({
  offerId: z.string().min(1).max(600),
  name: z.string().trim().min(1).max(STUDIO_LIMITS.name),
  taskId: z.string().min(1).max(200),
  workMinutes: z
    .number()
    .finite()
    .positive()
    .max(MAX_HOURS * 60),
  budgetUsd: usd,
  disk: z.string().min(1).max(200).optional(),
});

export type TaskRentInput = z.infer<typeof taskRentSchema>;

/** Facts for the person's decision, all read here and from the provider. */
export interface TaskRentQuote {
  offer: StudioOffer;
  estimate: { minutes: number; usd: number };
  budgetUsd: number;
  /** How long the budget lasts if the machine is rented now. */
  runsMs: number;
  disk?: CloudDisk;
  sshKey: string;
  /** False: CoWork has to be open for the budget to end it. */
  endsItself: boolean;
}

export interface ExtensionQuote {
  rental: StudioRental;
  /** When the higher budget would end the machine. */
  stopsAt: number;
  endsItself: boolean;
}

export interface TaskRentalView {
  rental: StudioRental;
  billedMinutes: number;
}

export interface RentalServiceDeps extends StudioBase {
  activity: MachineActivity;
  fetch: FetchLike;
  settings: RentalMachineSettings;
  unfinishedOn: MachinePort["unfinishedOn"];
  lastBusyAt: MachinePort["lastBusyAt"];
  /** When a reading last said of every card and of the processors that nothing works there. */
  idleAt: (machineId: string) => number | undefined;
  /**
   * Compares the machine with this computer now: frames counted as saved that are no longer here
   * lose that state, and files that are only there are named. Throws when it can't be told.
   */
  leftOn: (
    machineId: string,
  ) => Promise<{ files: LeftThere[]; frameVersion?: string; unchecked?: string[] }>;
  /** What works there now besides CoWork's own jobs. */
  activeOn: (machineId: string) => Promise<Array<{ id: string; name: string; turnIds?: string[] }>>;
  /** How much of each shot of a film is here. */
  progress: FilmPort["progress"];
  /** The machine is gone, and with it every job that still ran. Called more than once. */
  machineEnded: (machineId: string, at: number) => Promise<void>;
  /** Ordinary jobs can be recovered. An agent's mailbox must remain open until the end is certain. */
  machineMissing?: (machineId: string, at: number) => Promise<void>;
  /**
   * Reads the machine now and says whether it answered. `needs_trust` counts as an answer: it is
   * up, and the person has to confirm its host key.
   */
  checkMachine: (machineId: string) => Promise<StudioMachine["reachable"] | undefined>;
  /** Over a new connection: whether the machine's own start is over. Fails without an answer. */
  hasBooted: (machineId: string) => Promise<boolean>;
  keyStore: ProviderKeyStore;
  runKeygen: RunKeygen;
  /** Whether a session is over: finished, failed, cancelled or deleted. */
  taskOver?: (taskId: string) => Promise<boolean>;
  /** What a session has running on a machine, and which of its files are only there. */
  taskLeft?: (rentalId: string, machineId: string, taskId: string) => Promise<TaskLeft>;
  /** A machine a session rented is gone for good. */
  rentalEnded?: (rentalId: string) => Promise<void>;
  /** Tells the person about a machine a session rented, wherever they are in the app. */
  tellPerson?: (taskId: string, alert: StudioAlert) => void;
  /** A machine finished starting and can take work. */
  machineReady?: (machineId: string) => Promise<void>;
  /** Called when the computer woke up. */
  onResume?: (listener: () => void) => () => void;
  /** Waits between requests to one provider. */
  pause?: (ms: number) => Promise<void>;
}

/** Files of one film that are only on a machine. */
export interface LeftThere {
  id: string;
  version?: string;
  files: number;
  example: string;
}

/** What the end of all work looks like to someone who has to decide about a paid machine. */
type Verdict = "done" | "working" | { why: string };

/** Why a machine is not ended at its agreed end. `stuck` names a wait that has a limit. */
interface LateReason {
  why: string;
  stuck?: string;
}

type Offers = Awaited<ReturnType<RentalPort["offers"]>>;

export class RentalService implements RentalPort, StudioPart {
  private readonly ledger: RentalLedger;
  private readonly machineKey: MachineKey;
  private readonly sshKeys: SshKeyChoice;
  /** Alerts about sessions' machines that the person was told of outside the Studio. */
  private readonly told = new Set<string>();
  private readonly machines: RentedMachines;
  private readonly providers: Record<StudioCloudId, CloudProvider>;
  private readonly cloudStates = new Map<StudioCloudId, CloudState>();
  /** When a machine that is not ready yet first answered. */
  private readonly answeredSince = new Map<string, number>();
  /** Kept in memory only: after a restart or a sleep the person gets the full time again. */
  private readonly countdowns = new Map<string, { startedAt: number; endsAt: number }>();
  /** Machines that could end but don't, and when their files were last looked through. */
  private readonly held = new Map<string, { since: number; why: string }>();
  /** What keeps `endWhenDone` from acting, from the first look on. */
  private readonly notDone = new Map<string, string>();
  /** In memory only, like the countdowns: a wait starts over after a restart or a sleep. */
  private readonly late = new Map<string, LateReason & { since: number; endsAt?: number }>();
  private readonly looks = new Map<string, { at: number; why: string }>();
  private readonly reviews = new Map<string, Promise<StudioEndReview>>();
  /** Rentals whose one launch request is on its way from this window. */
  private readonly launching = new Set<string>();
  private readonly alertTimes = new Map<string, number>();
  private readonly working = new Set<Promise<unknown>>();
  private readonly stopping = new AbortController();
  private budget: Promise<unknown> = Promise.resolve();
  private readonly planChanges = new NamedMutexManager();
  private round: Promise<void> | null = null;
  private timer: NodeJS.Timeout | null = null;
  private dueAt: number | null = null;
  private budgetTimer: NodeJS.Timeout | null = null;
  private budgetStop: Promise<void> | null = null;
  private timeStop: Promise<void> | null = null;
  private offersCache: { at: number; answer: Promise<Offers> } | null = null;
  private keyKnown: boolean | null = null;
  private stopResume: (() => void) | null = null;
  private started = false;

  constructor(private readonly deps: RentalServiceDeps) {
    this.ledger = new RentalLedger(deps.store, () => deps.publish({ scope: "machines" }));
    this.machineKey = new MachineKey(deps.dataDir, deps.runKeygen);
    this.sshKeys = new SshKeyChoice(deps.store, this.machineKey, deps.runKeygen);
    this.machines = new RentedMachines(deps.settings, this.machineKey.identityFile);
    this.providers = {
      lambda: this.connect("lambda", () => this.requireKey("lambda")),
      shadeform: this.connect("shadeform", () => this.requireKey("shadeform")),
      runpod: this.connect("runpod", () => this.requireKey("runpod")),
    };
  }

  private pause(ms: number): Promise<void> {
    return this.deps.pause?.(ms) ?? new Promise((resolve) => setTimeout(resolve, ms));
  }

  private connect(cloud: StudioCloudId, key: () => string): CloudProvider {
    const shared: ProviderDeps = {
      fetch: this.deps.fetch,
      key,
      now: this.deps.now,
      pause: (ms) => this.pause(ms),
    };
    if (cloud === "lambda") return new LambdaProvider(shared);
    if (cloud === "shadeform") return new ShadeformProvider(shared);
    return new RunpodProvider(shared);
  }

  // ---- Lifetime ------------------------------------------------------------------------------

  async start(): Promise<void> {
    if (this.started) return;
    // Nobody starts it a second time, so a failed read is repeated by the rounds.
    await this.readLedger();
    if (this.started || this.stopping.signal.aborted) return;
    this.started = true;
    this.stopResume = this.deps.onResume?.(() => this.wake()) ?? null;
    // Apart from the rounds: one that compares a machine's files can take longer than the time
    // between a budget stop and the last of the money of another machine.
    this.budgetTimer = setInterval(() => {
      void this.track(this.stopOverBudget());
      void this.track(this.stopOnTime());
    }, BUDGET_TICK_MS);
    this.budgetTimer.unref?.();
    // The providers are asked in the background: a slow one must not hold up the app.
    void this.tick(true);
  }

  /** Reads what is rented, without asking anyone. Quitting needs it before the Studio starts. */
  async readLedger(): Promise<void> {
    await this.ledger
      .load()
      .catch((error) => log.error("The rented machines could not be read:", error));
  }

  /** Ends nothing at a provider. Waits for requests whose answer has to be written down. */
  async close(): Promise<void> {
    this.started = false;
    this.stopResume?.();
    this.stopResume = null;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.budgetTimer) clearInterval(this.budgetTimer);
    this.budgetTimer = null;
    this.stopping.abort();
    await Promise.allSettled([...this.working, this.round]);
  }

  /** After a sleep: everything is asked again, and no countdown goes on unseen. */
  private wake(): void {
    this.stopCountdowns();
    void this.tick(true);
  }

  private stopCountdowns(): void {
    this.late.clear();
    if (this.countdowns.size === 0) return;
    this.countdowns.clear();
    this.deps.publish({ scope: "machines" });
  }

  private schedule(soon = false): void {
    if (!this.started) return;
    const delay = soon ? 2_000 : this.nextDelay();
    if (delay === null) return;
    const dueAt = this.deps.now() + delay;
    if (this.timer) clearTimeout(this.timer);
    this.dueAt = dueAt;
    this.timer = setTimeout(() => void this.tick(), delay);
    this.timer.unref?.();
  }

  private nextDelay(): number | null {
    if (this.ledger.state !== "read") return TICK_MS;
    const open = this.ledger.open();
    if (open.some((entry) => this.inMotion(entry))) return BUSY_TICK_MS;
    if (open.length > 0) return TICK_MS;
    return this.ledger.all().some((entry) => this.inDoubt(entry)) ? DOUBT_TICK_MS : null;
  }

  private inMotion({ rental, endOrder }: RentalEntry): boolean {
    const since = this.deps.now() - (endOrder?.at ?? rental.requestedAt);
    return (
      ["requested", "unknown", "starting", "ending"].includes(rental.state) && since < SEARCH_MS
    );
  }

  /**
   * Written off after a launch without an answer, or gone from the provider's list although nobody
   * here ended it: looked for a day longer.
   */
  private inDoubt(entry: RentalEntry): boolean {
    const { rental, notes, endOrder } = entry;
    if (!isClosed(rental.state)) return false;
    // The day can elapse while the app is closed. Ask once more before giving up a live turn.
    if (missingSince(entry) !== undefined) return true;
    if (!rental.instanceId) {
      return notes.unanswered === true && this.deps.now() - rental.requestedAt < DOUBT_MS;
    }
    return (
      rental.state === "ended" &&
      !endOrder &&
      rental.error !== undefined &&
      this.deps.now() - (rental.endedAt ?? 0) < DOUBT_MS
    );
  }

  /** Keeps `close` waiting until the work is over. */
  private track<T>(work: Promise<T>): Promise<T> {
    this.working.add(work);
    const done = () => this.working.delete(work);
    work.then(done, done);
    return work;
  }

  // ---- The round: ask the providers, then look at time and money --------------------------------

  /** One round at a time; a second caller gets the running one. Public for tests and for `wake`. */
  tick(force = false): Promise<void> {
    if (this.round) {
      // The running round may have asked before the reason for this one came up.
      return force ? this.round.then(() => this.tick(true)) : this.round;
    }
    if (this.stopping.signal.aborted) return Promise.resolve();
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const now = this.deps.now();
    const slept = this.dueAt !== null && now - this.dueAt > SLEPT_MS;
    this.dueAt = null;
    if (slept) this.stopCountdowns();
    this.round = this.runRound(force || slept)
      .catch((error) => log.error("A check of the rented machines failed:", error))
      .finally(() => {
        this.round = null;
        this.schedule();
      });
    return this.round;
  }

  private async runRound(force: boolean): Promise<void> {
    await this.ledger.load();
    await this.markLostLaunches();
    // First of all: a provider that does not answer must not hold up the end of a budget.
    await this.stopOverBudget();
    await Promise.all(STUDIO_CLOUDS.map((cloud) => this.checkCloud(cloud, force)));
    if (this.stopping.signal.aborted) return;
    // The answers can have brought a higher price.
    await this.stopOverBudget();
    await this.stopOnTime();
    await Promise.all(
      this.ledger
        .open()
        .map(({ rental }) =>
          this.watchDone(rental.id).catch((error) =>
            log.warn(`Rental ${rental.id} could not be checked: ${messageOf(error)}`),
          ),
        ),
    );
    await this.closeJobs();
    this.machines.dropEnded(this.ledger.all());
    this.tellAboutTasks();
    // Time alone changes costs and alerts, so an open page reads them again.
    if (this.ledger.open().length > 0) this.deps.publish({ scope: "machines" });
  }

  /**
   * A session may spend what the person agreed to and nothing more, also on a cloud that ends
   * nothing itself. After a sleep or a restart an overdue machine is ended in the first round.
   */
  private stopOverBudget(): Promise<void> {
    // A round and the timer can come at the same moment; one request is enough.
    this.budgetStop ??= this.endOverBudget().finally(() => {
      this.budgetStop = null;
    });
    return this.budgetStop;
  }

  private async endOverBudget(): Promise<void> {
    if (this.stopping.signal.aborted) return;
    const now = this.deps.now();
    const open = this.ledger.open();
    await Promise.all(
      open.map(async (entry) => {
        const { id } = entry.rental;
        try {
          if (budgetIsUsedUp(entry, now)) {
            log.info(`The budget of rental ${id} is used up. Ending it.`);
            await this.orderEnd(id, "budget");
          } else if (entry.endOrder?.reason === "budget") {
            // The provider may have refused; that must not wait for the round either.
            await this.retryEnd(entry);
          }
        } catch (error) {
          log.error(`Rental ${id} could not be ended at its budget:`, error);
        }
      }),
    );
  }

  /** Ends machines at the planned end, where the person agreed to that and the provider doesn't. */
  private stopOnTime(): Promise<void> {
    this.timeStop ??= this.endOnTime().finally(() => {
      this.timeStop = null;
    });
    return this.timeStop;
  }

  private async endOnTime(): Promise<void> {
    if (this.stopping.signal.aborted) return;
    const due = this.ledger
      .open()
      .filter((entry) => !entry.endOrder && isPastAgreedEnd(entry, this.deps.now()));
    await Promise.all(
      due.map(({ rental }) =>
        this.endAtAgreedTime(rental).catch((error) =>
          log.error(`Rental ${rental.id} could not be ended at its planned end:`, error),
        ),
      ),
    );
  }

  private async endAtAgreedTime(rental: StoredRental): Promise<void> {
    const { id, machineId } = rental;
    if (!(await this.maySwitchOff(rental))) return;
    // Nothing new can start there from here until the order is recorded.
    const checked = await this.deps.activity.finalCheck(machineId, async () => {
      if (!(await this.maySwitchOff(rental)) || this.stopping.signal.aborted) return;
      log.info(`Rental ${id} is at its planned end. Ending it as agreed.`);
      await this.orderEnd(id, "time", rental);
    });
    if (!checked) this.setLate(id, { why: "Files are being copied to it or compared." });
  }

  /** Writes down what the end waits for. True when it waits for nothing, or has waited enough. */
  private async maySwitchOff(rental: StoredRental): Promise<boolean> {
    const reason = await this.stillNeeded(rental);
    // The person may have moved the end, or taken it back, while the machine was read.
    const entry = this.ledger.get(rental.id);
    if (!entry || entry.endOrder || !isPastAgreedEnd(entry, this.deps.now())) {
      this.late.delete(rental.id);
      return false;
    }
    if (!reason) return true;
    const { endsAt } = this.setLate(rental.id, reason);
    return endsAt !== undefined && this.deps.now() >= endsAt;
  }

  private setLate(id: string, reason: LateReason) {
    const before = this.late.get(id);
    const now = this.deps.now();
    // A clock that was set back must not stretch the wait.
    const same = before !== undefined && before.stuck === reason.stuck && before.since <= now;
    const since = same ? before.since : now;
    const next = {
      ...reason,
      since,
      ...(reason.stuck === undefined ? {} : { endsAt: since + LATE_WAIT_MS }),
    };
    this.late.set(id, next);
    if (before?.why !== next.why) this.deps.publish({ scope: "machines" });
    return next;
  }

  /**
   * Work is never cut off, whoever started it. Files that are only there are no reason to wait:
   * the person agreed to lose them. Frames that are on their way here are, for a limited time.
   */
  private async stillNeeded({ machineId, state }: StoredRental): Promise<LateReason | null> {
    if (!machineId || state !== "ready") return null;
    const copying = { why: "Files are being copied from it." };
    if (this.deps.activity.isReading(machineId)) return copying;
    const { running, unsaved } = await this.deps
      .unfinishedOn(machineId)
      .catch(() => this.unfinishedInLedger(machineId));
    if (running.length > 0) return { why: `${running[0].name} still runs there.` };
    if ((await this.deps.store.openTurns()).some((turn) => turn.machineId === machineId))
      return { why: "An agent is still at work there." };
    const unread = {
      why: "CoWork OS can't read the machine, so it can't tell whether something runs there.",
      stuck: "unsure",
    };
    if ((await this.deps.checkMachine(machineId).catch(() => undefined)) !== "yes") return unread;
    const active = await this.deps.activeOn(machineId).catch(() => null);
    if (!active) return unread;
    if (active.length > 0) return { why: `Still going on: ${active[0].name}.` };
    const busyAt = this.deps.lastBusyAt(machineId);
    if (busyAt !== undefined && this.deps.now() - busyAt < BUSY_CARD_MS)
      return { why: "A card worked there a moment ago." };
    if (unsaved.length > 0) {
      return {
        why: `Not all frames of ${unsaved[0].name} are here.`,
        stuck: JSON.stringify(unsaved.map(({ id, sync }) => [id, sync.same])),
      };
    }
    if (!(await this.isAtRest(machineId)))
      return { why: "CoWork OS can't tell whether something still works there.", stuck: "unsure" };
    // Last, because everything above takes a while in which the person can begin to copy.
    return this.deps.activity.isReading(machineId) ? copying : null;
  }

  /** For new work: a machine that only waits for its last job must not get another one. */
  isPastAgreedEnd(machineId: string): boolean {
    const now = this.deps.now();
    return this.ledger
      .open()
      .some((entry) => entry.rental.machineId === machineId && isPastAgreedEnd(entry, now));
  }

  /** The Studio's page shows every alert. A session's machine also matters to who never opens it. */
  private tellAboutTasks(): void {
    const { tellPerson } = this.deps;
    if (!tellPerson) return;
    for (const alert of this.alerts()) {
      const taskId = alert.rentalId && this.ledger.get(alert.rentalId)?.notes.task?.taskId;
      if (!taskId || this.told.has(alert.id)) continue;
      if (alert.level !== "urgent" && !["safe_to_end", "rental_ending"].includes(alert.kind))
        continue;
      this.told.add(alert.id);
      tellPerson(taskId, alert);
    }
  }

  /** Jobs of a machine that is gone are over; otherwise they would run, and cost, for days. */
  private async closeJobs(): Promise<void> {
    const entries = this.ledger.all();
    const inUse = new Set(this.ledger.open().map(({ rental }) => rental.machineId));
    for (const entry of entries) {
      const { rental } = entry;
      const { machineId, endedAt } = rental;
      if (!machineId || inUse.has(machineId)) continue;
      // Only the most recent rental of an id can decide what happened to its current turns.
      inUse.add(machineId);
      if (rental.state !== "ended") continue;
      const notify =
        missingSince(entry) === undefined ? this.deps.machineEnded : this.deps.machineMissing;
      await notify?.(machineId, endedAt ?? this.deps.now()).catch((error) =>
        log.warn("Jobs of an ended machine could not be closed:", error),
      );
    }
  }

  /** A crash between writing the row and the provider's answer: nobody knows, so it is searched. */
  private async markLostLaunches(): Promise<void> {
    const now = this.deps.now();
    for (const { rental } of this.ledger.open()) {
      // Another CoWork window may be in the middle of this launch.
      if (rental.state !== "requested" || this.launching.has(rental.id)) continue;
      if (now - rental.requestedAt < LAUNCH_WINDOW_MS) continue;
      await this.ledger.change(rental.id, (entry) =>
        entry.rental.state === "requested"
          ? { rental: { state: "unknown" }, notes: { unanswered: true } }
          : null,
      );
    }
  }

  private async checkCloud(cloud: StudioCloudId, force: boolean): Promise<void> {
    const open = this.ledger.open().filter((entry) => entry.rental.cloud === cloud);
    const doubt = this.ledger
      .all()
      .some((entry) => entry.rental.cloud === cloud && this.inDoubt(entry));
    if (!force && open.length === 0 && !doubt) return;
    const now = this.deps.now();
    const state = this.cloudStates.get(cloud);
    const due =
      force ||
      open.some((entry) => this.inMotion(entry)) ||
      state?.failingSince !== undefined ||
      state?.checkedAt === undefined ||
      Math.abs(now - state.checkedAt) >= LIST_EVERY_MS;
    if (!due) return;

    const provider = this.providers[cloud];
    let found: ProviderInstance[];
    try {
      if (!this.deps.keyStore.get(cloud) && open.length === 0) {
        this.cloudStates.delete(cloud);
        return;
      }
      found = await provider.list(this.stopping.signal);
      this.cloudStates.set(cloud, { checkedAt: this.deps.now() });
    } catch (error) {
      if (this.stopping.signal.aborted) return;
      this.cloudFailed(cloud, error);
      // The list is broken, but an order to end can still get through.
      for (const entry of open) await this.retryEnd(entry);
      return;
    }
    // Read again after the provider answered: another window may have rented in the meantime,
    // and its new machine must not be mistaken for a lost one.
    await this.ledger.load();
    await this.match(provider, found);
  }

  private cloudFailed(cloud: StudioCloudId, error: unknown): void {
    const before = this.cloudStates.get(cloud);
    this.cloudStates.set(cloud, {
      checkedAt: before?.checkedAt,
      error: messageOf(error),
      failingSince: before?.failingSince ?? this.deps.now(),
    });
    if (before?.failingSince === undefined) this.deps.publish({ scope: "machines" });
  }

  private async match(provider: CloudProvider, found: ProviderInstance[]): Promise<void> {
    const mine = this.ledger.all().filter((entry) => entry.rental.cloud === provider.cloud);
    const rest = new Map(found.map((instance) => [instance.id, instance]));
    const matched = new Map<string, ProviderInstance>();
    for (const { rental } of mine) {
      const instance = rental.instanceId ? rest.get(rental.instanceId) : undefined;
      if (!instance) continue;
      matched.set(rental.id, instance);
      rest.delete(instance.id);
    }
    for (const { rental } of mine) {
      if (rental.instanceId) continue;
      const instance = [...rest.values()].find((candidate) => tagOf(candidate) === rental.tag);
      if (!instance) continue;
      matched.set(rental.id, instance);
      rest.delete(instance.id);
    }
    for (const entry of mine) {
      if (this.stopping.signal.aborted) return;
      const id = entry.rental.id;
      let instance = matched.get(id);
      try {
        if (isClosed(entry.rental.state)) {
          const since = missingSince(entry);
          if (!instance) {
            if (
              since === undefined ||
              !entry.rental.instanceId ||
              this.deps.now() - since < DOUBT_MS
            )
              continue;
            // After a full day, require a fresh negative answer by id too. A failed lookup
            // leaves the turn open for the next regular check, even after a restart.
            instance =
              (await provider.get(entry.rental.instanceId, this.stopping.signal)) ?? undefined;
            if (!instance) {
              await this.ledger.change(id, (fresh) =>
                missingSince(fresh) === since && fresh.rental.instanceId === entry.rental.instanceId
                  ? { notes: { missingSince: undefined, missingCount: undefined } }
                  : null,
              );
              continue;
            }
          }
          if (instance.phase === "ending" || instance.phase === "unclear") continue;
          if (instance.phase === "gone" && since === undefined) continue;
          // A list can lag behind a deletion. A machine that was only missing can return at once.
          if (since === undefined && this.deps.now() - (entry.rental.endedAt ?? 0) < SETTLE_MS)
            continue;
        }
        await this.settle(provider, id, instance);
      } catch (error) {
        log.warn(`Rental ${id} could not be brought up to date: ${messageOf(error)}`);
      }
    }
    for (const instance of rest.values()) {
      if (tagOf(instance) && !["gone", "ending"].includes(instance.phase)) {
        await this.recover(provider, instance);
      }
    }
  }

  /** Writes down what the provider says about one rental, and does what follows from it. */
  private async settle(
    provider: CloudProvider,
    id: string,
    listed: ProviderInstance | undefined,
  ): Promise<void> {
    let instance: ProviderInstance | null | undefined = listed;
    const before = this.ledger.get(id);
    if (!before) return;
    if (!instance && before.rental.instanceId) {
      // An unavailable lookup cannot prove the machine is gone, but the provider can still
      // accept an existing order to end it, just as when the whole list is unavailable.
      try {
        instance = await provider.get(before.rental.instanceId, this.stopping.signal);
      } catch (error) {
        await this.retryEnd(before);
        throw error;
      }
    } else if (!before.endOrder && instance?.phase === "active" && !instance.address) {
      // Some lists leave the address out.
      instance = (await provider.get(instance.id, this.stopping.signal)) ?? instance;
    }
    const now = this.deps.now();
    const answer = instance;
    if (!answer && !before.rental.instanceId && this.launching.has(id)) return;
    if (!answer && before.rental.state === "requested") return;
    const entry = await this.ledger.change(id, (fresh) =>
      answer ? observe(fresh, answer, provider, now) : observeMissing(fresh, provider, now),
    );
    if (isClosed(entry.rental.state)) {
      this.countdowns.delete(id);
      this.held.delete(id);
      this.notDone.delete(id);
      this.late.delete(id);
      this.answeredSince.delete(id);
      if (entry.notes.task && missingSince(entry) === undefined) {
        await this.deps
          .rentalEnded?.(id)
          .catch((error) => log.warn("The list of saved files could not be cleared:", error));
      }
      return;
    }
    if (entry.endOrder) {
      if (answer?.phase !== "ending") await this.retryEnd(entry);
      return;
    }
    if (!answer) return;
    if (answer.phase === "active") await this.attach(entry, answer);
    if (answer.phase === "active" || answer.phase === "pending") {
      await this.planChanges.withLock(id, async () => {
        // A plan edit may have overtaken the provider listing.
        const current = this.ledger.get(id);
        if (
          !current ||
          current.endOrder ||
          isClosed(current.rental.state) ||
          current.rental.endsAt !== entry.rental.endsAt ||
          current.rental.capUsd !== entry.rental.capUsd
        )
          return;
        await this.keepEnd(provider, current, answer);
      });
    }
  }

  /** A machine with our tag that no row knows: shown, counted, and left for the person to end. */
  private async recover(provider: CloudProvider, instance: ProviderInstance): Promise<void> {
    const now = this.deps.now();
    const hash = createHash("sha256").update(`${provider.cloud}/${instance.id}`).digest("hex");
    // The same id in every window, so that it is written down once.
    const id = `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
    if (this.ledger.get(id)) return;
    const tag = tagOf(instance) ?? "";
    const requestedAt = instance.createdAt ?? instance.billedFrom ?? now;
    const hourlyUsd = Math.max(0, instance.hourlyUsd ?? 0);
    const endsAt = instance.endsAt ?? now + 24 * 60 * MINUTE_MS;
    const name = plainText(instance.name.replace(tag, "").replace(/[-_\s]+$/, ""), 40);
    const rental: StoredRental = {
      id,
      cloud: provider.cloud,
      name: name || `Found at ${STUDIO_CLOUD_LABELS[provider.cloud]}`,
      title: instance.title ?? "GPU machine",
      region: instance.region ?? "",
      hourlyUsd,
      state: "starting",
      requestedAt,
      endsAt,
      // Nobody agreed to a limit, so the month counts what it costs until that end.
      capUsd: recoveredCapUsd(requestedAt, endsAt, hourlyUsd),
      endWhenDone: false,
      recovered: true,
      instanceId: instance.id,
      tag,
    };
    try {
      await this.ledger.insert(rental, { periods: [] });
    } catch {
      // Another window was faster; its row is read in the next round.
      return;
    }
    log.warn(`Found a machine at ${provider.cloud} that was not in the list.`);
    await this.settle(provider, id, instance);
  }

  // ---- A machine that is up ----------------------------------------------------------------------

  /** Saves it as one of the person's GPU machines and calls it ready once it answers. */
  private async attach(entry: RentalEntry, instance: ProviderInstance): Promise<void> {
    const { id } = entry.rental;
    const { address } = instance;
    if (!address) return;
    let machine: GpuMachine | undefined;
    try {
      machine = this.machines.save(entry, address, this.providers[entry.rental.cloud].baseFolder);
    } catch (error) {
      await this.ledger.change(id, () => ({
        rental: { error: `The machine runs, but could not be saved: ${messageOf(error)}` },
      }));
      return;
    }
    if (!machine) return;
    const machineId = machine.id;
    if (
      entry.notes.restoreMachineId ||
      entry.rental.machineId !== machineId ||
      !sameAddress(entry.notes.address, address)
    ) {
      await this.ledger.change(id, () => ({
        rental: { machineId },
        notes: { address, restoreMachineId: undefined },
      }));
    }
    if (entry.rental.state === "ready") {
      const busyAt = this.deps.lastBusyAt(machineId);
      // The row is only for the time after a restart; it need not follow every reading.
      if (busyAt && busyAt - (entry.rental.lastBusyAt ?? 0) > 5 * MINUTE_MS) {
        await this.ledger.change(id, () => ({ rental: { lastBusyAt: busyAt } }));
      }
      return;
    }
    const answers = await this.deps.checkMachine(machineId).catch(() => undefined);
    // A found machine may belong to another computer whose key this one doesn't have.
    if (answers !== "yes" && answers !== "needs_trust" && !entry.rental.recovered) return;
    if (answers === "yes" && !entry.rental.recovered && !(await this.isSteady(id, machineId)))
      return;
    this.answeredSince.delete(id);
    let started = false;
    await this.ledger.change(id, (fresh) => {
      started = fresh.rental.state === "starting";
      return started
        ? {
            notes: { startup: undefined },
            rental: { state: "ready", readyAt: fresh.rental.readyAt ?? this.deps.now() },
          }
        : null;
    });
    if (!started) return;
    await this.deps.machineReady?.(machineId).catch((error) => {
      log.warn("The crew could not be told about a machine that is ready:", error);
    });
  }

  /**
   * The first login can come while the machine still sets itself up and restarts its SSH server,
   * and the next ones then fail. So it has to have finished that and answer several times in a row.
   */
  private async isSteady(id: string, machineId: string): Promise<boolean> {
    const since = this.answeredSince.get(id) ?? this.deps.now();
    this.answeredSince.set(id, since);
    // It costs money meanwhile: one that never gets there is still of more use than none.
    if (this.deps.now() - since >= STEADY_WITHIN_MS) return true;
    for (let answers = 0; answers < STEADY_ANSWERS; answers += 1) {
      if (answers > 0) await this.pause(STEADY_GAP_MS);
      if (this.stopping.signal.aborted) return false;
      if (!(await this.deps.hasBooted(machineId).catch(() => false))) return false;
    }
    return true;
  }

  /**
   * The provider's own end has to be the agreed one, and so does its limit of costs where it keeps
   * one: they are what holds when CoWork is closed.
   */
  private async keepEnd(
    provider: CloudProvider,
    entry: RentalEntry,
    instance: ProviderInstance,
  ): Promise<void> {
    if (!provider.setEnd || instance.endsAt === undefined) return;
    const pending =
      entry.notes.guardError !== undefined ||
      entry.notes.pendingCapUsd !== undefined ||
      entry.notes.pendingStop !== undefined;
    if (entry.rental.recovered && !pending) return;
    // The price might have arrived after the edit. Recomputing a stop from a
    // rounded cap can differ from the timestamp actually sent to the provider.
    const agreed =
      entry.notes.pendingStop?.requested ?? agreedEnd(entry.rental, provider.capsSpend);
    const capRight =
      !provider.capsSpend ||
      (instance.capUsd === undefined && !pending) ||
      // Match the exact decimal string sent to the provider, even one cent apart.
      instance.capUsd?.toFixed(2) === entry.rental.capUsd.toFixed(2);
    const right =
      capRight &&
      instance.endsAt !== null &&
      Math.abs(instance.endsAt - agreed) <= (pending ? 1_000 : END_TOLERANCE_MS);
    if (right) {
      if (pending) {
        await this.recordPlanResult(entry);
      }
      return;
    }
    // Found machines have no original agreement here. A matching read can confirm
    // an edit, but a background refresh must never install an inferred stop or cap.
    if (entry.rental.recovered) return;
    if (agreed <= this.deps.now() + MINUTE_MS) {
      if (!entry.notes.guardError)
        await this.recordPlanResult(
          entry,
          "The provider has a different stop time and it is too late to reschedule. Check the machine now.",
        );
      return;
    }
    let guardError: string | undefined;
    try {
      await provider.setEnd(instance.id, { endsAt: agreed, capUsd: entry.rental.capUsd });
    } catch (error) {
      guardError = `Its planned end could not be set there: ${messageOf(error)}`;
    }
    await this.recordPlanResult(entry, guardError, agreed);
  }

  private async recordPlanResult(
    { rental }: RentalEntry,
    guardError?: string,
    acceptedEnd?: number,
  ): Promise<void> {
    await this.ledger.change(rental.id, (current) =>
      current.rental.endsAt === rental.endsAt &&
      current.rental.capUsd === rental.capUsd &&
      current.rental.instanceId === rental.instanceId
        ? {
            notes: {
              guardError,
              ...(guardError ? {} : { pendingCapUsd: undefined, pendingStop: undefined }),
              ...(!guardError && acceptedEnd !== undefined ? { providerEndsAt: acceptedEnd } : {}),
            },
          }
        : null,
    );
  }

  // ---- Ending ------------------------------------------------------------------------------------

  reviewEnd(rentalId: string): Promise<StudioEndReview> {
    return this.readReview(rentalId, false);
  }

  private async readReview(rentalId: string, final: boolean): Promise<StudioEndReview> {
    let pending = this.reviews.get(rentalId);
    if (pending && final) throw new Error("Wait for the current check before ending the machine.");
    if (!pending) {
      pending = this.checkEnd(rentalId, final).finally(() => this.reviews.delete(rentalId));
      this.reviews.set(rentalId, pending);
    }
    const answer = await within(pending, REVIEW_WAIT_MS);
    if (!answer) {
      throw new Error(
        "Comparing the files is taking longer than usual. Try again to check the result.",
      );
    }
    return answer.value;
  }

  private async checkEnd(rentalId: string, final: boolean): Promise<StudioEndReview> {
    const { rental } = this.require(rentalId);
    const { machineId } = rental;
    const lost: Pick<StudioEndReview, "runningJobs" | "unsaved"> = { runningJobs: [], unsaved: [] };
    // Include the actual set of paths and turns even if the visible count did not change.
    const snapshot = createHash("sha256").update(
      JSON.stringify([rentalId, rental.instanceId, machineId]),
    );
    if (machineId) {
      // A command already running can finish in a folder we just passed. Its absence
      // from the final list is a change even if the original preview was also empty.
      const before = final
        ? await Promise.all([
            this.deps
              .unfinishedOn(machineId)
              .catch(() => this.unfinishedInLedger(machineId))
              .then(({ running }) => running.map((job) => job.id)),
            this.deps.store
              .openTurns()
              .then((turns) =>
                turns.filter((turn) => turn.machineId === machineId).map((turn) => turn.id),
              ),
          ])
        : undefined;
      // Looking at the machine can take the word "saved" back from a job.
      const left = await this.deps.leftOn(machineId).then(
        ({ files, frameVersion, unchecked }) => {
          snapshot.update(
            JSON.stringify([frameVersion, unchecked?.length ? unchecked.slice().sort() : []]),
          );
          snapshot.update(JSON.stringify(files.map(({ id, version }) => [id, version])));
          const described = describeLeft(files);
          if (unchecked?.length)
            described.push({
              id: "files",
              name: "CoWork OS cannot check all project folders on this machine. Review its disk before ending it.",
            });
          return described;
        },
        (error) => {
          log.warn("The files on a rented machine could not be compared:", error);
          return [
            { id: "files", name: "The files on the machine; CoWork OS can't look at them now" },
          ];
        },
      );
      const [jobs, active] = await Promise.all([
        this.deps.unfinishedOn(machineId).catch((error) => {
          log.warn("Unfinished jobs could not be read from the machine:", error);
          return this.unfinishedInLedger(machineId);
        }),
        this.deps
          .activeOn(machineId)
          .catch(() => [
            { id: "activity", name: "CoWork OS can't check other work on this machine right now" },
          ]),
      ]);
      if (before) {
        const remainingJobs = new Set(jobs.running.map((job) => job.id));
        const remainingTurns = new Set(
          active.flatMap((entry) => ("turnIds" in entry ? (entry.turnIds ?? []) : [])),
        );
        if (
          before[0].some((id) => !remainingJobs.has(id)) ||
          before[1].some((id) => !remainingTurns.has(id))
        ) {
          throw new Error("Work changed during the file check. Review the machine again.");
        }
      }
      snapshot.update(JSON.stringify(active));
      lost.runningJobs = [...jobs.running, ...active].map(({ id, name }) => ({ id, name }));
      lost.unsaved = [
        ...jobs.unsaved.map((job) => ({
          id: job.id,
          name: job.name,
          missing: Math.max(0, (job.sync.total || framesOf(job)) - job.sync.same),
        })),
        ...left.map((files) => ({ ...files, missing: 0 })),
      ];
      // A new connection can compare known projects but cannot reconstruct the old
      // machine's full folder history. Keep positive findings alongside the warning.
      if (rental.recovered && !left.some(({ id }) => id === "files")) {
        lost.unsaved.push({
          id: "files",
          name: "CoWork OS cannot check every previous folder on this recovered machine. Review its disk before ending it.",
          missing: 0,
        });
      }
    } else if (rental.recovered) {
      // The provider found an existing disk. No machine link means no comparison
      // was possible, not that Studio knows this disk is empty.
      lost.unsaved.push({
        id: "files",
        name: "CoWork OS cannot check files or running jobs until this recovered machine connects.",
        missing: 0,
      });
    }
    const current = this.require(rentalId);
    const { task } = current.notes;
    if (machineId && task) {
      const files = await this.deps.taskLeft?.(rentalId, machineId, task.taskId).then(
        (left) => (left.files.length > 0 ? leftThereText(left.files) : undefined),
        () => "Files of the session that rented it; CoWork OS can't look at them now",
      );
      if (files) lost.unsaved.push({ id: "task-files", name: files, missing: 0 });
    }
    if (machineId !== current.rental.machineId || rental.instanceId !== current.rental.instanceId) {
      throw new Error("The machine changed. Check its files again.");
    }
    const reviewId = snapshot.update(JSON.stringify(lost)).digest("hex");
    return { rentalId, reviewId, ...lost, costUsd: costOf(current, this.deps.now()) };
  }

  private async unfinishedInLedger(machineId: string) {
    const jobs = await this.deps.store.listJobs({ machineId });
    const running = jobs.filter((job) => job.endedAt === undefined);
    return {
      running,
      unsaved: jobs.filter(
        (job) => job.endedAt !== undefined && job.frames && job.sync.state !== "verified",
      ),
    };
  }

  async end(rentalId: string, confirmation: StudioEndConfirmation): Promise<void> {
    // Keep the explicit emergency stop available even if a transfer has stalled.
    if ("withoutReview" in confirmation && confirmation.withoutReview === true)
      return this.orderEnd(rentalId, "person");
    const { rental } = this.require(rentalId);
    const checked = await this.deps.activity.finalCheck(rental.machineId, async () => {
      const latest = await this.readReview(rentalId, true);
      if (!("reviewId" in confirmation) || latest.reviewId !== confirmation.reviewId) {
        throw new Error("Work or files on the machine changed. Review them again.");
      }
      await this.orderEnd(rentalId, "person", rental);
    });
    if (!checked)
      throw new Error(
        "A transfer, start or final check is in progress. Review the machine again when it finishes.",
      );
  }

  private async orderEnd(
    id: string,
    reason: EndOrder["reason"],
    reviewed?: StoredRental,
  ): Promise<void> {
    const { rental } = this.require(id);
    if (isClosed(rental.state)) return;
    this.countdowns.delete(id);
    // First the order, then the request: a crash in between can only end the machine later.
    const ordered = await this.ledger.orderEnd(
      id,
      { at: this.deps.now(), reason },
      // The person may have decided to keep it, or to pay for more, a moment ago, here or in
      // another window.
      (fresh, notes) => {
        if (
          reviewed &&
          (fresh.machineId !== reviewed.machineId || fresh.instanceId !== reviewed.instanceId)
        )
          throw new Error("The machine changed. Check its files again.");
        if (isClosed(fresh.state)) return false;
        if (reason === "person") return true;
        if (fresh.recovered) return false;
        if (reason === "task") return true;
        if (reason === "time") return isPastAgreedEnd({ rental: fresh, notes }, this.deps.now());
        if (reason === "budget")
          return fresh.capUsd <= rental.capUsd && fresh.endsAt <= rental.endsAt;
        return fresh.endWhenDone && fresh.state === "ready";
      },
    );
    if (!ordered) return;
    await this.ledger.change(id, () => ({ rental: { error: undefined } }));
    // While the launch is still on its way there is nothing to end; it follows the answer.
    if (!this.launching.has(id)) await this.terminate(id);
    this.schedule(true);
  }

  private async retryEnd({ rental, notes, endOrder }: RentalEntry): Promise<void> {
    if (!endOrder || this.stopping.signal.aborted) return;
    const accepted = notes.terminateAcceptedAt;
    if (accepted === undefined || this.deps.now() - accepted > TERMINATE_AGAIN_MS) {
      await this.terminate(rental.id);
    }
  }

  /** One attempt. A failure is written down and tried again in the next round. */
  private terminate(id: string): Promise<void> {
    return this.track(this.tryTerminate(id));
  }

  private async tryTerminate(id: string): Promise<void> {
    const entry = this.ledger.get(id);
    if (!entry?.rental.instanceId || isClosed(entry.rental.state)) return;
    let change: RentalChange;
    try {
      await this.providers[entry.rental.cloud].terminate(entry.rental.instanceId);
      change = {
        rental: { error: undefined },
        notes: { terminateAcceptedAt: this.deps.now() },
      };
    } catch (error) {
      // "Not known there" may be a list that lags behind a new machine, so it proves nothing
      // yet: the next readings decide.
      if (error instanceof ProviderError && error.kind === "not_found") return;
      change = { rental: { error: messageOf(error) } };
    }
    await this.ledger.change(id, (fresh) => (isClosed(fresh.rental.state) ? null : change));
  }

  /** Ends a machine whose work is done, if the person asked for that, after a countdown. */
  private async watchDone(id: string): Promise<void> {
    const entry = this.ledger.get(id);
    if (!entry) return;
    const { rental } = entry;
    const wanted =
      rental.endWhenDone &&
      !rental.recovered &&
      rental.state === "ready" &&
      (await this.taskIsOver(entry));
    let verdict: Verdict = "working";
    if (wanted) {
      // Not knowing stops a countdown that runs.
      verdict = await this.judge(rental).catch((error) => {
        log.warn("Whether a machine's work is done could not be read:", error);
        return { why: "CoWork OS can't tell whether its work is done." };
      });
    }
    const countdown = this.countdowns.get(id);
    // A clock that was set back would otherwise stretch the countdown for hours.
    const counting = countdown !== undefined && this.deps.now() >= countdown.startedAt;
    if (verdict === "done" && !counting) verdict = await this.lookThrough(rental);
    this.hold(rental, verdict);
    if (verdict !== "done") {
      if (this.countdowns.delete(id)) this.deps.publish({ scope: "machines" });
      return;
    }
    if (!counting) {
      const now = this.deps.now();
      this.countdowns.set(id, { startedAt: now, endsAt: now + END_COUNTDOWN_MS });
      this.deps.publish({ scope: "machines" });
      return;
    }
    if (this.deps.now() < countdown.endsAt) return;
    // The countdown grants no permission to skip the last check. From here until the
    // order is recorded, no new job, server turn or upload may enter this machine.
    const checked = await this.deps.activity.finalCheck(rental.machineId, async () => {
      this.looks.delete(id);
      let final = await this.judge(rental);
      if (final === "done") final = await this.lookThrough(rental);
      if (final === "done") final = await this.judge(rental);
      // Comparing the files takes a while, in which the person may have continued the session.
      if (final === "done" && !(await this.taskIsOver(entry))) final = "working";
      if (this.stopping.signal.aborted || this.countdowns.get(id) !== countdown) return;
      if (final !== "done") {
        this.hold(rental, final);
        if (this.countdowns.delete(id)) this.deps.publish({ scope: "machines" });
        return;
      }
      log.info("All work on a rented machine is done and copied. Ending it as agreed.");
      await this.orderEnd(id, "done", rental);
    });
    if (!checked && this.countdowns.get(id) === countdown) {
      if (this.countdowns.delete(id)) this.deps.publish({ scope: "machines" });
    }
  }

  /** True for a person's own rental. A session that can't be read counts as still at work. */
  private async taskIsOver({ notes }: RentalEntry): Promise<boolean> {
    if (!notes.task) return true;
    return (await this.deps.taskOver?.(notes.task.taskId).catch(() => false)) ?? false;
  }

  /** The session is over, so only what still works there or is not saved can keep its machine. */
  private async judgeAfterTask(machineId: string): Promise<Verdict> {
    const { running, unsaved } = await this.deps.unfinishedOn(machineId);
    if (running.length > 0) return "working";
    if ((await this.deps.activeOn(machineId)).length > 0) return "working";
    if (unsaved.length > 0) return { why: `Not all frames of ${unsaved[0].name} are here.` };
    if (!(await this.isAtRest(machineId))) {
      return { why: "CoWork OS can't tell whether something still works there." };
    }
    return "done";
  }

  /**
   * Whether the work a machine was rented for is over and saved, from what is known here. A single
   * finished test frame is no end of the work, and a machine nobody can read is not at rest.
   */
  private async judge({ id, machineId, requestedAt }: StoredRental): Promise<Verdict> {
    if (!machineId) return "working";
    if (this.ledger.get(id)?.notes.task) return this.judgeAfterTask(machineId);
    const busyAt = this.deps.lastBusyAt(machineId);
    if (busyAt !== undefined && this.deps.now() - busyAt < BUSY_CARD_MS) return "working";
    const { running, unsaved } = await this.deps.unfinishedOn(machineId);
    if (running.length > 0) return "working";
    const { store } = this.deps;
    if ((await store.openTurns()).some((turn) => turn.machineId === machineId)) return "working";
    const jobs = await store.listJobs({ machineId });
    const here = jobs.filter((job) => job.startedAt >= requestedAt);
    if (here.some((job) => job.endedAt === undefined)) return "working";
    if (unsaved.length > 0) return { why: `Not all frames of ${unsaved[0].name} are here.` };
    const saved = here.filter((job) => job.frames && job.sync.state === "verified");
    if (saved.length === 0)
      return { why: "No render whose frames CoWork OS copies has run on it." };
    // An agent's trial that belongs to no shot says nothing about how much there is to do.
    if (!saved.some((job) => job.seatId === null || job.shotId !== null)) {
      return { why: "Only renders of agents that belong to no shot have run on it." };
    }
    const missing = await this.unfinishedShot(saved, machineId);
    if (missing) return { why: missing };
    if (!(await this.isAtRest(machineId))) {
      return { why: "CoWork OS can't tell whether something still works there." };
    }
    return "done";
  }

  /** A shot this machine drew frames of that is neither whole here nor being drawn elsewhere. */
  private async unfinishedShot(
    saved: readonly StoredJob[],
    machineId: string,
  ): Promise<string | null> {
    const { store, progress } = this.deps;
    for (const filmId of new Set(saved.map((job) => job.filmId))) {
      const drawn = new Set(saved.filter((job) => job.filmId === filmId).map((job) => job.shotId));
      const shots = (await store.listShots(filmId)).filter((shot) => drawn.has(shot.id));
      if (shots.length === 0) continue;
      const [counts, jobs] = await Promise.all([progress(filmId), store.listJobs({ filmId })]);
      for (const shot of shots) {
        const count = counts.find((one) => one.shotId === shot.id);
        // A complete earlier render or the job's intended range cannot resolve
        // uncertain progress when a different, newer sequence is still partial.
        const uncertain = count?.error ?? count?.uncounted;
        if (uncertain !== undefined)
          return `Check shot ${shot.code} before ending it. ${uncertain}`;
        if (count && count.done >= count.total) continue;
        const ranges = jobs
          .filter(
            (job) =>
              job.shotId === shot.id &&
              (!shot.framesDir || sameFolder(job.frames?.remoteDir, shot.framesDir)) &&
              (job.sync.state === "verified" ||
                (job.endedAt === undefined && job.machineId !== machineId)),
          )
          .flatMap((job) => job.frames ?? []);
        const gap = firstGap(shot.frameStart, shot.frameEnd, ranges);
        if (gap !== null) return `Shot ${shot.code} is not finished: frame ${gap} is missing here.`;
      }
    }
    return null;
  }

  /** Only a clear reading of the last minutes counts; without one the machine is read now. */
  private async isAtRest(machineId: string): Promise<boolean> {
    const rested = () => {
      const at = this.deps.idleAt(machineId);
      return at !== undefined && this.deps.now() - at < IDLE_READING_MS;
    };
    if (rested()) return true;
    await this.deps.checkMachine(machineId).catch(() => undefined);
    return rested();
  }

  /** Compares every file. After a no it is not done again for a few minutes. */
  private async lookThrough({ id, machineId }: StoredRental): Promise<Verdict> {
    if (!machineId) return "working";
    const last = this.looks.get(id);
    if (last && Math.abs(this.deps.now() - last.at) < LOOK_AGAIN_MS) return { why: last.why };
    let why: string | undefined;
    try {
      const { files, unchecked } = await this.deps.leftOn(machineId);
      if (unchecked?.length)
        return { why: "CoWork OS cannot check all project folders on this machine." };
      const [left] = describeLeft(files);
      const { unsaved } = await this.deps.unfinishedOn(machineId);
      const taskId = this.ledger.get(id)?.notes.task?.taskId;
      const ofTask = taskId ? await this.deps.taskLeft?.(id, machineId, taskId) : undefined;
      if (ofTask && (ofTask.running.length > 0 || ofTask.others?.length)) return "working";
      if (unsaved.length > 0) why = `Not all frames of ${unsaved[0].name} are here any more.`;
      else if (left) why = `${left.name}.`;
      else if (ofTask && ofTask.files.length > 0) why = leftThereText(ofTask.files);
    } catch (error) {
      log.warn("A machine that could end could not be looked through:", error);
      why = "CoWork OS can't compare its files with the ones here.";
    }
    if (why === undefined) {
      this.looks.delete(id);
      return "done";
    }
    this.looks.set(id, { at: this.deps.now(), why });
    return { why };
  }

  /** Remembers why a machine that rests is not ended, for the person to see. */
  private hold(rental: StoredRental, verdict: Verdict): void {
    const { id, machineId, readyAt } = rental;
    if (verdict === "done" || !rental.endWhenDone || rental.state !== "ready")
      this.notDone.delete(id);
    else this.notDone.set(id, verdict === "working" ? "Work still goes on there." : verdict.why);
    const now = this.deps.now();
    const since = (machineId && this.deps.lastBusyAt(machineId)) || (readyAt ?? now);
    const wait = this.ledger.get(id)?.notes.task ? HELD_AFTER_TASK_MS : HELD_MS;
    if (typeof verdict === "string" || now - since < wait) this.held.delete(id);
    else this.held.set(id, { since, why: verdict.why });
  }

  /**
   * True when the alert was a countdown: the person wants to keep the machine, also when the
   * countdown just stopped or started over. Hiding that alert alone would let the machine end
   * unseen.
   */
  async dismissAlert(alertId: string): Promise<boolean> {
    const id = /^rental:(.+?):done(?::\d+)?$/.exec(alertId)?.[1];
    const entry = id ? this.ledger.get(id) : undefined;
    if (!entry || isClosed(entry.rental.state)) return false;
    await this.update({ rentalId: entry.rental.id, endWhenDone: false });
    return true;
  }

  // ---- Renting -----------------------------------------------------------------------------------

  /** A launch and an edit cannot both reserve the last of the same monthly allowance. */
  private budgetTurn<T>(work: () => Promise<T>): Promise<T> {
    const turn = this.budget.then(work);
    this.budget = turn.catch(() => undefined);
    return this.track(turn);
  }

  rent(
    input: StudioRentInput,
  ): Promise<{ rental: StudioRental } | { priceChanged: { hourlyUsd: number } }> {
    // One after the other: limits and names are checked against what was rented before.
    return this.budgetTurn(() => this.rentNow(rentSchema.parse(input)));
  }

  /**
   * What a session's machine would cost, for the question to the person. Everything that would
   * refuse it later refuses it here, so nobody is asked in vain. Nothing is ordered or uploaded.
   */
  async quoteForTask(input: TaskRentInput): Promise<TaskRentQuote> {
    const wanted = taskRentSchema.parse(input);
    const provider = this.providerOf(wanted.offerId);
    this.requireKey(provider.cloud);
    await this.ledger.load();
    this.refuseWhileUnclear(wanted.taskId);
    const identityFile = (await this.sshKeys.chosen(provider.cloud))?.file;
    this.machines.checkRoom(wanted.name, this.ledger.all(), identityFile);
    const offer = await this.freshOffer(provider, wanted.offerId);
    const disk = wanted.disk ? await this.diskFor(provider, offer, wanted.disk) : undefined;
    const estimate = taskEstimate(wanted.workMinutes, offer.hourlyUsd);
    if (wanted.budgetUsd < estimate.usd) {
      throw new Error(
        `The budget of ${dollars(wanted.budgetUsd)} is below the estimated cost of ${dollars(estimate.usd)}, so the machine would be ended before the work is done. Nothing was asked or rented.`,
      );
    }
    const plan = taskPlan(wanted.budgetUsd, offer.hourlyUsd, this.deps.now());
    await this.checkMonth(mayCostUsd(plan, provider.endsItself));
    return {
      offer,
      estimate,
      budgetUsd: wanted.budgetUsd,
      runsMs: plan.endsAt - plan.requestedAt - STOP_AHEAD_MS,
      ...(disk ? { disk } : {}),
      sshKey: await this.sshKeys.preview(provider),
      endsItself: provider.endsItself,
    };
  }

  /** Only after the person's yes to the quote with this price. */
  rentForTask(
    input: TaskRentInput & { shownHourlyUsd: number; consent?: string },
  ): Promise<{ rental: StudioRental } | { priceChanged: { hourlyUsd: number } }> {
    return this.budgetTurn(async () => {
      const wanted = taskRentSchema.parse(input);
      const { shownHourlyUsd } = input;
      const estimate = taskEstimate(wanted.workMinutes, shownHourlyUsd);
      return this.rentNow(
        rentSchema.parse({
          offerId: wanted.offerId,
          name: wanted.name,
          hours: budgetHours(wanted.budgetUsd, shownHourlyUsd),
          capUsd: wanted.budgetUsd,
          endWhenDone: true,
          shownHourlyUsd,
        }),
        {
          disk: wanted.disk,
          consent: input.consent,
          task: {
            taskId: wanted.taskId,
            estimateMinutes: estimate.minutes,
            estimateUsd: estimate.usd,
          },
        },
      );
    });
  }

  /** While nobody knows whether a machine was started, its session does not get another one. */
  private refuseWhileUnclear(taskId: string): void {
    const unclear = this.ledger
      .open()
      .find(
        ({ rental, notes }) =>
          notes.task?.taskId === taskId &&
          (["requested", "unknown"].includes(rental.state) || notes.unanswered === true) &&
          !rental.instanceId,
      );
    if (!unclear) return;
    throw new Error(
      `It is not clear yet whether ${unclear.rental.name} was rented. CoWork OS is looking for it, so no second machine is rented. Check it with gpu_rental_status.`,
    );
  }

  private providerOf(offerId: string): CloudProvider {
    const cloud = STUDIO_CLOUDS.find((one) => offerId.startsWith(`${one}/`));
    if (!cloud) throw new Error("That offer is not known.");
    return this.providers[cloud];
  }

  private async freshOffer(provider: CloudProvider, offerId: string): Promise<StudioOffer> {
    const offer = (await provider.offers()).find((one) => one.id === offerId);
    if (offer?.available) return offer;
    throw new Error(
      `${STUDIO_CLOUD_LABELS[provider.cloud]} has no free machine of this kind any more.`,
    );
  }

  private async diskFor(
    provider: CloudProvider,
    offer: StudioOffer,
    name: string,
  ): Promise<CloudDisk> {
    const label = STUDIO_CLOUD_LABELS[provider.cloud];
    if (!provider.accountDisks) throw new Error(`CoWork OS can't attach a disk at ${label}.`);
    const named = (await provider.accountDisks()).filter((disk) => disk.name === name);
    const disk = named.find(({ region }) => region === offer.region);
    if (disk) return disk;
    throw new Error(
      named.length > 0
        ? `The disk ${name} is in ${named[0].region} and the machine in ${offer.region}. A disk can only be attached in its own region.`
        : `There is no disk named ${name} in your ${label} account.`,
    );
  }

  private async rentNow(
    input: z.infer<typeof rentSchema>,
    extra: { task?: RentalTask; consent?: string; disk?: string } = {},
  ): Promise<{ rental: StudioRental } | { priceChanged: { hourlyUsd: number } }> {
    if (this.stopping.signal.aborted) throw new Error("CoWork OS is closing.");
    if (input.filmId) {
      const project = await this.deps.store.getFilm(input.filmId);
      if (!project || project.archivedAt !== undefined)
        throw new Error("Choose an active project.");
      if (input.endWhenDone && !isFilmProject(project))
        throw new Error(
          "Automatic completion needs verified film frames. Set a time and cost limit instead.",
        );
    }
    const provider = this.providerOf(input.offerId);
    const { cloud } = provider;
    if (input.endOnTime && provider.endsItself) throw new Error(endsThereText(cloud));
    this.requireKey(cloud);
    await this.ledger.load();
    if (extra.task) this.refuseWhileUnclear(extra.task.taskId);

    // Everything slow and free of charge comes first, so the price is read right before renting.
    const { file: identityFile } = (await this.sshKeys.chosen(cloud)) ?? {};
    this.machines.checkRoom(input.name, this.ledger.all(), identityFile);
    const sshKey = await this.sshKeys.forRental(provider);
    const hostKey = provider.pinsHostKey ? await this.machineKey.hostKey() : undefined;

    this.offersCache = null;
    const offer = await this.freshOffer(provider, input.offerId);
    const disk = extra.disk ? await this.diskFor(provider, offer, extra.disk) : undefined;
    if (offer.hourlyUsd > input.shownHourlyUsd + 0.00005) {
      return { priceChanged: { hourlyUsd: offer.hourlyUsd } };
    }
    const start = this.deps.now();
    const planned = {
      capUsd: input.capUsd,
      hourlyUsd: offer.hourlyUsd,
      requestedAt: start,
      endsAt: start + Math.round(input.hours * 60 * MINUTE_MS),
    };
    await this.checkMonth(mayCostUsd(planned, provider.endsItself));
    if (this.stopping.signal.aborted) throw new Error("CoWork OS is closing.");

    const id = randomUUID();
    const tag = `cowork-${id.slice(0, 12)}`;
    const now = this.deps.now();
    const rental: StoredRental = {
      id,
      cloud,
      name: input.name,
      title: offer.title,
      region: offer.regionLabel,
      hourlyUsd: offer.hourlyUsd,
      state: "requested",
      requestedAt: now,
      endsAt: now + Math.round(input.hours * 60 * MINUTE_MS),
      capUsd: input.capUsd,
      endWhenDone: input.endWhenDone,
      tag,
      ...(input.filmId ? { filmId: input.filmId } : {}),
    };
    this.launching.add(id);
    try {
      await this.ledger.insert(rental, {
        periods: [],
        agreedHourlyUsd: offer.hourlyUsd,
        ...(provider.stoppedHourlyUsd ? { stoppedHourlyUsd: provider.stoppedHourlyUsd } : {}),
        ...(hostKey ? { hostKey: hostKey.publicKey } : {}),
        ...(sshKey.identityFile ? { identityFile: sshKey.identityFile } : {}),
        ...(input.endOnTime ? { endOnTime: true } : {}),
        ...(extra.task ? { task: extra.task } : {}),
        ...(extra.consent ? { consent: extra.consent } : {}),
        ...(disk ? { disk: { name: disk.name, mountPoint: disk.mountPoint } } : {}),
      });
      await this.yieldToOtherWindow(rental);
      await this.launch(provider, rental, {
        offerId: offer.id,
        sshKey: sshKey.id,
        hostKey,
        disk: disk?.name,
      });
    } finally {
      this.launching.delete(id);
      this.schedule(true);
    }
    const entry = this.require(id);
    // Ended by the person while the provider was still thinking about it.
    if (entry.endOrder) await this.terminate(id);
    return { rental: await this.view(this.require(id)) };
  }

  /** The one place that sends a launch request. It is reached once per rental. */
  private async launch(
    provider: CloudProvider,
    rental: StoredRental,
    request: Pick<LaunchRequest, "offerId" | "sshKey" | "hostKey" | "disk">,
  ): Promise<void> {
    let change: RentalChange;
    try {
      const endsAt = agreedEnd(rental, provider.capsSpend);
      const { instanceId } = await provider.launch({
        ...request,
        name: providerName(rental),
        tag: rental.tag,
        endsAt,
        capUsd: rental.capUsd,
      });
      change = {
        rental: { instanceId, state: "starting" },
        ...(provider.endsItself ? { notes: { providerEndsAt: endsAt } } : {}),
      };
    } catch (error) {
      if (error instanceof ProviderError && error.outcome === "refused") {
        change = {
          rental: { state: "failed", endedAt: this.deps.now(), error: error.message },
        };
      } else {
        change = { rental: { state: "unknown" }, notes: { unanswered: true } };
      }
    }
    // A round of this or another window can have found the machine by its tag already.
    await this.ledger.change(rental.id, (fresh) => (fresh.rental.instanceId ? null : change));
  }

  /**
   * Two windows can pass the checks at the same moment. Both rows are visible now, so each looks
   * again; if both see the other, both step back, and nothing was rented twice.
   */
  private async yieldToOtherWindow(rental: StoredRental): Promise<void> {
    await this.ledger.load();
    const twin = this.ledger
      .open()
      .some(
        (entry) =>
          entry.rental.id !== rental.id &&
          entry.rental.name.toLowerCase() === rental.name.toLowerCase(),
      );
    const limit = await this.monthLimit();
    const committed = monthCommitted(this.ledger.all(), this.deps.now(), this.endsItself);
    const tooMuch = limit !== undefined && (committed === undefined || committed > limit);
    if (!twin && !tooMuch) return;
    await this.ledger.change(rental.id, () => ({
      rental: { state: "failed", endedAt: this.deps.now() },
      notes: { forgotten: true },
    }));
    throw new Error(
      twin
        ? `Another CoWork OS window is renting ${rental.name}. Nothing was rented here.`
        : committed === undefined
          ? "A recovered machine's hourly price is unknown. Nothing was rented here."
          : "Another CoWork OS window just rented a machine, and this one would pass your monthly limit.",
    );
  }

  private readonly endsItself = (cloud: StudioCloudId) => this.providers[cloud].endsItself;

  /** Refuses what would pass the monthly limit if every open rental used up all it may cost. */
  private async checkMonth(usd: number, instead?: RentalEntry): Promise<string | undefined> {
    const limit = await this.monthLimit();
    const entries = this.ledger.all();
    const version = instead
      ? budgetVersion(
          entries.map(({ rental }) => rental),
          limit === undefined ? null : String(limit),
        )
      : undefined;
    if (limit === undefined) return version;
    const others = entries.filter((entry) => entry.rental.id !== instead?.rental.id);
    const committed = monthCommitted(others, this.deps.now(), this.endsItself);
    if (committed === undefined || (instead && rentalPriceUnknown(instead.rental))) {
      throw new Error(
        "A recovered machine's hourly price is unknown. To keep your monthly limit, wait for the price or end that machine before spending more.",
      );
    }
    if (cents(committed + usd) <= limit) return version;
    throw new Error(
      `This could cost ${dollars(usd)}. With ${dollars(committed)} already spent or set aside this month, that is over your limit of ${dollars(limit)}.`,
    );
  }

  async update(input: {
    rentalId: string;
    hours?: number;
    capUsd?: number;
    endWhenDone?: boolean;
    endOnTime?: boolean;
  }): Promise<StudioRental> {
    const wanted = updateSchema.parse(input);
    // Keeping a machine during a countdown must not wait behind a slow provider call.
    if (wanted.hours === undefined && wanted.capUsd === undefined) return this.updateNow(wanted);
    return this.budgetTurn(() =>
      this.planChanges.withLock(wanted.rentalId, async () => {
        if (this.stopping.signal.aborted) throw new Error("CoWork OS is closing.");
        await this.ledger.load();
        return this.updateNow(wanted);
      }),
    );
  }

  private async updateNow(wanted: z.infer<typeof updateSchema>): Promise<StudioRental> {
    const entry = this.require(wanted.rentalId);
    const { rental } = entry;
    if (isClosed(rental.state) || entry.endOrder) {
      throw new Error("This machine is already ended or being ended.");
    }
    if (wanted.endWhenDone === true && rental.recovered)
      throw new Error(
        "CoWork OS cannot check every previous folder on a recovered machine. Review the disk and end it manually.",
      );
    if (wanted.endWhenDone === true && !(await this.canEndWhenDone(rental.filmId)))
      throw new Error(
        "Automatic completion needs verified film frames. Set a time and cost limit instead.",
      );
    const now = this.deps.now();
    const endsAt =
      wanted.hours === undefined
        ? rental.endsAt
        : rental.requestedAt + Math.round(wanted.hours * 60 * MINUTE_MS);
    const capUsd = wanted.capUsd ?? rental.capUsd;
    if (wanted.endOnTime) {
      if (this.endsItself(rental.cloud)) throw new Error(endsThereText(rental.cloud));
      if (rental.recovered || entry.notes.task)
        throw new Error("CoWork OS can't take over the planned end of this machine.");
      if (endsAt <= now + MINUTE_MS)
        throw new Error("The planned end has passed. Choose more hours, or end the machine now.");
    }
    if (endsAt !== rental.endsAt && endsAt <= now + MINUTE_MS) {
      throw new Error("That end has already passed. End the machine instead.");
    }
    if (capUsd !== rental.capUsd) {
      if (capUsd <= costOf(entry, now)) {
        throw new Error(`It has already cost ${dollars(costOf(entry, now))}.`);
      }
    }
    const provider = this.providers[rental.cloud];
    const moved = endsAt !== rental.endsAt || capUsd !== rental.capUsd;
    const plan = { ...rental, endsAt, capUsd };
    const mayCost = mayCostUsd(plan, provider.endsItself);
    const expectedBudget =
      mayCost > mayCostUsd(rental, provider.endsItself) ||
      (rentalPriceUnknown(rental) && endsAt > rental.endsAt)
        ? await this.checkMonth(mayCost, entry)
        : undefined;
    if (moved && provider.capsSpend && rentalCapMissing(plan)) {
      throw new Error(
        "Wait for the hourly price or choose a spending limit before changing the planned end.",
      );
    }
    if (wanted.endWhenDone === false) {
      this.countdowns.delete(rental.id);
      this.held.delete(rental.id);
      this.notDone.delete(rental.id);
    }
    // Only what was asked for: another window can have changed the rest since.
    const next = await this.ledger.change(rental.id, (fresh) => {
      if (fresh.endOrder || isClosed(fresh.rental.state)) {
        throw new Error("This machine is already ended or being ended.");
      }
      if (
        (wanted.hours !== undefined || wanted.capUsd !== undefined) &&
        (fresh.rental.endsAt !== rental.endsAt ||
          fresh.rental.capUsd !== rental.capUsd ||
          fresh.rental.hourlyUsd !== rental.hourlyUsd)
      ) {
        throw new Error("The rental plan or hourly rate changed. Reopen the plan before saving.");
      }
      if (
        moved &&
        provider.setEnd &&
        agreedEnd(plan, provider.capsSpend) <= this.deps.now() + MINUTE_MS
      ) {
        throw new Error("Leave more than one minute to schedule the stop, or end the machine now.");
      }
      const reserve = Math.max(fresh.notes.pendingCapUsd ?? 0, rental.capUsd);
      const previousEnd = Math.max(
        fresh.notes.pendingStop?.previous ?? 0,
        fresh.notes.providerEndsAt ?? 0,
        rental.endsAt,
      );
      return {
        rental: {
          ...(wanted.hours === undefined ? {} : { endsAt }),
          ...(wanted.capUsd === undefined ? {} : { capUsd }),
          ...(wanted.endWhenDone === undefined ? {} : { endWhenDone: wanted.endWhenDone }),
        },
        expectedBudget,
        notes: {
          ...(wanted.endOnTime === undefined ? {} : { endOnTime: wanted.endOnTime }),
          ...(moved && provider.setEnd
            ? {
                ...(capUsd < reserve ? { pendingCapUsd: reserve } : {}),
                ...(rental.recovered
                  ? {
                      pendingStop: {
                        previous: previousEnd,
                        requested: agreedEnd(plan, provider.capsSpend),
                      },
                    }
                  : {}),
              }
            : {}),
        },
      };
    });
    if (!isPastAgreedEnd(next, this.deps.now())) this.late.delete(rental.id);
    const agreed = agreedEnd(next.rental, provider.capsSpend);
    if (moved && provider.setEnd && next.rental.instanceId) {
      const { instanceId } = next.rental;
      const guardError = await this.track(
        provider.setEnd(instanceId, { endsAt: agreed, capUsd: next.rental.capUsd }).then(
          () => undefined,
          // Every round compares the provider's end with the agreed one and tries again.
          (error) => `Its new end could not be set there yet: ${messageOf(error)}`,
        ),
      );
      await this.recordPlanResult(next, guardError, agreed);
    }
    this.schedule();
    return this.view(this.require(rental.id));
  }

  // ---- What a session may do with the machine it rented -------------------------------------------

  /** The machines a session rented, newest first. Reads the list only, so it starts nothing. */
  async ofTask(taskId: string): Promise<StudioRental[]> {
    if (this.ledger.state !== "read") await this.readLedger();
    return Promise.all(
      this.ledger
        .all()
        .filter((entry) => entry.notes.task?.taskId === taskId && !isHidden(entry))
        .map((entry) => this.view(entry)),
    );
  }

  /** From memory, for the results of a session's other tools. */
  rentedForTask(machineId: string, taskId: string): RentalEntry | undefined {
    return this.ledger
      .open()
      .find(({ rental, notes }) => rental.machineId === machineId && notes.task?.taskId === taskId);
  }

  async taskRental(rentalId: string, taskId: string): Promise<TaskRentalView> {
    const entry = this.requireOfTask(rentalId, taskId);
    return {
      rental: await this.view(entry),
      billedMinutes: billedMinutes(entry.notes.periods, this.deps.now()),
    };
  }

  private requireOfTask(rentalId: string, taskId: string): RentalEntry {
    const entry = this.require(rentalId);
    if (entry.notes.task?.taskId === taskId) return entry;
    throw new Error(
      "This session did not rent that machine, so it can't change or end it. The user does that in Studio > Machines.",
    );
  }

  /** What more money would change, for the question to the person. */
  async quoteExtension(
    rentalId: string,
    taskId: string,
    budgetUsd: number,
  ): Promise<ExtensionQuote> {
    await this.ledger.load();
    const entry = this.requireOfTask(rentalId, taskId);
    const { rental } = entry;
    const budget = usd.parse(budgetUsd);
    if (isClosed(rental.state) || entry.endOrder) {
      throw new Error("This machine is already ended or being ended.");
    }
    if (budget <= rental.capUsd) {
      throw new Error(
        `The budget is ${dollars(rental.capUsd)} already. Give the new, higher total.`,
      );
    }
    const plan = this.extendedPlan(rental, budget);
    await this.checkMonth(mayCostUsd(plan, this.endsItself(rental.cloud)), entry);
    const stopsAt = budgetStopAt({ rental: plan, notes: entry.notes }, this.deps.now());
    return {
      rental: await this.view(entry),
      stopsAt: stopsAt ?? plan.endsAt,
      endsItself: this.endsItself(rental.cloud),
    };
  }

  /** Only after the person's yes. `shownUsd` is the budget the question said it has now. */
  async extendForTask(
    rentalId: string,
    taskId: string,
    budgetUsd: number,
    shownUsd: number,
  ): Promise<StudioRental> {
    const { rental } = this.requireOfTask(rentalId, taskId);
    if (rental.capUsd !== shownUsd) {
      throw new Error("The budget was changed in the meantime. Look at it again.");
    }
    const plan = this.extendedPlan(rental, budgetUsd);
    return this.update({
      rentalId,
      capUsd: budgetUsd,
      hours: (plan.endsAt - rental.requestedAt) / (60 * MINUTE_MS),
    });
  }

  private extendedPlan(rental: StoredRental, capUsd: number): StoredRental {
    const hours = Math.min(MAX_HOURS, budgetHours(capUsd, rental.hourlyUsd));
    const endsAt = rental.requestedAt + Math.round(hours * 60 * MINUTE_MS);
    return { ...rental, capUsd, endsAt: Math.max(rental.endsAt, endsAt) };
  }

  /**
   * The yes that came with a rental, for its machine as the provider handed it over. Undefined
   * once the person changed the address, the key file or the host key the machine was given.
   */
  consentOn(machine: GpuMachine, taskId: string): string | undefined {
    const notes = this.rentedForTask(machine.id, taskId)?.notes;
    if (!notes?.consent || !notes.address) return undefined;
    const { host, user, port = 22, identityFile, hostKey } = machine;
    const same =
      user !== undefined &&
      sameAddress(notes.address, { host, user, port }) &&
      identityFile === (notes.identityFile ?? this.machineKey.identityFile) &&
      (!notes.hostKey || notes.hostKey === hostKey);
    return same ? notes.consent : undefined;
  }

  /**
   * Work of the person or of a Studio agent that the session knows nothing about. What this
   * computer knows is always named; `unread` says that the machine itself could not be looked at.
   */
  async othersOn(rentalId: string, taskId: string): Promise<{ others: string[]; unread: boolean }> {
    const { machineId } = this.requireOfTask(rentalId, taskId).rental;
    if (!machineId) return { others: [], unread: false };
    // First: looking at the machine can take the word "saved" back from a job.
    const left = await this.deps.leftOn(machineId).catch((error) => {
      log.warn("The files on a rented machine could not be compared:", error);
      return null;
    });
    const [{ running, unsaved }, turns] = await Promise.all([
      this.deps.unfinishedOn(machineId).catch(() => this.unfinishedInLedger(machineId)),
      this.deps.store.openTurns(),
    ]);
    return {
      others: [
        ...running.map(({ name }) => `The Studio job ${name} runs there`),
        ...unsaved.map(({ name }) => `Not all frames of the Studio job ${name} are saved`),
        ...(turns.some((turn) => turn.machineId === machineId)
          ? ["A Studio agent works there"]
          : []),
        ...describeLeft(left?.files ?? []).map(({ name }) => name),
        ...(left?.unchecked?.length ? ["Some Studio project folders there can't be checked"] : []),
      ],
      unread: left === null,
    };
  }

  /**
   * Orders the end of a machine this session rented. `check` has the last word, while nothing new
   * can start there; with a no nothing is ordered. True when the end is ordered or past.
   */
  async endForTask(
    rentalId: string,
    taskId: string,
    check: () => Promise<boolean>,
  ): Promise<boolean> {
    const entry = this.requireOfTask(rentalId, taskId);
    if (isClosed(entry.rental.state) || entry.endOrder) return true;
    let ordered = false;
    const checked = await this.deps.activity.finalCheck(entry.rental.machineId, async () => {
      if (!(await check())) return;
      await this.orderEnd(rentalId, "task", entry.rental);
      ordered = true;
    });
    if (!checked) {
      throw new Error("A transfer or a check is in progress on this machine. Try again shortly.");
    }
    return ordered;
  }

  /**
   * A cloud that ends nothing itself needs this app, and a computer that is awake, for the budget
   * of a session's machine and for an agreed end.
   */
  needsAwake(): boolean {
    return this.ledger.open().some((entry) => this.stopsOnlyHere(entry));
  }

  private stopsOnlyHere({ rental, notes }: RentalEntry): boolean {
    return (notes.task !== undefined || notes.endOnTime === true) && !this.endsItself(rental.cloud);
  }

  // ---- The list ------------------------------------------------------------------------------------

  forCrew(projectId: string, machineIds: readonly string[]): CrewRental[] {
    return this.ledger.open().flatMap((entry) => {
      const { rental, notes, endOrder } = entry;
      const isOpen = rental.machineId !== undefined && machineIds.includes(rental.machineId);
      // One for another project, or one a session rented for itself, is no business of this crew.
      const isTheirs = !notes.task && (!rental.filmId || rental.filmId === projectId);
      if (rental.state === "stopped" || !(isOpen || isTheirs)) return [];
      const endsItself = this.endsItself(rental.cloud);
      const budgetEnd = budgetStopAt(entry, this.deps.now());
      // Also where the provider watches the cost by itself, the money can be used up first.
      const endsAt = budgetEnd ?? (endsItself ? agreedEnd(rental, false) : rental.endsAt);
      // A budget stops a moment ahead of either limit, so that alone means nothing.
      const isCost = endsAt < rental.endsAt - (budgetEnd === undefined ? 0 : STOP_AHEAD_MS);
      const isEnding = rental.state === "ending" || endOrder !== undefined;
      return [
        {
          name: rental.name,
          ...(rental.machineId ? { machineId: rental.machineId } : {}),
          state: isEnding ? "ending" : rental.state === "ready" ? "ready" : "starting",
          ...(notes.startup ? { startup: notes.startup } : {}),
          endsAt,
          endedBy:
            budgetEnd === undefined && !endsItself && !notes.endOnTime
              ? "nobody"
              : isCost
                ? "cost"
                : "time",
        },
      ];
    });
  }

  async rentals(): Promise<StudioRental[]> {
    const since = this.deps.now() - SHOWN_MS;
    return Promise.all(
      this.ledger
        .all()
        .filter(
          (entry) =>
            !isHidden(entry) &&
            (!isClosed(entry.rental.state) ||
              (entry.rental.endedAt ?? entry.rental.requestedAt) >= since),
        )
        .map((entry) => this.view(entry)),
    );
  }

  /**
   * What may go on costing money when CoWork closes, from memory: quitting can't wait. A machine
   * whose end the provider accepted no longer needs CoWork; one that is only to be ended does.
   */
  openCost(): RentedMachinesCost | null {
    const open = this.ledger
      .all()
      .filter(mayStillBill)
      .filter(({ rental, notes }) =>
        rental.state !== "ending" || rental.error !== undefined
          ? true
          : notes.terminateAcceptedAt === undefined,
      );
    if (open.length === 0) {
      return this.ledger.state === "failed" ? { machines: 0, hourlyUsd: 0, unknown: true } : null;
    }
    const hourlyUsd = open.reduce(
      (sum, entry) =>
        sum +
        (entry.rental.state === "stopped"
          ? runningRate(entry)
          : Math.max(entry.rental.hourlyUsd, runningRate(entry))),
      0,
    );
    return {
      machines: open.length,
      hourlyUsd,
      ...(open.some(({ rental }) => rentalPriceUnknown(rental)) ? { priceUnknown: true } : {}),
      ...(open.some((entry) => missingSince(entry) !== undefined) ? { unknown: true } : {}),
      ...(open.some((entry) => entry.notes.task && this.stopsOnlyHere(entry))
        ? { budgetNeedsApp: true }
        : {}),
      ...(open.some((entry) => entry.notes.endOnTime && this.stopsOnlyHere(entry))
        ? { endNeedsApp: true }
        : {}),
    };
  }

  rentalOfMachine(machineId: string): StoredRental | undefined {
    const entries = this.ledger.all().filter(({ rental }) => rental.machineId === machineId);
    return (entries.find(({ rental }) => !isClosed(rental.state)) ?? entries[0])?.rental;
  }

  /** Null means the machine is missing or still being restored. Keep its existing turn open. */
  rentalEndedAt(machineId: string): number | null | undefined {
    const rental = this.rentalOfMachine(machineId);
    if (!rental) return undefined;
    const entry = this.ledger.get(rental.id);
    if (rental.state !== "ended")
      return entry?.notes.restoreMachineId === machineId ? null : undefined;
    if (entry && missingSince(entry) !== undefined) return null;
    return rental.endedAt ?? this.deps.now();
  }

  /** Only takes a finished rental out of sight. Its cost still counts for the month. */
  async forget(rentalId: string): Promise<void> {
    const shown = this.require(rentalId);
    const { rental } = await this.ledger.change(rentalId, ({ rental, notes }) => {
      const now = this.deps.now();
      if (!isClosed(rental.state)) {
        // A closed account may never answer again. That exception cannot cover a machine
        // another window has rediscovered since this window last saw it.
        const failingSince = this.cloudStates.get(rental.cloud)?.failingSince;
        const lost =
          !isClosed(shown.rental.state) &&
          shown.notes.reopenedAt === notes.reopenedAt &&
          failingSince !== undefined &&
          now - failingSince >= SETTLE_MS &&
          now - rental.endsAt > DOUBT_MS;
        if (!lost) return null;
      }
      return {
        rental: isClosed(rental.state) ? {} : { state: "failed", endedAt: now },
        notes: { forgotten: true, periods: closeBilling(notes.periods, now) },
      };
    });
    if (!isClosed(rental.state)) {
      throw new Error(
        `${rental.name} may still cost money. End it first; it can be removed once ${STUDIO_CLOUD_LABELS[rental.cloud]} confirms that.`,
      );
    }
  }

  async costs(): Promise<{ todayUsd: number; monthUsd: number; runningHourlyUsd: number }> {
    const now = this.deps.now();
    const entries = this.ledger.all();
    const since = (start: number) =>
      cents(
        entries.reduce((sum, { notes }) => sum + costBetween(notes.periods, start, now, now), 0),
      );
    return {
      todayUsd: since(dayStart(now)),
      monthUsd: since(monthStart(now)),
      runningHourlyUsd: cents(entries.reduce((sum, entry) => sum + runningRate(entry), 0)),
    };
  }

  async monthLimit(): Promise<number | undefined> {
    const stored = await this.deps.store.getValue(MONTH_LIMIT_KEY);
    if (stored === null) return undefined;
    const limit = Number(stored);
    // A damaged limit must not turn into "no limit".
    return Number.isFinite(limit) && limit >= 0 ? limit : 0;
  }

  async setMonthLimit(limit: number | null): Promise<void> {
    const value = z.number().finite().nonnegative().max(MAX_USD).nullable().parse(limit);
    await this.deps.store.setValue(MONTH_LIMIT_KEY, value === null ? null : String(value));
    this.deps.publish({ scope: "machines" });
  }

  alerts(): StudioAlert[] {
    const now = this.deps.now();
    const alerts = rentalAlerts({
      entries: this.ledger.all(),
      clouds: this.cloudStates,
      countdowns: this.countdowns,
      held: this.held,
      late: this.late,
      unread: this.ledger.state === "failed",
      ends: (cloud) => this.providers[cloud],
      now,
    });
    const ids = new Set(alerts.map((alert) => alert.id));
    for (const id of this.alertTimes.keys()) if (!ids.has(id)) this.alertTimes.delete(id);
    return alerts.map((alert) => {
      if (alert.at !== now) return alert;
      // Has no time of its own, so it keeps the one at which it was first shown.
      if (!this.alertTimes.has(alert.id)) this.alertTimes.set(alert.id, now);
      return { ...alert, at: this.alertTimes.get(alert.id) ?? now };
    });
  }

  private require(rentalId: string): RentalEntry {
    const entry = this.ledger.get(rentalId);
    if (!entry) throw new Error("That rental is not in the list.");
    return entry;
  }

  private async canEndWhenDone(projectId?: string): Promise<boolean> {
    if (!projectId) return true;
    const project = await this.deps.store.getFilm(projectId).catch(() => null);
    return !!project && isFilmProject(project);
  }

  /** What the window may see: no ids of the provider. */
  private async view(entry: RentalEntry): Promise<StudioRental> {
    const {
      instanceId: _instance,
      tag: _tag,
      filmId: _film,
      lastBusyAt: _busy,
      ...rental
    } = entry.rental;
    const { task, disk, startup, endOnTime } = entry.notes;
    const now = this.deps.now();
    const stopsAt = budgetStopAt(entry, now);
    const countdown = this.countdowns.get(rental.id);
    const held = this.held.get(rental.id);
    const notDone = countdown ? undefined : this.notDone.get(rental.id);
    const late = this.late.get(rental.id);
    return {
      ...rental,
      ...(task && stopsAt !== undefined
        ? {
            task: {
              ...task,
              stopsAt,
              warnsAt: budgetWarnAt(rental, stopsAt),
              ...(countdown ? { endingAt: countdown.endsAt } : {}),
              ...(held ? { kept: held.why } : {}),
            },
          }
        : {}),
      ...(disk ? { disk } : {}),
      ...(startup && rental.state === "starting" ? { startup } : {}),
      costUsd: costOf(entry, now),
      ...(endOnTime ? { endOnTime } : {}),
      ...(notDone && !task ? { notDoneBecause: notDone } : {}),
      ...(late ? { lateBecause: late.why } : {}),
      endWhenDone: !rental.recovered && rental.endWhenDone,
      canEndWhenDone: !rental.recovered && (await this.canEndWhenDone(_film)),
    };
  }

  // ---- Keys and offers -------------------------------------------------------------------------------

  async clouds(): Promise<StudioCloudAccount[]> {
    return Promise.all(STUDIO_CLOUDS.map((cloud) => this.account(cloud)));
  }

  /** Disks that could be attached, for the offers of a session. Without a key there are none. */
  async disks(): Promise<Array<CloudDisk & { cloud: StudioCloudId }>> {
    const found = await Promise.all(
      STUDIO_CLOUDS.map(async (cloud) => {
        const provider = this.providers[cloud];
        if (!provider.accountDisks || this.deps.keyStore.get(cloud) === undefined) return [];
        return (await provider.accountDisks(this.stopping.signal)).map((disk) => ({
          ...disk,
          cloud,
        }));
      }),
    );
    return found.flat();
  }

  /** The key new machines of a cloud get, by name. A problem with it is told in the same words. */
  async sshKeyLabel(cloud: StudioCloudId): Promise<string> {
    return this.sshKeys.preview(this.providers[cloud]).catch(messageOf);
  }

  /** Key files the person's own GPU machines use. */
  sshKeyCandidates(): StudioSshKeyCandidate[] {
    const seen = new Set([this.machineKey.identityFile]);
    return this.deps.settings.list().flatMap(({ id, name, identityFile }) => {
      if (!identityFile || seen.has(identityFile)) return [];
      seen.add(identityFile);
      return [{ machineId: id, machineName: name, file: identityFile }];
    });
  }

  /** Null chooses CoWork's own key. Machines that are open keep the key they were rented with. */
  async setSshKey(cloud: StudioCloudId, file: string | null): Promise<StudioCloudAccount> {
    if (file === null) await this.sshKeys.useOwn(cloud);
    else {
      this.requireKey(cloud);
      await this.sshKeys.useFile(this.providers[cloud], file);
    }
    this.deps.publish({ scope: "machines" });
    return this.account(cloud);
  }

  private async account(cloud: StudioCloudId): Promise<StudioCloudAccount> {
    const state = this.cloudStates.get(cloud);
    let hasKey = false;
    let { error } = state ?? {};
    let sshKey: StudioCloudAccount["sshKey"];
    try {
      sshKey = await this.sshKeys.chosen(cloud);
    } catch (problem) {
      error = messageOf(problem);
    }
    try {
      hasKey = this.deps.keyStore.get(cloud) !== undefined;
    } catch {
      error = "The saved key can't be read right now.";
    }
    return {
      cloud,
      hasKey,
      endsItself: this.providers[cloud].endsItself,
      ...(error ? { error } : {}),
      ...(state?.checkedAt === undefined ? {} : { checkedAt: state.checkedAt }),
      ...(sshKey ? { sshKey } : {}),
    };
  }

  /** An idle window may have missed a launch elsewhere, or failed to read rentals at startup. */
  private async rentalsUsingAccount(cloud: StudioCloudId): Promise<RentalEntry[]> {
    try {
      await this.ledger.load();
    } catch {
      throw new Error(
        "CoWork OS could not check which machines depend on this account. The key was not changed.",
      );
    }
    return this.ledger.open().filter((entry) => entry.rental.cloud === cloud);
  }

  /** Checks the key with the provider and stores it. Nothing is stored that was refused. */
  async saveKey(cloud: StudioCloudId, key: string): Promise<StudioCloudAccount> {
    const label = STUDIO_CLOUD_LABELS[cloud];
    if (!label) throw new Error("That cloud is not known.");
    const value = key.trim();
    if (!isPlausibleKey(value)) throw new Error(`That does not look like a ${label} key.`);
    const candidate = this.connect(cloud, () => value);
    const open = await this.rentalsUsingAccount(cloud);
    let unchecked: string | undefined;
    try {
      await candidate.verify(this.stopping.signal);
      await this.checkSameAccount(candidate, open);
    } catch (error) {
      if (!(error instanceof ProviderError)) throw error;
      if (error.kind === "auth") throw new Error(`${label} does not accept this key.`);
      // With machines running, a key nobody checked could make them look as if they were gone.
      if (open.length > 0) throw new Error(`${error.message} The key was not changed.`);
      unchecked = `The key is saved but not checked. ${error.message}`;
    }
    // Verification can take long enough for a new launch or a pending one to get an id.
    const latest = await this.rentalsUsingAccount(cloud);
    const checked = new Map(open.map(({ rental }) => [rental.id, rental.instanceId]));
    if (
      latest.some(
        ({ rental }) => !checked.has(rental.id) || checked.get(rental.id) !== rental.instanceId,
      )
    ) {
      throw new Error(
        `The machines at ${label} changed during the check. Try saving the key again.`,
      );
    }
    this.deps.keyStore.set(cloud, value);
    this.keyKnown = null;
    this.offersCache = null;
    this.cloudStates.set(cloud, unchecked ? { error: unchecked } : { checkedAt: this.deps.now() });
    this.deps.publish({ scope: "machines" });
    if (this.started && !unchecked) void this.tick(true);
    return this.account(cloud);
  }

  /**
   * The key of another account lists none of the machines rented with this one, and they would
   * be taken for ended while they go on costing money.
   */
  private async checkSameAccount(candidate: CloudProvider, open: RentalEntry[]): Promise<void> {
    const label = STUDIO_CLOUD_LABELS[candidate.cloud];
    for (const { rental } of open) {
      if (rental.instanceId && !(await candidate.get(rental.instanceId))) {
        throw new Error(
          `This key belongs to another ${label} account, which does not have ${rental.name}. End that machine first.`,
        );
      }
    }
    if (open.some(({ rental }) => !rental.instanceId) && this.deps.keyStore.get(candidate.cloud)) {
      const works = await this.providers[candidate.cloud].verify().then(
        () => true,
        () => false,
      );
      if (works) {
        throw new Error(
          `CoWork OS is still looking for a machine with the present ${label} key. Try again in half an hour.`,
        );
      }
    }
  }

  async removeKey(cloud: StudioCloudId): Promise<void> {
    const open = await this.rentalsUsingAccount(cloud);
    if (open.length > 0) {
      throw new Error(
        `End ${open.map((entry) => entry.rental.name).join(", ")} first. Without the key CoWork OS can neither watch nor end it.`,
      );
    }
    this.deps.keyStore.remove(cloud);
    this.keyKnown = null;
    // The next account may not know the key that was chosen for this one.
    await this.sshKeys.useOwn(cloud);
    this.cloudStates.delete(cloud);
    this.offersCache = null;
    this.deps.publish({ scope: "machines" });
  }

  /** Whether any cloud is connected. Asked before each turn of a session, so it is remembered. */
  hasKey(): boolean {
    if (this.keyKnown === null) {
      try {
        this.keyKnown = STUDIO_CLOUDS.some((cloud) => this.deps.keyStore.get(cloud) !== undefined);
      } catch {
        // A locked keychain can open later.
        return false;
      }
    }
    return this.keyKnown;
  }

  private requireKey(cloud: StudioCloudId): string {
    let key: string | undefined;
    try {
      key = this.deps.keyStore.get(cloud);
    } catch {
      throw new ProviderError("auth", "The saved cloud keys can't be read right now.");
    }
    if (!key) {
      throw new ProviderError("auth", `Add your ${STUDIO_CLOUD_LABELS[cloud]} key first.`);
    }
    return key;
  }

  // ---- Machines the person added -------------------------------------------------------------------

  /** A rented one gets its address from the rounds; this is for the others. */
  private requireAdded(machineId: string): GpuMachine {
    const machine = this.deps.settings.get(machineId);
    if (!machine) throw new Error("That GPU machine is no longer in the list.");
    if (this.ledger.open().some(({ rental }) => rental.machineId === machineId)) {
      throw new Error(`CoWork OS rented ${machine.name} and follows its address by itself.`);
    }
    return machine;
  }

  async inClouds(machineId: string): Promise<StudioCloudMachines> {
    await this.ledger.load();
    const machine = this.requireAdded(machineId);
    const here = placeOf(machine);
    const taken = new Set(this.deps.settings.list().map(placeOf));
    const machines: StudioCloudMachine[] = [];
    const problems: StudioCloudMachines["problems"] = [];
    const searched: StudioCloudId[] = [];
    let found: StudioCloudMachines["present"] | undefined;
    // One without a readable address could be the machine that is looked for.
    let certain = isIP(machine.host) !== 0;
    await Promise.all(
      STUDIO_CLOUDS.map(async (cloud) => {
        const provider = this.providers[cloud];
        try {
          if (this.deps.keyStore.get(cloud) === undefined) return;
          for (const listed of await provider.list(this.stopping.signal)) {
            if (listed.phase === "gone" || listed.phase === "ending") continue;
            // Some lists leave the address out.
            const instance =
              listed.phase === "active" && !listed.address
                ? ((await provider.get(listed.id, this.stopping.signal)) ?? listed)
                : listed;
            const { address, phase } = instance;
            if (address && placeOf(address) === here) {
              found = {
                state: phase === "stopped" || phase === "broken" ? phase : "running",
                cloud,
              };
              continue;
            }
            if (!address && phase !== "pending") certain = false;
            // CoWork's own rentals come into the list by themselves.
            if (tagOf(instance) || (address && taken.has(placeOf(address)))) continue;
            if (phase !== "pending" && !(phase === "active" && address)) continue;
            const { hourlyUsd, title, region } = instance;
            machines.push({
              cloud,
              instanceId: instance.id,
              name: plainText(instance.name, 60),
              ...(title ? { title } : {}),
              ...(region ? { region: plainText(region, 60) } : {}),
              ...(phase === "active" && address ? { address: gpuMachineAddress(address) } : {}),
              ...(hourlyUsd ? { hourlyUsd } : {}),
            });
          }
          searched.push(cloud);
        } catch (error) {
          problems.push({ cloud, message: messageOf(error) });
        }
      }),
    );
    const all = searched.length > 0 && problems.length === 0;
    return {
      machines,
      present: found ?? { state: certain && all ? "gone" : "unknown" },
      searched,
      problems,
    };
  }

  /**
   * The window only names the cloud machine; its address and price are read from the provider
   * here. The key of the old address is not trusted for the new one, so the person confirms it.
   */
  async follow(machineId: string, cloud: StudioCloudId, instanceId: string): Promise<void> {
    await this.ledger.load();
    this.requireAdded(machineId);
    const provider = this.providers[cloud];
    const instance = await provider.get(instanceId, this.stopping.signal);
    if (!instance || instance.phase !== "active" || !instance.address) {
      throw new Error("This machine is not running any more, or not yet. Look again.");
    }
    if (tagOf(instance)) throw new Error("CoWork OS rented this machine and lists it by itself.");
    // Read again: Settings may have changed it while the provider was asked.
    const { hostKey: _old, ...kept } = this.requireAdded(machineId);
    const { host, port, user } = instance.address;
    const other = this.deps.settings
      .list()
      .find((one) => one.id !== machineId && placeOf(one) === placeOf(instance.address!));
    if (other) throw new Error(`${other.name} already has this address.`);
    const baseFolder = kept.baseFolder ?? provider.baseFolder;
    this.deps.settings.save({
      ...kept,
      host,
      port: port === 22 ? undefined : port,
      user,
      ...(baseFolder ? { baseFolder } : {}),
      ...(instance.hourlyUsd ? { hourlyUsd: instance.hourlyUsd } : {}),
    });
    this.deps.publish({ scope: "machines" });
  }

  async offers(): Promise<Offers> {
    const now = this.deps.now();
    if (!this.offersCache || Math.abs(now - this.offersCache.at) > OFFERS_FRESH_MS) {
      this.offersCache = { at: now, answer: this.readOffers() };
    }
    return this.offersCache.answer;
  }

  private async readOffers(): Promise<Offers> {
    const offers: StudioOffer[] = [];
    const problems: Offers["problems"] = [];
    await Promise.all(
      STUDIO_CLOUDS.map(async (cloud) => {
        try {
          if (this.deps.keyStore.get(cloud) === undefined) return;
          offers.push(...(await this.providers[cloud].offers(this.stopping.signal)));
        } catch (error) {
          problems.push({ cloud, message: messageOf(error) });
        }
      }),
    );
    return { offers, problems, at: this.deps.now() };
  }
}

/** Containers of one provider can share a host and differ in the port. */
const placeOf = ({ host, port }: Pick<GpuMachine, "host" | "port"> | InstanceAddress) =>
  `${host.toLowerCase()}:${port ?? 22}`;

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : "Something went wrong.";
}

function endsThereText(cloud: StudioCloudId): string {
  return `${STUDIO_CLOUD_LABELS[cloud]} ends the machine at its planned end itself.`;
}

/** From the order until the money is used up at this price. */
function taskPlan(budgetUsd: number, hourlyUsd: number, now: number) {
  const hours = budgetHours(budgetUsd, hourlyUsd);
  if (!(hours > 0) || hours > MAX_HOURS) {
    throw new Error("A machine can be rented for up to 31 days. Choose a smaller budget.");
  }
  const endsAt = now + Math.round(hours * 60 * MINUTE_MS);
  return { capUsd: budgetUsd, hourlyUsd, requestedAt: now, endsAt };
}

/** Such as "3 files are only on the machine, among them sim/smoke.vdb". */
function describeLeft(left: readonly LeftThere[]): Array<{ id: string; name: string }> {
  return left.map(({ id, files, example }) => ({
    id,
    name:
      files === 1
        ? `${example} is only on the machine`
        : `${files} files are only on the machine, among them ${example}`,
  }));
}

const sameFolder = (one: string | undefined, other: string) =>
  one !== undefined && path.posix.normalize(`${one}/`) === path.posix.normalize(`${other}/`);

/** The first frame from `start` to `end` that no range holds. */
function firstGap(
  start: number,
  end: number,
  ranges: ReadonlyArray<{ start: number; end: number }>,
): number | null {
  let next = start;
  for (const range of [...ranges].sort((a, b) => a.start - b.start)) {
    if (range.start > next) break;
    next = Math.max(next, range.end + 1);
  }
  return next > end ? null : next;
}

function framesOf(job: { frames?: { start: number; end: number } }): number {
  return job.frames ? job.frames.end - job.frames.start + 1 : 0;
}

function tagOf(instance: ProviderInstance): string | undefined {
  for (const text of [...instance.labels, instance.name]) {
    const tag = TAG_PATTERN.exec(text)?.[0];
    if (tag) return tag;
  }
  return undefined;
}

/** Letters, digits and dashes only, ending in the tag, within every provider's length limit. */
function providerName(rental: StoredRental): string {
  const words = rental.name
    .normalize("NFKD")
    .replace(/[^A-Za-z0-9]+/g, "-")
    .slice(0, PROVIDER_NAME_LIMIT - rental.tag.length - 1)
    .replace(/^-+|-+$/g, "");
  return words ? `${words}-${rental.tag}` : rental.tag;
}
