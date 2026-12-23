import { describe, expect, it, vi } from "vitest";

vi.mock("../../../utils/logger", () => ({
  createLogger: () => ({
    error: vi.fn(),
    warn: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
    isDebugEnabled: () => false,
  }),
}));

import {
  MAX_DECISION_IMAGE_BYTES,
  MAX_DECISION_QUESTIONS,
  MAX_DECISION_STATE_TEXT_CHARS,
  MAX_DECISION_TIMEOUT_MS,
  buildChoiceAnswer,
  buildScoreAnswer,
  clampProbability,
  normalizeDistribution,
  readTextCapped,
  resolveTimeoutMs,
  runWithDeadline,
  validateDecisionInput,
} from "../common";
import { DecisionError, type DecisionQuestion, type DecisionState } from "../types";
import { CHOICE, SCORE, YESNO, makeImage, makeJpeg } from "./decider-test-helpers";

const PRIVATE_MARKER = "PRIVATE-TEXT-7731";

function expectInvalidRequest(
  state: DecisionState,
  questions: DecisionQuestion[],
  messagePart: string,
) {
  try {
    validateDecisionInput(state, questions, "local");
  } catch (error) {
    expect(error).toBeInstanceOf(DecisionError);
    const decisionError = error as DecisionError;
    expect(decisionError.code).toBe("invalid_request");
    expect(decisionError.message).toContain(messagePart);
    expect(decisionError.message).not.toContain(PRIVATE_MARKER);
    return;
  }
  throw new Error("expected validation to fail");
}

const yesno = (id: string): DecisionQuestion => ({ id, kind: "yesno", question: "Is it?" });

describe("validateDecisionInput", () => {
  it("accepts a typical request", () => {
    expect(() =>
      validateDecisionInput({ text: "hello", image: makeImage() }, [YESNO, CHOICE, SCORE]),
    ).not.toThrow();
  });

  it.each([
    ["no questions", [], "non-empty"],
    [
      "too many questions",
      Array.from({ length: MAX_DECISION_QUESTIONS + 1 }, (_, i) => yesno(`q${i}`)),
      `at most ${MAX_DECISION_QUESTIONS}`,
    ],
    ["duplicate ids", [yesno("same"), yesno("same")], "not unique"],
    ["an id with spaces", [yesno(`bad id ${PRIVATE_MARKER}`)], ".id must match"],
    ["an id starting with an underscore", [yesno("__proto__")], ".id must match"],
    ["an overlong id", [yesno("a".repeat(65))], ".id must match"],
    ["empty question text", [{ id: "q", kind: "yesno", question: "   " }], ".question"],
    [
      "an unknown kind",
      [{ id: "q", kind: "rank", question: "Which?" } as unknown as DecisionQuestion],
      ".kind",
    ],
    [
      "one option",
      [{ id: "q", kind: "choice", question: "Which?", options: ["only"] }],
      ".options must hold",
    ],
    [
      "21 options",
      [
        {
          id: "q",
          kind: "choice",
          question: "Which?",
          options: Array.from({ length: 21 }, (_, i) => `o${i}`),
        },
      ],
      ".options must hold",
    ],
    [
      "duplicate options",
      [{ id: "q", kind: "choice", question: "Which?", options: [PRIVATE_MARKER, PRIVATE_MARKER] }],
      "unique",
    ],
    [
      "an empty option",
      [{ id: "q", kind: "choice", question: "Which?", options: ["a", ""] }],
      "non-empty",
    ],
    [
      "one level",
      [{ id: "q", kind: "score", question: "How much?", levels: ["low"] }],
      ".levels must hold",
    ],
    [
      "11 levels",
      [
        {
          id: "q",
          kind: "score",
          question: "How much?",
          levels: Array.from({ length: 11 }, (_, i) => `l${i}`),
        },
      ],
      ".levels must hold",
    ],
  ] as const)("rejects %s", (_label, questions, messagePart) => {
    expectInvalidRequest({ text: "ok" }, [...questions] as DecisionQuestion[], messagePart);
  });

  it("rejects overlong text without echoing it", () => {
    expectInvalidRequest(
      { text: PRIVATE_MARKER + "x".repeat(MAX_DECISION_STATE_TEXT_CHARS) },
      [YESNO],
      `${MAX_DECISION_STATE_TEXT_CHARS} characters`,
    );
  });

  it.each([
    [
      "an oversized image",
      { jpeg: makeJpeg(MAX_DECISION_IMAGE_BYTES + 1), width: 10, height: 10 },
      "larger",
    ],
    ["an empty buffer", { jpeg: Buffer.alloc(0), width: 10, height: 10 }, "non-empty Buffer"],
    [
      "a PNG",
      { jpeg: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0]), width: 10, height: 10 },
      "not a JPEG",
    ],
    ["a zero width", { jpeg: makeJpeg(), width: 0, height: 10 }, "width"],
    ["a fractional height", { jpeg: makeJpeg(), width: 10, height: 10.5 }, "height"],
    ["a base64 string", { jpeg: "/9j/4AAQ" as unknown as Buffer, width: 10, height: 10 }, "Buffer"],
  ])("rejects %s", (_label, image, messagePart) => {
    expectInvalidRequest({ text: "ok", image }, [YESNO], messagePart);
  });

  it("rejects a state that is not text", () => {
    expectInvalidRequest({ text: 42 as unknown as string }, [YESNO], "state.text");
  });
});

