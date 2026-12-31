import {
  WORKFLOW_REVIEW_LINK_TTL_MS,
  type RoutineWorkflowApprovalRequest,
  type RoutineWorkflowStepRecord,
} from "../../../shared/routine-workflow";

export const REVIEW_PREFIX = "#review=";
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
type Review = Required<Omit<RoutineWorkflowApprovalRequest, "approved">>;

/** Opaque references only. No pairing code, action contents or authority in a URL. */
export function parseReviewLink(hash: string): Review | null {
  if (!hash.startsWith(REVIEW_PREFIX) || hash.length > 220) return null;
  const fields = hash.slice(REVIEW_PREFIX.length).split(".");
  if (fields.length !== 5) return null;
  const [runId, stepId, approvalId, reviewDigest, timestamp] = fields;
  if (
    ![runId, stepId, approvalId].every((id) => UUID.test(id)) ||
    !/^[0-9a-f]{64}$/.test(reviewDigest) ||
    !/^[1-9][0-9]{0,13}$/.test(timestamp)
  )
    return null;
  return { runId, stepId, approvalId, reviewDigest, linkedReviewUpdatedAt: Number(timestamp) };
}

export function reviewLink(
  step: RoutineWorkflowStepRecord,
  location: Pick<Location, "origin" | "pathname">,
  now: number,
): string | null {
  if (step.status !== "waiting_for_approval" || now >= step.updatedAt + WORKFLOW_REVIEW_LINK_TTL_MS)
    return null;
  const hash =
    REVIEW_PREFIX +
    [step.runId, step.id, step.approvalId, step.reviewDigest, step.updatedAt].join(".");
  if (!parseReviewLink(hash)) return null;
  const url = new URL(location.origin);
  url.pathname = location.pathname;
  url.hash = hash;
  return url.href;
}

export function currentReview(steps: RoutineWorkflowStepRecord[], target: Review, now: number) {
  if (now >= target.linkedReviewUpdatedAt + WORKFLOW_REVIEW_LINK_TTL_MS) return null;
  return (
    steps.find(
      (step) =>
        step.id === target.stepId &&
        step.runId === target.runId &&
        step.status === "waiting_for_approval" &&
        step.updatedAt === target.linkedReviewUpdatedAt &&
        step.approvalId === target.approvalId &&
        step.reviewDigest === target.reviewDigest,
    ) ?? null
  );
}

export function reviewDestination(step: RoutineWorkflowStepRecord): string {
  const values = step.input ?? {};
  const labels = [
    "spaceName",
    "to",
    "channel",
    "recipient",
    "destination",
    "target",
    "path",
    "filePath",
    "url",
  ];
  for (const key of labels) {
    const value = values[key];
    if (typeof value === "string" && value.trim()) return value;
    if (Array.isArray(value) && value.length && value.every((item) => typeof item === "string"))
      return value.join(", ");
  }
  return "See action details";
}

export function reviewAge(issuedAt: number, now: number): string {
  const minutes = Math.floor((now - issuedAt) / 60_000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return minutes + " min ago";
  if (minutes < 1440) return Math.floor(minutes / 60) + " hr ago";
  return new Date(issuedAt).toLocaleString();
}
