import {
  CLAUDE_CODE_MIN_VERSION,
  CLAUDE_CODE_SIGN_IN_COMMAND,
} from "../../../shared/claude-code-runtime";

export type ClaudeCodeFailure =
  | "disabled"
  | "not_person_started"
  | "mode"
  | "not_installed"
  | "version"
  | "signed_out"
  | "limit_reached"
  | "startup"
  | "unsafe_start"
  | "timeout"
  | "crashed"
  | "api";

/**
 * A plain-language reason the turn could not run. Never retried: `retryable` is read by
 * classifyProviderError, and a retry would be a run nobody started.
 */
export class ClaudeCodeError extends Error {
  readonly retryable = false;

  constructor(
    readonly reason: ClaudeCodeFailure,
    message: string,
    /** For `limit_reached`: when Claude Code says the limit resets. */
    readonly limitResetsAt?: number,
  ) {
    super(message);
    this.name = "ClaudeCodeError";
  }
}

export const claudeCodeErrors = {
  disabled: () =>
    new ClaudeCodeError(
      "disabled",
      "Claude Code is turned off. Turn it on in Settings > AI & Models > Claude Code, or start a new task with another model.",
    ),
  notPersonStarted: () =>
    new ClaudeCodeError(
      "not_person_started",
      "Claude Code runs only for a task or message you send yourself in the CoWork OS app. Scheduled, automatic, remote and resumed runs are refused. To continue, press Resume or send a message in this task.",
    ),
  mode: (what: string) =>
    new ClaudeCodeError(
      "mode",
      `Claude Code can't run ${what}, because CoWork OS can't enforce that limit on it. Start a regular task instead.`,
    ),
  notInstalled: () =>
    new ClaudeCodeError(
      "not_installed",
      "Claude Code isn't installed, or CoWork OS can't find it. Install it from Anthropic, then choose Check again in Settings > AI & Models > Claude Code.",
    ),
  version: (version: string | undefined) =>
    new ClaudeCodeError(
      "version",
      version
        ? `Claude Code ${version} is too old for CoWork OS. Update it to ${CLAUDE_CODE_MIN_VERSION} or later by running \`claude update\` in a terminal, then try again.`
        : "CoWork OS couldn't confirm which version of Claude Code is installed, so it didn't start it. Run `claude --version` in a terminal to check it.",
    ),
  signedOut: () =>
    new ClaudeCodeError(
      "signed_out",
      `Claude Code isn't signed in. Run \`${CLAUDE_CODE_SIGN_IN_COMMAND}\` in a terminal, then send your message again.`,
    ),
  limitReached: (resetsAt?: number) =>
    new ClaudeCodeError(
      "limit_reached",
      `Your Claude account has reached a usage limit.${
        resetsAt ? ` It resets at ${new Date(resetsAt).toLocaleString()}.` : ""
      } CoWork OS did not switch to another provider. Send your message again after the reset.`,
      resetsAt,
    ),
  startup: (detail: string) =>
    new ClaudeCodeError("startup", `Claude Code didn't start: ${detail}`),
  unsafeStart: (detail: string) =>
    new ClaudeCodeError(
      "unsafe_start",
      `CoWork OS stopped Claude Code because its permission checks were not in place (${detail}). Nothing was run.`,
    ),
  timeout: () =>
    new ClaudeCodeError(
      "timeout",
      "Claude Code stopped responding, so CoWork OS ended it. Send a message to continue the conversation.",
    ),
  crashed: () =>
    new ClaudeCodeError(
      "crashed",
      "Claude Code stopped before it finished. Send a message to continue the conversation.",
    ),
  api: (detail: string) => new ClaudeCodeError("api", `Claude Code reported a problem: ${detail}`),
};
