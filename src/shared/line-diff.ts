/**
 * A line diff between two versions of a text file, as hunks that can each be put back on their
 * own. Shared by the main process (which writes the file) and the renderer (which shows it), so
 * both see the same hunks. Lines keep their line endings, so putting a hunk back is exact.
 */

export interface DiffHunk {
  index: number;
  /** First line (0-based) of the hunk in the earlier version. */
  beforeStart: number;
  /** First line (0-based) of the hunk in the later version. */
  afterStart: number;
  removed: string[];
  added: string[];
  /** Identifies the hunk's content, so a request can't revert a different one. */
  key: string;
}

export type DiffRow =
  | { kind: "context"; text: string; before: number; after: number }
  | { kind: "removed"; text: string; before: number; hunk: number }
  | { kind: "added"; text: string; after: number; hunk: number }
  | { kind: "fold"; count: number };

/** Above this many line pairs the diff isn't computed (the file can still be put back whole). */
export const MAX_DIFF_CELLS = 4_000_000;
const CONTEXT_LINES = 3;

/** Lines with their endings, so joining them gives the text back exactly. */
export function splitLinesKeepEndings(text: string): string[] {
  return text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
}

type Op = { kind: "equal" | "removed" | "added"; text: string };

// A path with at most this many insertions and deletions never moves farther
// than this from the diagonal, even if the edits are thousands of lines apart.
const EDIT_BAND = 16;

/** Longest common subsequence lengths for the suffixes starting at (i, j). */
function buildLcs(a: string[], b: string[]): (i: number, j: number) => number {
  if (!a.length || !b.length) return () => 0;
  if (Math.min(a.length, b.length) <= 4 * EDIT_BAND) return lcsTable(a, b);

  // Compare integer IDs instead of repeatedly comparing the same long lines.
  // Zero is reserved for lines absent from the earlier version.
  const ids = new Map<string, number>();
  const left = a.map((line) => {
    let id = ids.get(line);
    if (id === undefined) {
      id = ids.size + 1;
      ids.set(line, id);
    }
    return id;
  });
  const right = b.map((line) => ids.get(line) ?? 0);
  if (!right.some(Boolean)) return () => 0;
  const tryBand = Math.abs(a.length - b.length) <= EDIT_BAND;
  return lcsTable(left, right, tryBand ? EDIT_BAND : 0);
}

function lcsTable(
  a: string[] | number[],
  b: string[] | number[],
  band = 0,
): (i: number, j: number) => number {
  const n = a.length;
  const m = b.length;
  // Each band row represents columns i-band through i+band, plus a zero
  // guard on either side. A full table uses ordinary row-major indexing.
  const width = band ? 2 * band + 3 : m + 1;
  const rowStart = (i: number) => i * width + (band ? band + 1 - i : 0);
  // The shorter side has at most sqrt(MAX_DIFF_CELLS) lines.
  const lengths = new Uint16Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i--) {
    const row = rowStart(i);
    const next = rowStart(i + 1);
    const first = band ? Math.max(0, i - band) : 0;
    const end = band ? Math.min(m, i + band + 1) : m;
    for (let j = end - 1; j >= first; j--) {
      lengths[row + j] =
        a[i] === b[j]
          ? lengths[next + j + 1] + 1
          : Math.max(lengths[next + j], lengths[row + j + 1]);
    }
  }
  // Accept the narrow table only when it proves *every* optimal path fits.
  // Otherwise recompute in full, preserving the original deletion-first ties.
  if (band && n + m - 2 * lengths[rowStart(0)] > band) return lcsTable(a, b);
  return (i, j) => lengths[rowStart(i) + j];
}

function diffOps(a: string[], b: string[]): Op[] | null {
  // Common head and tail first: most edits are small and local.
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head += 1;
  let tail = 0;
  while (
    tail < a.length - head &&
    tail < b.length - head &&
    a[a.length - 1 - tail] === b[b.length - 1 - tail]
  )
    tail += 1;
  const midA = a.slice(head, a.length - tail);
  const midB = b.slice(head, b.length - tail);
  const n = midA.length;
  const m = midB.length;
  if (n * m > MAX_DIFF_CELLS) return null;
  const lcs = buildLcs(midA, midB);
  const ops: Op[] = a.slice(0, head).map((text) => ({ kind: "equal" as const, text }));
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (midA[i] === midB[j]) {
      ops.push({ kind: "equal", text: midA[i] });
      i += 1;
      j += 1;
    } else if (lcs(i + 1, j) >= lcs(i, j + 1)) {
      ops.push({ kind: "removed", text: midA[i] });
      i += 1;
    } else {
      ops.push({ kind: "added", text: midB[j] });
      j += 1;
    }
  }
  while (i < n) ops.push({ kind: "removed", text: midA[i++] });
  while (j < m) ops.push({ kind: "added", text: midB[j++] });
  for (const text of a.slice(a.length - tail)) ops.push({ kind: "equal", text });
  return ops;
}

