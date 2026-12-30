/**
 * The approval for an email, drawn as the email: recipients, subject and message in fields of
 * their own, so text inside the message cannot pass for a recipient. The main process builds it
 * from the reviewed message (`src/electron/agent/approval-email-card.ts`). Nothing is shortened
 * without saying how much is left out. Presentation only, like the calendar card in
 * `approval-action-card.ts`.
 */

/** Below the 200 items and 60,000 characters that stored task events keep of a list or text. */
export const EMAIL_CARD_MAX_ITEMS = 100;
export const EMAIL_CARD_MAX_LIST_CHARS = 10_000;
export const EMAIL_CARD_MAX_MESSAGE_CHARS = 20_000;
export const EMAIL_CARD_MAX_ITEM_CHARS = 400;
export const EMAIL_CARD_MAX_SUBJECT_CHARS = 1_000;
export const EMAIL_CARD_MAX_TEXTS = 4;
const MAX_NOTES = 12;

const OPERATIONS = [
  "send",
  "reply",
  "forward",
  "send_draft",
  "create_draft",
  "update_draft",
] as const;

/** Items to show, and how many more there are. */
export type EmailCardList = { items: string[]; omitted: number };

export type EmailCardText = { label: string; text: string; omittedChars: number };

export type ApprovalEmailCard = {
  kind: "email";
  /** `mailbox` is CoWork's own inbox, which can hold accounts of several mail services. */
  provider: "gmail" | "mailbox";
  operation: (typeof OPERATIONS)[number];
  /** Missing when the recipients could not be read; an empty list means there are none. */
  to?: EmailCardList;
  cc: EmailCardList;
  bcc: EmailCardList;
  /** Set only for a message given as source, which can name another sender or reply address. */
  from?: EmailCardList;
  replyTo?: EmailCardList;
  /** Missing when it could not be read. */
  subject?: string;
  texts: EmailCardText[];
  attachments: EmailCardList;
  /** What could not be shown, in words. */
  notes: string[];
};

// Built from escaped strings: as literals, the formatter turns the escapes into the invisible
// characters themselves.
const CONTROLS = "\\u0000-\\u0008\\u000b-\\u001f\\u007f-\\u009f\\u202a-\\u202e\\u2066-\\u2069";
const HIDDEN_IN_TEXT = new RegExp(`[${CONTROLS}]`, "g");
const INVISIBLE = "\\u00ad\\u061c\\u180e\\u200b\\u200e\\u200f\\u2060-\\u2064\\ufeff";
// Other scripts and emoji need joiners between their characters; an address in ASCII does not.
const JOINER = "[\\u200c\\u200d]";
const HIDDEN_IN_LINE = new RegExp(
  `[${CONTROLS}${INVISIBLE}]|(?<=^|[\\u0000-\\u007f])${JOINER}|${JOINER}(?=$|[\\u0000-\\u007f])`,
  "g",
);

/** Characters that hide or reorder text are written out, such as [U+202E]. */
function writeOut(character: string): string {
  return `[U+${character.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}]`;
}

/**
 * One line of text. A very long one keeps its start and end, because an address stands at the end
 * of a recipient, and says in the middle how much is missing.
 */
export function emailCardLine(value: string, max: number): string {
  const clean = value.replace(/\s+/g, " ").trim().replace(HIDDEN_IN_LINE, writeOut);
  if (clean.length <= max) return clean;
  const side = Math.floor((max - 60) / 2);
  const left = clean.length - side * 2;
  return `${clean.slice(0, side)} … ${left.toLocaleString("en-US")} characters left out … ${clean.slice(-side)}`;
}

export function emailCardList(values: readonly string[], alreadyOmitted = 0): EmailCardList {
  const lines = values
    .map((value) => emailCardLine(value, EMAIL_CARD_MAX_ITEM_CHARS))
    .filter(Boolean);
  const items: string[] = [];
  let chars = 0;
  for (const line of lines) {
    chars += line.length;
    if (items.length >= EMAIL_CARD_MAX_ITEMS || chars > EMAIL_CARD_MAX_LIST_CHARS) break;
    items.push(line);
  }
  return { items, omitted: lines.length - items.length + alreadyOmitted };
}

