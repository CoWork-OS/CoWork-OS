import { describe, expect, it } from "vitest";
import { toHeaderValue } from "../email-header";

describe("toHeaderValue", () => {
  it.each(["\r\n", "\n", "\r", "\r\n\r\n"])(
    "puts a value containing %j on one line",
    (lineBreak) => {
      expect(toHeaderValue(`Weekly${lineBreak}report`)).toBe("Weekly report");
    },
  );

  it("unfolds a folded header without adding extra spaces", () => {
    expect(
      toHeaderValue("<first@example.com>\r\n <second@example.com>\r\n\t<third@example.com>"),
    ).toBe("<first@example.com> <second@example.com> <third@example.com>");
  });

  it("does not join text from two lines", () => {
    expect(toHeaderValue("reader@example.co\nm")).toBe("reader@example.co m");
  });

  it.each(["", "Weekly report", "  Two  spaces\tand a tab ", "Ünïcode ✓"])(
    "leaves %j unchanged",
    (value) => {
      expect(toHeaderValue(value)).toBe(value);
    },
  );
});
