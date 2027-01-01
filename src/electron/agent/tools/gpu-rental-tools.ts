/**
 * Tools to rent a GPU machine with the person's own cloud account: compare prices, rent, follow
 * the budget and end the machine.
 *
 * Renting and every higher budget ask the person each time, in every access profile, with facts
 * the main process read from the provider. Nothing else may answer that question: no saved rule,
 * no "Always allow" and no automatic review. The machine, its budget and its end are looked after
 * by the same engine as the rentals of the Studio window (src/electron/studio/rentals), so they
 * hold when this call is cancelled, the session ends or the app restarts. The model never sees an
 * API key, an address or the path of an SSH key.
 */
import { z } from "zod";
import {
  rentalCardAllowLabel,
  rentalCardSummary,
  rentalUsd,
  type ApprovalRentalCard,
} from "../../../shared/approval-rental-card";
import type { GpuRentalToolName } from "../../../shared/gpu-machines";
import {
  STUDIO_CLOUD_LABELS,
  STUDIO_CLOUDS,
  type StudioOffer,
  type StudioRental,
  type StudioRentalStartup,
} from "../../../shared/studio";
import type { Task } from "../../../shared/types";
import { rentalConsentAuthority, type GpuConsentDaemon } from "../../gpu-machines/consent";
import { isClosed, taskEstimate } from "../../studio/rentals/policy";
import type { TaskRentQuote } from "../../studio/rentals/rental-service";
import {
  getTaskRentals,
  type TaskEndCheck,
  type TaskRentals,
} from "../../studio/rentals/task-rentals";
import { isHeadlessMode } from "../../utils/runtime-mode";
import { canAnswerRentalQuestion } from "../approval-policy";
import type { AgentDaemon } from "../daemon";
import { GPU_RENTAL_WAIT_MS } from "../gpu-tool-intent";
import type { LLMTool } from "../llm/types";
import { rentalBudgetResult } from "./gpu-rental-results";

const MAX_OFFERS = 12;
const POLL_MS = 3_000;
/** Renting asks again when the price rose meanwhile, but not for ever. */
const MAX_PRICE_QUESTIONS = 3;
const MAX_WORK_MINUTES = 24 * 31 * 60;
const NOT_CONNECTED =
  "No cloud account is connected. The user can add an API key of Lambda, Runpod or Shadeform in Studio > Machines > Clouds; never ask for the key in the chat. Nothing was rented.";

export interface GpuRentalToolDeps {
  rentals: () => TaskRentals | null;
  now: () => number;
  /** Resolves early when the signal aborts. */
  sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
}

const defaultDeps: GpuRentalToolDeps = {
  rentals: getTaskRentals,
  now: () => Date.now(),
  sleep: (ms, signal) =>
    new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", done);
        resolve();
      };
      const timer = setTimeout(done, ms);
      signal?.addEventListener("abort", done, { once: true });
      if (signal?.aborted) done();
    }),
};

const text = (max: number) => z.string().trim().min(1).max(max);
const usd = z.number().finite().positive().max(100_000);
const workMinutes = z.number().finite().positive().max(MAX_WORK_MINUTES);

const inputs = {
  gpu_rental_offers: z.object({
    min_gpu_memory_gb: z.number().finite().nonnegative().optional(),
    gpu_model: text(80).optional(),
    min_gpus: z.number().int().min(1).max(64).optional(),
    cloud: z.enum(STUDIO_CLOUDS).optional(),
    max_usd_per_hour: usd.optional(),
    work_minutes: workMinutes.optional(),
  }),
  gpu_rent: z.object({
    offer_id: text(600),
    name: text(40),
    work_minutes: workMinutes,
    budget_usd: usd,
    disk: text(200).optional(),
    estimate_reason: text(600),
  }),
  gpu_rental_status: z.object({
    rental_id: text(200).optional(),
    wait_minutes: z.number().finite().min(0).max(10).optional(),
  }),
  gpu_rental_extend: z.object({
    rental_id: text(200).optional(),
    budget_usd: usd,
    reason: text(600),
  }),
  gpu_end_rental: z.object({
    rental_id: text(200).optional(),
    discard_unsaved: z.boolean().optional(),
  }),
};

