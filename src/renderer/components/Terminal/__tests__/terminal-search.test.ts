import { Terminal } from "@xterm/xterm";
import { describe, expect, it } from "vitest";
import { findInTerminal, matchNear, shiftMatches } from "../terminal-search";
import { isTerminalSearchChord } from "../TerminalSearch";

/** The terminal keeps its lines without being shown, so this is the real library. */
async function buffer(text: string, options: { cols?: number; scrollback?: number } = {}) {
  const terminal = new Terminal({ cols: 20, rows: 4, allowProposedApi: true, ...options });
  await new Promise<void>((done) => terminal.write(text.replaceAll("\n", "\r\n"), done));
  return terminal.buffer.active;
}
const places = async (text: string, query: string, options?: { cols?: number }) =>
  findInTerminal(await buffer(text, options), query).matches;

describe("finding text in a terminal", () => {
  it("finds every place from the oldest line to the newest, in any case", async () => {
    const text = "Error one\nfine\nan error and ERROR\n";
    expect(await places(text, "error")).toEqual([
      [{ row: 0, col: 0, cells: 5 }],
      [{ row: 2, col: 3, cells: 5 }],
      [{ row: 2, col: 13, cells: 5 }],
    ]);
    expect(await places(text, "")).toEqual([]);
    expect(await places(text, "missing")).toEqual([]);
  });

  it("takes signs as they are typed", async () => {
    expect(await places("a.b(c) [x] a+b $1\n", "a.b(c) [x]")).toHaveLength(1);
    expect(await places("axb\n", "a.b")).toEqual([]);
    expect(await places("C:\\dir/file-1 {2} ^|?*\n", "\\dir/file-1 {2}")).toHaveLength(1);
    expect(await places("50% done & #1, ~ok\n", "% done & #1, ~")).toHaveLength(1);
  });

  it("reads a wrapped line as one", async () => {
    expect(await places("0123456789abcdef\n", "89ab", { cols: 10 })).toEqual([
      [
        { row: 0, col: 8, cells: 2 },
        { row: 1, col: 0, cells: 2 },
      ],
    ]);
    // Two lines are not one.
    expect(await places("0123456789\nabcdef\n", "89ab", { cols: 10 })).toEqual([]);
  });

  it("knows where a match stands after wide, joined and colored characters", async () => {
    expect(await places("日本 ok\n", "ok")).toEqual([[{ row: 0, col: 5, cells: 2 }]]);
    expect(await places("a 日本 b\n", "日本")).toEqual([[{ row: 0, col: 2, cells: 4 }]]);
    expect(await places("🙂 ok\n", "ok")).toEqual([[{ row: 0, col: 2, cells: 2 }]]);
    expect(await places("e\u0301 ok\n", "ok")).toEqual([[{ row: 0, col: 2, cells: 2 }]]);
    expect(await places("\u001b[31mfa\u001b[0miled\n", "failed")).toEqual([
      [{ row: 0, col: 0, cells: 6 }],
    ]);
  });

  it("keeps the newest when there are too many", async () => {
    const found = findInTerminal(await buffer("x1\nx2\nx3 x4\n"), "x", 2);
    expect(found).toEqual({
      matches: [[{ row: 2, col: 0, cells: 1 }], [{ row: 2, col: 3, cells: 1 }]],
      more: true,
    });
    expect(findInTerminal(await buffer("x1\nx2\n"), "x", 2).more).toBe(false);
  });

  it("goes through a very long line once", async () => {
    const held = await buffer("ab".repeat(20_000), { cols: 10, scrollback: 10_000 });
    let read = 0;
    const counted = {
      length: held.length,
      getLine: (row: number) => {
        const line = held.getLine(row);
        if (!line) return undefined;
        return new Proxy(line, {
          get: (target, key) => {
            if (key === "getCell") read++;
            const value = Reflect.get(target, key, target);
            return typeof value === "function" ? value.bind(target) : value;
          },
        });
      },
    };
    const { matches, more } = findInTerminal(counted, "ba");
    expect(matches).toHaveLength(5_000);
    expect(more).toBe(true);
    expect(matches.at(-1)).toEqual([{ row: 3_999, col: 7, cells: 2 }]);
    expect(matches.some((match) => match.length === 2)).toBe(true);
    expect(read).toBeLessThan(200_000);
  });

  it("moves with its lines when a full terminal drops the oldest", async () => {
    const terminal = new Terminal({ cols: 20, rows: 4, scrollback: 6, allowProposedApi: true });
    const write = (text: string) =>
      new Promise<void>((done) => terminal.write(text.replaceAll("\n", "\r\n"), done));
    await write("x1\n\n\n\n\nx2\n\n\nx3\n");
    const before = findInTerminal(terminal.buffer.active, "x").matches;
    const base = terminal.registerMarker(0);
    const row = base.line;
    await write("\n\n\n");
    expect(base.line).toBeLessThan(row);
    expect(shiftMatches(before, base.line - row)).toEqual(
      findInTerminal(terminal.buffer.active, "x").matches,
    );
    expect(before).toHaveLength(3);
  });

  it("starts at the newest match, and then stays where it was", async () => {
    const matches = await places("x\nx\n\nx x\n", "x");
    expect(matchNear(matches, undefined)).toBe(3);
    expect(matchNear(matches, { row: 1, col: 0 })).toBe(1);
    expect(matchNear(matches, { row: 3, col: 2 })).toBe(3);
    expect(matchNear([], undefined)).toBe(-1);
    expect(matchNear([], { row: 1, col: 0 })).toBe(-1);
  });
});

it("leaves Ctrl+F to the shell", () => {
  const keys = (held: Partial<KeyboardEvent>, key = "f") => ({
    key,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    ...held,
  });
  expect(isTerminalSearchChord(keys({ metaKey: true }), true)).toBe(true);
  expect(isTerminalSearchChord(keys({ ctrlKey: true }), true)).toBe(false);
  expect(isTerminalSearchChord(keys({ ctrlKey: true }), false)).toBe(false);
  expect(isTerminalSearchChord(keys({ ctrlKey: true, shiftKey: true }, "F"), false)).toBe(true);
  expect(isTerminalSearchChord(keys({ metaKey: true, shiftKey: true }, "F"), true)).toBe(false);
});
