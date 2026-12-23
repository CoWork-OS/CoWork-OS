import vm from "node:vm";
import { describe, expect, it, vi } from "vitest";
import {
  createMatchTimeBudget,
  describePatternProblem,
  MATCH_TIME_LIMIT_MS,
  matchesPattern,
  matchesPatternEach,
  MatchTimeBudgetError,
} from "../bounded-regex";

const crafted = `${"a".repeat(40)}!`;

function elapsed(run: () => void): number {
  const started = performance.now();
  run();
  return performance.now() - started;
}

describe("matchesPatternEach", () => {
  it("answers each text case-insensitively", () => {
    expect(matchesPatternEach("^inv-\\d+$", ["INV-784", "inv-1", "invoice", ""])).toEqual([
      true,
      true,
      false,
      false,
    ]);
    expect(matchesPatternEach("[", ["["])).toEqual([false]);
    expect(matchesPatternEach("x", [])).toEqual([]);
  });

  it("counts only the slow texts as no match", () => {
    let results: boolean[] = [];
    const ms = elapsed(() => {
      results = matchesPatternEach("(a+)+$", ["aaa", crafted, "aaaa", crafted, "a"]);
    });
    expect(results).toEqual([true, false, true, false, true]);
    // Each slow text costs at most two turns.
    expect(ms).toBeLessThan(4 * MATCH_TIME_LIMIT_MS + 1_000);
  });

  it("does not drop a fast text that was running when a shared turn ran out", () => {
    // Interrupt the first turn after one result, as if the watchdog fired during the second text.
    const runInContext = vi.spyOn(vm.Script.prototype, "runInContext");
    runInContext.mockImplementationOnce((context) => {
      context.results[0] = context.pattern.test(context.texts[0]);
      context.index = 1;
      throw new Error("Script execution timed out");
    });
    try {
      expect(matchesPatternEach("^ok$", ["OK", "ok", "other"])).toEqual([true, true, false]);
      expect(runInContext).toHaveBeenCalledTimes(2);
      expect(runInContext.mock.calls[1][1]).toEqual({ timeout: MATCH_TIME_LIMIT_MS });
    } finally {
      runInContext.mockRestore();
    }
  });

  it("gives a text another turn when the computer was too busy to run its check", () => {
    // The watchdog fires while the thread is waiting for a CPU, so the check used almost none.
    const runInContext = vi.spyOn(vm.Script.prototype, "runInContext");
    runInContext.mockImplementationOnce(() => {
      throw new Error("Script execution timed out");
    });
    try {
      expect(matchesPatternEach("^ok$", ["OK", "other"])).toEqual([true, false]);
      expect(runInContext).toHaveBeenCalledTimes(2);
    } finally {
      runInContext.mockRestore();
    }
  });

  it("stops retrying a text that never gets to run", () => {
    const runInContext = vi.spyOn(vm.Script.prototype, "runInContext");
    runInContext.mockImplementation(() => {
      throw new Error("Script execution timed out");
    });
    try {
      expect(matchesPattern("^ok$", "OK")).toBe(false);
      expect(runInContext).toHaveBeenCalledTimes(4);
    } finally {
      runInContext.mockRestore();
    }
  });

  it("throws once a shared budget is spent and stays within it", () => {
    const budget = createMatchTimeBudget(120);
    let thrown: unknown;
    const ms = elapsed(() => {
      try {
        matchesPatternEach(
          "(a+)+$",
          Array.from({ length: 20 }, () => crafted),
          budget,
        );
      } catch (error) {
        thrown = error;
      }
    });
    expect(thrown).toBeInstanceOf(MatchTimeBudgetError);
    expect((thrown as Error).message).toContain("took more than 120 ms in total");
    expect(ms).toBeLessThan(120 + MATCH_TIME_LIMIT_MS + 1_000);
    expect(() => matchesPattern("a", "a", budget)).toThrow(MatchTimeBudgetError);
  });

  it("charges ordinary checks only what they use", () => {
    // Every check takes exactly 1 ms on a fake clock, and the loop runs without the real watchdog,
    // so a busy runner can neither drain the budget nor time a check out halfway through.
    let clockMs = 0;
    const now = vi.spyOn(performance, "now").mockImplementation(() => clockMs);
    const runInContext = vi
      .spyOn(vm.Script.prototype, "runInContext")
      .mockImplementation((context) => {
        for (; context.index < context.texts.length; context.index++) {
          context.results[context.index] = context.pattern.test(context.texts[context.index]);
        }
        clockMs += 1;
      });
    try {
      const budget = createMatchTimeBudget(500);
      for (let index = 0; index < 100; index += 1) {
        expect(matchesPattern("urgent|asap", "please do this ASAP", budget)).toBe(true);
      }
      // Charging each check its full 50 ms turn would have spent the budget after 10 checks.
      expect(budget.remainingMs).toBe(400);
      expect(runInContext).toHaveBeenCalledTimes(100);
      expect(runInContext).toHaveBeenLastCalledWith(expect.anything(), {
        timeout: MATCH_TIME_LIMIT_MS,
      });
    } finally {
      runInContext.mockRestore();
      now.mockRestore();
    }
  });
});

describe("describePatternProblem", () => {
  it("explains invalid and catastrophic patterns and passes ordinary ones", () => {
    expect(describePatternProblem("urgent(")).toBe('"urgent(" is not a valid regular expression.');
    expect(describePatternProblem("(a+)+$")).toContain("can take too long on some text");
    expect(describePatternProblem("(?<=#)\\d+")).toBeNull();
    expect(describePatternProblem("urgent|asap")).toBeNull();
  });
});
