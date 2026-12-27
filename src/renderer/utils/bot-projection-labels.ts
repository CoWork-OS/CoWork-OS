import type { SupportedLanguage } from "../i18n";
import { translate, type CatalogParamKey, type CatalogStringKey } from "../i18n/catalog";
import type {
  BotAttentionDetailSource,
  BotAttentionProjection,
  BotConversationState,
  BotHandoffProjection,
  BotTeammateProjection,
  BotTeammateState,
} from "../../shared/bot-lifecycle";

/**
 * System-authored projection phrases. State labels and teammate states are translated from
 * their identifiers by the helpers below; external results, errors and names are never
 * passed through this map.
 */
const EXACT_KEYS = new Map<string, CatalogStringKey>([
  [
    "Progress was preserved, but the request did not reach verified success.",
    "bots.projection.progressPreserved",
  ],
  ["Open the activity details to see what needs recovery.", "bots.projection.openActivityDetails"],
  ["Send another request whenever you're ready.", "bots.projection.sendAnother"],
  ["Waiting for a teammate", "bots.details.status.waitingOnTeammate"],
  ["Working on the latest request", "bots.projection.activity.workingLatest"],
  ["Waiting for a teammate reply", "bots.projection.activity.waitingReply"],
  ["Your latest result is ready", "bots.projection.activity.resultReady"],
  ["Review the recovery details", "bots.projection.activity.reviewRecovery"],
  ["Waiting for your decision", "bots.projection.activity.waitingDecision"],
  ["Ready when you are", "bots.projection.activity.readyWhenYouAre"],
  ["Waiting for work to stop.", "bots.projection.activity.waitingStop"],
  ["Checking the available work.", "bots.projection.activity.checkingWork"],
  ["This run was cancelled.", "bots.projection.activity.runCancelled"],
  ["Check the result", "bots.projection.activity.checkResult"],
  ["Message queued for the next turn", "bots.projection.messageQueued"],
  ["Message started on the next turn", "bots.projection.messageStarted"],
  ["Message delivered", "bots.projection.messageDelivered"],
  ["Message quarantined for recovery", "bots.projection.messageQuarantined"],
  ["Message accepted", "bots.projection.messageAccepted"],
  ["Message delivery failed", "bots.projection.messageDeliveryFailed"],
  ["Team activity updated", "bots.projection.teamActivityUpdated"],
  [
    "The team kept the partial result so you can review it or retry the handoff.",
    "bots.projection.deliveryDetail",
  ],
  ["The bot could not finish", "bots.projection.botCouldNotFinish"],
  ["Review the activity details and retry the request.", "bots.projection.reviewActivityRetry"],
  ["The team is waiting for you", "bots.projection.teamWaitingForYou"],
  [
    "Provide the missing decision or resume the conversation to continue.",
    "bots.projection.provideDecision",
  ],
  ["A teammate needs recovery", "bots.projection.teammateNeedsRecovery"],
  ["Review the teammate result.", "bots.projection.reviewTeammateResult"],
  ["Retry the handoff or choose another teammate.", "bots.projection.retryHandoff"],
  [
    "The teammate has the task. The conversation will continue when its reply arrives.",
    "bots.projection.waitingDetail",
  ],
]);

