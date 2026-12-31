import type {
  MergeReviewGroup,
  MergeReviewTask,
  WorktreeReviewResult,
} from "../../../shared/types";
import { splitPatch } from "../../../shared/review-patch";
import type { AlignedPatch } from "./align-patches";

/** Comparing alternatives is a separate question from checking for a merge conflict.
 * A common title is not a relationship. */
export function pairedApproaches(groups: MergeReviewGroup[] | undefined, selected: string) {
  const match = groups?.find(
    (group) => group.compareGroupId && group.tasks.some((t) => t.taskId === selected),
  );
  if (!match || match.tasks.length < 2) return [];
  return [...match.tasks].sort((a, b) => (a.variant ?? Infinity) - (b.variant ?? Infinity));
}

export function approachName(row: MergeReviewTask, rows: MergeReviewTask[]) {
  const number = row.variant || rows.indexOf(row) + 1;
  return number > 0 && number < 27 ? String.fromCharCode(64 + number) : String(number);
}

/** "A and B", or "A, B and C" for three. */
export function approachNames(rows: MergeReviewTask[]) {
  const names = rows.map((row) => approachName(row, rows));
  return names.length > 1 ? names.slice(0, -1).join(", ") + " and " + names.at(-1) : names.join("");
}

type PatchFile = ReturnType<typeof splitPatch>[number];
export type FilePair = { file: string; left?: PatchFile; right?: PatchFile };
export function pairedFiles(
  left?: WorktreeReviewResult,
  right?: WorktreeReviewResult,
  pending = false,
) {
  if (!left?.success || !right?.success) return [];
  const files = new Map<string, FilePair>();
  for (const [side, patch] of [
    ["left", left],
    ["right", right],
  ] as const) {
    for (const entry of splitPatch((pending ? patch.pendingDiff : patch.diff) || "")) {
      const pair = files.get(entry.title) ?? { file: entry.title };
      pair[side] = entry;
      files.set(entry.title, pair);
    }
  }
  // Lead with files both proposals touch, then one-sided files, keeping Git's order.
  return [...files.values()].sort(
    (a, b) => Number(!!b.left && !!b.right) - Number(!!a.left && !!a.right),
  );
}

/** One line that says how the two versions of a file relate. */
export function differenceSummary(
  file: FilePair,
  aligned: AlignedPatch | undefined,
  nameA: string,
  nameB: string,
) {
  if (!file.left || !file.right) return `Only ${file.left ? nameA : nameB} changes this file`;
  if (file.left.binary || file.right.binary) return "Both change this file";
  if (!aligned) return "Too large to line up. Each column shows its own changes.";
  const { onlyLeft, onlyRight, shared } = aligned;
  if (!onlyLeft && !onlyRight)
    return aligned.rows.every((row) => row.same)
      ? "Both make the same change"
      : "Only blank or unchanged lines differ";
  return `Marked lines differ · ${onlyLeft} only in ${nameA} · ${onlyRight} only in ${nameB} · ${shared} the same`;
}

export function comparisonContext(left: MergeReviewTask, right: MergeReviewTask) {
  const a = left.candidate,
    b = right.candidate;
  if (!a || !b) return "The comparison requires two available checkouts.";
  if (a.startingCommit !== b.startingCommit)
    return "These branches started at different commits. Each column shows changes from its own base.";
  if (a.baseBranch !== b.baseBranch || a.target !== b.target || a.ancestor !== b.ancestor)
    return "The two comparisons use different targets or ancestors. Inspect both before choosing.";
  if (a.kind !== b.kind || a.command !== b.command || a.environment !== b.environment)
    return "The required checks or environments differ. A pass in one column may cover less than the other.";
  return undefined;
}
