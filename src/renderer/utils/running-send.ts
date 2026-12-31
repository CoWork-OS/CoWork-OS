import type { RunningSendMode } from "../../shared/types";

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

/** Keep ordinary cursor movement when the composer holds even a partial draft. */
export function isSteeringJump(event: EnterChord, draft: string): boolean {
  return (
    event.key === "ArrowUp" &&
    !draft &&
    !event.altKey &&
    !event.shiftKey &&
    !event.metaKey &&
    !event.ctrlKey
  );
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

/** Lead with the actual default. The other shortcut may be cut off in a narrow composer. */
export function runningSendPlaceholder(input: { mode: RunningSendMode; isMac: boolean }): string {
  const primary = input.mode === "steer" ? "Steer" : "Queue";
  const alternate = input.mode === "steer" ? "Queue" : "Steer";
  return `${primary} ↵ · ${alternate} ${input.isMac ? "⌘↵" : "Ctrl+Enter"}`;
}

/** Keep the routing hint visible once the first keystroke has replaced the placeholder. */
export function runningSendHint(mode: RunningSendMode, mac: boolean, background = false): string {
  const first = mode === "queue" ? "Queue after run" : "Steer next step";
  const alternate = mode === "queue" ? "Steer next step" : "Queue after run";
  return [
    `${first} ↵`,
    `${alternate} ${mac ? "⌘↵" : "Ctrl+Enter"}`,
    background && `New session ${mac ? "⌘⇧↵" : "Ctrl+Shift+Enter"}`,
  ]
    .filter(Boolean)
    .join("  ·  ");
}