const PATTERN_KEYS: ReadonlyArray<{ pattern: RegExp; key: CatalogParamKey }> = [
  { pattern: /^Waiting for (.+) to reply$/, key: "bots.pane.waitingForReply" },
  {
    pattern: /^Message delivered to (.+); waiting for a reply$/,
    key: "bots.projection.messageDeliveredWaiting",
  },
  { pattern: /^Reply received from (.+)$/, key: "bots.projection.replyReceivedFrom" },
  { pattern: /^No reply from (.+); partial result available$/, key: "bots.projection.noReplyFrom" },
  { pattern: /^Couldn[’']t reply to (.+)$/, key: "bots.projection.replyToFailed" },
  { pattern: /^Reply queued for (.+)$/, key: "bots.projection.replyQueued" },
  { pattern: /^Reply started for (.+)$/, key: "bots.projection.replyStarted" },
  { pattern: /^Reply delivered to (.+)$/, key: "bots.projection.replyDelivered" },
  { pattern: /^Reply accepted for (.+)$/, key: "bots.projection.replyAccepted" },
  { pattern: /^Couldn[’']t message (.+)$/, key: "bots.projection.messageFailedTo" },
  { pattern: /^Message queued for (.+)$/, key: "bots.projection.messageQueuedTo" },
  { pattern: /^Message started for (.+)$/, key: "bots.projection.messageStartedTo" },
  { pattern: /^Message delivered to (.+)$/, key: "bots.projection.messageDeliveredTo" },
  { pattern: /^Messaging (.+)$/, key: "bots.projection.messaging" },
  { pattern: /^Message to (.+) failed$/, key: "bots.projection.messageToFailed" },
  { pattern: /^Waiting on (.+)$/, key: "bots.projection.waitingOnNamed" },
  { pattern: /^(.+) reported back$/, key: "bots.projection.reportedBack" },
  { pattern: /^(.+) finished$/, key: "bots.projection.finished" },
  { pattern: /^(.+) needs recovery$/, key: "bots.projection.needsRecoveryNamed" },
  { pattern: /^Follow-up queued for (.+)$/, key: "bots.projection.followUpQueued" },
  { pattern: /^Follow-up started for (.+)$/, key: "bots.projection.followUpStarted" },
  { pattern: /^No reply from (.+)$/, key: "bots.projection.noReplyFromNamed" },
];

const STATE_LABELS = new Map<
  BotConversationState,
  ReadonlyArray<readonly [string, CatalogStringKey]>
>([
  ["ready", [["Ready for another message", "bots.pane.readiness.ready"]]],
  ["working", [["Working with the team", "bots.details.status.workingWithTeam"]]],
  ["waiting", [["Waiting on a teammate", "bots.details.status.waitingOnTeammate"]]],
  ["needs_input", [["Needs your input", "bots.details.status.needsYourInput"]]],
  ["completed", [["Finished", "bots.details.status.finished"]]],
  ["partial", [["Partial result", "bots.projection.partialResult"]]],
  [
    "failed",
    [
      ["Couldn’t finish", "bots.projection.couldntFinish"],
      ["Couldn't finish", "bots.projection.couldntFinish"],
      ["Failed", "bots.details.status.failed"],
    ],
  ],
]);

const TEAMMATE_DETAIL_TEXTS = new Map<BotTeammateState, string>([
  ["working", "Working"],
  ["waiting", "Waiting for a reply"],
  ["needs_input", "Needs attention"],
  ["completed", "Finished"],
  ["failed", "Needs recovery"],
]);

const TEAMMATE_DETAIL_KEYS = new Map<BotTeammateState, CatalogStringKey>([
  ["working", "bots.details.status.working"],
  ["waiting", "bots.projection.waitingForReply"],
  ["needs_input", "bots.pane.readiness.attention"],
  ["completed", "bots.details.status.finished"],
  ["failed", "bots.projection.needsRecovery"],
]);

/**
 * Localizes a system-authored projection state label when the shared projection emitted
 * its canonical label for the known state id. Overrides such as result labels stay intact.
 */
export function localizeBotStateLabel(
  language: SupportedLanguage,
  state: BotConversationState,
  stateLabel: string,
): string {
  if (language === "en" || !stateLabel) return stateLabel;
  const value = stateLabel.trim();
  const match = STATE_LABELS.get(state)?.find(([text]) => text === value);
  return match ? translate(language, match[1]) : stateLabel;
}

/**
 * Localizes known lifecycle labels the shared bot projection emits. Only call this for
 * system-authored projection text; results, errors and user names stay untouched.
 */
export function localizeBotProjectionText(
  language: SupportedLanguage,
  text: string | undefined | null,
): string {
  const value = text?.trim();
  if (!value || language === "en") return text ?? "";
  const key = EXACT_KEYS.get(value);
  if (key) return translate(language, key);
  for (const { pattern, key: patternKey } of PATTERN_KEYS) {
    const match = pattern.exec(value);
    if (match) return translate(language, patternKey, { name: match[1] });
  }
  return text ?? "";
}

/** Localizes the canonical teammate state detail from the teammate state id. */
export function localizeBotTeammateDetail(
  language: SupportedLanguage,
  teammate: Pick<BotTeammateProjection, "state" | "detail">,
): string {
  const detail = teammate.detail ?? "";
  if (language === "en") return detail;
  if (TEAMMATE_DETAIL_TEXTS.get(teammate.state) !== detail.trim()) return detail;
  const key = TEAMMATE_DETAIL_KEYS.get(teammate.state);
  return key ? translate(language, key) : detail;
}

/**
 * Localizes a system attention detail while preserving external handoff/task errors
 * verbatim, including errors that happen to match a catalog label.
 */
export function localizeBotAttentionDetail(
  language: SupportedLanguage,
  attention: Pick<BotAttentionProjection, "kind" | "detail" | "handoffId" | "detailSource">,
  taskError?: string | null,
  handoffs?: readonly BotHandoffProjection[],
  detailSource?: BotAttentionDetailSource,
): string {
  const detail = attention.detail ?? "";
  const source = detailSource ?? attention.detailSource;
  if (language === "en") return detail;
  if (source === "external") return detail;
  if (source === "system") return localizeBotProjectionText(language, detail);
  if (attention.kind === "failed") {
    if (typeof taskError === "string" && taskError.trim()) return detail;
    if (detail.trim() === "Review the activity details and retry the request.") {
      return translate(language, "bots.projection.reviewActivityRetry");
    }
    if (detail.trim() === "Review the teammate result.") {
      return translate(language, "bots.projection.reviewTeammateResult");
    }
    return detail;
  }
  if (attention.kind === "delivery") {
    const handoff = attention.handoffId
      ? handoffs?.find((item) => item.id === attention.handoffId)
      : undefined;
    if (handoff?.error && handoff.error.trim()) return detail;
  }
  return localizeBotProjectionText(language, detail);
}
