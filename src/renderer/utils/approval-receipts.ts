import type { TaskEvent } from "../../shared/types";
import {
  getApprovalCorrelationId,
  isApprovalRequestResolvedAtEmission,
} from "./approval-event-state";
import { getEffectiveTaskEventType } from "./task-event-compat";

export type ApprovalReceiptOutcome = "approved" | "denied";

/**
 * One answered approval, as the transcript keeps it: what the person decided and what the
 * decision was about, on a single line.
 */
export interface ApprovalReceipt {
  outcome: ApprovalReceiptOutcome;
  /** "Approved", "Always allowed", "Denied" or "Replied instead". */
  label: string;
  /** The command, or the first sentence of the request. */
  subject: string;
  subjectKind: "command" | "text";
  /** The request as it was asked, shown when the receipt is opened. */
  detail: string;
  /** The exact content the approval covered, when the request carried one. */
  preview?: { label: string; text: string };
  /** What the person typed instead of choosing an option. */
  reply?: string;
}

export interface ApprovalReceiptState {
  /** Keyed by the id of the event the receipt is drawn for (the answer, and its outcome). */
  receiptByEventId: Map<string, ApprovalReceipt>;
  /**
   * Rows a receipt stands in for: the "choose below" prompt that introduced the card, the
   * "asked for your input" row, and the outcome row that would repeat the receipt. The first two
   * also go while the card is open, because it says the same right below.
   */
  foldedEventIds: Set<string>;
  /**
   * Tool calls that asked for an approval which was answered. The call is logged before the
   * card and its result after it, so the same command would list above and below the receipt.
   */
  askedToolUseIds: Set<string>;
}

const SUBJECT_LIMIT = 140;
const CONTINUE_SUFFIX = /\s*Do you want CoWork(?: OS)? to continue\?\s*$/i;
/**
 * The ids the main process gives an approval card's question: `ASSISTANT_APPROVAL_QUESTION_ID`
 * and `RESPONSIBILITY_ACTION_REVIEW_DECISION_QUESTION_ID` in
 * src/shared/approval-draft-presentation.ts. They are repeated here on purpose. This module
 * loads with the lazy transcript, and importing that shared module from it makes the bundler
 * fold dozens of chunks into the entry chunk, past the 500 kB limit the build enforces. A test
 * keeps the two lists in step.
 */
export const APPROVAL_CARD_QUESTION_IDS: ReadonlySet<string> = new Set([
  "approval_decision",
  "responsibility_action_review_decision",
]);
/** Grants the app made for the person; they are not decisions to keep a receipt for. */
const AUTOMATIC_GRANT_REASONS: ReadonlySet<string> = new Set([
  "auto_review",
  "session_auto_approve",
  "durable_restart_allow_once",
]);

function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return value as Record<string, unknown>;
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function clip(value: string, limit = SUBJECT_LIMIT): string {
  return value.length > limit ? `${value.slice(0, limit - 1)}…` : value;
}

/** A command reads as its first line; the rest is one click away in the detail. */
function commandSubject(command: string): string {
  const lines = command
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length === 0) return "";
  return lines.length > 1 ? `${clip(lines[0], SUBJECT_LIMIT - 2)} …` : clip(lines[0]);
}

/** The request without the closing question, cut at its first sentence. */
function textSubject(question: string): string {
  const body = question.replace(/\s+/g, " ").replace(CONTINUE_SUFFIX, "").trim();
  if (!body) return "";
  const sentenceEnd = body.search(/[.?!](\s|$)/);
  const sentence = sentenceEnd > 0 ? body.slice(0, sentenceEnd + 1) : body;
  return clip(sentence.replace(/[.:]$/, ""));
}

interface ApprovalCard {
  subject: string;
  subjectKind: ApprovalReceipt["subjectKind"];
  detail: string;
  preview?: ApprovalReceipt["preview"];
  optionLabels: string[];
  header: string;
  /** Drawn as an app to open or use, which its prompt names. */
  isAppCard: boolean;
  promptEventId?: string;
  cardEventId?: string;
}

/** The approval card behind an `input_request_created` event, or null for any other card. */
function readApprovalCard(event: TaskEvent): { requestId: string; card: ApprovalCard } | null {
  const request = asRecord(asRecord(event.payload).request);
  const requestId = text(request.id);
  if (!requestId || !Array.isArray(request.questions)) return null;
  const question = request.questions
    .map(asRecord)
    .find((candidate) => APPROVAL_CARD_QUESTION_IDS.has(text(candidate.id)));
  // A change drawn as the thing itself (a calendar event) already keeps its own receipt.
  if (!question || question.actionCard) return null;

  const previewRecord = asRecord(question.preview);
  const previewText = typeof previewRecord.text === "string" ? previewRecord.text : "";
  const previewLabel = text(previewRecord.label);
  const detail = text(question.question).replace(CONTINUE_SUFFIX, "").trim();
  const isCommand = previewLabel.toLowerCase() === "command" && previewText.trim().length > 0;
  const subject = isCommand ? commandSubject(previewText) : textSubject(text(question.question));
  if (!subject) return null;

  return {
    requestId,
    card: {
      subject,
      subjectKind: isCommand ? "command" : "text",
      detail,
      ...(previewText.trim()
        ? { preview: { label: previewLabel || "Content", text: previewText } }
        : {}),
      optionLabels: Array.isArray(question.options)
        ? question.options.map((option) => text(asRecord(option).label)).filter(Boolean)
        : [],
      header: text(question.header),
      isAppCard: Boolean(question.appCard),
    },
  };
}

