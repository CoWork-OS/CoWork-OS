import { readVerificationReply } from "./executor-completion-utils";
import { isForwardLookingIntentOnlyText } from "./executor-loop-utils";

/** Closing words that report progress instead of answering anything. */
export const STATUS_ONLY_REPLIES: ReadonlySet<string> = new Set([
  "i understand. let me continue.",
  "done.",
  "done",
  "task complete.",
  "task complete",
  "task completed.",
  "task completed",
  "task completed successfully.",
  "task completed successfully",
  "complete.",
  "complete",
  "completed.",
  "completed",
  "all set.",
  "all set",
  "finished.",
  "finished",
]);

function isStatusOnly(reply: string): boolean {
  if (STATUS_ONLY_REPLIES.has(reply.toLowerCase())) return true;
  const check = readVerificationReply(reply);
  // "OK" with the answer below it is an answer; a failed check's report is not.
  return check !== null && (check.verdict !== "pass" || !check.findings);
}

/**
 * The answer of one turn, chosen only from what that turn said (`replies`, oldest first).
 *
 * The last reply is the answer, however short: "Paris." is complete. Only a closing status such
 * as "OK" or "Done." gives way to what the same turn said before it. Returns "" when the turn
 * said nothing, never the answer of an earlier turn.
 */
export function selectTurnAnswer(replies: readonly string[]): string {
  const said = replies.map((reply) => reply.trim()).filter(Boolean);
  const last = said.at(-1) ?? "";
  if (!isStatusOnly(last)) return last;
  return (
    said.findLast((reply) => !isStatusOnly(reply) && !isForwardLookingIntentOnlyText(reply)) ?? last
  );
}
