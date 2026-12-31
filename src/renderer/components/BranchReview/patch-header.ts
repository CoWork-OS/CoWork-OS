import type { changedLines } from "./verdict";

type PatchLine = ReturnType<typeof changedLines>[number];

/** Git describes a file and each block of changes in its own notation. Say the same in
 * words. Lines of the file itself, and headers without a plain equivalent, stay as written. */
export function patchLineText({ line, tone }: Pick<PatchLine, "line" | "tone">): string {
  if (tone === "hunk") {
    const match = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/.exec(line);
    if (!match) return line;
    const [, oldStart, oldCount = "1", newStart, newCount = "1", context] = match;
    // A block that only deletes has no lines left in the new version.
    const removed = Number(newCount) === 0;
    const start = Number(removed ? oldStart : newStart);
    const count = Number(removed ? oldCount : newCount);
    const range = count > 1 ? `Lines ${start}–${start + count - 1}` : `Line ${start}`;
    return [range, context].filter(Boolean).join(" · ");
  }
  if (tone === "info") {
    const mode = /^(new|deleted) file mode (\d+)$/.exec(line);
    if (mode) {
      const kind = mode[2] === "100755" ? " · executable" : mode[2] === "120000" ? " · link" : "";
      return (mode[1] === "new" ? "New file" : "Deleted file") + kind;
    }
  }
  return line;
}
