/**
 * Rental cards: the question before a session rents a GPU machine or gets more money for one. The
 * main process fills the card from the provider's offer and its own sums, never from the agent's
 * text; only `reason` is the agent's, and the card shows it in quotes. It is presentation only:
 * the buttons answer with the approval's own labels, and nothing on the card orders anything.
 */
export type ApprovalRentalKind = "rent" | "extend";

/** What the tool passes to the approval, and what the card draws. */
export interface ApprovalRentalCard {
  kind: ApprovalRentalKind;
  /** The name the machine gets, or has. */
  name: string;
  /** Such as "4 × RTX A6000". */
  machine: string;
  /** The provider as the person knows it, such as "Lambda". */
  cloud: string;
  region: string;
  hourlyUsd: number;
  /** Time and cost of the work with start and set-up, by the agent's estimate of the work. */
  estimateMinutes?: number;
  estimateUsd?: number;
  /** The most it may spend; CoWork OS ends the machine before it is used up. */
  budgetUsd: number;
  /** For more money: the budget until now, and what is spent. */
  previousBudgetUsd?: number;
  spentUsd?: number;
  /** From the order to the budget stop. The clock starts with the answer, not with the question. */
  runsMs?: number;
  /** The budget stop of a machine that runs already. */
  stopsAt?: number;
  /** An existing disk of the account that is attached, and stays. */
  disk?: string;
  /** Name of the SSH key, never a path or the key. */
  sshKey?: string;
  /** False: the provider ends nothing itself, so CoWork OS has to be open to end it. */
  endsItself: boolean;
  /** The price that was shown before and went up since. */
  previousHourlyUsd?: number;
  /** The agent's own words for how it estimated the time. Shown in quotes, never used. */
  reason?: string;
}

const MAX_TEXT = 120;
const MAX_REASON = 400;
/** Control and invisible formatting characters, which could make one name read as another. */
const HIDDEN_CHARS = /[\p{Cc}\p{Cf}]/gu;

/** `$4.36`, and `$0.7525` for a price that is no whole number of cents. */
export function rentalUsd(usd: number): string {
  const cents = Math.round(usd * 100) / 100;
  return `$${Math.abs(cents - usd) < 0.00005 ? usd.toFixed(2) : usd.toFixed(4)}`;
}

function line(value: unknown, max = MAX_TEXT): string {
  if (typeof value !== "string") return "";
  const clean = value.replace(/\s+/g, " ").replace(HIDDEN_CHARS, "").trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

const amount = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;

/** Cleans a request from a tool, or a card that crossed a process boundary. */
export function normalizeApprovalRentalCard(value: unknown): ApprovalRentalCard | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const card = value as Record<string, unknown>;
  const { kind } = card;
  const name = line(card.name);
  const machine = line(card.machine);
  const cloud = line(card.cloud);
  const hourlyUsd = amount(card.hourlyUsd);
  const budgetUsd = amount(card.budgetUsd);
  if ((kind !== "rent" && kind !== "extend") || !name || !machine || !cloud) return undefined;
  if (hourlyUsd === undefined || budgetUsd === undefined) return undefined;
  const numbers = {
    estimateMinutes: amount(card.estimateMinutes),
    estimateUsd: amount(card.estimateUsd),
    previousBudgetUsd: amount(card.previousBudgetUsd),
    spentUsd: amount(card.spentUsd),
    runsMs: amount(card.runsMs),
    stopsAt: amount(card.stopsAt),
    previousHourlyUsd: amount(card.previousHourlyUsd),
  };
  const texts = {
    disk: line(card.disk),
    sshKey: line(card.sshKey),
    reason: line(card.reason, MAX_REASON),
  };
  return {
    kind,
    name,
    machine,
    cloud,
    region: line(card.region),
    hourlyUsd,
    budgetUsd,
    // Without a clear yes the card warns.
    endsItself: card.endsItself === true,
    ...Object.fromEntries(Object.entries(numbers).filter(([, number]) => number !== undefined)),
    ...Object.fromEntries(Object.entries(texts).filter(([, text]) => text)),
  };
}

export function rentalCardTitle(card: ApprovalRentalCard): string {
  return card.kind === "rent"
    ? `Rent ${card.machine} at ${card.cloud}?`
    : `Raise the budget of ${card.name}?`;
}

export function rentalCardAllowLabel(card: ApprovalRentalCard): string {
  return `${card.kind === "rent" ? "Rent for up to" : "Raise to"} ${rentalUsd(card.budgetUsd)}`;
}

/** `5 h 20 min`, `45 min` or `2 d 3 h`. */
export function rentalDuration(minutes: number): string {
  const whole = Math.max(0, Math.round(minutes));
  const days = Math.floor(whole / 1440);
  const hours = Math.floor((whole % 1440) / 60);
  const rest = whole % 60;
  const parts = days
    ? [`${days} d`, hours ? `${hours} h` : ""]
    : [hours ? `${hours} h` : "", rest || !hours ? `${rest} min` : ""];
  return parts.filter(Boolean).join(" ");
}

/** When the budget ends the machine. An open question moves it: the clock starts with the yes. */
export function rentalStopAt(card: ApprovalRentalCard, now: number): number | undefined {
  return card.stopsAt ?? (card.runsMs === undefined ? undefined : now + card.runsMs);
}

/** What the person should know about the limit before saying yes. */
export function rentalCardNotes(card: ApprovalRentalCard): string[] {
  return [
    card.endsItself
      ? `CoWork OS ends the machine before the budget is used up. ${card.cloud} ends it too if CoWork OS is closed.`
      : `CoWork OS ends the machine before the budget is used up. ${card.cloud} doesn't do that itself, so keep CoWork OS open and this computer awake until the machine is ended.`,
    "Tax and what you already pay for storage are not included.",
  ];
}

/** The same facts as text, for places that show no card. */
export function rentalCardSummary(card: ApprovalRentalCard): string {
  const facts = [
    `${card.machine} at ${card.cloud}${card.region ? `, ${card.region}` : ""}, ${rentalUsd(card.hourlyUsd)} an hour`,
    card.estimateUsd !== undefined && card.estimateMinutes !== undefined
      ? `estimate ${rentalUsd(card.estimateUsd)} for ${rentalDuration(card.estimateMinutes)}`
      : "",
    `budget ${rentalUsd(card.budgetUsd)}`,
    card.disk ? `disk ${card.disk}` : "",
    card.sshKey ? `SSH key ${card.sshKey}` : "",
  ];
  return `${facts.filter(Boolean).join("; ")}. ${rentalCardNotes(card).join(" ")}`;
}
