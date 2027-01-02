/**
 * What the machines page reads out of its snapshot, and the arithmetic of its forms. Pure
 * functions. Money is never rounded down, and nothing unknown is given a number.
 */
import {
  STUDIO_CLOUD_KEY_PAGES,
  STUDIO_CLOUD_LABELS,
  pickedFrames,
  rentalPriceUnknown,
  shotFrameCount,
  type StudioAlert,
  type StudioCloudId,
  type StudioGpuSample,
  type StudioJob,
  type StudioMachine,
  type StudioMachinesSnapshot,
  type StudioOffer,
  type StudioRental,
  type StudioRentalState,
  type StudioShot,
} from "../../../shared/studio";
import { formatCount } from "../../utils/plural";
import { isJobOpen } from "./film-model";
import {
  formatHourly,
  formatNumber,
  formatRange,
  formatUsd,
  UNKNOWN,
  type StudioTone,
} from "./format";

// ---- Cards -----------------------------------------------------------------------------------

/** `RTX A6000` for "NVIDIA RTX A6000", `RTX 4090` for "NVIDIA GeForce RTX 4090". */
export function shortGpuName(name: string): string {
  return name.replace(/^nvidia\s+/i, "").replace(/^geforce\s+/i, "") || name;
}

/** `4 × RTX A6000`, or `RTX 4090 + 2 × RTX 3090` when a machine holds different cards. */
export function describeCards(gpus: ReadonlyArray<Pick<StudioGpuSample, "name">>): string {
  const counts = new Map<string, number>();
  for (const gpu of gpus) {
    const name = shortGpuName(gpu.name);
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts].map(([name, count]) => (count > 1 ? `${count} × ${name}` : name)).join(" + ");
}

/** Whole gigabytes, as cards are sold: 49,140 MB is 48 GB. */
export function gigabytes(megabytes: number): number {
  return Math.round(megabytes / 1024);
}

/** From here on cards slow themselves down. */
export const HOT_CELSIUS = 85;

export const HISTORY_POINTS = 60;

/**
 * The load line as an SVG path in a box of 59 × 100, newest reading at the right edge. A missing
 * reading leaves a gap; a reading between two gaps becomes a dot.
 */
export function loadPath(history: ReadonlyArray<number | null>): string {
  const readings = history.slice(-HISTORY_POINTS);
  const offset = HISTORY_POINTS - readings.length;
  let path = "";
  let drawing = false;
  readings.forEach((reading, index) => {
    if (reading === null || !Number.isFinite(reading)) {
      drawing = false;
      return;
    }
    const y = Math.round((100 - Math.min(100, Math.max(0, reading))) * 10) / 10;
    const alone = !drawing && typeof readings[index + 1] !== "number";
    path += `${drawing ? "L" : "M"}${offset + index} ${y}${alone ? "h0" : ""}`;
    drawing = true;
  });
  return path;
}

/** The load line in words, for people who can't see it. */
export function describeLoad(history: ReadonlyArray<number | null>): string {
  const readings = history.slice(-HISTORY_POINTS);
  const known = readings.filter((reading): reading is number => typeof reading === "number");
  if (known.length === 0) return "No reading of the load yet";
  const latest = readings.at(-1);
  const now = typeof latest === "number" ? `${Math.round(latest)}% now` : "unknown now";
  const range = `between ${Math.round(Math.min(...known))}% and ${Math.round(Math.max(...known))}%`;
  return `Mean load of the cards: ${now}, ${range} in the last ${formatCount(known.length, "reading")}`;
}

// ---- Renders ---------------------------------------------------------------------------------

export function jobFrameTotal(job: Pick<StudioJob, "frames">): number | null {
  return job.frames ? Math.max(0, job.frames.end - job.frames.start + 1) : null;
}

type FramesOfJob = Pick<StudioJob, "frames" | "framesDone" | "state" | "scattered">;

/**
 * How much of its range a job has drawn. One that draws only some frames of it may have them all,
 * so that is no fraction.
 */
