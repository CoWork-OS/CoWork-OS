/**
 * What the crew and the channel say in words, read out of a film's snapshot: whom a message
 * starts, who has messages that wait for the person's click, how messages follow one another,
 * what an agent holds. Pure functions; the rules match electron/studio/crew/wake.ts.
 */
import { markdownToPlainText } from "../../../shared/markdown-plain-text";
import {
  describeHandleProblem,
  STUDIO_FIRST_TASK,
  STUDIO_LIMITS,
  STUDIO_MAC_GPU_CLAIM,
  type StudioMessage,
  type StudioProjectKind,
  type StudioSeat,
  type StudioSeatState,
  type StudioUpdate,
} from "../../../shared/studio";
import { formatCount } from "../../utils/plural";

// ---- Names -----------------------------------------------------------------------------------

export function joinNames(names: readonly string[]): string {
  if (names.length < 2) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** `@opus, @light and 3 others`: at most three parts, so the line stays short. */
export function handleNames(seats: ReadonlyArray<Pick<StudioSeat, "handle">>): string {
  const names = seats.map((seat) => `@${seat.handle}`);
  return names.length <= 3
    ? joinNames(names)
    : joinNames([...names.slice(0, 2), `${names.length - 2} others`]);
}

/** A free handle made from a model's or a program's name: `opus`, `opus-2`. */
export function suggestHandle(name: string, taken: readonly string[]): string {
  const base =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^[^a-z]+/, "")
      .slice(0, STUDIO_LIMITS.handle - 3)
      .replace(/-+$/, "") || "agent";
  for (let copy = 1; ; copy += 1) {
    const handle = copy === 1 ? base : `${base}-${copy}`;
    if (!describeHandleProblem(handle, taken)) return handle;
  }
}

/** Words people call a model by, the more telling ones first: `astra` before `gpt`. */
const MODEL_WORDS =
  "opus sonnet haiku fable astra sol terra luna codex gemini glm grok kimi qwen deepseek mistral minimax llama gpt claude"
    .split(" ")
    .map((word) => [word, new RegExp(`(?<![a-z])${word}(?![a-z])`, "i")] as const);

/** `opus` for "Claude Opus 5.6", `glm` for "glm-5.3"; else the name itself. */
export function shortModelName(name: string): string {
  return MODEL_WORDS.find(([, pattern]) => pattern.test(name))?.[0] ?? name;
}

// ---- Jobs in the crew ------------------------------------------------------------------------

export interface CrewRole {
  id: string;
  label: string;
  handle: string;
  text: string;
}

export const CREW_ROLES: readonly CrewRole[] = [
  {
    id: "scenes",
    label: "Scenes",
    handle: "scenes",
    text: "Scenes: builds the sets, objects and movement, and keeps proportions and scale right.",
  },
  {
    id: "light",
    label: "Light and look",
    handle: "light",
    text: "Light and look: sun, lamps, air and colour, the same from shot to shot.",
  },
  {
    id: "sound",
    label: "Sound",
    handle: "sound",
    text: "Sound: ambience, effects and music, in time with the picture.",
  },
  {
    id: "edit",
    label: "Edit",
    handle: "edit",
    text: "Edit: puts the shots together, sets length and rhythm, and makes the cuts to review.",
  },
  {
    id: "checker",
    label: "Checker",
    handle: "checker",
    text: "Checker: looks at finished frames, compares them with the brief and writes down what is wrong. Changes nothing itself.",
  },
];

/** Puts the line of a job into the text, or takes it out again. Other text stays. */
export function toggleRole(text: string, role: Pick<CrewRole, "text">): string {
  const lines = text.split("\n").filter((line) => line.trim());
  return (
    lines.includes(role.text) ? lines.filter((line) => line !== role.text) : [...lines, role.text]
  ).join("\n");
}

export const hasRole = (text: string, role: Pick<CrewRole, "text">): boolean =>
  text.split("\n").includes(role.text);

// ---- Handing over ----------------------------------------------------------------------------

/** What the lines under and beside a message need to know of an agent. */
export type MessageSeat = Pick<StudioSeat, "id" | "handle" | "color" | "state" | "wakesItself">;

/** It is not in a turn and nothing but the person brings it back. */
const NEEDS_A_START: ReadonlySet<StudioSeatState> = new Set(["new", "stopped", "failed"]);