type InputOf<K extends GpuRentalToolName> = z.output<(typeof inputs)[K]>;
type Result = Record<string, unknown>;

/** Null from a model means "left out". */
function parse<K extends GpuRentalToolName>(name: K, raw: unknown): InputOf<K> {
  const given = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const present = Object.fromEntries(
    Object.entries(given).filter(([, value]) => value !== null && value !== ""),
  );
  const parsed = inputs[name].safeParse(present);
  if (parsed.success) return parsed.data as InputOf<K>;
  const [issue] = parsed.error.issues;
  throw new Error(`${issue.path.join(".") || "The input"}: ${issue.message}`);
}

const rentalIdProperty = {
  rental_id: {
    type: "string",
    description: "The id gpu_rent returned. Leave out when this session rented only one machine.",
  },
} as const;

/** What an end was refused for, by rental: only what the agent was shown may be given up. */
const shownAsUnsaved = new Map<string, Map<string, number>>();
const MAX_SHOWN = 200;

export class GpuRentalTools {
  constructor(
    private readonly daemon: AgentDaemon,
    private readonly taskId: string,
    private readonly deps: GpuRentalToolDeps = defaultDeps,
  ) {}

  /** Rentals are looked after by the app's Studio, which a headless run does not have. */
  static isAvailable(): boolean {
    return getTaskRentals() !== null && !isHeadlessMode();
  }

  /** Whether this session can ask its person. A call checks it again with the stored task. */
  offeredToTask(): boolean {
    if (!this.deps.rentals()) return false;
    try {
      return canAnswerRentalQuestion(this.daemon.getTask?.(this.taskId), {
        headless: isHeadlessMode(),
      });
    } catch {
      return false;
    }
  }

  /** Throws, in words for the agent, for every session that may not rent. */
  assertMayUse(task: Task | null | undefined, hasStudioSeat: boolean): void {
    if (!this.deps.rentals()) {
      throw new Error(
        "Machines can only be rented in the CoWork OS app. Do not retry. Tell the user to ask for it in a normal session there.",
      );
    }
    if (task?.parentTaskId) {
      throw new Error(
        "A sub-agent cannot rent, extend or end a machine, because only the main session can ask the user. Do not retry. Report back what is needed; the main session rents it, and you can then use it with the gpu_* tools.",
      );
    }
    if (hasStudioSeat) {
      throw new Error(
        "An agent of a Studio project cannot rent or end machines. Do not retry. Tell the director what is needed; they rent it in Studio > Machines.",
      );
    }
    if (canAnswerRentalQuestion(task, { headless: isHeadlessMode() })) return;
    throw new Error(
      "Renting a machine needs the user's yes, and this session cannot ask them: it is scheduled, or was started from a channel, the command line or another program. Do not retry. Tell the user to ask for it in a normal session in the app.",
    );
  }