export function jobFramesText(job: FramesOfJob): string {
  const total = jobFrameTotal(job);
  if (total === null) return "";
  const picked = pickedFrames(job);
  return picked
    ? `${formatNumber(picked.done)} in ${formatRange([picked.start, picked.end])}`
    : `${job.framesDone === undefined ? UNKNOWN : formatNumber(job.framesDone)} / ${formatNumber(total)}`;
}

/** Running ones first, then what ended last. */
export function jobsInOrder(jobs: readonly StudioJob[]): StudioJob[] {
  return [...jobs].sort((a, b) => {
    const open = Number(isJobOpen(b)) - Number(isJobOpen(a));
    return open || (b.endedAt ?? b.startedAt) - (a.endedAt ?? a.startedAt);
  });
}

/** The chip of a running job that draws much slower than it did. */
export const SLOWER_JOB = { label: "Slower than before", tone: "warning" } as const;

/** Failed or stopped before its command ran, for example while its files were being sent. */
export function neverStarted(job: Pick<StudioJob, "state" | "exitCode" | "framesDone">): boolean {
  return (
    (job.state === "failed" || job.state === "stopped") &&
    job.exitCode === undefined &&
    !job.framesDone
  );
}

/** The first of the runs that continue one another, as far back as the list goes. */
function firstRunOf(job: StudioJob, jobs: readonly StudioJob[]): string {
  let first = job.id;
  for (let run: StudioJob | undefined = job; run?.againOf;) {
    first = run.againOf;
    run = jobs.find((entry) => entry.id === first);
  }
  return first;
}

/** Whether another run of the same render is still at work. */
export function runsAgain(job: StudioJob, jobs: readonly StudioJob[]): boolean {
  const open = jobs.filter((other) => other.id !== job.id && isJobOpen(other));
  if (open.length === 0) return false;
  const first = firstRunOf(job, jobs);
  return open.some((other) => firstRunOf(other, jobs) === first);
}

const SENT_SHOWN = 4;

/** What was sent with a render, for the person to read; empty when nothing was. */
export function describeSent(job: Pick<StudioJob, "upload" | "sendCode">): string {
  const more = job.upload.length - SENT_SHOWN;
  return [
    ...(job.sendCode ? ["The film's code"] : []),
    ...job.upload.slice(0, SENT_SHOWN),
    ...(more > 0 ? [`${more} more`] : []),
  ].join(", ");
}

/** Frames that are here and the same; null as long as nothing was compared. */
export function framesHere({ sync }: Pick<StudioJob, "sync">): number | null {
  return sync.at === undefined && sync.same === 0 ? null : sync.same;
}

/**
 * Where the finished frames are, in one sentence. Null for a job without frames.
 * `machineGone`: the machine was ended or taken off the list, and its disk with it.
 */
export function describeSync(
  job: FramesOfJob & Pick<StudioJob, "sync" | "exitCode">,
  machineGone = false,
): { text: string; tone: StudioTone } | null {
  const total = jobFrameTotal(job);
  if (total === null) return null;
  const { sync } = job;
  const picked = pickedFrames(job);
  const finished = picked && Math.max(picked.done, sync.same);
  const wanted = finished ?? (sync.total || total);
  const kind = picked ? "finished frames" : "frames";
  if (sync.state !== "verified") {
    if (neverStarted(job)) {
      return { text: "It never started, so it drew no frames", tone: "neutral" };
    }
    if (machineGone) {
      const here = framesHere(job);
      return {
        text:
          here === null
            ? "The machine is gone, and no frame was brought back from it"
            : `The machine is gone; ${formatNumber(here)} of ${formatNumber(wanted)} ${kind} are here`,
        tone: "warning",
      };
    }
  }
  switch (sync.state) {
    case "verified":
      return {
        text: `All ${formatNumber(wanted)} frames are here and identical`,
        tone: "success",
      };
    case "copying":
      return {
        text: `Bringing frames back, ${formatNumber(sync.same)} of ${formatNumber(wanted)}${picked ? " finished ones" : ""} are here`,
        tone: "accent",
      };
    case "partial":
      return {
        text:
          sync.same === finished
            ? `All ${formatNumber(wanted)} ${kind} are here and identical`
            : `${formatNumber(sync.same)} of ${formatNumber(wanted)} ${kind} are here and identical`,
        tone: "neutral",
      };
    case "conflict":
      return {
        text: `${formatCount(sync.conflicts.length, "frame")} here ${sync.conflicts.length === 1 ? "differs" : "differ"} from the machine's`,
        tone: "warning",
      };
    case "failed":
      return { text: "The frames could not be brought back", tone: "error" };
    case "none":
      return { text: describeUnsynced(job), tone: "neutral" };
  }
}