type Waiting = Pick<
  StudioSeat,
  "waiting" | "wakesItself" | "wakeHold" | "state" | "runtime" | "interrupted"
>;

/**
 * Whether the person's click can hand waiting messages to this agent.
 * none: nothing waits, or the agent takes them by itself. busy: a program on a server takes
 * nothing into a turn that runs; it can read its inbox there. One that was cut off is resumed first.
 */
export function handOverState(seat: Waiting): "none" | "ready" | "busy" {
  if (seat.waiting === 0 || seat.interrupted) return "none";
  if (seat.state === "idle" && seat.wakeHold) return "ready";
  if (seat.wakesItself && !NEEDS_A_START.has(seat.state)) return "none";
  if (seat.runtime.kind === "server" && (seat.state === "working" || seat.state === "offline")) {
    return "busy";
  }
  return "ready";
}

export const seatsToHandOver = (seats: readonly StudioSeat[]): StudioSeat[] =>
  seats.filter((seat) => handOverState(seat) === "ready");

/** When an agent gets a message of the person that is sent now. */
type Arrival = "starts" | "next" | "answered" | "busy" | "away" | "cut";

function arrivalOf(seat: StudioSeat): Arrival {
  if (seat.interrupted) return "cut";
  if (seat.state === "offline") return "away";
  if (seat.state === "needs_you") return "answered";
  if (seat.state !== "working") return "starts";
  return seat.runtime.kind === "server" ? "busy" : "next";
}

const FOR_ONE: Record<Arrival, (name: string) => string> = {
  starts: (name) => `Starts ${name}.`,
  next: (name) => `${name} is working and gets it next.`,
  answered: (name) => `${name} waits for your answer first.`,
  busy: (name) => `${name} is in a turn. The message waits until it is read or you hand it over.`,
  away: (name) => `${name} can't be reached, so the message waits.`,
  cut: (name) => `${name} was interrupted. The message waits until you resume it in Crew.`,
};

/** What sending a message does, before it is sent: who starts, who gets it later, and why. */
export function describeSend(receivers: readonly StudioSeat[]): string {
  if (receivers.length === 0) return "Choose who gets this message.";
  if (receivers.length === 1) return FOR_ONE[arrivalOf(receivers[0])](`@${receivers[0].handle}`);
  const of = (arrival: Arrival) => receivers.filter((seat) => arrivalOf(seat) === arrival);
  const [starts, next, answered, busy, away, cut] = (
    ["starts", "next", "answered", "busy", "away", "cut"] as const
  ).map(of);
  const later = [
    next.length > 0 && `${handleNames(next)} ${next.length === 1 ? "gets" : "get"} it next`,
    answered.length > 0 && `${handleNames(answered)} after your answer`,
    busy.length > 0 && `waits for ${handleNames(busy)}, in a turn`,
    away.length > 0 && `waits for ${handleNames(away)}, not reachable`,
    cut.length > 0 && `waits for ${handleNames(cut)}, interrupted`,
  ].filter((part): part is string => Boolean(part));
  return [
    starts.length > 0 ? `Starts ${handleNames(starts)}.` : "Starts nobody now.",
    ...later.map((part) => `${part.charAt(0).toUpperCase()}${part.slice(1)}.`),
  ].join(" ");
}

/** A message about what an agent wrote: the words first, as a quote. */
export function quoteMessage(quote: string, body: string): string {
  const quoted = quote.split("\n").map((line) => `> ${line}`.trimEnd());
  return `${quoted.join("\n")}\n\n${body}`;
}

/**
 * The line under a message about who has it, or null. What an agent wrote to another one also says
 * that it arrived; for the person's own messages and those to everyone only what waits is said.
 */
