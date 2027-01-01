/**
 * When a message moves on to an agent, as rules without a clock, a database or a session.
 *
 * A message can reach an agent in three ways: it is waiting inside `studio_wait`, the Studio
 * starts a turn for it (agents on an API key, and those on the person's own sign-in or plan where
 * they allowed that for the project), or the person starts one. The limits here keep two agents
 * from starting one another for ever, which costs money or uses up a plan while nobody looks.
 */
import { STUDIO_LIMITS, type StudioSeatState } from "../../../shared/studio";
import type { UnreadMessage } from "../contracts";

/** Several messages that arrive close together become one turn. */
export const WAKE_DEBOUNCE_MS = 2_000;
export const WAKE_WINDOW_MS = 60 * 60_000;
/**
 * Agents that talk through `studio_wait` start nothing: their turns already run. They may go on
 * for longer than agents that start one another, but not without an end either.
 */
export const WAIT_HOPS = STUDIO_LIMITS.wakeHops * 4;

export type RuledMessage = Pick<
  UnreadMessage,
  "kind" | "fromSeatId" | "toEveryone" | "hop" | "seq"
>;

export type HoldReason =
  /** The film is paused. */
  | "paused"
  /** Too many agent messages in a row without the person. */
  | "hops"
  /** Too many turns in an hour. */
  | "rate"
  /** Runs on the person's own sign-in, and the project leaves starting a turn to the person. */
  | "person_only"
  /** In a turn. Put into its session now, a message would not be found by `studio_wait`. */
  | "working"
  /** Stopped, failed or out of reach: the person decides whether it goes on. */
  | "not_ready"
  /** It asked the person something. An agent's message must not pass for the answer. */
  | "needs_you";

export function isFromAgent(message: Pick<RuledMessage, "kind" | "fromSeatId">): boolean {
  return message.kind === "message" && message.fromSeatId !== null;
}

/** The count a new message gets. `taken` belongs to the newest message its writer was given. */
export function nextHop(taken: number | null): number {
  return (taken ?? 0) + 1;
}

/**
 * The count an agent goes on with. A line of CoWork about the end of a render decides only when
 * nothing else came: it must not give a chain of agents' messages a new beginning.
 */
export function hopOfNewest(
  messages: readonly Pick<RuledMessage, "kind" | "hop" | "seq">[],
): number {
  const written = messages.filter((message) => message.kind !== "system");
  let newest: Pick<RuledMessage, "hop" | "seq"> | undefined;
  for (const message of written.length > 0 ? written : messages) {
    if (!newest || message.seq > newest.seq) newest = message;
  }
  return newest?.hop ?? 0;
}

/** A message to every agent is news; it is read in the next turn and starts none. */
export function asksForTurn(message: RuledMessage): boolean {
  return !isFromAgent(message) || !message.toEveryone;
}

function withinHops(message: RuledMessage, paused: boolean, limit: number): boolean {
  if (isFromAgent(message)) return !paused && message.hop <= limit;
  // An agent that starts a render at the end of every turn is started by its end every time.
  return message.kind !== "system" || message.hop <= WAIT_HOPS;
}

/** Only this message can justify an automatic turn when the backlog needs several batches. */
export function canStartTurn(message: RuledMessage): boolean {
  return asksForTurn(message) && withinHops(message, false, STUDIO_LIMITS.wakeHops);
}

/** What an agent gets inside its turn, from `studio_wait` or its inbox. */
export function readyForWaiter<T extends RuledMessage>(messages: readonly T[], paused: boolean) {
  return messages.filter((message) => withinHops(message, paused, WAIT_HOPS));
}

/** Why an agent gets nothing inside its turn although something is there for it. */
export function heldFromWaiter(
  messages: readonly RuledMessage[],
  paused: boolean,
): "paused" | "hops" | null {
  if (messages.length === 0 || readyForWaiter(messages, paused).length > 0) return null;
  return paused ? "paused" : "hops";
}

