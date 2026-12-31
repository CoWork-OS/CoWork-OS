import { describe, expect, it } from "vitest";
import { selectTurnAnswer } from "../executor-turn-answer";

describe("selectTurnAnswer", () => {
  it.each<[string, string[], string]>([
    ["the only reply, however short", ["Paris."], "Paris."],
    ["the last reply over an earlier, longer one", ["I read all 40 tickets.", "T-2"], "T-2"],
    ["the answer over a closing OK", ["Paris.", "**OK**"], "Paris."],
    ["the answer over a closing Done", ["Two totals are wrong.", "Done."], "Two totals are wrong."],
    [
      "the answer over an internal check report",
      ["Both files are saved.", "FAIL_BLOCKING: the total is off"],
      "Both files are saved.",
    ],
    [
      "an OK that has the answer below it",
      ["Paris.", "OK\nLyon is second."],
      "OK\nLyon is second.",
    ],
    ["a status over a mere announcement", ["I'll check the file first.", "Done."], "Done."],
    ["a status when nothing else was said", ["OK"], "OK"],
    ["the last reply with text", ["  Paris.  ", " \n"], "Paris."],
    ["nothing when nothing was said", [], ""],
  ])("takes %s", (_rule, replies, answer) => {
    expect(selectTurnAnswer(replies)).toBe(answer);
  });
});