export function describeDelivery(
  message: Pick<StudioMessage, "deliveries" | "toEveryone" | "fromSeatId">,
  seats: readonly MessageSeat[],
  paused: boolean,
): string | null {
  const inState = (state: StudioMessage["deliveries"][number]["state"]) =>
    message.deliveries
      .filter((delivery) => delivery.state === state)
      .map((delivery) => seats.find((seat) => seat.id === delivery.seatId))
      .filter((seat): seat is MessageSeat => seat !== undefined);
  const waiting = inState("waiting");
  const forYou = waiting.filter((seat) => !seat.wakesItself || NEEDS_A_START.has(seat.state));
  const held = waiting.filter((seat) => !forYou.includes(seat));
  const lines: string[] = [];
  if (message.fromSeatId !== null && !message.toEveryone) {
    const read = inState("read");
    const delivered = inState("delivered");
    if (read.length > 0) lines.push(`Read by ${handleNames(read)}.`);
    // Not "delivered": that reads as if the agent had not looked at it.
    if (delivered.length > 0) {
      const turn = delivered.length === 1 ? "its turn" : "their turns";
      lines.push(`Handed to ${handleNames(delivered)} with ${turn}.`);
    }
  }
  if (forYou.length > 0) lines.push(`Not handed over to ${handleNames(forYou)} yet.`);
  if (held.length > 0) {
    if (paused && message.fromSeatId !== null) {
      lines.push(`Waits for ${handleNames(held)} until you end the pause.`);
    } else if (message.toEveryone) {
      lines.push(`${handleNames(held)} ${held.length === 1 ? "reads" : "read"} it next turn.`);
    } else {
      lines.push(`Not read by ${handleNames(held)} yet.`);
    }
  }
  return lines.join(" ") || null;
}

/** What an agent did beside writing: `Ran 4 commands, looked at 3 pictures, wrote scene.py`. */
export function describeWork(
  work: Pick<StudioUpdate, "commands" | "reads" | "pages" | "files" | "pictures">,
): string | null {
  // One in the text is there to be seen, and is often counted where it was made.
  const pictures = work.pictures.filter((picture) => !picture.inText);
  const seen = pictures.filter((picture) => picture.seen).length;
  const made = pictures.length - seen;
  const files =
    work.files.length <= 3
      ? joinNames(work.files)
      : joinNames([...work.files.slice(0, 2), `${work.files.length - 2} more files`]);
  const parts = [
    work.commands > 0 && `ran ${formatCount(work.commands, "command")}`,
    work.reads > 0 && `read ${formatCount(work.reads, "file")}`,
    work.pages > 0 && `took ${formatCount(work.pages, "step")} on the web`,
    seen > 0 && `looked at ${formatCount(seen, "picture")}`,
    made > 0 && `made ${formatCount(made, "picture")}`,
    files && `wrote ${files}`,
  ].filter((part): part is string => Boolean(part));
  const line = parts.join(", ");
  return line ? `${line.charAt(0).toUpperCase()}${line.slice(1)}` : null;
}

// ---- The channel -----------------------------------------------------------------------------

/** Messages the person is done with although no answer was written (settled-messages.ts). */
export interface SettledMessages {
  /** Everything up to the message with this number. */
  upTo: number;
  /** Single later ones. */
  ids: readonly string[];
}

/**
 * Messages to the person that still wait: no later message went to their agent or to everyone,
 * and the person did not mark them as done. A notice of the Studio is settled by anything the
 * person wrote after it.
 */
export function openQuestions(
  messages: readonly StudioMessage[],
  done: SettledMessages = { upTo: 0, ids: [] },
): Set<string> {
  const open = new Set<string>();
  const answered = new Set<string>();
  let everyone = false;
  let wrote = false;
  // From the newest one back: an answer counts for everything its agent asked before.
  for (const message of [...messages].sort((a, b) => b.seq - a.seq)) {
    if (message.kind === "message" && message.fromSeatId === null) {
      wrote = true;
      everyone ||= message.toEveryone;
      for (const seatId of message.toSeatIds) answered.add(seatId);
    } else if (message.forDirector) {
      const settled =
        message.fromSeatId === null ? wrote : everyone || answered.has(message.fromSeatId);
      if (!settled && message.seq > done.upTo && !done.ids.includes(message.id)) {
        open.add(message.id);
      }
    }
  }
  return open;
}

export interface Receivers {
  everyone: boolean;
  seatIds: string[];
}

/** Those of them that are still in the crew, or null when nobody is left. */
export function presentReceivers(
  receivers: Receivers,
  seats: ReadonlyArray<Pick<StudioSeat, "id">>,
): Receivers | null {
  if (receivers.everyone) return receivers;
  const seatIds = receivers.seatIds.filter((id) => seats.some((seat) => seat.id === id));
  return seatIds.length > 0 ? { everyone: false, seatIds } : null;
}

/**
 * Whom the person wrote to last; at first everyone. Null when that is not known: the message is
 * further back than those at hand, or its agents left. Then the person has to choose, because a
 * message to everyone starts a turn of every agent.
 */
