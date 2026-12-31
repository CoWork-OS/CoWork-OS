/** Turns what a program or a server reports into words that say what to do. */
import type { StudioServerProgram } from "../../../shared/studio";
import { lastLine, oneLine, PROGRAM_NAMES, type TurnFacts } from "./turn-events";

export type TurnProblem =
  | "signed_out"
  | "limit"
  /** The conversation is not on the server any more. */
  | "session_gone"
  /** The conversation was begun with another sign-in, and only the person changes that. */
  | "other_account"
  | "not_installed"
  | "other";

export interface ProblemPlace {
  program: StudioServerProgram;
  /** The person's own name of the account. */
  account: string;
  machine: string;
}

/** These start the text of a turn whose conversation can't go on, so the next one begins anew. */
const SESSION_GONE = "The earlier conversation is no longer on the server.";
const OTHER_ACCOUNT = "The earlier conversation was begun with another sign-in.";
/** What the person has to settle first; the conversation itself is as good as before. */
const OUTSIDE = / is not signed in on |^The account "| is not installed on | is too old for this/;

export const endsConversation = (error: string | undefined): boolean =>
  [SESSION_GONE, OTHER_ACCOUNT].some((start) => error?.startsWith(start));
export const comesFromOutside = (error: string | undefined): boolean =>
  OUTSIDE.test(error?.split("\n")[0] ?? "");

const SIGNED_OUT =
  /not logged in|please run \/login|invalid (?:api key|authentication|bearer)|authentication_error|oauth token (?:has )?(?:expired|been revoked)|(?:access|refresh) token (?:could not be refreshed|has expired|was revoked|was already used)|sign in again|log ?in again|\b401\b/i;
const LIMIT =
  /(?:usage|session|weekly|rate|5-hour) limit (?:reached|exceeded)|(?:hit|reached) your (?:\S+ )?(?:usage |session |weekly )?limit|rate_limit|out of (?:extra )?(?:usage|credits)|quota exceeded|insufficient_quota/i;
const SESSION =
  /no conversation found with session id|no rollout found|(?:thread|session|conversation) (?:\S+ )?(?:was )?not found/i;

/** Claude Code refuses a session of another account and names the option that would allow it. */
const FOREIGN_SESSION = /--allow-account-switch/;

export function classifyProblem(text: string): TurnProblem {
  if (/^cowork: not installed$/m.test(text)) return "not_installed";
  if (FOREIGN_SESSION.test(text)) return "other_account";
  if (SESSION.test(text)) return "session_gone";
  if (LIMIT.test(text)) return "limit";
  if (SIGNED_OUT.test(text)) return "signed_out";
  return "other";
}

export function explain(
  problem: TurnProblem,
  place: ProblemPlace,
  detail = "",
  resetsAt?: number,
): string {
  const program = PROGRAM_NAMES[place.program];
  switch (problem) {
    case "signed_out":
      return `${program} is not signed in on ${place.machine} (${place.account}). In Studio > Machines, choose "Sign in" for this account, run the command in your terminal, then hand the messages over again.`;
    case "limit": {
      const until = resetsAt ? ` It resets at ${new Date(resetsAt).toLocaleString()}.` : "";
      const words = !until && detail ? ` ${program} says: ${detail}` : "";
      return `The account "${place.account}" has reached its usage limit.${until}${words} CoWork OS did not switch to another account. Hand the messages over again after the reset.`;
    }
    case "session_gone":
      return `${SESSION_GONE} Hand the messages over again to start a new one; the messages of the project are still here.`;
    case "other_account":
      return `${OTHER_ACCOUNT} Hand the messages over again to start a new one with "${place.account}"; the messages of the project are still here.`;
    case "not_installed":
      return `${program} is not installed on ${place.machine}, or CoWork OS can't find it there. Install it on the server, then check the account in Studio > Machines.`;
    default:
      return detail
        ? `${program} reported a problem: ${detail}`
        : `${program} stopped without giving a reason. Send a message to go on.`;
  }
}

/** Complaints of a program about its own start that have an answer the person can act on. */
function startProblem(stderr: string, place: ProblemPlace): string | null {
  const program = PROGRAM_NAMES[place.program];
  if (/root\/sudo privileges/i.test(stderr)) {
    return `${program} does not run with full access as the root user. Add ${place.machine} with another user name, or give this agent the access that only edits files.`;
  }
  if (/unknown option|unexpected argument|unrecognized (?:option|subcommand)/i.test(stderr)) {
    return `${program} on ${place.machine} is too old for this. Update it there, then hand the messages over again.`;
  }
  if (/^cowork: no folder$/m.test(stderr)) {
    return `The project folder on ${place.machine} can't be opened.`;
  }
  return null;
}

/** Why a turn failed, from what the program reported and what it wrote to its error output. */
export function explainFailure(
  facts: TurnFacts,
  stderr: string,
  place: ProblemPlace,
): { kind: TurnProblem; text: string } {
  const said = facts.problem ?? "";
  const kind = facts.problemKind ?? classifyProblem(said || stderr);
  if (kind === "other") {
    const known = startProblem(stderr, place);
    if (known) return { kind, text: known };
  }
  const detail = said ? oneLine(said, 600) : lastLine(stderr, 400);
  return { kind, text: explain(kind, place, detail, facts.limitResetsAt) };
}
