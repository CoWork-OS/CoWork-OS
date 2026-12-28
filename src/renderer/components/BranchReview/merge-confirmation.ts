import type { MergeReviewTask, WorktreeCandidate } from "../../../shared/types";

/** What a merge does, in the words shown before the person confirms it. */
export function mergeConfirmation(row: MergeReviewTask, candidate: WorktreeCandidate) {
  const { baseBranch, head, kind } = candidate;
  return (
    `Fast-forward the local ${baseBranch} branch to ${row.branch} at ${head.slice(0, 8)}.` +
    (kind === "command" ? "" : " No automated test command ran.") +
    ` Release review will follow committed CSVs on ${baseBranch}. This does not publish or push.`
  );
}
