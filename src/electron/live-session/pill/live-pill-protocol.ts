/**
 * The messages between the main process and the live pill page, over the one MessagePort the
 * pill's preload hands to the page.
 *
 * Main -> page: what to show and what to play, built here from LiveSessionViewState with every
 * string capped, so the page only places text (never HTML) where it is told.
 * Page -> main: microphone PCM16, how much of each reply was heard, and button ids. Nothing the
 * page sends is free text: answers carry a button id and the prompt's sequence number, and main
 * maps them to the prompt it is showing, so a stale click can't answer a newer prompt.
 */
import { z } from "zod";
import type {
  LivePendingPrompt,
  LivePhase,
  LivePillChoice,
  LiveSessionViewState,
} from "../../../shared/live-session";

/** Largest microphone message accepted (about 0.7 s of 24 kHz PCM16). */
export const LIVE_PILL_MAX_MIC_BYTES = 32 * 1024;
/** Largest audio chunk sent to the page. */
export const LIVE_PILL_MAX_AUDIO_OUT_BYTES = 2 * 1024 * 1024;
/** Longest played time reported for one reply. */
export const LIVE_PILL_MAX_PLAYED_MS = 30 * 60_000;
export const LIVE_PILL_MAX_ITEM_ID_LENGTH = 128;
export const LIVE_PILL_SAMPLE_RATE = { min: 8000, max: 48_000 } as const;
/** PCM16 chunks without a rate are 24 kHz, the realtime providers' output rate. */
export const LIVE_PILL_DEFAULT_PCM_RATE = 24_000;

const CAPTION_MAX = 280;
const TITLE_MAX = 120;
const DETAIL_MAX = 500;
const TARGET_MAX = 60;
const MESSAGE_MAX = 200;

export const LIVE_PILL_BUTTONS = [
  "stop",
  "allow",
  "deny",
  "do_it",
  "cancel",
  "start",
  "dismiss",
] as const;
export type LivePillButton = (typeof LIVE_PILL_BUTTONS)[number];

/** The two answers each prompt offers, the first one the primary. */
export const LIVE_PROMPT_CHOICES: Readonly<
  Record<LivePendingPrompt["kind"], readonly [LivePillChoice, LivePillChoice]>
> = {
  approval: ["allow", "deny"],
  confirm: ["do_it", "cancel"],
  task_draft: ["start", "dismiss"],
};

export const LIVE_CHOICE_LABELS: Readonly<Record<LivePillChoice, string>> = {
  allow: "Allow for this session",
  deny: "Deny",
  do_it: "Do it",
  cancel: "Cancel",
  start: "Open in CoWork OS",
  dismiss: "Dismiss",
};

export const LIVE_PHASE_LABELS: Readonly<Record<LivePhase, string>> = {
  starting: "Starting…",
  listening: "Listening",
  thinking: "Thinking",
  speaking: "Speaking",
  acting: "Acting",
  done: "Done",
  paused: "Paused",
  waiting: "Waiting for you",
  ending: "Ending…",
  ended: "Ended",
  error: "Stopped",
};

export interface LivePillPromptView {
  /** Sequence number main gave this prompt; answers must echo it. */
  seq: number;
  kind: LivePendingPrompt["kind"];
  title: string;
  detail: string;
  buttons: Array<{ id: LivePillChoice; label: string; primary: boolean }>;
}

export interface LivePillView {
  phase: LivePhase;
  phaseLabel: string;
  target?: string;
  caption?: { role: "user" | "agent"; text: string };
  message?: string;
  spend: string;
  /** Show "Esc twice to stop" while the session is running. */
  running: boolean;
  prompt?: LivePillPromptView;
}

export type LivePillCommand =
  | { type: "view"; view: LivePillView }
  | { type: "mic-start"; requestId: number; sampleRate: number; microphone: string }
  | { type: "mic-stop" }
  | {
      type: "play";
      itemId: string;
      format: "pcm16" | "encoded";
      sampleRate: number;
      data: Uint8Array;
    }
  | { type: "flush" }
  | { type: "reset" };

function isArrayBuffer(value: unknown): value is ArrayBuffer {
  return Object.prototype.toString.call(value) === "[object ArrayBuffer]";
}