/**
 * Reads the person's choice back out of the "You chose:" line the main process wrote for the
 * card. The line is `- <header>: <option>`, `- <header>: <option> — <typed reply>`, or
 * `- <header>: <typed reply>` when they answered in their own words.
 */
function readSelection(
  message: string,
  card: ApprovalCard,
): { optionLabel: string; reply: string } | null {
  const lines = message.split("\n").map((line) => line.trim());
  const prefix = card.header ? `- ${card.header}:` : "";
  const line =
    (prefix && lines.find((candidate) => candidate.startsWith(prefix))) ||
    lines.find((candidate) => candidate.startsWith("- "));
  if (!line) return null;
  const selection = line.slice(line.indexOf(":") + 1).trim();
  if (!selection) return null;
  // Longest label first, so "Allow once" is not read as a reply to a shorter label.
  const labels = [...card.optionLabels].sort((a, b) => b.length - a.length);
  for (const label of labels) {
    if (selection === label) return { optionLabel: label, reply: "" };
    if (selection.startsWith(`${label} — `)) {
      return { optionLabel: label, reply: selection.slice(label.length + 3).trim() };
    }
  }
  return { optionLabel: "", reply: selection };
}

function labelForOption(optionLabel: string): Pick<ApprovalReceipt, "outcome" | "label"> {
  const normalized = optionLabel.trim().toLowerCase();
  if (normalized === "always allow") return { outcome: "approved", label: "Always allowed" };
  if (normalized === "allow for this task") {
    return { outcome: "approved", label: "Approved for this task" };
  }
  if (normalized === "allow for this chat") {
    return { outcome: "approved", label: "Approved for this chat" };
  }
  if (normalized.startsWith("allow")) return { outcome: "approved", label: "Approved" };
  return { outcome: "denied", label: "Denied" };
}

function isAutomaticGrant(payload: Record<string, unknown>): boolean {
  return (
    payload.autoApproved === true ||
    payload.autoResolved === true ||
    AUTOMATIC_GRANT_REASONS.has(text(payload.reason))
  );
}

/** The subject of a queued (dialog) approval request: its command, or its description. */
function readQueuedApprovalCard(event: TaskEvent): ApprovalCard | null {
  const approval = asRecord(asRecord(event.payload).approval);
  const description = text(approval.description);
  const detailsCommand = text(asRecord(approval.details).command);
  const describedCommand =
    description.match(/^Run(?:ning)? command(?:\s*\([^)]+\))?:\s*([\s\S]+)$/i)?.[1]?.trim() ?? "";
  const command = detailsCommand || describedCommand;
  const subject = command ? commandSubject(command) : textSubject(description);
  if (!subject) return null;
  return {
    subject,
    subjectKind: command ? "command" : "text",
    detail: description,
    ...(command ? { preview: { label: "Command", text: command } } : {}),
    optionLabels: [],
    header: "",
    isAppCard: false,
  };
}

function receiptFromCard(
  card: ApprovalCard,
  decision: Pick<ApprovalReceipt, "outcome" | "label">,
  reply = "",
): ApprovalReceipt {
  return {
    ...decision,
    subject: card.subject,
    subjectKind: card.subjectKind,
    detail: card.detail,
    ...(card.preview ? { preview: card.preview } : {}),
    ...(reply ? { reply } : {}),
  };
}

/**
 * Pairs every answered approval with what it was about. Events must be in transcript order.
 *
 * The inline card leaves four things behind: the "choose below" prompt, the card itself, the
 * "You chose" answer and the outcome event. The answer becomes the receipt and the others fold
 * into it. A queued (dialog) approval has only its outcome event, which becomes the receipt.
 * Approvals the app granted by itself get no receipt: nobody decided anything.
 */
