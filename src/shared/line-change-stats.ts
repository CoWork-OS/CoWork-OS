export interface LineChangeStats {
  added: number;
  removed: number;
}

function countLines(text: string): number {
  let total = 0;
  for (let i = 0; i < text.length;) {
    total++;
    const end = text.indexOf("\n", i);
    if (end === -1) break;
    i = end + 1;
  }
  return total;
}

function splitLines(text: string): string[] {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
}

/**
 * Approximate "+added −removed" line counts between two versions of a text.
 * Lines are matched as a multiset, so moved lines count as unchanged; that keeps it linear
 * and close to a real diff for the feed's file rows without a full diff algorithm.
 */
export function countLineChanges(before: string, after: string): LineChangeStats {
  if (before === after) return { added: 0, removed: 0 };
  // Eliminate equal whole lines at both ends before building the multiset.
  // Compare blocks so small edits in large files do not allocate a string per line.
  const block = 2048;
  const limit = Math.min(before.length, after.length);
  let prefix = 0;
  let suffix = 0;
  while (
    prefix + block <= limit &&
    before.slice(prefix, prefix + block) === after.slice(prefix, prefix + block)
  ) {
    prefix += block;
  }
  while (
    prefix + suffix + block <= limit &&
    before.slice(-suffix - block, before.length - suffix) ===
      after.slice(-suffix - block, after.length - suffix)
  ) {
    suffix += block;
  }
  // Never cancel just part of a line, even when one version ends mid-line.
  if (prefix) prefix = before.lastIndexOf("\n", prefix - 1) + 1;
  if (suffix) {
    const newline = before.indexOf("\n", before.length - suffix);
    suffix = newline < 0 ? 0 : before.length - newline - 1;
  }
  before = before.slice(prefix, before.length - suffix);
  after = after.slice(prefix, after.length - suffix);
  if (!before) return { added: countLines(after), removed: 0 };
  if (!after) return { added: 0, removed: countLines(before) };
  const remaining = new Map<string, number>();
  for (const line of splitLines(before)) {
    remaining.set(line, (remaining.get(line) ?? 0) + 1);
  }
  let added = 0;
  for (const line of splitLines(after)) {
    const count = remaining.get(line) ?? 0;
    if (count > 0) {
      remaining.set(line, count - 1);
    } else {
      added += 1;
    }
  }
  let removed = 0;
  for (const count of remaining.values()) removed += count;
  return { added, removed };
}