const MicAudioSchema = z.custom<ArrayBuffer>(
  (value) =>
    isArrayBuffer(value) &&
    value.byteLength > 0 &&
    value.byteLength <= LIVE_PILL_MAX_MIC_BYTES &&
    value.byteLength % 2 === 0,
  { message: "microphone audio must be PCM16 within the size cap" },
);

const PageMessageSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("mic"), data: MicAudioSchema }).strict(),
  z
    .object({
      type: z.literal("mic-started"),
      requestId: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
      ok: z.boolean(),
      // A DOMException name such as NotAllowedError.
      error: z
        .string()
        .regex(/^[A-Za-z]{1,40}$/)
        .optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("played"),
      itemId: z.string().min(1).max(LIVE_PILL_MAX_ITEM_ID_LENGTH),
      ms: z.number().finite().min(0).max(LIVE_PILL_MAX_PLAYED_MS),
    })
    .strict(),
  z
    .object({
      type: z.literal("button"),
      button: z.enum(LIVE_PILL_BUTTONS),
      seq: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER).optional(),
    })
    .strict(),
]);

export type LivePillPageMessage = z.infer<typeof PageMessageSchema>;

/** A message from the page, or null when it isn't one the pill accepts. */
export function parseLivePillMessage(raw: unknown): LivePillPageMessage | null {
  const result = PageMessageSchema.safeParse(raw);
  return result.success ? result.data : null;
}

/** Text for the page: no control or bidi characters, whitespace collapsed, capped. */
export function pillText(value: unknown, max: number, keep: "start" | "end" = "start"): string {
  if (typeof value !== "string") return "";
  const clean = value
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (clean.length <= max) return clean;
  // Captions grow as they are spoken: keep the newest words.
  return keep === "end" ? `…${clean.slice(clean.length - max + 1)}` : `${clean.slice(0, max - 1)}…`;
}

function money(value: number): string {
  const amount = Number.isFinite(value) && value > 0 ? value : 0;
  if (amount > 0 && amount < 0.01) return "<$0.01";
  return `$${amount.toFixed(2)}`;
}

/** The spend line: "$0.12 of $2.00", or "$0.12 of $2.00, not fully tracked". */
export function spendLabel(spendUsd: number, capUsd: number, fullyTracked = true): string {
  const line = `${money(spendUsd)} of ${money(capUsd)}`;
  return fullyTracked ? line : `${line}, not fully tracked`;
}

const RUNNING_PHASES: ReadonlySet<LivePhase> = new Set([
  "starting",
  "listening",
  "thinking",
  "speaking",
  "acting",
  "done",
  "paused",
  "waiting",
]);

/** What the page shows for a state; `promptSeq` numbers the pending prompt, if any. */
export function toLivePillView(state: LiveSessionViewState, promptSeq: number): LivePillView {
  const phase: LivePhase = Object.prototype.hasOwnProperty.call(LIVE_PHASE_LABELS, state.phase)
    ? state.phase
    : "error";
  const view: LivePillView = {
    phase,
    phaseLabel: LIVE_PHASE_LABELS[phase],
    spend: spendLabel(state.spendUsd, state.capUsd, state.spendFullyTracked !== false),
    running: RUNNING_PHASES.has(phase),
  };
  const target = pillText(state.target?.appName, TARGET_MAX);
  if (target) view.target = target;
  const caption = pillText(state.caption?.text, CAPTION_MAX, "end");
  if (caption && (state.caption?.role === "user" || state.caption?.role === "agent")) {
    view.caption = { role: state.caption.role, text: caption };
  }
  const message = pillText(state.message, MESSAGE_MAX);
  if (message) view.message = message;
  const pending = state.pending;
  if (pending && Object.prototype.hasOwnProperty.call(LIVE_PROMPT_CHOICES, pending.kind)) {
    const choices = LIVE_PROMPT_CHOICES[pending.kind];
    view.prompt = {
      seq: promptSeq,
      kind: pending.kind,
      title: pillText(pending.title, TITLE_MAX),
      detail: pillText(pending.kind === "task_draft" ? pending.prompt : pending.detail, DETAIL_MAX),
      buttons: choices.map((id, index) => ({
        id,
        label: LIVE_CHOICE_LABELS[id],
        primary: index === 0,
      })),
    };
  }
  return view;
}
