import { describe, expect, it } from "vitest";
import { asciiDigits, dropSpokenEnding } from "../forgiving-input";

describe("dropSpokenEnding", () => {
  it.each([
    ["Acme.", "Acme"],
    ["Acme OS. ", "Acme OS"],
    ["where is it?", "where is it"],
    ["متجر؟", "متجر"],
    ["v1.2", "v1.2"],
    [".", "."],
    ["src/...", "src/..."],
    ["", ""],
  ])("turns %j into %j", (query, expected) => {
    expect(dropSpokenEnding(query)).toBe(expected);
  });
});

it("reads Persian and Arabic digits", () => {
  expect(asciiDigits("۰۱۲۳۴۵۶۷۸۹ ٠١٢٣٤٥٦٧٨٩")).toBe("0123456789 0123456789");
});
