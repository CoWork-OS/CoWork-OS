import type { MergeReviewTask, WorktreeCandidate } from "../../../shared/types";

/** What a merge does, in the words shown before the person confirms it. */
export function mergeConfirmation(row: MergeReviewTask, candidate: WorktreeCandidate) {
  const { baseBranch, head, kind } = candidate;
  const { repository } = row;
  return (
    `Fast-forward the local ${baseBranch} branch${repository ? ` of ${repository}` : ""} to ${row.branch} at ${head.slice(0, 8)}.` +
    (kind === "command" ? "" : " No automated test command ran.") +
    (repository ? "" : ` Release review will follow committed CSVs on ${baseBranch}.`) +
    " This does not publish or push."
  );
}
