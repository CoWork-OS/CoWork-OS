import { classifyRunOutcome } from "../../../shared/run-outcome";
import type { MergeReviewTask } from "../../../shared/types";

export function reviewVerdict(row: MergeReviewTask) {
  const c = row.candidate;
  const proof = c?.history[0];
  const passed =
    !row.inspecting &&
    !row.unavailable &&
    c?.state === "passed" &&
    proof?.passed === true &&
    (c.kind === "files" || proof.exitCode === 0) &&
    c.kind === proof.kind &&
    c.command === proof.command &&
    proof.revision === c.revision &&
    proof.head === c.head &&
    proof.target === c.target &&
    proof.tree === c.tree &&
    !c.pending.length &&
    !c.behind &&
    classifyRunOutcome(row).canAdvance;
  const ready = Boolean(passed && !c?.targetBlock);
  const label =
    row.worktreeStatus === "committing"
      ? "Saving changes"
      : row.inspecting
        ? "Inspecting…"
        : row.unavailable || !c
          ? "Unavailable"
          : c.state === "changed"
            ? "Changed after check"
            : c.state === "dirty"
              ? "Uncommitted edits"
              : c.state === "behind"
                ? "Target advanced"
                : c.state === "empty"
                  ? "No changes"
                  : c.state === "blocked"
                    ? classifyRunOutcome(row).canAdvance
                      ? "Check blocked"
                      : classifyRunOutcome(row).label
                    : c.state === "failed"
                      ? "Check failed"
                      : passed
                        ? c.kind === "patch"
                          ? "Formatting only"
                          : c.kind === "files"
                            ? "Files present"
                            : "Check passed"
                        : "Not checked";
  const tone =
    passed && c?.kind === "command"
      ? "success"
      : c?.state === "failed" || c?.state === "changed" || c?.state === "behind" || row.unavailable
        ? "attention"
        : "muted";
  return { label, ready, tone, reason: row.unavailable || c?.targetBlock || c?.reason };
}

export function changedLines(text: string) {
  let left = 0;
  let right = 0;
  return text
    .replace(/\n$/, "")
    .split("\n")
    .map((line) => {
      const location = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
      if (location) {
        left = Number(location[1]);
        right = Number(location[2]);
        return { line, tone: "hunk", before: "", after: "" };
      }
      if (line.startsWith("diff --git")) {
        left = 0;
        right = 0;
      }
      const inside = left || right;
      return {
        line,
        tone: !inside
          ? "info"
          : line.startsWith("+")
            ? "add"
            : line.startsWith("-")
              ? "delete"
              : "",
        before: inside && /^[ -]/.test(line) ? String(left++) : "",
        after: inside && /^[ +]/.test(line) ? String(right++) : "",
      };
    });
}