export function deriveApprovalReceipts(events: readonly TaskEvent[]): ApprovalReceiptState {
  const receiptByEventId = new Map<string, ApprovalReceipt>();
  const foldedEventIds = new Set<string>();
  const askedToolUseIds = new Set<string>();
  const openCommandCalls = new Map<string, TaskEvent[]>();
  const openPromptByTask = new Map<string, TaskEvent>();
  const cardByRequestId = new Map<string, ApprovalCard>();
  const answerEventIdByRequestId = new Map<string, string>();
  const closedRequestIds = new Set<string>();
  const queuedRequestByKey = new Map<string, TaskEvent>();

  for (const event of events) {
    const type = getEffectiveTaskEventType(event);
    const payload = asRecord(event.payload);

    if (
      payload.tool === "run_command" &&
      (type === "tool_call" || type === "tool_result" || type === "tool_error")
    ) {
      const input = asRecord(payload.input);
      const command = text(input.command) || text(payload.command);
      if (type === "tool_call" && command) {
        const calls = openCommandCalls.get(event.taskId) ?? [];
        openCommandCalls.set(event.taskId, [...calls, event]);
      } else if (type !== "tool_call") {
        openCommandCalls.delete(event.taskId);
      }
      continue;
    }

    if (type === "assistant_message") {
      if (payload.source === "assistant_approval_request") {
        openPromptByTask.set(event.taskId, event);
        continue;
      }
      if (payload.source !== "structured_input_selection" || payload.actionCard) continue;
      const requestId = text(payload.requestId);
      const card = cardByRequestId.get(requestId);
      if (!card || !event.id) continue;
      const selection = readSelection(text(payload.message), card);
      if (!selection) continue;
      const decision = selection.optionLabel
        ? labelForOption(selection.optionLabel)
        : ({ outcome: "denied", label: "Replied instead" } as const);
      receiptByEventId.set(event.id, receiptFromCard(card, decision, selection.reply));
      answerEventIdByRequestId.set(requestId, event.id);
      if (card.promptEventId) foldedEventIds.add(card.promptEventId);
      if (card.cardEventId) foldedEventIds.add(card.cardEventId);
      if (card.subjectKind === "command") {
        for (const call of openCommandCalls.get(event.taskId) ?? []) {
          const callPayload = asRecord(call.payload);
          const command = text(asRecord(callPayload.input).command) || text(callPayload.command);
          if (command !== text(card.preview?.text)) continue;
          foldedEventIds.add(call.id);
          const toolUseId = text(callPayload.toolUseId) || text(callPayload.callId);
          if (toolUseId) askedToolUseIds.add(toolUseId);
        }
      }
      continue;
    }

    if (type === "input_request_created") {
      const parsed = readApprovalCard(event);
      if (!parsed) continue;
      const prompt = openPromptByTask.get(event.taskId);
      openPromptByTask.delete(event.taskId);
      cardByRequestId.set(parsed.requestId, {
        ...parsed.card,
        ...(prompt?.id ? { promptEventId: prompt.id } : {}),
        ...(event.id ? { cardEventId: event.id } : {}),
      });
      continue;
    }

    // "You answered" repeats what the receipt says.
    if (type === "input_request_dismissed") {
      closedRequestIds.add(text(payload.requestId));
      continue;
    }
    if (type === "input_request_resolved") {
      const resolvedId = text(payload.requestId);
      closedRequestIds.add(resolvedId);
      if (event.id && answerEventIdByRequestId.has(resolvedId)) foldedEventIds.add(event.id);
      continue;
    }

    if (type === "approval_requested") {
      if (isApprovalRequestResolvedAtEmission(event)) continue;
      const approvalId = getApprovalCorrelationId(event);
      if (approvalId) queuedRequestByKey.set(`${event.taskId}:${approvalId}`, event);
      continue;
    }

    if (type !== "approval_granted" && type !== "approval_denied") continue;
    if (!event.id) continue;
    const granted = type === "approval_granted";

    // The inline card's outcome: it has the last word on what was decided, because the main
    // process can refuse an allow the card never offered.
    const requestId = text(payload.requestId);
    const answerEventId = requestId ? answerEventIdByRequestId.get(requestId) : undefined;
    if (payload.assistantInput === true && answerEventId) {
      const answered = receiptByEventId.get(answerEventId);
      if (!answered) continue;
      const corrected: ApprovalReceipt =
        !granted && answered.outcome === "approved"
          ? { ...answered, outcome: "denied", label: "Denied" }
          : granted && answered.label === "Always allowed" && payload.action !== "allow_workspace"
            ? { ...answered, label: "Approved" }
            : answered;
      receiptByEventId.set(answerEventId, corrected);
      receiptByEventId.set(event.id, corrected);
      foldedEventIds.add(event.id);
      continue;
    }

    if (payload.assistantInput === true) continue;
    if (granted && isAutomaticGrant(payload)) continue;
    const approvalId = getApprovalCorrelationId(event);
    const request = approvalId ? queuedRequestByKey.get(`${event.taskId}:${approvalId}`) : null;
    const card = request ? readQueuedApprovalCard(request) : null;
    if (!card) continue;
    const alwaysAllowed =
      granted && ["allow_workspace", "allow_profile"].includes(text(payload.action));
    receiptByEventId.set(
      event.id,
      receiptFromCard(
        card,
        granted
          ? { outcome: "approved", label: alwaysAllowed ? "Always allowed" : "Approved" }
          : { outcome: "denied", label: "Denied" },
      ),
    );
  }

  for (const [requestId, card] of cardByRequestId) {
    if (card.isAppCard || closedRequestIds.has(requestId)) continue;
    if (card.promptEventId) foldedEventIds.add(card.promptEventId);
    if (card.cardEventId) foldedEventIds.add(card.cardEventId);
  }

  return { receiptByEventId, foldedEventIds, askedToolUseIds };
}

/** Changes whenever the receipt would draw differently; for render caches. */
export function getApprovalReceiptSignature(receipt: ApprovalReceipt | undefined): string {
  return receipt ? `${receipt.outcome}:${receipt.label}:${receipt.subject}` : "";
}