  static getToolDefinitions(): LLMTool[] {
    return [
      {
        name: "gpu_rental_offers",
        description:
          "List GPU machines the user could rent now with their connected cloud accounts (Lambda, Runpod, " +
          "Shadeform). Use when the user asks to rent a GPU or wants a price for it, before gpu_rent. Give " +
          "work_minutes, measured or reasoned, to get the time and cost of the whole job for each offer, " +
          "with start and set-up. Free: it rents nothing and asks nothing.",
        input_schema: {
          type: "object",
          properties: {
            work_minutes: {
              type: "number",
              description:
                "Your estimate of the work itself on such a machine, in minutes, without start and set-up",
            },
            min_gpu_memory_gb: { type: "number", description: "Least memory of each GPU, in GB" },
            gpu_model: { type: "string", description: "Part of the GPU's name, such as A100" },
            min_gpus: { type: "number", description: "Least number of GPUs" },
            cloud: {
              type: "string",
              enum: [...STUDIO_CLOUDS],
              description: "Only this provider, when the user named one",
            },
            max_usd_per_hour: { type: "number", description: "Highest price an hour" },
          },
          required: [],
        },
      },
      {
        name: "gpu_rent",
        description:
          "Rent one machine from gpu_rental_offers. Use after you estimated the work and compared offers. The " +
          "user is always asked first and sees the real price, the estimate and the budget; a yes covers one " +
          "machine and its use in this session. Waits until the machine is ready and returns its name for the " +
          "other gpu_* tools. CoWork OS ends the machine when the budget is used up, even during a job, so " +
          "choose a budget with room for a slower run. End it with gpu_end_rental as soon as the results are " +
          "downloaded.",
        input_schema: {
          type: "object",
          properties: {
            offer_id: { type: "string", description: "offer_id from gpu_rental_offers" },
            name: { type: "string", description: "Short name for the machine, such as render-box" },
            work_minutes: {
              type: "number",
              description: "Your estimate of the work itself, in minutes, without start and set-up",
            },
            budget_usd: {
              type: "number",
              description:
                "The most it may cost, in US dollars. At least the estimated cost; 1.5 times is usual",
            },
            estimate_reason: {
              type: "string",
              description:
                "One or two sentences for the user: how you got the time, such as a test frame of 40 s times 240 frames",
            },
            disk: {
              type: "string",
              description:
                "Name of one of the user's existing disks from gpu_rental_offers, in the region of the offer",
            },
          },
          required: ["offer_id", "name", "work_minutes", "budget_usd", "estimate_reason"],
        },
      },
      {
        name: "gpu_rental_status",
        description:
          "Check a machine this session rented: whether it is ready, what it cost so far, what the budget " +
          "leaves and when the budget ends it. Use before starting long work, when a job takes longer than " +
          "planned, and when gpu_rent or gpu_end_rental returned before it was done.",
        input_schema: {
          type: "object",
          properties: {
            ...rentalIdProperty,
            wait_minutes: {
              type: "number",
              description:
                "Wait up to this long (0-10, default 0) for a start or an end that is under way",
            },
          },
          required: [],
        },
      },
      {
        name: "gpu_rental_extend",
        description:
          "Ask the user for a higher budget for a machine this session rented. Use when a measurement shows " +
          "that the work will not finish within the budget, early enough for the user to answer. The user is " +
          "always asked. Until they say yes, the old budget ends the machine.",
        input_schema: {
          type: "object",
          properties: {
            ...rentalIdProperty,
            budget_usd: {
              type: "number",
              description: "The new total budget in US dollars, with what is already spent",
            },
            reason: {
              type: "string",
              description: "One or two sentences for the user: what was measured, and what is left",
            },
          },
          required: ["budget_usd", "reason"],
        },
      },
      {
        name: "gpu_end_rental",
        description:
          "End a machine this session rented, so that it stops costing money, and get the real cost. Use as " +
          "soon as the results are downloaded and checked, also after a failure. Everything on the machine is " +
          "erased; an attached disk of the user stays. Refuses while a job runs or files in this session's " +
          "folder were not downloaded, and lists them.",
        input_schema: {
          type: "object",
          properties: {
            ...rentalIdProperty,
            discard_unsaved: {
              type: "boolean",
              description:
                "Only after a refusal listed what would be lost, and only if none of it is needed",
            },
          },
          required: [],
        },
      },
    ];
  }

