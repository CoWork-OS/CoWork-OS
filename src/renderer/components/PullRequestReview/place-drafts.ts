import {
  noPatchReason,
  placeComment,
  type PatchSide,
  type PullRequestFile,
  type PullRequestThread,
} from "../../../shared/pull-request-review";
import { changedLines } from "../../../shared/review-patch";
import type { PlacedDraft } from "../../state/pull-request-draft-store";

/** Lines shown at first. The files after that are folded. */
export const FIRST_LINES = 3_000;

/** The files that are open at first: all, or as many as fit. */
export function openAtFirst(files: readonly PullRequestFile[], room = FIRST_LINES): Set<string> {
  const open = new Set<string>();
  let left = room;
  for (const { path, lines } of files) {
    if (lines > left) continue;
    left -= lines;
    open.add(path);
  }
  return open;
}

/** The line each comment belongs to now. One without a line is not in the changes any more. */
export function placeDrafts(
  comments: readonly PlacedDraft[],
  files: readonly PullRequestFile[],
): Map<string, number | undefined> {
  const patches = new Map(files.map((file) => [file.path, file.patch]));
  return new Map(
    comments.map((comment) => [comment.id, placeComment(patches.get(comment.path), comment)]),
  );
}

/** Why a comment lost its place. */
export function lostReason(comment: PlacedDraft, files: readonly PullRequestFile[]): string {
  const file = files.find((one) => one.path === comment.path);
  if (!file) return "This file is no longer in the changes.";
  if (!file.patch) return noPatchReason(file);
  return "This line is no longer in the changes.";
}

export const lineKey = (side: PatchSide, line: number) => `${side}:${line}`;

/** Threads by the line they stand under. Those on the whole file, or on a line that isn't shown, come first. */
export function placeThreads(
  threads: readonly PullRequestThread[],
  patch: string | undefined,
): { top: PullRequestThread[]; under: Map<string, PullRequestThread[]> } {
  const top: PullRequestThread[] = [];
  const under = new Map<string, PullRequestThread[]>();
  if (threads.length === 0) return { top, under };
  const shown = new Set(
    changedLines(patch ?? "").flatMap(({ before, after }) => [`LEFT:${before}`, `RIGHT:${after}`]),
  );
  for (const thread of threads) {
    const key = thread.line ? lineKey(thread.side, thread.line) : "";
    if (!shown.has(key)) top.push(thread);
    else under.set(key, [...(under.get(key) ?? []), thread]);
  }
  return { top, under };
}
