import { describe, expect, it } from "vitest";
import type { SecondOpinionView } from "../../../../shared/second-opinion";
import { selectPatchReview, selectedFindings } from "../patch-review-selection";

const review = (id: string, revision = "v2", stale = false) =>
  ({
    id,
    patch: { revision },
    stale,
    sent: [2],
    result: { points: [{ number: 1 }, { number: 2 }] },
  }) as SecondOpinionView;
const reviews = [
  review("new"),
  review("earlier"),
  review("old", "v1"),
  review("stale", "v2", true),
];

describe("opening findings for a precise patch review", () => {
  it("allows all current reviewers, keeping an explicit earlier selection even after another review", () => {
    const result = selectPatchReview(reviews, "v2", "earlier");
    expect(result.choices.map((item) => item.id)).toEqual(["new", "earlier"]);
    expect(result.current?.id).toBe("earlier");
    expect(selectPatchReview(reviews, "v2").current?.id).toBe("new");
  });

  it.each(["old", "stale", "missing"])(
    "never silently redirects %s to a different reviewer",
    (id) => {
      expect(selectPatchReview(reviews, "v2", id).current).toBeUndefined();
    },
  );

  it("only returns selected, current and unanswered points", () => {
    expect(selectedFindings(reviews[0], [1, 1, 2, 3])).toEqual([1]);
    expect(selectedFindings(reviews[3], [1])).toEqual([]);
    expect(selectedFindings(undefined, [1])).toEqual([]);
  });
});
