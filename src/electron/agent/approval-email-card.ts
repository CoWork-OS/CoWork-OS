import {
  emailCardLine,
  emailCardList,
  emailCardNotes,
  emailCardTexts,
  EMAIL_CARD_MAX_SUBJECT_CHARS,
  EMAIL_CARD_MAX_TEXTS,
  type ApprovalEmailCard,
  type EmailCardList,
} from "../../shared/approval-email-card";
import { toHeaderValue } from "../utils/email-header";
import { decodeEmailHeader, readEmailSource } from "../utils/email-source";

const OPERATIONS: Record<string, ApprovalEmailCard["operation"]> = {
  send_message: "send",
  send_email: "send",
  reply_to_thread: "reply",
  forward_email: "forward",
  send_draft: "send_draft",
  create_draft: "create_draft",
  update_draft: "update_draft",
};

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function isBlank(value: unknown): boolean {
  if (typeof value === "string") return !value.trim();
  return value === undefined || value === null || (Array.isArray(value) && value.length === 0);
}

/**
 * Splits an address header at its commas, except inside quotes, brackets and comments. Every piece
 * is kept, so an address that is written wrongly is still shown.
 */
export function splitRecipients(value: string): string[] {
  const pieces: string[] = [];
  let piece = "";
  let quoted = false;
  let bracketed = false;
  let comments = 0;
  for (let index = 0; index < value.length; index += 1) {
    const character = value[index];
    if (character === "\\" && (quoted || comments > 0)) {
      piece += character + (value[index + 1] ?? "");
      index += 1;
      continue;
    }
    if (character === '"' && comments === 0) quoted = !quoted;
    else if (!quoted && character === "(") comments += 1;
    else if (!quoted && character === ")") comments = Math.max(0, comments - 1);
    else if (!quoted && comments === 0 && character === "<") bracketed = true;
    else if (!quoted && comments === 0 && character === ">") bracketed = false;
    if (/[,;]/.test(character) && !quoted && !bracketed && comments === 0) {
      pieces.push(piece);
      piece = "";
    } else {
      piece += character;
    }
  }
  // Something was opened and never closed, so where one address ends is not certain.
  if (quoted || bracketed || comments > 0) return value.split(/[,;]/);
  return [...pieces, piece];
}

/** The addresses the tool writes into a header; it writes none for a value of another type. */
function recipients(value: unknown, name: string, notes: string[]): EmailCardList {
  if (isBlank(value)) return emailCardList([]);
  if (Array.isArray(value)) return emailCardList(splitRecipients(value.filter(Boolean).join(", ")));
  if (typeof value === "string") return emailCardList(splitRecipients(value));
  notes.push(`The ${name} value is not text and could not be read.`);
  return emailCardList([]);
}

function attachmentNames(value: unknown): EmailCardList {
  if (!Array.isArray(value)) return emailCardList([]);
  return emailCardList(
    value.map((entry) => {
      const name = record(entry)?.filename;
      return typeof name === "string" && name.trim() ? name : "Unnamed file";
    }),
  );
}

/**
 * Without a body, `gmail_action` puts the source it built from the fields in its place. When that
 * is all there is, the message has no text; any other body is shown as it is.
 */
function isSourceOfFieldsOnly(message: Record<string, unknown>): boolean {
  const headers = (["to", "cc", "bcc", "subject"] as const).flatMap((name) => {
    const value = message[name];
    const text = Array.isArray(value) ? value.filter(Boolean).join(", ") : value;
    const label = name[0].toUpperCase() + name.slice(1);
    return typeof text === "string" && text ? [`${label}: ${toHeaderValue(text)}`] : [];
  });
  const source = [
    ...headers,
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
  ].join("\r\n");
  return message.body === `${source}\r\n\r\n`;
}

