import { describe, expect, it } from "vitest";
import { composeSecondOpinionMessage, parseSecondOpinion } from "../second-opinion";

const ANSWER = `Verdict: Would change
Summary: The fix works for one tab, but it breaks a second one.

1. [sure] \`src/queue/drain.ts:42\` The lock is released before the write ends, so two tabs can send the same message. Release it after \`await save()\`.
2. [unsure] \`src/queue/drain.ts:42-50\` The timer may outlive the window.
   Clear it on close:
   \`\`\`ts
   1. not a point
   \`\`\`
3. The reply says the tests pass, but no test covers two tabs.`;

describe("parseSecondOpinion", () => {
  it("reads the verdict, the summary and the points", () => {
    const result = parseSecondOpinion(ANSWER);
    expect(result?.verdict).toBe("would_change");
    expect(result?.summary).toBe("The fix works for one tab, but it breaks a second one.");
    expect(
      result?.points.map(({ number, file, line, unsure }) => [number, file, line, unsure]),
    ).toEqual([
      [1, "src/queue/drain.ts", 42, false],
      [2, "src/queue/drain.ts", 42, true],
      [3, undefined, undefined, false],
    ]);
    expect(result?.points[0].text).toMatch(/^The lock is released before the write ends/);
    expect(result?.points[1].text).toContain("1. not a point");
  });

  it.each([
    ["**Verdict:** Agrees\n**Summary:** All good.", "agrees", "All good."],
    [
      "Some words first.\n\nVerdict: **Disagrees**.\nSummary: Wrong file.",
      "disagrees",
      "Wrong file.",
    ],
    ["Verdict: Can’t tell\nSummary: The tests are missing.", "cant_tell", "The tests are missing."],
    ["Verdict: Cannot tell", "cant_tell", ""],
    [
      "## Verdict: Would change\n\nSummary:\nTwo lines\nof it.\n\n1) [sure] One.",
      "would_change",
      "Two lines of it.",
    ],
  ])("accepts small differences in form: %j", (text, verdict, summary) => {
    expect(parseSecondOpinion(text)).toMatchObject({ verdict, summary });
  });

  it("gives nothing for an answer without a verdict, so that the text itself is shown", () => {
    expect(parseSecondOpinion("Looks fine to me.\n\n1. One thing.")).toBeNull();
    expect(parseSecondOpinion("Verdict: Agrees | Would change | Disagrees")?.verdict).toBe(
      "agrees",
    );
    expect(parseSecondOpinion("The verdict: it depends")).toBeNull();
    expect(parseSecondOpinion("")).toBeNull();
  });

  it("numbers the points itself, so that no two share a number", () => {
    const result = parseSecondOpinion("Verdict: Disagrees\n\n1. A\n1. B\n1. C");
    expect(result?.points.map((point) => point.number)).toEqual([1, 2, 3]);
  });

  it("keeps a file name inside a sentence as text", () => {
    const [point] = parseSecondOpinion("Verdict: Agrees\n\n1. See `a.ts:3` for it.")?.points ?? [];
    expect(point).toEqual({ number: 1, text: "See `a.ts:3` for it.", unsure: false });
  });
});

describe("composeSecondOpinionMessage", () => {
  it("says who wrote the points and asks for a check of each", () => {
    const points = parseSecondOpinion(ANSWER)?.points ?? [];
    const message = composeSecondOpinionMessage({ label: "GPT-6.3 Astra" }, [points[1], points[2]]);
    expect(message).toMatch(
      /^A second opinion on your work, from GPT-6\.3 Astra\. Check each point/,
    );
    expect(message).toContain("1. `src/queue/drain.ts:42`: The timer may outlive the window.");
    expect(message).toContain("(the reviewer was not sure)");
    expect(message).toContain("2. The reply says the tests pass");
  });
});