  async execute(name: GpuRentalToolName, raw: unknown, signal?: AbortSignal): Promise<Result> {
    const rentals = this.deps.rentals();
    if (!rentals) throw new Error("Machines can only be rented in the CoWork OS app.");
    switch (name) {
      case "gpu_rental_offers":
        return this.offers(rentals, parse(name, raw));
      case "gpu_rent":
        return this.rent(rentals, parse(name, raw), signal);
      case "gpu_rental_status":
        return this.status(rentals, parse(name, raw), signal);
      case "gpu_rental_extend":
        return this.extend(rentals, parse(name, raw), signal);
      case "gpu_end_rental":
        return this.end(rentals, parse(name, raw), signal);
    }
  }

  // ---- Prices --------------------------------------------------------------------------------------

  private async offers(rentals: TaskRentals, input: InputOf<"gpu_rental_offers">): Promise<Result> {
    if (!rentals.hasKey()) return { success: false, error: NOT_CONNECTED };
    const { offers, disks, sshKeys, problems } = await rentals.offers();
    const model = input.gpu_model?.toLowerCase().replace(/[\s-]/g, "");
    const fitting = offers.filter(
      (offer) =>
        offer.available &&
        (input.cloud === undefined || offer.cloud === input.cloud) &&
        offer.vramGb >= (input.min_gpu_memory_gb ?? 0) &&
        offer.gpuCount >= (input.min_gpus ?? 1) &&
        offer.hourlyUsd <= (input.max_usd_per_hour ?? Infinity) &&
        (!model ||
          `${offer.gpuModel}${offer.title}`.toLowerCase().replace(/[\s-]/g, "").includes(model)),
    );
    const shown = fitting.sort((a, b) => a.hourlyUsd - b.hourlyUsd).slice(0, MAX_OFFERS);
    return {
      success: true,
      offers: shown.map((offer) => ({
        ...describeOffer(offer),
        ...(input.work_minutes === undefined
          ? {}
          : estimateResult(taskEstimate(input.work_minutes, offer.hourlyUsd))),
        ssh_key: sshKeys[offer.cloud],
        disks: disks
          .filter(({ cloud, region }) => cloud === offer.cloud && region === offer.region)
          .map(({ name, mountPoint, usedGb, inUse }) => ({
            name,
            mount_point: mountPoint,
            ...(usedGb === undefined ? {} : { used_gb: usedGb }),
            in_use: inUse,
          })),
      })),
      offer_count: fitting.length,
      ...(problems.length > 0 ? { problems } : {}),
      message: shown.length
        ? "Cheapest an hour first; a faster machine can still cost less in total, so scale work_minutes to each GPU. Prices are without tax and without storage the user already pays for. gpu_rent asks the user."
        : "No machine fits these limits right now. Relax them, or tell the user.",
    };
  }

  // ---- Renting -------------------------------------------------------------------------------------

  private async rent(
    rentals: TaskRentals,
    input: InputOf<"gpu_rent">,
    signal?: AbortSignal,
  ): Promise<Result> {
    if (!rentals.hasKey()) return { success: false, error: NOT_CONNECTED };
    const wanted = {
      offerId: input.offer_id,
      name: input.name,
      taskId: this.taskId,
      workMinutes: input.work_minutes,
      budgetUsd: input.budget_usd,
      disk: input.disk,
    };
    let previousHourlyUsd: number | undefined;
    for (let asked = 0; asked < MAX_PRICE_QUESTIONS; asked++) {
      const quote = await rentals.quote(wanted);
      // What the session may do is compared with the time of the question when the machine is up.
      const authority = await rentalConsentAuthority(this.daemon as GpuConsentDaemon, this.taskId);
      const card = rentCard(input, quote, previousHourlyUsd);
      if (!(await this.ask("gpu_rent", card, signal))) {
        return {
          success: false,
          // "User denied" is what the executor knows a person's no by; the work then stops.
          error:
            "User denied the rental, so nothing was rented. Do not ask again unless they want another machine or budget.",
        };
      }
      const answer = await rentals.rent({
        ...wanted,
        shownHourlyUsd: quote.offer.hourlyUsd,
        ...(authority ? { consent: authority } : {}),
      });
      if ("rental" in answer) return this.started(rentals, answer.rental, signal);
      previousHourlyUsd = quote.offer.hourlyUsd;
    }
    return {
      success: false,
      error: "The price rose again after each yes, so nothing was rented. Compare the offers anew.",
    };
  }