/** The card for a message given as complete MIME source, with no separate fields. */
function sourceCard(operation: ApprovalEmailCard["operation"], source: string): ApprovalEmailCard {
  const card = { kind: "email", provider: "gmail", operation } as const;
  const message = readEmailSource(source);
  if (!message) {
    return {
      ...card,
      cc: emailCardList([]),
      bcc: emailCardList([]),
      texts: emailCardTexts([{ label: "Message source", text: source }]),
      attachments: emailCardList([]),
      notes: [
        "The headers of this message could not be read, so it may have recipients that are not listed. Its source is shown as it is.",
      ],
    };
  }
  // Decoded after splitting, so an encoded name cannot look like another recipient.
  const list = (name: string) =>
    emailCardList(message.header(name).flatMap(splitRecipients).map(decodeEmailHeader));
  const from = list("from");
  const replyTo = list("reply-to");
  const hasPlain = message.texts.some((text) => text.kind === "plain");
  const texts = message.texts.map(({ kind, text }) => ({
    label:
      kind === "plain"
        ? "Message"
        : hasPlain
          ? "HTML version, which most mail apps show"
          : "Message as HTML",
    text,
  }));
  // A card holds a few texts; more are joined, so none is dropped.
  const shown =
    texts.length <= EMAIL_CARD_MAX_TEXTS
      ? texts
      : [{ label: "Message, all parts", text: texts.map((text) => text.text).join("\n\n") }];
  return {
    ...card,
    to: list("to"),
    cc: list("cc"),
    bcc: list("bcc"),
    ...(from.items.length > 0 ? { from } : {}),
    ...(replyTo.items.length > 0 ? { replyTo } : {}),
    subject: emailCardLine(
      message.header("subject").map(decodeEmailHeader).join(" / "),
      EMAIL_CARD_MAX_SUBJECT_CHARS,
    ),
    texts: emailCardTexts(shown),
    attachments: emailCardList(message.attachments),
    notes: emailCardNotes(
      message.unreadable.map((part) => `Part of this message could not be read: ${part}.`),
    ),
  };
}

/**
 * The card for an email that is sent or saved as a draft, or undefined for another approval.
 * Everything on it comes from `reviewedEffect`, the message the guarded request sends; the tool's
 * own input (`params`) is never shown as if it were that message.
 */
export function approvalEmailCardFromDetails(details: unknown): ApprovalEmailCard | undefined {
  const value = record(details);
  const reviewed = record(value?.reviewedEffect);
  if (!value || reviewed?.version !== 1) return undefined;
  const provider = reviewed.provider;
  if (provider !== "gmail" && provider !== "mailbox") return undefined;
  const name = String(reviewed.operation);
  const operation = Object.hasOwn(OPERATIONS, name) ? OPERATIONS[name] : undefined;
  if (!operation) return undefined;

  const message = record(reviewed.message) ?? {};
  const body = typeof message.body === "string" ? message.body : "";
  const inThread = operation === "send" && !isBlank(message.threadId);
  const shownOperation = inThread ? "reply" : operation;
  // `gmail_action` needs `to` unless it was given a complete message as `raw`. The review of such
  // a message has no `to`, and its source as the body. A blank `to` is not that case.
  if (value.tool === "gmail_action" && body && message.to === undefined) {
    return sourceCard(shownOperation, body);
  }

  const notes = Array.isArray(message.notes)
    ? message.notes.filter((note): note is string => typeof note === "string")
    : [];
  if (!isBlank(message.subject) && typeof message.subject !== "string") {
    notes.push("The subject is not text and could not be read.");
  }
  return {
    kind: "email",
    provider,
    operation: shownOperation,
    to: recipients(message.to, "To", notes),
    cc: recipients(message.cc, "Cc", notes),
    bcc: recipients(message.bcc, "Bcc", notes),
    subject:
      typeof message.subject === "string"
        ? emailCardLine(message.subject, EMAIL_CARD_MAX_SUBJECT_CHARS)
        : "",
    texts:
      body.trim() && !isSourceOfFieldsOnly(message)
        ? emailCardTexts([{ label: "Message", text: body }])
        : [],
    attachments: attachmentNames(message.attachments),
    notes: emailCardNotes(notes),
  };
}