function describeUnsynced(job: Pick<StudioJob, "sync" | "state" | "framesDone">): string {
  if (job.framesDone === undefined) {
    return job.state === "starting"
      ? "No finished frame yet"
      : "The frames on the machine are not counted yet";
  }
  if (job.framesDone === 0) {
    return isJobOpen(job) ? "No finished frame yet" : "It drew no frames";
  }
  const frames = formatCount(job.framesDone, "finished frame");
  return job.sync.at === undefined
    ? `${frames} on the machine, not compared with this computer yet`
    : `${frames} on the machine, none of them here yet`;
}

/** `all here`, `41 here`, `– here`: the short form for a row. */
export function describeHere(job: Pick<StudioJob, "sync">): string {
  if (job.sync.state === "verified") return "all here";
  const here = framesHere(job);
  return `${here === null ? UNKNOWN : formatNumber(here)} here`;
}

export interface RenderDraft {
  name: string;
  command: string;
  remoteDir: string;
  start: string;
  end: string;
  hours: string;
}

export interface RenderStart {
  draft: RenderDraft;
  /** The render it is taken from. */
  from: StudioJob | null;
  /** `from` drew another shot, so its command has to be changed for this one. */
  otherShot: boolean;
  upload: string[];
  sendCode: boolean;
}

/**
 * What a new render starts with: the last render of the shot, else the last one of the film,
 * knows the command, the files and the time. The frames are those of the shot as it is now. One
 * to `repeat` keeps its own.
 */
export function renderDraft(
  shot: StudioShot | undefined,
  jobs: readonly StudioJob[],
  repeat?: StudioJob,
): RenderStart {
  const newest = [...jobs].sort((a, b) => b.startedAt - a.startedAt);
  const from =
    repeat ?? newest.find((job) => job.shotId === (shot?.id ?? null)) ?? newest[0] ?? null;
  const otherShot = !repeat && shot !== undefined && from !== null && from.shotId !== shot.id;
  // A folder or a name of another shot would put this one's frames in the wrong place.
  const own = otherShot ? null : from;
  const ofShot =
    shot && shotFrameCount(shot) > 0
      ? { start: shot.frameStart, end: shot.frameEnd }
      : { start: "", end: "" };
  const frames = (repeat || !shot ? own?.frames : undefined) ?? ofShot;
  return {
    from,
    otherShot,
    upload: from?.upload ?? [],
    // An agent may have left it out for its own reasons; that is no choice of the person.
    sendCode: from === null || from.sendCode || (!repeat && from.seatId !== null),
    draft: {
      name: own?.name ?? (shot ? `${shot.code} render` : ""),
      command: from?.command ?? "",
      remoteDir: own?.frames?.remoteDir ?? shot?.framesDir ?? "",
      start: String(frames.start),
      end: String(frames.end),
      hours: from ? formatPlain(from.limitSeconds / 3_600) : "8",
    },
  };
}

