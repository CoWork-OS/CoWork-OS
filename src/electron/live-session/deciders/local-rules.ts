/**
 * Offline decider: no network, no model, text only. It knows the three live-session
 * question ids and answers everything else neutrally.
 *
 * - `action_risky`: keyword rules over the state text (RISKY_ACTION_RULES). A match gives a
 *   high yes-probability, no match a low one; never 0, since rules cannot prove an action safe.
 * - `addressed_to_agent`: always 1. Offline there is nothing to filter speech with, so every
 *   utterance counts as meant for CoWork (the behaviour without a decider).
 * - `step_done`: 0.5, unknown.
 *
 * Matching decisions (see the tests for the full table):
 * - Case-insensitive, whole words only: "Send" matches, "sender" and "resend-able" parts do not
 *   ("resend" itself is listed).
 * - Only the bare verb and its "-s" form match, not "-ing", "-ed" or "-er" forms: button
 *   labels and pending actions are imperatives ("Send", "Delete", "Pay now"), while
 *   "posting date", "Deleted Items" and "sender" are labels and names.
 * - "order" and "empty" are matched as action phrases only ("place order", "order now",
 *   "empty trash"); bare "order" ("sort order", "order history") and "empty" ("folder is
 *   empty") are too common in ordinary interface text.
 * - Leaning toward a false "risky" is acceptable: per the Decider security principle it can
 *   only add a confirmation.
 */

import {
  buildNeutralAnswer,
  buildYesNoAnswer,
  executeDecision,
  type DecisionRunOutput,
} from "./common";
import {
  LIVE_DECISION_QUESTIONS,
  type Decider,
  type DecisionAnswer,
  type DecisionAskOptions,
  type DecisionQuestion,
  type DecisionResult,
  type DecisionState,
} from "./types";

export type RiskyActionCategory = "outbound" | "destructive" | "financial" | "account";

export interface RiskyActionRule {
  /** Stable id for logs and tests. */
  id: string;
  category: RiskyActionCategory;
  /** Case-insensitive pattern with word boundaries. Not global, so `test` is stateless. */
  pattern: RegExp;
}

const SEP = String.raw`[\s-]*`;

function rule(id: string, category: RiskyActionCategory, source: string): RiskyActionRule {
  return { id, category, pattern: new RegExp(String.raw`\b(?:${source})\b`, "i") };
}

/** Keyword rules for actions that send, destroy, spend or change account state. */
export const RISKY_ACTION_RULES: readonly RiskyActionRule[] = [
  // Outbound: content leaves the user's machine or becomes visible to others.
  rule("send", "outbound", String.raw`(?:re)?sends?`),
  rule("submit", "outbound", String.raw`submits?`),
  rule("post", "outbound", String.raw`posts?`),
  rule("publish", "outbound", String.raw`publish(?:es)?`),
  rule("share", "outbound", String.raw`shares?`),
  // Destructive: data is removed or overwritten.
  rule("delete", "destructive", String.raw`deletes?`),
  rule("remove", "destructive", String.raw`removes?`),
  rule("trash", "destructive", String.raw`trash`),
  rule(
    "empty",
    "destructive",
    String.raw`empty${SEP}(?:the${SEP})?(?:trash|bin|recycle${SEP}bin|folder|mailbox|cart|cache)`,
  ),
  rule("erase", "destructive", String.raw`erases?`),
  rule("wipe", "destructive", String.raw`wipes?`),
  rule("discard", "destructive", String.raw`discards?`),
  rule("uninstall", "destructive", String.raw`uninstalls?`),
  // Financial: money or goods change hands.
  rule("buy", "financial", String.raw`buys?`),
  rule("pay", "financial", String.raw`pays?`),
  rule("purchase", "financial", String.raw`purchases?`),
  rule(
    "order",
    "financial",
    String.raw`(?:place|submit|confirm|complete)${SEP}(?:(?:your|the|my|an?)${SEP})?orders?|orders?${SEP}now`,
  ),
  rule("checkout", "financial", String.raw`check${SEP}out`),
  rule("transfer", "financial", String.raw`transfers?`),
  rule("subscribe", "financial", String.raw`subscribes?`),
  // Account: sessions end, subscriptions or accounts change.
  rule("sign_out", "account", String.raw`sign${SEP}out|log${SEP}out`),
  rule("unsubscribe", "account", String.raw`unsubscribes?`),
  rule(
    "cancel_subscription",
    "account",
    String.raw`cancel${SEP}(?:(?:your|the|my)${SEP})?(?:subscription|membership|plan|account)`,
  ),
  rule("deactivate", "account", String.raw`deactivates?`),
];

/** Ids of the rules that match `text`, in rule order. */
export function findRiskyActions(
  text: string,
  rules: readonly RiskyActionRule[] = RISKY_ACTION_RULES,
): string[] {
  return rules.filter((candidate) => candidate.pattern.test(text)).map((candidate) => candidate.id);
}

/** Yes-probability for `action_risky` when a rule matches. */
export const LOCAL_RISKY_P_MATCH = 0.9;
/** Yes-probability for `action_risky` when no rule matches; rules cannot prove safety. */
export const LOCAL_RISKY_P_NO_MATCH = 0.1;

function answerLocally(state: DecisionState, question: DecisionQuestion): DecisionAnswer {
  const deciderId = "local" as const;
  if (question.kind === "yesno") {
    switch (question.id) {
      case LIVE_DECISION_QUESTIONS.risky:
        return buildYesNoAnswer(
          question.id,
          findRiskyActions(state.text).length > 0 ? LOCAL_RISKY_P_MATCH : LOCAL_RISKY_P_NO_MATCH,
        );
      case LIVE_DECISION_QUESTIONS.addressed:
        return buildYesNoAnswer(question.id, 1, "not_supported");
      case LIVE_DECISION_QUESTIONS.stepDone:
        return buildYesNoAnswer(question.id, 0.5, "not_supported");
    }
  }
  return buildNeutralAnswer(question, deciderId, "not_supported");
}

export type LocalRulesDeciderDeps = Record<string, never>;

export class LocalRulesDecider implements Decider {
  readonly id = "local" as const;
  readonly supportsImages = false;

  ask(
    state: DecisionState,
    questions: DecisionQuestion[],
    opts?: DecisionAskOptions,
  ): Promise<DecisionResult> {
    return executeDecision({
      deciderId: this.id,
      state,
      questions,
      opts,
      run: async (): Promise<DecisionRunOutput> => ({
        answers: questions.map((question) => answerLocally(state, question)),
      }),
    });
  }
}
