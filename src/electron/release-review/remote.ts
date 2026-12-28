import type { PullRequestStatus } from "../../shared/pull-request-follow-up";
import type { ReleaseCriteria, ReleasePatch, ReleaseRemote } from "../../shared/release-review";

export const REMOTE_FRESH_MS = 5 * 60_000;
export interface StatusReading {
  status?: PullRequestStatus;
  at: number;
  error?: string;
}

/** Local success never fills gaps in GitHub evidence. A merge and a passing run are independent. */
export function assessRemote(
  reading: StatusReading | undefined,
  patch: Pick<ReleasePatch, "head" | "branch" | "target" | "baseBranch"> | undefined,
  repositoryIds: string[],
  criteria: ReleaseCriteria,
  now: number,
): ReleaseRemote {
  const status = reading?.status;
  const missing = criteria.requiredChecks.filter(
    (check) => !status?.successfulChecks?.includes(check),
  );
  const result: ReleaseRemote = {
    matches: false,
    checksPassed: false,
    merged: false,
    lastRead: reading?.at,
    status,
    missing,
    summary: "Unknown · refresh a pull request opened by this session.",
  };
  if (reading?.error) return { ...result, summary: "Unknown · " + reading.error };
  if (!patch || !status) return result;
  const repo = (status.owner + "/" + status.repo).toLowerCase();
  if (!repositoryIds.some((r) => r.toLowerCase() === repo))
    return { ...result, summary: "Unknown · this repository does not match the pull request." };
  if (
    status.headSha !== patch.head ||
    status.headBranch !== patch.branch ||
    status.baseBranch !== patch.baseBranch
  )
    return { ...result, summary: "Different head or branch · refresh the right PR." };
  if (now - status.fetchedAt > REMOTE_FRESH_MS || now < status.fetchedAt)
    return { ...result, summary: "Stale · last read over five minutes ago or the clock changed." };
  result.matches = true;
  result.merged = status.state === "merged";
  const prefix = result.merged
    ? "Merged"
    : status.state === "closed"
      ? "Closed"
      : status.state === "draft"
        ? "Draft"
        : "Open";
  const checks = status.checks;
  if (!result.merged && status.baseSha !== patch.target)
    result.summary = prefix + " · target differs or is unknown. Refresh the integration.";
  else if (checks.failed || checks.cancelled)
    result.summary =
      prefix +
      " · " +
      [
        checks.failed && checks.failed + " failed",
        checks.cancelled && checks.cancelled + " cancelled",
      ]
        .filter(Boolean)
        .join(" · ");
  else if (checks.pending)
    result.summary =
      prefix +
      " · " +
      checks.pending +
      (checks.pending === 1 ? " check pending" : " checks pending");
  else if (!status.rollupComplete || !status.successfulChecks?.length)
    result.summary = prefix + " · checks unknown or incomplete";
  else if (missing.length) result.summary = prefix + " · required checks missing or skipped";
  else if (!criteria.requiredChecks.length)
    result.summary = prefix + " · " + checks.passed + " reported. Choose the required check names.";
  else if (
    status.state === "closed" ||
    status.state === "draft" ||
    status.review === "changes_requested" ||
    status.blockers.length
  )
    result.summary = prefix + " · unresolved review or merge requirement";
  else {
    result.checksPassed = true;
    result.summary =
      prefix +
      " · " +
      (criteria.requiredChecks.length === 1
        ? "1 named check passed"
        : "all " + criteria.requiredChecks.length + " named checks passed");
  }
  return result;
}
