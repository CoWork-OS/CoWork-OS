import type { Task } from "./types";

/** A closed branch remains inspectable. Sending must not run on the project
 * folder or revive an old executor that still points to a retired checkout. */
export function checkoutHold(task: Pick<Task, "worktreeStatus" | "outcomeReason">): string | null {
  if (task.outcomeReason === "worktree_check_pending")
    return "Wait for the branch check to finish before sending.";
  switch (task.worktreeStatus) {
    case "merged":
    case "cleaned":
      return "This checkout is closed. Continue from the latest target commit in a new branch.";
    case "merging":
      return "Wait for the merge to finish before sending.";
    case "committing":
      return "Saving this run’s changes…";
    case "failed":
      return "This checkout is unavailable. Restore it before continuing.";
    case "conflict":
      return "Resolve the conflict in this checkout before sending.";
    default:
      return null;
  }
}