  /** Waits for the machine. The yes that is kept with the rental lets this session use it. */
  private async started(
    rentals: TaskRentals,
    { id }: StudioRental,
    signal?: AbortSignal,
  ): Promise<Result> {
    const rental = await this.waitFor(
      rentals,
      id,
      ({ state }) => state === "ready" || isClosed(state) || state === "ending",
      GPU_RENTAL_WAIT_MS,
      signal,
    );
    return this.describe(rentals, rental);
  }

  private async ask(
    tool: "gpu_rent" | "gpu_rental_extend",
    rentalCard: ApprovalRentalCard,
    signal?: AbortSignal,
  ): Promise<boolean> {
    const approved = await this.daemon.requestApproval(
      this.taskId,
      "external_service",
      rentalCard.kind === "rent"
        ? `Rent ${rentalCard.machine} at ${rentalCard.cloud} for up to ${rentalUsd(rentalCard.budgetUsd)}?`
        : `Raise the budget of ${rentalCard.name} from ${rentalUsd(rentalCard.previousBudgetUsd ?? 0)} to ${rentalUsd(rentalCard.budgetUsd)}?`,
      {
        tool,
        params: {
          name: rentalCard.name,
          machine: rentalCard.machine,
          answer: rentalCardAllowLabel(rentalCard),
        },
        // For places that show the question without the card.
        approvalReviewText: rentalCardSummary(rentalCard),
      },
      {
        allowAutoApprove: false,
        requireExplicitApproval: true,
        noStandingApproval: true,
        askInFullAccess: true,
        rentalCard,
        signal,
      },
    );
    // A cancelled question is no yes, whatever it answered.
    if (signal?.aborted) throw new Error("Cancelled. Nothing was rented or changed.");
    return approved === true;
  }

  // ---- Watching ------------------------------------------------------------------------------------

  private async status(
    rentals: TaskRentals,
    input: InputOf<"gpu_rental_status">,
    signal?: AbortSignal,
  ): Promise<Result> {
    const mine = await rentals.list(this.taskId);
    if (mine.length === 0)
      return { success: true, rentals: [], message: "This session rented no machine." };
    const open = mine.filter(({ state }) => !isClosed(state));
    // With one open machine the question is about that one, whatever was rented before it.
    if (!input.rental_id && mine.length > 1 && open.length !== 1) {
      return {
        success: true,
        rentals: await Promise.all(mine.map((rental) => this.describe(rentals, rental))),
      };
    }
    const { id } = await this.pick(rentals, input.rental_id);
    const rental = await this.waitFor(
      rentals,
      id,
      ({ state }) => state === "ready" || state === "stopped" || isClosed(state),
      (input.wait_minutes ?? 0) * 60_000,
      signal,
    );
    return this.describe(rentals, rental);
  }

