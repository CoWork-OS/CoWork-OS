import { translate } from "../i18n/catalog";
import type { RunningSendMode } from "../../shared/types";
import type { SupportedLanguage } from "../i18n";

/**
 * What Enter does with a message sent while the agent is working. "steer" hands it to the
 * running loop at its next step; "queue" holds it until the run finishes and then starts a
 * new turn with it. Cmd+Enter (Ctrl+Enter off macOS) does the other one.
 */
export const DEFAULT_RUNNING_SEND_MODE: RunningSendMode = "steer";

export function isRunningSendMode(value: unknown): value is RunningSendMode {
  return value === "steer" || value === "queue";
}

interface EnterChord {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}

/** Cmd+Enter on macOS, Ctrl+Enter elsewhere: send the other way. */
export function isAlternateSendChord(event: EnterChord, isMac: boolean): boolean {
  if (event.key !== "Enter" || event.shiftKey || event.altKey) return false;
  return isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
}

/**
 * Cmd+Shift+Enter on macOS, Ctrl+Shift+Enter elsewhere: run the message in a new session that
 * starts from this conversation, while this one keeps working.
 */
export function isBackgroundSendChord(event: EnterChord, isMac: boolean): boolean {
  if (event.key !== "Enter" || !event.shiftKey || event.altKey) return false;
  return isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
}

/** True when this send should wait for the current run to finish. */
export function shouldWaitForTurn(input: {
  working: boolean;
  mode: RunningSendMode;
  alternate: boolean;
}): boolean {
  if (!input.working) return false;
  return (input.mode === "queue") !== input.alternate;
}

/** What the empty message box says while the agent works: what the other Enter does. */
export function runningSendPlaceholder(input: { mode: RunningSendMode; isMac: boolean }): string {
  return `${input.isMac ? "⌘↵" : "Ctrl+Enter"} to ${input.mode === "steer" ? "queue" : "steer"}`;
}

/**
 * The composer's hint while the agent works, such as
 * "Enter steers now · ⌘Enter sends after this run · ⌘⇧Enter runs in the background".
 */
export function runningSendHint(
  mode: RunningSendMode,
  isMac: boolean,
  background = false,
  language: SupportedLanguage = "en",
): string {
  const alternate = isMac ? "⌘Enter" : "Ctrl+Enter";
  const steer = translate(language, "conversation.runningSend.steersNow");
  const queue = translate(language, "conversation.runningSend.sendsAfterRun");
  const hint =
    mode === "queue"
      ? `Enter ${queue} · ${alternate} ${steer}`
      : `Enter ${steer} · ${alternate} ${queue}`;
  return background
    ? `${hint} · ${isMac ? "⌘⇧Enter" : "Ctrl+Shift+Enter"} ${translate(language, "conversation.runningSend.runsInBackground")}`
    : hint;
}
