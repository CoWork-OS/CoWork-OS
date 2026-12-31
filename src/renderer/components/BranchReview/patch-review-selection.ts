import type { SecondOpinionView } from "../../../shared/second-opinion";

/** Never substitute another review for a link whose evidence went stale. */
export function selectPatchReview(
  reviews: SecondOpinionView[],
  revision: string,
  requestedId?: string,
) {
  const choices = reviews.filter((review) => !review.stale && review.patch?.revision === revision);
  const current = requestedId ? choices.find((review) => review.id === requestedId) : choices[0];
  return { choices, current };
}

export function selectedFindings(current: SecondOpinionView | undefined, selected: number[]) {
  if (!current?.result || current.stale) return [];
  return current.result.points
    .map((point) => point.number)
    .filter((number) => selected.includes(number) && !current.sent.includes(number));
}
