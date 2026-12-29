import { expect, it } from "vitest";
import { cutText, oneLine } from "../chat-text";

it("puts a text on one line without breaking what it says", () => {
  expect(oneLine(" Fix\n\tthe\u0000 build\u202e ", 50)).toBe("Fix the build");
  const family = "👩\u200d👧 می\u200cروم";
  expect(oneLine(family, 50)).toBe(family);
  expect(oneLine("abcdef", 4)).toBe("abc…");
  // Not half of an emoji.
  expect(cutText("ab👩cd", 4)).toBe("ab…");
});