/** Lines of a text field as paths: no empty ones, no `./`, nothing twice. */
export function pathLines(text: string): string[] {
  const paths = text
    .split("\n")
    .map((line) => line.trim().replaceAll("\\", "/").replace(/^\.\//, "").replace(/\/+$/, ""))
    .filter(Boolean);
  return [...new Set(paths)];
}

/** An absolute path as one inside `root`; null when it lies elsewhere. */
export function pathBelow(root: string, path: string): string | null {
  const plain = (value: string) => value.replaceAll("\\", "/").replace(/\/+$/, "");
  const base = plain(root);
  const target = plain(path);
  return target.startsWith(`${base}/`) ? target.slice(base.length + 1) : null;
}

// ---- Money -----------------------------------------------------------------------------------

/** A price with its tenths of a cent when it has them, so that `$1.385` never reads `$1.38`. */
export function formatPrice(usd: number): string {
  const cents = usd * 100;
  return Math.abs(cents - Math.round(cents)) < 0.005 ? formatUsd(usd) : `$${usd.toFixed(3)}`;
}

/** Rounded up to a whole cent. */
export function ceilCents(usd: number): number {
  return Math.ceil(usd * 100 - 1e-6) / 100;
}

/** `8`, `1.5`: a number for a text field. */
export function formatPlain(value: number): string {
  return String(Math.round(value * 100) / 100);
}

/**
 * A positive number from a text field, with `$` and a decimal comma allowed; null when it is none.
 * `1,000` can mean one or a thousand, so it is none.
 */
export function positiveNumber(text: string, max: number): number | null {
  const typed = text.trim().replace(/^\$/, "");
  if (/,\d{3}$/.test(typed)) return null;
  const plain = typed.replace(",", ".");
  if (!/^\d+(\.\d+)?$/.test(plain)) return null;
  const value = Number(plain);
  return value > 0 && value <= max ? value : null;
}

export const MAX_RENT_HOURS = 24 * 31;
export const MAX_CAP_USD = 100_000;

export interface RentPlan {
  hours: number | null;
  capUsd: number | null;
  /** What the hours cost at this price. */
  hoursUsd: number | null;
  /** The money is used up before the hours are over; after this many hours. */
  usedUpAfterHours: number | null;
}

/** `capText` null follows the hours, so a changed price or time changes it as well. */
export function rentPlan(hourlyUsd: number, hoursText: string, capText: string | null): RentPlan {
  const hours = positiveNumber(hoursText, MAX_RENT_HOURS);
  const hoursUsd = hours === null ? null : ceilCents(hourlyUsd * hours);
  const capUsd = capText === null ? hoursUsd : positiveNumber(capText, MAX_CAP_USD);
  const short = capUsd !== null && hoursUsd !== null && hourlyUsd > 0 && capUsd < hoursUsd;
  return { hours, capUsd, hoursUsd, usedUpAfterHours: short ? capUsd / hourlyUsd : null };
}

/** Lambda keeps no planned end and no limit; CoWork can only warn there. */
export const endsItself = (cloud: StudioCloudId) => cloud !== "lambda";

/**
 * When it ends as planned: after its hours, or earlier once the money is used up, where the
 * provider holds to that. The same rule as in the main process, counted from the request.
 */
export function plannedEndAt(
  rental: Pick<StudioRental, "cloud" | "requestedAt" | "endsAt" | "capUsd" | "hourlyUsd">,
): number {
  if (!endsItself(rental.cloud) || !(rental.hourlyUsd > 0)) return rental.endsAt;
  const usedUpAt = rental.requestedAt + (rental.capUsd / rental.hourlyUsd) * 3_600_000;
  return Math.min(rental.endsAt, usedUpAt);
}

/**
 * Price per hour of machines with a price that CoWork did not rent. Whether they are switched on
 * at their provider is not known here, so they are never added to what rentals cost.
 */
export function addedHourlyUsd(machines: readonly StudioMachine[]): number {
  return machines.reduce(
    (sum, machine) => sum + (machine.rentalId ? 0 : (machine.hourlyUsd ?? 0)),
    0,
  );
}

export const ADDED_PRICE_NOTE =
  "The prices you set in Settings. CoWork OS can't see whether their provider charges them now.";

/** `$4.36/h rented · own machines $1.10/h` for a short place; empty when none has a price. */
export function describeHourly(
  data: Pick<StudioMachinesSnapshot, "machines" | "runningHourlyUsd"> &
    Partial<Pick<StudioMachinesSnapshot, "rentals">>,
): string {
  const added = addedHourlyUsd(data.machines);
  const rented = data.rentals?.some(openPriceUnknown)
    ? "Rental rate unknown"
    : data.runningHourlyUsd > 0
      ? `${formatHourly(data.runningHourlyUsd)} rented`
      : "";
  if (added === 0) return rented;
  const own = formatHourly(added);
  return rented ? `${rented} · own machines ${own}` : `Own machines ${own}`;
}

/** Said wherever the person can agree to it. */
export const END_ON_TIME_LABEL =
  "End it at the planned end, also when nothing was rendered. Files that are only on it are lost.";
export const END_ON_TIME_NOTE =
  "CoWork OS ends it, so keep it open and this computer awake. If a job, an agent or a transfer still works there, it waits for that, warns you and starts nothing new. It waits up to 30 minutes for missing frames or a machine that does not answer.";

/** The providers differ in what happens at the planned end, and it decides what can be lost. */
export function describePlannedEnd(cloud: StudioCloudId, hourlyUsd: number): string {
  switch (cloud) {
    case "lambda":
      return `Lambda does not end it by itself. Keep CoWork OS open for alerts. Billing continues at ${formatPrice(hourlyUsd)} an hour until the machine is terminated.`;
    case "shadeform":
      return "Shadeform ends it at the planned end, or earlier when this amount is used up, even if a render still runs.";
    case "runpod":
      return "Runpod switches it off at the planned end, or earlier when this amount is used up, even if a render still runs. Its disk goes on costing a little until you end the machine.";
  }
}

/** The provider's own console, for looking after a machine without CoWork. */
export function cloudConsoleUrl(cloud: StudioCloudId): string {
  return new URL(STUDIO_CLOUD_KEY_PAGES[cloud]).origin;
}

/** `Lambda 2` when there is a "Lambda 1" already. */
export function freeMachineName(cloud: StudioCloudId, taken: readonly string[]): string {
  const names = new Set(taken.map((name) => name.toLowerCase()));
  for (let number = 1; ; number += 1) {
    const name = `${STUDIO_CLOUD_LABELS[cloud]} ${number}`;
    if (!names.has(name.toLowerCase())) return name;
  }
}

// ---- Offers ----------------------------------------------------------------------------------

export const OFFER_FILTERS = {
  rendering: {
    label: "Rendering",
    hint: "Cards with ray tracing cores. Cycles draws faster on them.",
    test: (offer: StudioOffer) => offer.rayTracing === true,
  },
  simulation: {
    label: "Simulation",
    hint: "Cards with 40 GB of memory or more, for large caches and scenes",
    test: (offer: StudioOffer) => offer.vramGb >= 40,
  },
  cheap: {
    label: "Under $5/h",
    hint: "The price of the whole machine",
    test: (offer: StudioOffer) => offer.hourlyUsd < 5,
  },
} as const;
export type OfferFilter = keyof typeof OFFER_FILTERS;

export interface OfferGroup {
  key: string;
  gpuModel: string;
  vramGb: number;
  rayTracing: boolean | null;
  offers: StudioOffer[];
}

/** One group per card, the cheapest free machine first; what is sold out comes last. */
export function offerGroups(
  offers: readonly StudioOffer[],
  filters: ReadonlySet<OfferFilter>,
): OfferGroup[] {
  const groups = new Map<string, OfferGroup>();
  for (const offer of offers) {
    if (![...filters].every((filter) => OFFER_FILTERS[filter].test(offer))) continue;
    const key = `${offer.gpuModel}/${offer.vramGb}`;
    const group = groups.get(key);
    if (group) {
      group.offers.push(offer);
      group.rayTracing ??= offer.rayTracing;
    } else {
      const { gpuModel, vramGb, rayTracing } = offer;
      groups.set(key, { key, gpuModel, vramGb, rayTracing, offers: [offer] });
    }
  }
  const order = (a: StudioOffer, b: StudioOffer) =>
    Number(b.available) - Number(a.available) || a.hourlyUsd - b.hourlyUsd;
  const sorted = [...groups.values()];
  for (const group of sorted) group.offers.sort(order);
  return sorted.sort((a, b) => order(a.offers[0], b.offers[0]));
}

// ---- Rentals ---------------------------------------------------------------------------------

export const isRentalClosed = (rental: Pick<StudioRental, "state">) =>
  rental.state === "ended" || rental.state === "failed";

export const openPriceUnknown = (rental: StudioRental) =>
  !isRentalClosed(rental) && rentalPriceUnknown(rental);

function startupDetail(cloud: string, startup: StudioRental["startup"]): string {
  if (startup === "address") return `${cloud} prepares the machine and gives it an address.`;
  if (startup === "booting") return "The machine has an address and is booting.";
  if (startup === "connecting")
    return "The machine is up. CoWork OS waits for a steady connection.";
  return `${cloud} prepares the machine.`;
}

/** The state of a rental in words; the sentence says what it means for the money. */
export function describeRental(rental: StudioRental): {
  label: string;
  tone: StudioTone;
  detail: string;
} {
  const cloud = STUDIO_CLOUD_LABELS[rental.cloud];
  const price = `${formatPrice(rental.hourlyUsd)} an hour`;
  const words: Record<StudioRentalState, { label: string; tone: StudioTone; detail: string }> = {
    requested: {
      label: `Asking ${cloud}`,
      tone: "accent",
      detail: `CoWork OS asked ${cloud} once and waits for the answer.`,
    },
    starting: {
      label: "Starting",
      tone: "accent",
      detail: `${startupDetail(cloud, rental.startup)} It may already cost ${price}.`,
    },
    ready: { label: "Rented", tone: "success", detail: `It costs ${price} until you end it.` },
    stopped: {
      label: "Switched off",
      tone: "warning",
      detail: "Its disk still costs money. End the machine once you have your files.",
    },
    ending: {
      label: "Ending",
      tone: "warning",
      detail: `${cloud} has not confirmed the end yet, so it may still cost money.`,
    },
    ended: { label: "Ended", tone: "neutral", detail: "It costs nothing any more." },
    failed: { label: "Not rented", tone: "error", detail: "Nothing runs for this request." },
    unknown: {
      label: "No clear answer",
      tone: "attention",
      detail: `${cloud} gave no clear answer. The machine may exist and may be costing you ${price}. CoWork OS looks for it and does not ask for a second one.`,
    },
  };
  if (openPriceUnknown(rental) && ["starting", "ready", "unknown"].includes(rental.state)) {
    return {
      label: words[rental.state].label,
      tone: "warning",
      detail: `${cloud} has not reported its hourly price. It may already cost money.`,
    };
  }
  return words[rental.state];
}

// ---- Alerts ----------------------------------------------------------------------------------

const LEVELS: Record<StudioAlert["level"], number> = { urgent: 0, warning: 1, info: 2 };

export function alertsInOrder(alerts: readonly StudioAlert[]): StudioAlert[] {
  return [...alerts].sort((a, b) => LEVELS[a.level] - LEVELS[b.level] || b.at - a.at);
}

export type AlertAction =
  /** A machine that ends by itself in a few minutes. */
  | { kind: "keep"; rentalId: string }
  | { kind: "end"; rentalId: string }
  | { kind: "plan"; rentalId: string }
  | { kind: "render"; jobId: string }
  | { kind: "check"; machineId: string }
  /** The person added it, so only they can say where it is now. */
  | { kind: "address"; machineId: string };

/** The one thing to do about an alert; null when reading it is all. */
export function alertAction(
  alert: StudioAlert,
  rentals: readonly StudioRental[],
): AlertAction | null {
  const rental = rentals.find((entry) => entry.id === alert.rentalId);
  const open = rental && !isRentalClosed(rental) && rental.state !== "ending" ? rental : null;
  switch (alert.kind) {
    case "safe_to_end":
      if (!open) return null;
      // With that agreement it is the countdown to the end, without it a hint.
      return { kind: open.endWhenDone ? "keep" : "end", rentalId: open.id };
    case "idle_machine":
    case "rental_unknown":
    case "rental_failed":
      return open && { kind: "end", rentalId: open.id };
    case "rental_ending":
      return open && { kind: open.state === "stopped" ? "end" : "plan", rentalId: open.id };
    case "rental_over_cap":
      return open && { kind: "plan", rentalId: open.id };
    case "job_failed":
    case "job_stalled":
    case "job_slower":
      return alert.jobId ? { kind: "render", jobId: alert.jobId } : null;
    case "machine_unreachable":
      return alert.machineId
        ? { kind: alert.rentalId ? "check" : "address", machineId: alert.machineId }
        : null;
  }
}