export function lastReceivers(
  messages: readonly StudioMessage[],
  seats: ReadonlyArray<Pick<StudioSeat, "id">>,
): Receivers | null {
  const mine = [...messages]
    .reverse()
    .find(
      (message) =>
        (message.kind === "message" || message.kind === "review") && message.fromSeatId === null,
    );
  if (mine) return presentReceivers({ everyone: mine.toEveryone, seatIds: mine.toSeatIds }, seats);
  return messages.length < STUDIO_LIMITS.messagesShown ? { everyone: true, seatIds: [] } : null;
}

export interface ChannelHistory {
  /** The newest messages, as the film's snapshot holds them. */
  newest: readonly StudioMessage[];
  /** Those before them, without a hole between the two. */
  earlier: readonly StudioMessage[];
  /** There is nothing before `earlier`. */
  atStart: boolean;
}

/**
 * The history with a newer snapshot. Messages that left the snapshot stay in the list, so that
 * nothing disappears while reading. When more came than one snapshot holds, such as overnight in
 * a hidden window, the old ones would stand right before the new ones with the rest missing in
 * silence; then they are dropped and read again on request.
 */
export function withNewest(
  history: ChannelHistory,
  newest: readonly StudioMessage[],
): ChannelHistory {
  const first = newest[0]?.seq ?? Number.POSITIVE_INFINITY;
  const left = history.newest.filter((message) => message.seq < first);
  const last = history.newest.at(-1);
  if (last && newest.length > 0 && last.seq + 1 < first) {
    return { newest, earlier: [], atStart: false };
  }
  return {
    ...history,
    newest,
    earlier: left.length > 0 ? [...history.earlier, ...left] : history.earlier,
  };
}

/** The history with messages read before the one numbered `beforeSeq`; none means the start. */
export function withOlder(
  history: ChannelHistory,
  found: readonly StudioMessage[],
  beforeSeq: number,
): ChannelHistory {
  // The list began anew while they were read; they would not fit in front of it.
  if ((history.earlier[0] ?? history.newest[0])?.seq !== beforeSeq) return history;
  const older = found.filter((message) => message.seq < beforeSeq).sort((a, b) => a.seq - b.seq);
  if (older.length === 0) return { ...history, atStart: true };
  return { ...history, earlier: [...older, ...history.earlier] };
}

export type ChannelRow =
  | { kind: "day"; key: string; at: number }
  /** `follows`: the same writer goes on, so its name is not repeated. */
  | { kind: "message"; key: string; message: StudioMessage; follows: boolean }
  /** Notices of the Studio in a row, two or more, that ask nothing of the person. */
  | { kind: "notices"; key: string; messages: StudioMessage[] };

const TOGETHER_MS = 5 * 60_000;

const dayOf = (at: number) => new Date(at).toDateString();

function goesOn(before: StudioMessage, message: StudioMessage): boolean {
  return (
    before.kind === "message" &&
    message.kind === "message" &&
    before.fromSeatId === message.fromSeatId &&
    before.toEveryone === message.toEveryone &&
    before.forDirector === message.forDirector &&
    before.shotId === message.shotId &&
    message.replyToId === undefined &&
    before.toSeatIds.join() === message.toSeatIds.join() &&
    message.createdAt - before.createdAt < TOGETHER_MS
  );
}

/** A failed job and anything else for the person is `forDirector`: it always stands by itself. */
const canFold = (message: StudioMessage) => message.kind === "system" && !message.forDirector;

/** The words of `jobEndNotice` in electron/studio/crew/message-text.ts; a test compares them. */
const JOB_OVER = /^The (?:render|job) ".*" on .* is over\./;

/** `8 jobs finished`, `8 jobs finished, 2 other notices`, `3 notices`. */
export function describeNotices(messages: readonly Pick<StudioMessage, "body">[]): string {
  const jobs = messages.filter(({ body }) => JOB_OVER.test(body)).length;
  const others = messages.length - jobs;
  if (jobs === 0) return formatCount(others, "notice");
  const finished = `${formatCount(jobs, "job")} finished`;
  return others === 0 ? finished : `${finished}, ${formatCount(others, "other notice")}`;
}