  private async extend(
    rentals: TaskRentals,
    input: InputOf<"gpu_rental_extend">,
    signal?: AbortSignal,
  ): Promise<Result> {
    const { id } = await this.pick(rentals, input.rental_id);
    const { rental, stopsAt, endsItself } = await rentals.quoteExtension(
      id,
      this.taskId,
      input.budget_usd,
    );
    const card: ApprovalRentalCard = {
      kind: "extend",
      name: rental.name,
      machine: rental.title,
      cloud: STUDIO_CLOUD_LABELS[rental.cloud],
      region: rental.region,
      hourlyUsd: rental.hourlyUsd,
      budgetUsd: input.budget_usd,
      previousBudgetUsd: rental.capUsd,
      spentUsd: rental.costUsd,
      stopsAt,
      endsItself,
      reason: input.reason,
    };
    if (!(await this.ask("gpu_rental_extend", card, signal))) {
      const now = await this.pick(rentals, id);
      const minutes = Math.max(
        0,
        Math.floor(((now.task?.stopsAt ?? now.endsAt) - this.deps.now()) / 60_000),
      );
      return {
        success: false,
        error: `The user did not agree, so the budget stays at ${rentalUsd(now.capUsd)} and ends the machine in ${minutes} minutes. Bring the results back before that.`,
      };
    }
    await rentals.extend(id, this.taskId, input.budget_usd, rental.capUsd);
    return this.describe(rentals, await this.pick(rentals, id));
  }

  // ---- Ending --------------------------------------------------------------------------------------

  private async end(
    rentals: TaskRentals,
    input: InputOf<"gpu_end_rental">,
    signal?: AbortSignal,
  ): Promise<Result> {
    const { id, state } = await this.pick(rentals, input.rental_id);
    if (!isClosed(state)) {
      const { ordered, found } = await rentals.end(id, this.taskId, (check) =>
        mayEnd(id, check, input.discard_unsaved === true),
      );
      if (!ordered) return refusal(id, found);
    }
    shownAsUnsaved.delete(id);
    const rental = await this.waitFor(
      rentals,
      id,
      (one) => isClosed(one.state),
      GPU_RENTAL_WAIT_MS,
      signal,
    );
    return this.describe(rentals, rental);
  }

  // ---- Shared --------------------------------------------------------------------------------------

  /** The rental a call means: the named one, or the only one that is open, or the last one. */
  private async pick(rentals: TaskRentals, rentalId?: string): Promise<StudioRental> {
    if (rentalId) return (await rentals.view(rentalId, this.taskId)).rental;
    const mine = await rentals.list(this.taskId);
    const open = mine.filter(({ state }) => !isClosed(state));
    if (open.length > 1) {
      throw new Error(
        `Set rental_id to one of: ${open.map(({ id, name }) => `${id} (${name})`).join(", ")}.`,
      );
    }
    const [rental] = open.length > 0 ? open : mine;
    if (rental) return rental;
    throw new Error(
      "This session rented no machine. One it did not rent is ended by the user, in Studio > Machines or at the provider.",
    );
  }

  private async waitFor(
    rentals: TaskRentals,
    rentalId: string,
    reached: (rental: StudioRental) => boolean,
    longestMs: number,
    signal?: AbortSignal,
  ): Promise<StudioRental> {
    const until = this.deps.now() + longestMs;
    for (;;) {
      const { rental } = await rentals.view(rentalId, this.taskId);
      // Cancelled: what was ordered stays ordered and is looked after without this call.
      if (reached(rental) || signal?.aborted || this.deps.now() >= until) return rental;
      await this.deps.sleep(POLL_MS, signal);
    }
  }

  private async describe(rentals: TaskRentals, rental: StudioRental): Promise<Result> {
    const { billedMinutes } = await rentals.view(rental.id, this.taskId);
    const { task, disk } = rental;
    const closed = isClosed(rental.state);
    const machine = rentals.machine(rental);
    const needsTrust = rental.state === "ready" && machine !== undefined && !machine.hostKey;
    const budget =
      task && !closed
        ? rentalBudgetResult(
            {
              rentalId: rental.id,
              costUsd: rental.costUsd,
              budgetUsd: rental.capUsd,
              stopsAt: task.stopsAt,
              warnsAt: task.warnsAt,
            },
            this.deps.now(),
          )
        : {
            rental_id: rental.id,
            [closed ? "final_cost_usd" : "cost_so_far_usd"]: rental.costUsd,
            budget_usd: rental.capUsd,
          };
    return {
      success: rental.state !== "failed",
      ...budget,
      state: rental.state,
      ...(rental.startup ? { startup: rental.startup } : {}),
      ...(machine && !closed ? { machine: machine.name } : { name: rental.name }),
      gpus: rental.title,
      provider: STUDIO_CLOUD_LABELS[rental.cloud],
      region: rental.region,
      usd_per_hour: rental.hourlyUsd,
      billed_minutes: billedMinutes,
      ...(task ? estimateResult({ minutes: task.estimateMinutes, usd: task.estimateUsd }) : {}),
      ...(disk ? { disk: { name: disk.name, mount_point: disk.mountPoint } } : {}),
      ...(rental.state === "failed"
        ? { error: rental.error ?? "The machine could not be started. Nothing runs." }
        : { message: stateMessage(rental, needsTrust) }),
    };
  }
}