describe("timeouts", () => {
  it("resolves the default, caps the maximum and rejects junk", () => {
    expect(resolveTimeoutMs(undefined)).toBe(1_500);
    expect(resolveTimeoutMs({ timeoutMs: 250 })).toBe(250);
    expect(resolveTimeoutMs({ timeoutMs: 10 * MAX_DECISION_TIMEOUT_MS })).toBe(
      MAX_DECISION_TIMEOUT_MS,
    );
    for (const timeoutMs of [0, -5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => resolveTimeoutMs({ timeoutMs })).toThrow(
        expect.objectContaining({ code: "invalid_request" }),
      );
    }
  });

  it("passes task errors through and leaves no pending timer", async () => {
    vi.useFakeTimers();
    try {
      const failure = new DecisionError("auth", "nope");
      await expect(
        runWithDeadline("local", 1_000, undefined, async () => {
          throw failure;
        }),
      ).rejects.toBe(failure);
      await expect(runWithDeadline("local", 1_000, undefined, async () => 7)).resolves.toBe(7);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("probabilities", () => {
  it("clamps to [0, 1]", () => {
    expect(clampProbability(-0.1)).toBe(0);
    expect(clampProbability(1.2)).toBe(1);
    expect(clampProbability(0.4)).toBe(0.4);
    expect(clampProbability(Number.NaN)).toBe(0);
  });

  it("normalizes, dropping negative and non-finite weights", () => {
    expect(normalizeDistribution([2, -1, Number.NaN, 2], "local")).toEqual([0.5, 0, 0, 0.5]);
    expect(() => normalizeDistribution([0, 0], "local")).toThrow(
      expect.objectContaining({ code: "invalid_response" }),
    );
  });

  it("breaks choice ties toward the earlier option", () => {
    expect(buildChoiceAnswer("q", ["a", "b"], [1, 1], "local")).toMatchObject({ best: "a" });
    expect(buildChoiceAnswer("q", ["a", "b"], [1, 3], "local")).toMatchObject({ best: "b" });
  });

  it("computes the expected level", () => {
    expect(buildScoreAnswer("q", [0, 1, 1, 0], "local")).toMatchObject({
      probabilities: [0, 0.5, 0.5, 0],
      expected: 1.5,
    });
  });
});

describe("readTextCapped", () => {
  it("refuses bodies that declare or stream more than the cap", async () => {
    const declared = new Response("x".repeat(10), { headers: { "content-length": "999999" } });
    const streamed = new Response("y".repeat(2_000));

    expect(await readTextCapped(declared, 100)).toBeNull();
    expect(await readTextCapped(streamed, 1_000)).toBeNull();
    expect(await readTextCapped(new Response("short"), 1_000)).toBe("short");
  });
});