/** The message texts, which share one limit so a stored card stays within its size. */
export function emailCardTexts(
  texts: ReadonlyArray<{ label: string; text: string; omittedChars?: number }>,
): EmailCardText[] {
  let room = EMAIL_CARD_MAX_MESSAGE_CHARS;
  return texts.slice(0, EMAIL_CARD_MAX_TEXTS).map(({ label, text, omittedChars = 0 }) => {
    const content = text.replace(/\r\n?/g, "\n").replace(HIDDEN_IN_TEXT, writeOut);
    const shown = content.slice(0, room);
    room -= shown.length;
    return {
      label: emailCardLine(label, 80),
      text: shown,
      omittedChars: content.length - shown.length + omittedChars,
    };
  });
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function count(value: unknown): number {
  return Number.isSafeInteger(value) && (value as number) > 0 ? (value as number) : 0;
}

/** Checks a stored list. An entry that is not text counts as left out instead of disappearing. */
function normalizeList(value: unknown): EmailCardList | undefined {
  const list = record(value);
  if (!list || !Array.isArray(list.items)) return undefined;
  const items = list.items.filter((item): item is string => typeof item === "string");
  return emailCardList(items, count(list.omitted) + list.items.length - items.length);
}

/** Revalidates a card that crossed a process boundary (stored questions, event payloads). */
export function normalizeApprovalEmailCard(value: unknown): ApprovalEmailCard | undefined {
  const card = record(value);
  if (!card || card.kind !== "email") return undefined;
  if (card.provider !== "gmail" && card.provider !== "mailbox") return undefined;
  const operation = OPERATIONS.find((name) => name === card.operation);
  const cc = normalizeList(card.cc);
  const bcc = normalizeList(card.bcc);
  const attachments = normalizeList(card.attachments);
  if (!operation || !cc || !bcc || !attachments) return undefined;
  if (!Array.isArray(card.texts) || !Array.isArray(card.notes)) return undefined;
  const texts = card.texts.map((entry) => {
    const { label, text, omittedChars } = record(entry) ?? {};
    return typeof label === "string" && typeof text === "string"
      ? { label, text, omittedChars: count(omittedChars) }
      : undefined;
  });
  if (texts.length > EMAIL_CARD_MAX_TEXTS) return undefined;
  // Stored events replace a text that looks like image data. The recipients still have to show.
  const removed = texts.includes(undefined) ? ["Some of the message text could not be shown."] : [];
  const to = normalizeList(card.to);
  const from = normalizeList(card.from);
  const replyTo = normalizeList(card.replyTo);
  return {
    kind: "email",
    provider: card.provider,
    operation,
    ...(to ? { to } : {}),
    cc,
    bcc,
    ...(from ? { from } : {}),
    ...(replyTo ? { replyTo } : {}),
    ...(typeof card.subject === "string"
      ? { subject: emailCardLine(card.subject, EMAIL_CARD_MAX_SUBJECT_CHARS) }
      : {}),
    texts: emailCardTexts(texts.filter((text) => text !== undefined)),
    attachments,
    notes: emailCardNotes([
      ...removed,
      ...card.notes.filter((note): note is string => typeof note === "string"),
    ]),
  };
}

export function emailCardNotes(notes: readonly string[]): string[] {
  const lines = notes.map((note) => emailCardLine(note, 300)).filter(Boolean);
  if (lines.length <= MAX_NOTES) return lines;
  const shown = lines.slice(0, MAX_NOTES - 1);
  return [...shown, `${lines.length - shown.length} more parts could not be shown.`];
}

export function emailCardTitle(card: ApprovalEmailCard): string {
  switch (card.operation) {
    case "send":
      return "Send email";
    case "reply":
      return "Send reply";
    case "forward":
      return "Forward email";
    case "send_draft":
      return "Send draft";
    case "create_draft":
      return "New draft";
    case "update_draft":
      return "Draft change";
  }
}

export function emailCardVerbs(card: ApprovalEmailCard): { allow: string; deny: string } {
  switch (card.operation) {
    case "send":
      return { allow: "Send email", deny: "Don't send" };
    case "reply":
      return { allow: "Send reply", deny: "Don't send" };
    case "forward":
      return { allow: "Forward email", deny: "Don't forward" };
    case "send_draft":
      return { allow: "Send draft", deny: "Don't send" };
    case "create_draft":
      return { allow: "Create draft", deny: "Don't create" };
    case "update_draft":
      return { allow: "Update draft", deny: "Don't change" };
  }
}

export function emailCardReceipt(card: ApprovalEmailCard, approved: boolean): string {
  switch (card.operation) {
    case "send":
      return approved ? "Approved — sending email" : "Not sent";
    case "reply":
      return approved ? "Approved — sending reply" : "Not sent";
    case "forward":
      return approved ? "Approved — forwarding email" : "Not forwarded";
    case "send_draft":
      return approved ? "Approved — sending draft" : "Not sent";
    case "create_draft":
      return approved ? "Approved — creating draft" : "Not created";
    case "update_draft":
      return approved ? "Approved — updating draft" : "Not changed";
  }
}