/** Messages with a line where a new day begins. Notices that follow one another are one row. */
export function channelRows(messages: readonly StudioMessage[]): ChannelRow[] {
  const rows: ChannelRow[] = [];
  let before: StudioMessage | null = null;
  for (const message of messages) {
    const newDay = !before || dayOf(before.createdAt) !== dayOf(message.createdAt);
    if (newDay) rows.push({ kind: "day", key: `day-${message.id}`, at: message.createdAt });
    const last = rows.at(-1);
    if (canFold(message) && last?.kind === "notices") {
      last.messages.push(message);
      before = message;
      continue;
    }
    if (canFold(message) && last?.kind === "message" && canFold(last.message)) {
      rows[rows.length - 1] = { kind: "notices", key: last.key, messages: [last.message, message] };
      before = message;
      continue;
    }
    rows.push({
      kind: "message",
      key: message.id,
      message,
      follows: !newDay && before !== null && goesOn(before, message),
    });
    before = message;
  }
  return rows;
}

/** `Today`, `Yesterday`, `Saturday 27 December`, with the year when it is another one. */
export function formatDay(at: number, now: number): string {
  if (dayOf(at) === dayOf(now)) return "Today";
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  if (dayOf(at) === yesterday.toDateString()) return "Yesterday";
  const sameYear = new Date(at).getFullYear() === new Date(now).getFullYear();
  return new Date(at)
    .toLocaleDateString("en-GB", {
      weekday: "long",
      day: "numeric",
      month: "long",
      ...(sameYear ? {} : { year: "numeric" }),
    })
    .replace(",", "");
}

/** Flatten markup before shortening it, so a cut can't expose its opening markers. */
export function messagePreview(text: string, length: number): string {
  const line = markdownToPlainText(text).replace(/\s+/g, " ").trim();
  return line.length > length ? line.slice(0, length).trimEnd() + "…" : line;
}

export type MessagePiece = {
  kind: "text" | "code" | "block" | "link" | "mention";
  text: string;
};

const PIECES =
  /```(?:[a-z0-9+-]*\n)?([\s\S]*?)```|`([^`\n]+)`|(https?:\/\/[^\s<>"'`]+)|(?<![\w@/.])@([a-z][a-z0-9-]*)/g;

/** Code, links and names of the crew in a message. Everything else stays plain text. */
export function messagePieces(text: string, handles: ReadonlySet<string>): MessagePiece[] {
  const pieces: MessagePiece[] = [];
  let end = 0;
  const add = (kind: MessagePiece["kind"], from: number, to: number, value: string) => {
    if (from > end) pieces.push({ kind: "text", text: text.slice(end, from) });
    pieces.push({ kind, text: value });
    end = to;
  };
  for (const match of text.matchAll(PIECES)) {
    const [whole, block, code, link, mention] = match;
    const at = match.index;
    if (block !== undefined) add("block", at, at + whole.length, block.replace(/\n$/, ""));
    else if (code !== undefined) add("code", at, at + whole.length, code);
    else if (link !== undefined) {
      // A full stop or bracket after an address belongs to the sentence.
      const address = link.replace(/[.,;:!?)\]}]+$/, "");
      add("link", at, at + address.length, address);
    } else if (mention !== undefined && handles.has(mention)) {
      add("mention", at, at + whole.length, whole);
    }
  }
  if (end < text.length) pieces.push({ kind: "text", text: text.slice(end) });
  return pieces;
}

