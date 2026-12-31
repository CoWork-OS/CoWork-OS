import { describe, expect, it } from "vitest";
import {
  parseMarkdownTable,
  parseMarkdownTableAt,
  splitMarkdownTableRow,
} from "../markdown-tables";

describe("splitMarkdownTableRow", () => {
  it("splits rows with and without outer pipes and trims cells", () => {
    expect(splitMarkdownTableRow("| Name | Role | Team |")).toEqual(["Name", "Role", "Team"]);
    expect(splitMarkdownTableRow("Name | Role | Team")).toEqual(["Name", "Role", "Team"]);
    expect(splitMarkdownTableRow("  |  Alice  |  Engineer  |  ")).toEqual(["Alice", "Engineer"]);
  });

  it("preserves escaped pipes inside cells including at the end of a row", () => {
    expect(splitMarkdownTableRow("| a \\| b | c |")).toEqual(["a | b", "c"]);
    expect(splitMarkdownTableRow("a \\| b | c\\|")).toEqual(["a | b", "c|"]);
  });

  it("preserves empty cells", () => {
    expect(splitMarkdownTableRow("| | middle | |")).toEqual(["", "middle", ""]);
    expect(splitMarkdownTableRow("first | | last")).toEqual(["first", "", "last"]);
  });
});

describe("parseMarkdownTableAt", () => {
  it("parses header, alignments (left, center, right, default), and body rows", () => {
    const lines = [
      "Intro paragraph",
      "| Item | Qty | Price | Notes |",
      "| :--- | :---: | ---: | --- |",
      "| Apple | 2 | $3.00 | fresh |",
      "| Pear | | $4.50 | a \\| b |",
      "Trailing paragraph",
    ];

    const result = parseMarkdownTableAt(lines, 1);
    expect(result).toEqual({
      table: {
        header: ["Item", "Qty", "Price", "Notes"],
        alignments: ["left", "center", "right", undefined],
        rows: [
          ["Apple", "2", "$3.00", "fresh"],
          ["Pear", "", "$4.50", "a | b"],
        ],
      },
      end: 5,
    });
  });

  it("parses tables without outer pipes and with zero body rows", () => {
    const lines = ["Col A | Col B", "--- | ---:", ""];
    expect(parseMarkdownTableAt(lines, 0)).toEqual({
      table: {
        header: ["Col A", "Col B"],
        alignments: [undefined, "right"],
        rows: [],
      },
      end: 2,
    });
  });

  it("returns null when there is no valid delimiter row or column count mismatches", () => {
    expect(parseMarkdownTableAt(["| A | B |"], 0)).toBeNull();
    expect(parseMarkdownTableAt(["| A | B |", "| 1 | 2 |"], 0)).toBeNull();
    expect(parseMarkdownTableAt(["| A | B |", "| --- | --- | --- |"], 0)).toBeNull();
    expect(parseMarkdownTableAt(["not a table", "| --- | --- |"], 0)).toBeNull();
  });
});

describe("parseMarkdownTable", () => {
  it("parses standalone markdown tables with CRLF or LF line endings", () => {
    const md = "  | Left | Center | Right |\r\n| :-- | :-: | --: |\r\n| 1 | 2 | 3 |  \r\n";
    expect(parseMarkdownTable(md)).toEqual({
      header: ["Left", "Center", "Right"],
      alignments: ["left", "center", "right"],
      rows: [["1", "2", "3"]],
    });
  });

  it("returns null when extra non-table text follows the table or input is not a table", () => {
    const withTrailingText = [
      "| A | B |",
      "| --- | --- |",
      "| 1 | 2 |",
      "Some trailing text",
    ].join("\n");

    expect(parseMarkdownTable(withTrailingText)).toBeNull();
    expect(parseMarkdownTable("just plain text")).toBeNull();
    expect(parseMarkdownTable("| A | B |\n| --- |")).toBeNull();
  });
});