function hunkKey(removed: string[], added: string[], beforeStart: number): string {
  // Short, stable fingerprint (FNV-1a) of the hunk's place and lines.
  let hash = 0x811c9dc5;
  const separator = String.fromCharCode(0);
  const text = [String(beforeStart), removed.join(""), added.join("")].join(separator);
  for (let k = 0; k < text.length; k += 1) {
    hash ^= text.charCodeAt(k);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `${beforeStart}-${removed.length}-${added.length}-${hash.toString(16)}`;
}

function groupHunks(ops: Op[]): Array<DiffHunk & { opStart: number; opEnd: number }> {
  const hunks: Array<DiffHunk & { opStart: number; opEnd: number }> = [];
  let before = 0;
  let after = 0;
  let k = 0;
  while (k < ops.length) {
    if (ops[k].kind === "equal") {
      before += 1;
      after += 1;
      k += 1;
      continue;
    }
    const opStart = k;
    const beforeStart = before;
    const afterStart = after;
    const removed: string[] = [];
    const added: string[] = [];
    while (k < ops.length && ops[k].kind !== "equal") {
      if (ops[k].kind === "removed") {
        removed.push(ops[k].text);
        before += 1;
      } else {
        added.push(ops[k].text);
        after += 1;
      }
      k += 1;
    }
    hunks.push({
      index: hunks.length,
      beforeStart,
      afterStart,
      removed,
      added,
      key: hunkKey(removed, added, beforeStart),
      opStart,
      opEnd: k,
    });
  }
  return hunks;
}

/** The hunks between two versions, or null when the files are too big to diff line by line. */
export function diffHunks(before: string, after: string): DiffHunk[] | null {
  const ops = diffOps(splitLinesKeepEndings(before), splitLinesKeepEndings(after));
  if (!ops) return null;
  return groupHunks(ops).map(({ opStart: _s, opEnd: _e, ...hunk }) => hunk);
}

/**
 * The later version with one hunk put back as it was, or null when the hunk isn't there (the
 * key must match, so a stale request changes nothing).
 */
export function revertHunk(
  before: string,
  after: string,
  index: number,
  key: string,
): string | null {
  const ops = diffOps(splitLinesKeepEndings(before), splitLinesKeepEndings(after));
  if (!ops) return null;
  const hunk = groupHunks(ops)[index];
  if (!hunk || hunk.key !== key) return null;
  const out: string[] = [];
  for (let k = 0; k < ops.length; k += 1) {
    const op = ops[k];
    const inHunk = k >= hunk.opStart && k < hunk.opEnd;
    if (op.kind === "equal") out.push(op.text);
    else if (inHunk ? op.kind === "removed" : op.kind === "added") out.push(op.text);
  }
  return out.join("");
}

/** Review needs both rows and revert keys. Compute the alignment only once. */
export function buildLineDiff(
  before: string,
  after: string,
): { rows: DiffRow[]; hunks: DiffHunk[] } | null {
  const ops = diffOps(splitLinesKeepEndings(before), splitLinesKeepEndings(after));
  if (!ops) return null;
  const hunks = groupHunks(ops);
  const hunkAt = new Map<number, number>();
  for (const hunk of hunks)
    for (let k = hunk.opStart; k < hunk.opEnd; k += 1) hunkAt.set(k, hunk.index);
  // Which ops sit within a few lines of a change, worked out once.
  const near = new Uint8Array(ops.length);
  for (const hunk of hunks) {
    const from = Math.max(0, hunk.opStart - CONTEXT_LINES);
    const to = Math.min(ops.length, hunk.opEnd + CONTEXT_LINES);
    for (let k = from; k < to; k += 1) near[k] = 1;
  }
  const rows: DiffRow[] = [];
  let beforeLine = 0;
  let afterLine = 0;
  let folded = 0;
  const flush = () => {
    if (folded > 0) rows.push({ kind: "fold", count: folded });
    folded = 0;
  };
  ops.forEach((op, k) => {
    const text = op.text.replace(/\r?\n$/, "");
    if (op.kind === "equal") {
      if (near[k]) {
        flush();
        rows.push({ kind: "context", text, before: beforeLine, after: afterLine });
      } else folded += 1;
      beforeLine += 1;
      afterLine += 1;
    } else if (op.kind === "removed") {
      flush();
      rows.push({ kind: "removed", text, before: beforeLine, hunk: hunkAt.get(k)! });
      beforeLine += 1;
    } else {
      flush();
      rows.push({ kind: "added", text, after: afterLine, hunk: hunkAt.get(k)! });
      afterLine += 1;
    }
  });
  flush();
  return { rows, hunks: hunks.map(({ opStart: _s, opEnd: _e, ...hunk }) => hunk) };
}

/** Changed lines with a few lines of context, the rest folded. */
export function diffRows(before: string, after: string): DiffRow[] | null {
  return buildLineDiff(before, after)?.rows ?? null;
}