function rentCard(
  input: InputOf<"gpu_rent">,
  quote: TaskRentQuote,
  previousHourlyUsd?: number,
): ApprovalRentalCard {
  const { offer, estimate, disk } = quote;
  return {
    kind: "rent",
    name: input.name,
    machine: offer.title,
    cloud: STUDIO_CLOUD_LABELS[offer.cloud],
    region: offer.regionLabel || offer.region,
    hourlyUsd: offer.hourlyUsd,
    estimateMinutes: estimate.minutes,
    estimateUsd: estimate.usd,
    budgetUsd: quote.budgetUsd,
    runsMs: quote.runsMs,
    ...(disk ? { disk: disk.name } : {}),
    sshKey: quote.sshKey,
    endsItself: quote.endsItself,
    ...(previousHourlyUsd === undefined ? {} : { previousHourlyUsd }),
    reason: input.estimate_reason,
  };
}

function describeOffer(offer: StudioOffer): Result {
  return {
    offer_id: offer.id,
    provider: STUDIO_CLOUD_LABELS[offer.cloud],
    gpus: offer.title,
    gpu_memory_gb: offer.vramGb,
    ...(offer.rayTracing === null ? {} : { ray_tracing_cores: offer.rayTracing }),
    ...(offer.vcpus === undefined ? {} : { cpus: offer.vcpus }),
    ...(offer.memoryGb === undefined ? {} : { memory_gb: offer.memoryGb }),
    ...(offer.diskGb === undefined ? {} : { disk_gb: offer.diskGb }),
    region: offer.region,
    usd_per_hour: offer.hourlyUsd,
    ...(offer.container ? { container: true } : {}),
  };
}

function estimateResult({ minutes, usd: cost }: { minutes: number; usd: number }): Result {
  return { estimated_minutes_with_setup: minutes, estimated_cost_usd: cost };
}

/** How far the start is, for the agent to tell the person instead of guessing. */
const STARTUP_MESSAGES: Record<StudioRentalStartup, (cloud: string) => string> = {
  address: (cloud) => `${cloud} is setting the machine up and has not given it an address yet.`,
  booting: (cloud) => `The machine has an address, and ${cloud} reports that it still boots.`,
  connecting: (cloud) =>
    `${cloud} reports that the machine runs. CoWork OS waits until its own start is over and it answers over SSH every time.`,
};

