import {
  SECOND_OPINION_VERDICT_LABELS,
  type SecondOpinionPreview,
  type SecondOpinionView,
} from "../../shared/second-opinion";

const count = (number: number, one: string, many = `${one}s`) =>
  `${number} ${number === 1 ? one : many}`;

/** The one line a review keeps under the reply it is about. */
export function reviewLine(review: SecondOpinionView): string {
  const { label } = review.reviewer;
  if (review.status === "running") return `${label} is reading…`;
  if (review.status === "stopped") return `${label}: stopped`;
  if (review.status === "failed") return `${label}: didn't finish`;
  if (!review.result) return `${label}: second opinion`;
  const points = review.result.points.length;
  return `${label}: ${points > 0 ? count(points, "point") : SECOND_OPINION_VERDICT_LABELS[review.result.verdict]}`;
}

const duration = (ms: number) => {
  const seconds = Math.max(1, Math.round(ms / 1000));
  return seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
};

/** Under the panel's title: who, how much it read, how long it took. */
export function reviewFacts(review: SecondOpinionView): string {
  return [
    review.reviewer.label,
    ...(review.filesRead > 0 ? [`read ${count(review.filesRead, "file")}`] : []),
    ...(review.durationMs !== undefined ? [duration(review.durationMs)] : []),
  ].join(" · ");
}

/** What leaves the session, and for whom, before the person sends it. */
export function sendsWhat(preview: SecondOpinionPreview, provider: string): string {
  const files = preview.files.length;
  return `Sends this reply${files > 0 ? ` and ${count(files, "changed file")}` : ""} to ${provider}. It can read the rest of this folder, but change nothing.`;
}

export function leavesOut(preview: SecondOpinionPreview): string | null {
  if (preview.leftOut === 0) return null;
  return `${count(preview.leftOut, "changed file")} ${preview.leftOut === 1 ? "is" : "are"} left out: secrets, files outside the folder, or over the limit.`;
}