/** The name being typed at the caret: `@li|` gives `li` and the place of its @. */
export function mentionAt(text: string, caret: number): { query: string; from: number } | null {
  const match = /(?:^|[\s(])@([a-z0-9-]*)$/i.exec(text.slice(0, caret));
  return match ? { query: match[1].toLowerCase(), from: caret - match[1].length - 1 } : null;
}

/** Only names stand before this place, so the message is addressed and not just mentions. */
export const isAddress = (before: string): boolean =>
  /^(?:\s*@[a-z0-9-]+[\s,]*)*\s*$/i.test(before);

/** The names a text begins with, each once: "@opus, @light and look" gives opus and light. */
export function addressedHandles(text: string): string[] {
  const start = /^\s*(?:@[a-z0-9-]+(?:[\s,:]+|$)(?:and\s+(?=@))?)+/i.exec(text)?.[0] ?? "";
  return [
    ...new Set([...start.matchAll(/@([a-z0-9-]+)/gi)].map((match) => match[1].toLowerCase())),
  ];
}

/** Agents of the crew named in a text, in the crew's order. Names in code and links don't count. */
function namedSeats(text: string, seats: readonly StudioSeat[]): StudioSeat[] {
  const handles = new Set(seats.map((seat) => seat.handle));
  const named = new Set(
    messagePieces(text.toLowerCase(), handles)
      .filter((piece) => piece.kind === "mention")
      .map((piece) => piece.text.slice(1)),
  );
  return seats.filter((seat) => named.has(seat.handle));
}

/** What an edit put into the text, also in place of something else. */
function insertedText(before: string, after: string): string {
  let start = 0;
  while (start < before.length && before[start] === after[start]) start += 1;
  let end = 0;
  const most = Math.min(before.length, after.length) - start;
  while (end < most && before.at(-1 - end) === after.at(-1 - end)) end += 1;
  return after.slice(start, after.length - end);
}

interface ReceiverChoice {
  now: Receivers;
  /** The person chose them with the buttons. Names in the text then only add agents. */
  chosen: boolean;
  seats: readonly StudioSeat[];
}

const addReceivers = (now: Receivers, added: readonly StudioSeat[]): Receivers =>
  now.everyone
    ? now
    : { everyone: false, seatIds: [...new Set([...now.seatIds, ...added.map((seat) => seat.id)])] };

/**
 * Who gets the message once `seat` was named behind `before`. A name at the start says who the
 * message is for, in place of whom the last one went to. Any other name adds its agent.
 */
export function receiversWithName(
  { now, chosen, seats }: ReceiverChoice,
  seat: StudioSeat,
  before: string,
): Receivers {
  if (chosen || !isAddress(before)) return addReceivers(now, [seat]);
  return addReceivers({ everyone: false, seatIds: [] }, [...namedSeats(before, seats), seat]);
}

/** Who gets the message after its text was typed on, pasted into or replaced as a whole. */
export function receiversAfterEdit(
  choice: ReceiverChoice,
  before: string,
  after: string,
  caret: number,
): Receivers {
  const { now, chosen, seats } = choice;
  const inserted = insertedText(before, after);
  if (inserted.length <= 1) {
    // A name typed to its end counts like one from the list.
    const ended = after.length > before.length && /[\s,.:;!?)]/.test(after[caret - 1] ?? "");
    const typed = ended ? mentionAt(after, caret - 1) : null;
    const seat = typed && seats.find((entry) => entry.handle === typed.query);
    return typed && seat ? receiversWithName(choice, seat, after.slice(0, typed.from)) : now;
  }
  const old = new Set(namedSeats(before, seats));
  const added = namedSeats(after, seats).filter((seat) => !old.has(seat));
  const start = addressedHandles(after);
  if (chosen || !added.some((seat) => start.includes(seat.handle))) return addReceivers(now, added);
  const addressed = seats.filter((seat) => start.includes(seat.handle));
  return addReceivers({ everyone: false, seatIds: [] }, [...addressed, ...added]);
}

/** "@light is named, but does not get this message." Empty when everybody named gets it. */
export function describeLeftOut(
  text: string,
  seats: readonly StudioSeat[],
  receivers: readonly StudioSeat[],
): string {
  const left = namedSeats(text, seats).filter((seat) => !receivers.includes(seat));
  if (left.length === 0) return "";
  return `${handleNames(left)} ${left.length === 1 ? "is named, but does" : "are named, but do"} not get this message.`;
}

// ---- Reservations ----------------------------------------------------------------------------

/** `shot:s3` as "s3", `path:src/scene.py` as "src/scene.py", `mac-gpu` in words. */
export function claimName(target: string, kind: StudioProjectKind = "film"): string {
  if (target === STUDIO_MAC_GPU_CLAIM) return "This computer's graphics card";
  if (target.startsWith("item:")) return "Work " + target.slice(5);
  const name = target.replace(/^(?:shot|path):/, "");
  return name || (kind === "film" ? "The whole film folder" : "The whole project folder");
}

/** An agent's first turn begins with the film and the rules of the crew; the task comes last. */
export function splitPrompt(prompt: string): { briefing: string | null; task: string } {
  const at = prompt.startsWith("You are @") ? prompt.indexOf(STUDIO_FIRST_TASK) : -1;
  if (at < 0) return { briefing: null, task: prompt };
  return { briefing: prompt.slice(0, at), task: prompt.slice(at + STUDIO_FIRST_TASK.length) };
}