function stateMessage(
  { state, name, disk, cloud, startup }: StudioRental,
  needsTrust: boolean,
): string {
  const label = STUDIO_CLOUD_LABELS[cloud];
  const kept = disk ? ` The disk ${disk.name} stays in the user's account.` : "";
  switch (state) {
    case "ready":
      return needsTrust
        ? `${name} runs, but ${label} gives no key to recognize it by. Ask the user to confirm its host key in Studio > Machines, then use it with the gpu_* tools.`
        : `${name} is ready. Use it with the gpu_* tools, without another question. Check what is installed first.${disk ? ` The disk ${disk.name} is mounted at ${disk.mountPoint}; what is written there stays.` : ""}`;
    case "requested":
    case "unknown":
      return `${label} gave no clear answer, so nobody knows yet whether the machine was started. CoWork OS is looking for it. Do not rent another one; check with gpu_rental_status and wait_minutes.`;
    case "starting":
      return `${startup ? STARTUP_MESSAGES[startup](label) : "The machine is starting."} This often takes several minutes and is no error. Don't connect, order again or end it for that; check with gpu_rental_status and wait_minutes.`;
    case "ending":
      return `The end is ordered, but ${label} has not confirmed it yet, so it may still cost money. CoWork OS keeps trying until it is confirmed. Tell the user so, or check again with gpu_rental_status and wait_minutes.`;
    case "ended":
      return `${label} confirms that the machine is gone. Tell the user what it cost, without tax.${kept}`;
    case "stopped":
      return "The machine is stopped, but its disk may still cost money. End it with gpu_end_rental.";
    default:
      return "";
  }
}

// ---- What an end would lose ----------------------------------------------------------------------

/** Everything found, by a name that stays the same; files with their number. */
function unsavedItems({ running, files, unread }: TaskEndCheck): Map<string, number> {
  return new Map([
    ...running.map(({ id }) => [`job:${id}`, 1] as const),
    ...files.map((group) => [`files:${group.name}`, group.files] as const),
    ...(unread ? [["unread", 1] as const] : []),
  ]);
}

function mayEnd(rentalId: string, found: TaskEndCheck, discard: boolean): boolean {
  // Work of the person, a Studio agent or another session is never this session's to throw away.
  if (found.others.length > 0) return false;
  const shown = shownAsUnsaved.get(rentalId);
  return [...unsavedItems(found)].every(
    ([name, count]) => discard && count <= (shown?.get(name) ?? 0),
  );
}

const size = (bytes: number) =>
  bytes < 1e5 ? "under 0.1 MB" : `${Math.round(bytes / 1e5) / 10} MB`;

function refusal(rentalId: string, found: TaskEndCheck): Result {
  shownAsUnsaved.delete(rentalId);
  const [oldest] = shownAsUnsaved.size >= MAX_SHOWN ? shownAsUnsaved.keys() : [];
  if (oldest !== undefined) shownAsUnsaved.delete(oldest);
  shownAsUnsaved.set(rentalId, unsavedItems(found));
  const others = found.others.length > 0;
  // The model gets only the text of a refusal, so the list has to be in it.
  const lost = [
    ...found.running.map(({ id, name }) => `the job ${name} (${id}) still runs`),
    ...found.files.map(
      ({ name, files, bytes, example }) =>
        `${name}: ${files} ${files === 1 ? "file" : "files"}, ${size(bytes)}, not downloaded${example === name ? "" : `, such as ${example}`}`,
    ),
  ];
  return {
    success: false,
    rental_id: rentalId,
    ended: false,
    ...(found.running.length > 0
      ? { running_jobs: found.running.map(({ id, name }) => ({ job_id: id, name })) }
      : {}),
    ...(found.files.length > 0
      ? {
          not_downloaded: found.files.map(({ name, files, bytes, example }) => ({
            path: name,
            files,
            megabytes: Math.round(bytes / 1e5) / 10,
            example,
          })),
        }
      : {}),
    ...(others ? { other_work: found.others } : {}),
    error: others
      ? `The machine was not ended: other work of the user is on it (${found.others.join("; ")}). Only the user can end it, in Studio > Machines. Tell them.`
      : found.unread
        ? "The machine was not ended: it could not be read, so nobody knows what would be lost. Try again. If it stays unreachable and every result is downloaded, call again with discard_unsaved: true."
        : `The machine was not ended, because this would be lost: ${lost.join("; ")}. Stop or wait for the jobs and download what the user needs. If none of the rest is needed, call again with discard_unsaved: true.`,
  };
}

export function clearGpuRentalToolStateForTesting(): void {
  shownAsUnsaved.clear();
}
