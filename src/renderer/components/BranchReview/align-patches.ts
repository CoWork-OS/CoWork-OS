import { changedLines } from "./verdict";

export type PatchLine = ReturnType<typeof changedLines>[number];
export interface AlignedRow {
  left?: PatchLine;
  right?: PatchLine;
  /** Both approaches have this exact line, with the same change to it. */
  same: boolean;
}
export interface AlignedPatch {
  rows: AlignedRow[];
  /** Added or removed lines, without blank ones. */
  onlyLeft: number;
  onlyRight: number;
  shared: number;
}

/** Four million cells take a few tens of milliseconds. Larger pairs are shown unaligned. */
const MAX_CELLS = 4_000_000;

const isHeader = (line: PatchLine) => line.tone === "hunk" || line.tone === "info";
const isBlank = (line: PatchLine) => !isHeader(line) && !line.line.slice(1).trim();
const isChange = (line?: PatchLine) =>
  !!line && (line.tone === "add" || line.tone === "delete") && !isBlank(line);

/** A block header matches when both blocks start at the same place in the shared base. Its
 * length differs whenever the changes do. */
function identity(line: PatchLine) {
  if (line.tone === "hunk") return "@" + (/^@@ -(\d+)/.exec(line.line)?.[1] ?? line.line);
  return line.tone + "\n" + line.line;
}

/** Pair the lines that match nothing on the other side, keeping headers beside headers. */
function pairRest(left: PatchLine[], right: PatchLine[]) {
  const rows: AlignedRow[] = [];
  let i = 0;
  let j = 0;
  while (i < left.length || j < right.length) {
    const a = left[i];
    const b = right[j];
    if (a && b && isHeader(a) !== isHeader(b)) {
      if (isHeader(a)) {
        rows.push({ right: b, same: false });
        j++;
      } else {
        rows.push({ left: a, same: false });
        i++;
      }
      continue;
    }
    rows.push({ left: a, right: b, same: false });
    if (a) i++;
    if (b) j++;
  }
  return rows;
}

/** Line up two patches of one file. Both start from the same base, so matching lines are the
 * parts where the approaches agree and the rest is where they differ. Returns undefined when
 * the pair is too large to compare. */
export function alignPatches(leftText: string, rightText: string): AlignedPatch | undefined {
  const left = changedLines(leftText);
  const right = changedLines(rightText);
  const a = left.map(identity);
  const b = right.map(identity);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (
    end < a.length - start &&
    end < b.length - start &&
    a[a.length - 1 - end] === b[b.length - 1 - end]
  )
    end++;
  const n = a.length - start - end;
  const m = b.length - start - end;
  if (n * m > MAX_CELLS) return;
  // Longest common subsequence. Blank lines appear everywhere and count for little, so they
  // cannot pull unrelated paragraphs or functions onto the same row.
  const width = m + 1;
  const score = new Uint32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i--) {
    const weight = isBlank(left[start + i]) ? 1 : 8;
    for (let j = m - 1; j >= 0; j--) {
      const skip = Math.max(score[(i + 1) * width + j], score[i * width + j + 1]);
      score[i * width + j] =
        a[start + i] === b[start + j]
          ? Math.max(skip, score[(i + 1) * width + j + 1] + weight)
          : skip;
    }
  }
  const rows: AlignedRow[] = [];
  const match = (i: number, j: number) => rows.push({ left: left[i], right: right[j], same: true });
  for (let i = 0; i < start; i++) match(i, i);
  let i = 0;
  let j = 0;
  let restLeft: PatchLine[] = [];
  let restRight: PatchLine[] = [];
  const flush = () => {
    rows.push(...pairRest(restLeft, restRight));
    restLeft = [];
    restRight = [];
  };
  while (i < n && j < m) {
    const here = score[i * width + j];
    if (
      a[start + i] === b[start + j] &&
      here === score[(i + 1) * width + j + 1] + (isBlank(left[start + i]) ? 1 : 8)
    ) {
      flush();
      match(start + i++, start + j++);
    } else if (here === score[(i + 1) * width + j]) restLeft.push(left[start + i++]);
    else restRight.push(right[start + j++]);
  }
  while (i < n) restLeft.push(left[start + i++]);
  while (j < m) restRight.push(right[start + j++]);
  flush();
  for (let k = end; k > 0; k--) match(left.length - k, right.length - k);
  const count = (test: (row: AlignedRow) => boolean) => rows.filter(test).length;
  return {
    rows,
    onlyLeft: count((row) => !row.same && isChange(row.left)),
    onlyRight: count((row) => !row.same && isChange(row.right)),
    shared: count((row) => row.same && isChange(row.left)),
  };
}
