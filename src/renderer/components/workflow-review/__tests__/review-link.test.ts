import { describe, expect, it } from "vitest";
import {
  WORKFLOW_REVIEW_LINK_TTL_MS,
  type RoutineWorkflowStepRecord,
} from "../../../../shared/routine-workflow";
import {
  currentReview,
  parseReviewLink,
  reviewAge,
  reviewDestination,
  reviewLink,
} from "../review-link";

const now = 1766123400000;
const step: RoutineWorkflowStepRecord = {
  id: "c24331cc-0358-4a56-a990-ba0a2e3aac1e",
  runId: "7e804f7d-8881-4976-a65f-9359966bcef0",
  routineId: "routine",
  nodeId: "chat",
  operation: "chat.notify",
  attemptCount: 0,
  input: { spaceName: "spaces/example", text: "Private message" },
  status: "waiting_for_approval",
  createdAt: now - 60_000,
  updatedAt: now,
  approvalId: "a1d77120-97cc-49d5-ad9c-ae6808022b4b",
  reviewDigest: "b".repeat(64),
};
const original = new URL("https://127.0.0.1:8123/app/?details=omit#pair=omit");
const url = new URL(reviewLink(step, original, now)!);

describe("Paired workflow review", () => {
  it("uses only a same-origin fragment and omits the original pairing data and message", () => {
    expect(url.origin).toBe(original.origin);
    expect(url.pathname).toBe("/app/");
    expect(url.search).toBe("");
    expect(url.href).not.toMatch(/pair|details|example|Private/);
    const target = parseReviewLink(url.hash)!;
    expect(currentReview([step], target, now)).toEqual(step);
    expect(reviewDestination(step)).toBe("spaces/example");
    expect(reviewAge(step.updatedAt, now + 60_000)).toBe("1 min ago");
    expect(reviewAge(step.updatedAt, now + 7_200_000)).toBe("2 hr ago");
  });

  it("never substitutes another review, including a retry with identical text", () => {
    const target = parseReviewLink(url.hash)!;
    for (const change of [
      { runId: "other" },
      { id: "other" },
      { status: "completed" as const },
      { updatedAt: now + 1 },
      { approvalId: "retry" },
      { reviewDigest: "c".repeat(64) },
    ]) {
      expect(currentReview([{ ...step, ...change }], target, now)).toBeNull();
    }
    const expiry = now + WORKFLOW_REVIEW_LINK_TTL_MS;
    expect(currentReview([step], target, expiry)).toBeNull();
    expect(reviewLink(step, original, expiry)).toBeNull();
    expect(reviewLink({ ...step, reviewDigest: undefined }, original, now)).toBeNull();
    expect(reviewLink({ ...step, status: "cancelled" }, original, now)).toBeNull();
  });

  it("rejects malformed or mixed fragments", () => {
    for (const hash of [
      "",
      "#review=",
      url.hash + "&approved=1",
      url.hash.replace(step.id, "../"),
      url.hash.replace(step.reviewDigest!, "no"),
    ]) {
      expect(parseReviewLink(hash)).toBeNull();
    }
  });
});
