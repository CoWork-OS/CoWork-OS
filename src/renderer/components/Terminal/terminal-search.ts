import type { IBuffer, IBufferCell, IBufferLine } from "@xterm/xterm";

/** One piece of a match. A match that wraps has a piece on each row. */
export interface MatchPart {
  row: number;
  col: number;
  cells: number;
}
export type TerminalMatch = readonly [MatchPart, ...MatchPart[]];

type SearchBuffer = Pick<IBuffer, "length" | "getLine">;

/** Enough to step through, and little enough to keep up with a program that prints a lot. */
export const MAX_MATCHES = 5_000;

/** The text as typed, without regard to case. Nothing in it has a special meaning. */
function pattern(query: string): RegExp {
  return new RegExp(query.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&"), "giu");
}

/** The cell each character of the row's text stands in. Wide ones take two cells, some none. */
function cellsOf(line: IBufferLine, text: string): number[] {
  const cells: number[] = [];
  let cell: IBufferCell | undefined;
  for (let col = 0; col < line.length && cells.length < text.length; col++) {
    cell = line.getCell(col, cell);
    if (!cell || cell.getWidth() === 0) continue;
    const size = cell.getChars().length || 1;
    for (let i = 0; i < size; i++) cells.push(col);
  }
  return cells;
}

/**
 * Every place the text stands in, from the oldest line to the newest. A line the terminal wrapped
 * is read as one. When there are more than `limit`, the newest are kept.
 */
export function findInTerminal(
  buffer: SearchBuffer,
  query: string,
  limit = MAX_MATCHES,
): { matches: TerminalMatch[]; more: boolean } {
  const found: TerminalMatch[] = [];
  if (!query) return { matches: found, more: false };
  const search = pattern(query);
  for (let end = buffer.length - 1; end >= 0; end--) {
    let start = end;
    while (start > 0 && buffer.getLine(start)?.isWrapped) start--;
    const rows: Array<{
      row: number;
      line: IBufferLine;
      text: string;
      from: number;
      cells?: number[];
    }> = [];
    let text = "";
    for (let row = start; row <= end; row++) {
      const line = buffer.getLine(row);
      if (!line) continue;
      // The blank rest of a row counts only where the line goes on below it.
      const part = line.translateToString(row === end);
      rows.push({ row, line, text: part, from: text.length });
      text += part;
    }
    end = start;
    const here: TerminalMatch[] = [];
    // Matches come in order, so a very long line is gone through once and not once for each.
    let at = 0;
    for (const match of text.matchAll(search)) {
      const until = match.index + match[0].length;
      const parts: MatchPart[] = [];
      while (at < rows.length - 1 && rows[at].from + rows[at].text.length <= match.index) at++;
      for (let next = at; next < rows.length && rows[next].from < until; next++) {
        const item = rows[next];
        const { row, line, text: part, from } = item;
        const first = Math.max(match.index - from, 0);
        const last = Math.min(until - from, part.length) - 1;
        if (last < first) continue;
        const cells = (item.cells ??= cellsOf(line, part));
        const col = cells[first];
        const lastCol = cells[last];
        if (col === undefined || lastCol === undefined) continue;
        const width = line.getCell(lastCol)?.getWidth() || 1;
        parts.push({ row, col, cells: lastCol + width - col });
      }
      if (parts.length > 0) here.push(parts as [MatchPart, ...MatchPart[]]);
    }
    for (const match of here.reverse()) {
      if (found.length === limit) return { matches: found.reverse(), more: true };
      found.push(match);
    }
  }
  return { matches: found.reverse(), more: false };
}

/** The same matches after lines above them were dropped or added. Those that are gone stay out. */
export function shiftMatches(matches: readonly TerminalMatch[], by: number): TerminalMatch[] {
  return matches
    .map((match) => match.map((part) => ({ ...part, row: part.row + by })))
    .filter((match): match is [MatchPart, ...MatchPart[]] => match[0].row >= 0);
}

/** The match at this place, or the nearest one when it is gone. -1 when there is none. */
export function matchNear(
  matches: readonly TerminalMatch[],
  place: { row: number; col: number } | undefined,
): number {
  if (!place) return matches.length - 1;
  let best = -1;
  let distance: [number, number] = [Infinity, Infinity];
  for (let i = 0; i < matches.length; i++) {
    const [{ row, col }] = matches[i];
    const next: [number, number] = [Math.abs(row - place.row), Math.abs(col - place.col)];
    if (next[0] < distance[0] || (next[0] === distance[0] && next[1] < distance[1])) {
      best = i;
      distance = next;
    }
  }
  return best;
}
