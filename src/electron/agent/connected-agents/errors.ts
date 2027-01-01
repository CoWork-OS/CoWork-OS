/** Plain-language reasons why an added agent could not run a turn. */
import { agentCannotPlanMessage } from "../../../shared/connected-agents";

export type ConnectedAgentFailure =
  | "unknown_agent"
  | "disabled"
  | "not_person_started"
  | "mode"
  | "not_installed"
  | "signed_out"
  | "startup"
  | "timeout"
  | "crashed"
  | "agent";

/** Never retried: a retry would be a run nobody started. */
export class ConnectedAgentError extends Error {
  readonly retryable = false;

  constructor(
    readonly reason: ConnectedAgentFailure,
    message: string,
  ) {
    super(message);
    this.name = "ConnectedAgentError";
  }
}

const SETTINGS = "Settings > AI & Models > Agents";

export const connectedAgentErrors = {
  unknown: () =>
    new ConnectedAgentError(
      "unknown_agent",
      `The agent of this session is no longer in ${SETTINGS}. Pick another model for this session, or add the agent again and start a new one.`,
    ),
  disabled: (name: string) =>
    new ConnectedAgentError(
      "disabled",
      `${name} is turned off. Turn it on in ${SETTINGS}, or pick another model for this session.`,
    ),
  notPersonStarted: (name: string) =>
    new ConnectedAgentError(
      "not_person_started",
      `${name} runs only for a task or message you send yourself in the CoWork OS app. Scheduled, automatic, remote and resumed runs are refused. To continue, press Resume or send a message in this task.`,
    ),
  mode: (name: string, what: string) =>
    new ConnectedAgentError(
      "mode",
      `${name} can't run ${what}, because CoWork OS can't enforce that limit on it. Start a regular task instead.`,
    ),
  cannotPlan: (name: string) => new ConnectedAgentError("mode", agentCannotPlanMessage(name)),
  cannotAskFirst: (name: string, why: string) =>
    new ConnectedAgentError("mode", `${name} can't work with Ask for approval here: ${why}`),
  cannotPlanHere: (name: string, why: string) =>
    new ConnectedAgentError("mode", `${name} can't plan first here: ${why}`),
  askedTooLate: (name: string, what: string, planning = false) =>
    new ConnectedAgentError(
      "agent",
      `${name} ${what}, so CoWork OS ended it. ${planning ? "A turn that only plans changes nothing." : "In Ask for approval it has to ask first."} Check what it did before you go on.`,
    ),
  notInstalled: (name: string) =>
    new ConnectedAgentError(
      "not_installed",
      `CoWork OS can't find the program of ${name} on this computer. Install it, then choose Check again in ${SETTINGS}.`,
    ),
  signedOut: (name: string, detail = "") =>
    new ConnectedAgentError(
      "signed_out",
      `${name} isn't signed in. Sign in from ${SETTINGS}, then send your message again.${detail ? ` It said: ${detail}` : ""}`,
    ),
  startup: (name: string, detail: string) =>
    new ConnectedAgentError("startup", `${name} didn't start: ${detail}`),
  timeout: (name: string) =>
    new ConnectedAgentError(
      "timeout",
      `${name} stopped responding, so CoWork OS ended it. Send a message to continue the conversation.`,
    ),
  crashed: (name: string) =>
    new ConnectedAgentError(
      "crashed",
      `${name} stopped before it finished. Send a message to continue the conversation.`,
    ),
  agent: (name: string, detail: string) =>
    new ConnectedAgentError("agent", `${name} reported a problem: ${detail}`),
};
