import { describe, expect, it } from "vitest";
import {
  parseMarkdownTable,
  parseMarkdownTableAt,
  splitMarkdownTableRow,
} from "../markdown-tables";

describe("splitMarkdownTableRow", () => {
  it.each([
    ["with outer pipes", "| a | b |"],
    ["without outer pipes", "a | b"],
    ["with a leading pipe only", "| a | b"],
    ["with a trailing pipe only", "a | b |"],
    ["with spaces around the row", "  |a|b|  "],
  ])("splits a row %s", (_name, line) => {
    expect(splitMarkdownTableRow(line)).toEqual(["a", "b"]);
  });

  it("keeps an escaped pipe in its cell", () => {
    expect(splitMarkdownTableRow(String.raw`| a \| b | c |`)).toEqual(["a | b", "c"]);
    expect(splitMarkdownTableRow(String.raw`a | b \|`)).toEqual(["a", "b |"]);
  });

  it("leaves other backslashes alone", () => {
    expect(splitMarkdownTableRow(String.raw`| C:\temp | \* |`)).toEqual([
      String.raw`C:\temp`,
      String.raw`\*`,
    ]);
  });

  it("keeps empty cells", () => {
    expect(splitMarkdownTableRow("| a |  | c |")).toEqual(["a", "", "c"]);
    expect(splitMarkdownTableRow("|| b ||")).toEqual(["", "b", ""]);
    expect(splitMarkdownTableRow("")).toEqual([""]);
  });
});

describe("parseMarkdownTableAt", () => {
  it("reads the alignment of each column", () => {
    const parsed = parseMarkdownTableAt(["| a | b | c | d |", "| --- | :-- | :-: | --: |"], 0);
    expect(parsed?.table).toEqual({
      header: ["a", "b", "c", "d"],
      alignments: [undefined, "left", "center", "right"],
      rows: [],
    });
  });

  it("starts at the given line and returns the first line after the table", () => {
    const lines = ["Intro", "| a | b |", "|---|---|", "| 1 | 2 |", "| 3 |", "", "| x | y |"];
    expect(parseMarkdownTableAt(lines, 1)).toEqual({
      table: {
        header: ["a", "b"],
        alignments: [undefined, undefined],
        // A short row keeps its own number of cells.
        rows: [["1", "2"], ["3"]],
      },
      end: 5,
    });
    expect(parseMarkdownTableAt(lines, 0)).toBeNull();
    expect(parseMarkdownTableAt(lines, 6)).toBeNull();
    expect(parseMarkdownTableAt(lines, lines.length)).toBeNull();
  });

  it.each([
    ["there is no delimiter row", ["| a | b |", "| 1 | 2 |"]],
    ["the delimiter row has fewer cells", ["| a | b |", "| --- |"]],
    ["the delimiter row has more cells", ["| a | b |", "|---|---|---|"]],
    ["a delimiter cell is empty", ["| a | b |", "| --- | |"]],
    ["the delimiter row has no pipe", ["| a |", "---"]],
    ["the header has no pipe", ["a", "| --- |"]],
  ])("returns null when %s", (_name, lines) => {
    expect(parseMarkdownTableAt(lines, 0)).toBeNull();
  });
});

describe("parseMarkdownTable", () => {
  const table = { header: ["a", "b"], alignments: ["right", undefined], rows: [["1", "2"]] };

  it("parses text that is one table", () => {
    expect(parseMarkdownTable("| a | b |\n| --: | --- |\n| 1 | 2 |")).toEqual(table);
  });

  it("ignores Windows line endings, indentation and blank lines around the table", () => {
    expect(parseMarkdownTable("\r\n  a | b\r\n  --: | ---\r\n  1 | 2\r\n\r\n")).toEqual(table);
  });

  it.each([
    ["text after the table", "| a | b |\n|---|---|\n| 1 | 2 |\n\nMore text"],
    ["text before the table", "Text\n| a | b |\n|---|---|"],
    ["a second table", "| a |\n|---|\n\n| b |\n|---|"],
    ["no table", "Just text"],
    ["nothing", ""],
  ])("returns null for %s", (_name, text) => {
    expect(parseMarkdownTable(text)).toBeNull();
  });
});