export type WakeDecision<T> =
  /** Start a turn with these messages. */
  | { wake: T[] }
  /** Leave them. Without a reason there is simply nothing to start a turn for. */
  | { wake: null; reason?: HoldReason };

export function decideWake<T extends RuledMessage>(input: {
  wakesItself: boolean;
  state: StudioSeatState;
  paused: boolean;
  /** Turns the Studio started for this agent within the last hour. */
  wakesLastHour: number;
  waiting: readonly T[];
}): WakeDecision<T> {
  if (!input.waiting.some(asksForTurn)) return { wake: null };
  if (!input.wakesItself) return { wake: null, reason: "person_only" };
  if (input.state === "needs_you") return { wake: null, reason: "needs_you" };
  if (input.state === "working") return { wake: null, reason: "working" };
  if (input.state !== "idle" && input.state !== "new") return { wake: null, reason: "not_ready" };
  if (input.paused) return { wake: null, reason: "paused" };
  const starts = input.waiting.some(canStartTurn);
  if (!starts) return { wake: null, reason: "hops" };
  if (input.wakesLastHour >= STUDIO_LIMITS.wakesPerHour) return { wake: null, reason: "rate" };
  // Everything that waits goes along, also a message that was held: the count goes on from the
  // newest one, so an old one in the same turn starts no endless chain.
  return { wake: [...input.waiting] };
}

/** The one line the person reads when messages stop moving; null when nothing needs saying. */
export function holdNotice(
  reason: HoldReason,
  handle: string,
): { body: string; forDirector: boolean } | null {
  switch (reason) {
    case "hops":
      return {
        body: `The agents started one another many times without you, so the next message for @${handle} waits. Write to @${handle} to let them go on.`,
        forDirector: true,
      };
    case "rate":
      return {
        body: `@${handle} was started ${STUDIO_LIMITS.wakesPerHour} times in an hour, which is the limit. Its messages wait until the hour has passed, or until you write to it.`,
        forDirector: false,
      };
    case "paused":
      return {
        body: "The crew is paused. Messages between agents wait until you let it go on.",
        forDirector: false,
      };
    default:
      return null;
  }
}

/** What the writer of a message is told about one receiver, so that it does not wait in vain. */
export function describeDelivery(input: {
  handle: string;
  wakesItself: boolean;
  state: StudioSeatState;
  waitsNow: boolean;
  toEveryone: boolean;
  paused: boolean;
  hop: number;
  wakesLastHour?: number | null;
}): string {
  const who = `@${input.handle}`;
  if (input.paused) return `${who} has a message waiting. Automatic delivery is paused.`;
  if (input.waitsNow && input.hop <= WAIT_HOPS) return `${who} is waiting and gets it now.`;
  if (input.state === "stopped" || input.state === "failed" || input.state === "offline") {
    return `${who} is ${input.state} and gets it when the director starts it again.`;
  }
  if (input.state === "needs_you") {
    return `${who} waits for the director and gets it after that.`;
  }
  if (!input.wakesItself) {
    return input.state === "working"
      ? `${who} is working and sees it when it reads its inbox.`
      : `${who} gets it when the director starts its next turn.`;
  }
  if (input.wakesLastHour === null) return `${who} has a message waiting.`;
  if (!input.toEveryone && (input.wakesLastHour ?? 0) >= STUDIO_LIMITS.wakesPerHour) {
    return input.state === "working"
      ? `${who} can read it now. The hourly limit prevents another automatic turn for now.`
      : `${who} reached the hourly limit. It waits for the owner to hand over or a slot to open.`;
  }
  if (input.state === "working") {
    return input.toEveryone || input.hop > STUDIO_LIMITS.wakeHops
      ? `${who} is working and sees it when it reads its inbox.`
      : `${who} is working and sees it in its inbox, or right after this turn.`;
  }
  if (input.toEveryone) return `${who} reads it in its next turn.`;
  if (input.hop > STUDIO_LIMITS.wakeHops) {
    return `${who} gets it after the director steps in: agents have passed ${STUDIO_LIMITS.wakeHops} messages without the director.`;
  }
  return `${who} starts with it in a moment.`;
}
