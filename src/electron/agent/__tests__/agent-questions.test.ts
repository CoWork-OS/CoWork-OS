import { describe, expect, it, vi } from "vitest";
import {
  createQuestionAsker,
  readQuestions,
  repliesTo,
  type QuestionDaemon,
} from "../agent-questions";

const question = (more: object = {}) => ({
  question: "Which color?",
  header: "Color of the door",
  options: [{ label: "Red", description: "Loud" }, { label: "Blue" }],
  ...more,
});

describe("questions of a program the person uses", () => {
  it("become a question card, with ids of CoWork's own", () => {
    expect(readQuestions([question({ id: "theirs" })], "codex_question_")).toEqual([
      {
        id: "codex_question_1",
        header: "Color of the",
        question: "Which color?",
        options: [
          { label: "Red", description: "Loud" },
          { label: "Blue", description: "Blue" },
        ],
      },
    ]);
  });

  it.each([
    ["nothing", undefined],
    ["no question", []],
    ["four questions", [question(), question(), question(), question()]],
    ["an empty question", [question({ question: " " })]],
    ["several answers", [question({ multiSelect: true })]],
    ["a secret", [question({ isSecret: true })]],
    ["one option", [question({ options: [{ label: "Red" }] })]],
    ["the same option twice", [question({ options: [{ label: "Red" }, { label: "red" }] })]],
    ["an unreadable entry", [null]],
  ])("are not shown with %s", (_name, raw) => {
    expect(readQuestions(raw, "q")).toBeUndefined();
  });

  it("are answered in their order, with the person's own words first", () => {
    const questions = readQuestions([question(), question(), question()], "q")!;
    const answers = {
      q3: { optionLabel: "Blue" },
      q1: { optionLabel: "Red", otherText: " Teal " },
    };
    expect(repliesTo(questions, answers)).toEqual(["Teal", "", "Blue"]);
  });

  describe("on the card", () => {
    const args = { questions: readQuestions([question()], "q")! };
    const ask = (daemon: Partial<Record<keyof QuestionDaemon, unknown>>, signal: AbortSignal) =>
      createQuestionAsker(daemon as QuestionDaemon, "t1")(args, signal);
    const { signal } = new AbortController();

    it("give the answers, or nothing when the card was dismissed or could not be shown", async () => {
      const answers = { q1: { optionLabel: "Red" } };
      const requestUserInput = vi
        .fn()
        .mockResolvedValueOnce({ status: "submitted", answers })
        .mockResolvedValueOnce({ status: "dismissed" })
        .mockRejectedValueOnce(new Error("closed"));
      expect(await ask({ requestUserInput }, signal)).toEqual(answers);
      expect(await ask({ requestUserInput }, signal)).toBeNull();
      expect(await ask({ requestUserInput }, signal)).toBeNull();
      expect(requestUserInput).toHaveBeenCalledWith("t1", args);
    });

    it("take the card away when the turn ends first", async () => {
      const turn = new AbortController();
      let close: (response: object) => void = () => {};
      const respondToInputRequest = vi.fn(async (response: object) => close(response));
      const asked = ask(
        {
          requestUserInput: () => new Promise((resolve) => (close = resolve)),
          getPendingInputRequests: async () => [{ id: "r1" }],
          respondToInputRequest,
        },
        turn.signal,
      );
      turn.abort();
      expect(await asked).toBeNull();
      expect(respondToInputRequest).toHaveBeenCalledWith({ requestId: "r1", status: "dismissed" });
    });
  });
});
