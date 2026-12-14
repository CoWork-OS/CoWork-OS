import { describe, expect, it } from "vitest";
import { BoundedRegex } from "../bounded-regex";

describe("bounded regex execution", () => {
  it("matches the same rows as splitting on LF, including an empty final line", async () => {
    const evaluator = new BoundedRegex();
    try {
      const body = "first\nALPHA\nalpha\r\n\nlast\n";
      expect(await evaluator.evaluate("alpha", "iy", [body], "lines")).toEqual([1, 2]);
      for (const pattern of ["alpha", "absent", "^$", "^alpha$", "\\r$", "(?<=a)l", "^"]) {
        const expected = await evaluator.evaluate(pattern, "gi", body.split("\n"), "test", 4);
        expect(await evaluator.evaluate(pattern, "gi", [body], "lines", 4)).toEqual(expected);
      }
    } finally {
      await evaluator.close();
    }
  });

  it("terminates an alternate catastrophic pattern and can subsequently search normally", async () => {
    const evaluator = new BoundedRegex();
    try {
      await expect(
        evaluator.evaluate("(a|aa)+$", "g", ["a".repeat(100) + "!"], "test"),
      ).rejects.toThrow("deadline");
      await evaluator.close();
      expect(await evaluator.evaluate("(?<=a)b", "g", ["ab", "ac"], "test")).toEqual([0]);
      expect(await evaluator.evaluate("", "g", ["ab"], "count")).toEqual([3]);
    } finally {
      await evaluator.close();
    }
  });
});
