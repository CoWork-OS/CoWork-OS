import { describe, expect, it } from "vitest";
import {
  EMPTY_STRUCTURED_INPUT_FLOW,
  answerQuestion,
  appCardKeyDecision,
  buildAnswers,
  canOpenNextQuestion,
  enterConfirmsDecision,
  highlightRow,
  highlightedRow,
  isClickableTarget,
  isTypingTarget,
  keyEventIsForCard,
  openNextQuestion,
  openPreviousQuestion,
  rowForKey,
  rowLetter,
  skipQuestion,
  skippingLeavesNothing,
  splitRecommendedLabel,
  typeAnswer,
  typedAnswerRow,
  type StructuredInputFlow,
  type StructuredQuestion,
} from "../structured-input-flow";

const questions: StructuredQuestion[] = ["library", "scope", "timing"].map((id) => ({
  id,
  header: id,
  question: `${id}?`,
  options: [
    { label: "First (Recommended)", description: "" },
    { label: "Second", description: "" },
  ],
}));
const [library, scope, timing] = questions;
const start = EMPTY_STRUCTURED_INPUT_FLOW;

function answered(flow: StructuredInputFlow, row: number) {
  const step = answerQuestion(flow, questions, row);
  if (!step) throw new Error("expected an answer");
  return step;
}

describe("splitRecommendedLabel", () => {
  it("splits a closing suffix off, whatever its case", () => {
    expect(splitRecommendedLabel("Zod (Recommended)")).toEqual({ text: "Zod", recommended: true });
    expect(splitRecommendedLabel("Zod(recommended) ")).toEqual({ text: "Zod", recommended: true });
    expect(splitRecommendedLabel("Two\nlines (RECOMMENDED)")).toEqual({
      text: "Two\nlines",
      recommended: true,
    });
  });

  it("leaves every other label alone", () => {
    for (const label of ["Zod", "(Recommended) Zod", "Zod (Recommended) 4", "(Recommended)"]) {
      expect(splitRecommendedLabel(label)).toEqual({ text: label, recommended: false });
    }
  });
});

describe("rows", () => {
  it("names rows by letter and by digit, and nothing past the last row", () => {
    expect([0, 1, 2, 3].map(rowLetter)).toEqual(["A", "B", "C", "D"]);
    expect(rowForKey("a", 4)).toBe(0);
    expect(rowForKey("D", 4)).toBe(3);
    expect(rowForKey("1", 4)).toBe(0);
    expect(rowForKey("4", 4)).toBe(3);
    for (const key of ["d", "4", "0", "Enter", " ", "é"]) expect(rowForKey(key, 3)).toBeNull();
  });

  it("keeps the highlight between the first row and the typed answer", () => {
    expect(typedAnswerRow(library)).toBe(2);
    expect(highlightedRow(start, library)).toBe(0);
    expect(highlightedRow(highlightRow(start, library, -1), library)).toBe(0);
    expect(highlightedRow(highlightRow(start, library, 9), library)).toBe(2);
  });
});

describe("answering", () => {
  it("does not count a highlighted row as an answer", () => {
    const flow = highlightRow(start, library, 1);
    expect(canOpenNextQuestion(flow, questions)).toBe(false);
    expect(openNextQuestion(flow, questions)).toBe(flow);
    expect(buildAnswers(questions, flow)).toEqual({});
  });

  it("opens the next question, and sends every answer after the last one", () => {
    const first = answered(start, 0);
    expect(first.submit).toBeNull();
    expect(first.flow.activeIndex).toBe(1);
    expect(highlightedRow(first.flow, scope)).toBe(0);

    const last = answered(answered(first.flow, 1).flow, 1);
    expect(last.flow.activeIndex).toBe(2);
    // The full label is the answer; the pill is only how it is drawn.
    expect(last.submit).toEqual({
      library: { optionLabel: "First (Recommended)" },
      scope: { optionLabel: "Second" },
      timing: { optionLabel: "Second" },
    });
  });

  it("sends a typed answer trimmed, and has no answer while the field is empty", () => {
    expect(answerQuestion(start, questions, 2)).toBeNull();
    expect(answerQuestion(typeAnswer(start, library, "  \n"), questions, 2)).toBeNull();

    const typed = typeAnswer(start, library, " Yup \n");
    expect(highlightedRow(typed, library)).toBe(2);
    const step = answered(typed, 2);
    expect(buildAnswers(questions, step.flow)).toEqual({ library: { otherText: "Yup" } });
  });

  it("ignores typed text when an option was chosen instead", () => {
    const step = answered(typeAnswer(start, library, "Yup"), 1);
    expect(buildAnswers(questions, step.flow)).toEqual({ library: { optionLabel: "Second" } });
  });

  it("shows the earlier answer again and lets it change", () => {
    const back = openPreviousQuestion(highlightRow(answered(start, 1).flow, library, 0), questions);
    expect(back.activeIndex).toBe(0);
    expect(highlightedRow(back, library)).toBe(1);
    expect(openPreviousQuestion(back, questions)).toBe(back);
    expect(openNextQuestion(back, questions).activeIndex).toBe(1);
    expect(buildAnswers(questions, answered(back, 0).flow)).toEqual({
      library: { optionLabel: "First (Recommended)" },
    });
  });

  it("keeps an earlier typed answer in step with its field", () => {
    const back = openPreviousQuestion(
      answered(typeAnswer(start, library, "Yup"), 2).flow,
      questions,
    );
    const edited = typeAnswer(back, library, "Yup 2");
    expect(buildAnswers(questions, edited)).toEqual({ library: { otherText: "Yup 2" } });
    const cleared = typeAnswer(back, library, " ");
    expect(buildAnswers(questions, cleared)).toEqual({});
    expect(canOpenNextQuestion(cleared, questions)).toBe(false);
  });
});

describe("skipping", () => {
  it("leaves the question out and sends the answers given so far", () => {
    const step = skipQuestion(answered(skipQuestion(start, questions).flow, 1).flow, questions);
    expect(step.submit).toEqual({ scope: { optionLabel: "Second" } });
  });

  it("lets a skipped question be opened past, and answered later", () => {
    const back = openPreviousQuestion(skipQuestion(start, questions).flow, questions);
    expect(canOpenNextQuestion(back, questions)).toBe(true);
    expect(buildAnswers(questions, answered(back, 0).flow)).toEqual({
      library: { optionLabel: "First (Recommended)" },
    });
  });

  it("would leave nothing only on the last question with no other answer", () => {
    expect(skippingLeavesNothing(start, [library])).toBe(true);
    expect(skippingLeavesNothing(start, questions)).toBe(false);
    const allSkipped = skipQuestion(skipQuestion(start, questions).flow, questions).flow;
    expect(questions[allSkipped.activeIndex]).toBe(timing);
    expect(skippingLeavesNothing(allSkipped, questions)).toBe(true);
    const oneAnswered = skipQuestion(answered(start, 0).flow, questions).flow;
    expect(skippingLeavesNothing(oneAnswered, questions)).toBe(false);
  });
});

describe("focused elements", () => {
  const element = (tagName: string, extra: object = {}) =>
    ({ tagName, closest: () => null, ...extra }) as unknown as Element;

  it("leaves letters to text fields, menus of choices and editable text", () => {
    for (const tag of ["INPUT", "TEXTAREA", "SELECT"])
      expect(isTypingTarget(element(tag))).toBe(true);
    expect(isTypingTarget(element("DIV", { isContentEditable: true }))).toBe(true);
    expect(isTypingTarget(element("DIV", { isContentEditable: false }))).toBe(false);
    expect(isTypingTarget(element("BUTTON"))).toBe(false);
    expect(isTypingTarget(null)).toBe(false);
  });

  it("leaves Enter to a focused button", () => {
    expect(isClickableTarget(element("BUTTON", { closest: () => ({}) }))).toBe(true);
    expect(isClickableTarget(element("BODY"))).toBe(false);
    expect(isClickableTarget(null)).toBe(false);
  });

  it("sends a decision on Enter only from the selected row or outside any button", () => {
    const row = (index: number) => {
      const self = { getAttribute: () => String(index) };
      return element("BUTTON", { closest: () => self });
    };
    // Dismiss, a link or a button elsewhere: clickable, but not one of the options.
    const otherButton = element("BUTTON", {
      closest: (selector: string) => (selector.includes("data-option-index") ? null : {}),
    });

    expect(enterConfirmsDecision(null, 1)).toBe(true);
    expect(enterConfirmsDecision(element("BODY"), 1)).toBe(true);
    expect(enterConfirmsDecision(row(1), 1)).toBe(true);
    expect(enterConfirmsDecision(row(0), 1)).toBe(false);
    expect(enterConfirmsDecision(otherButton, 1)).toBe(false);
  });
});

describe("appCardKeyDecision", () => {
  const press = (key: string, extra: Partial<KeyboardEvent> = {}) => ({
    key,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    repeat: false,
    isComposing: false,
    ...extra,
  });
  const field = (value: string) => ({ tagName: "TEXTAREA", value }) as unknown as Element;

  it("denies with Esc and allows with Command or Control and Enter", () => {
    expect(appCardKeyDecision(press("Escape"), null)).toBe("deny");
    expect(appCardKeyDecision(press("Enter", { metaKey: true }), null)).toBe("allow");
    expect(appCardKeyDecision(press("Enter", { ctrlKey: true }), field(""))).toBe("allow");
  });

  it("never allows with plain Enter, a held key, or a message waiting to be sent", () => {
    expect(appCardKeyDecision(press("Enter"), null)).toBeNull();
    expect(appCardKeyDecision(press("Enter", { metaKey: true, repeat: true }), null)).toBeNull();
    expect(appCardKeyDecision(press("Enter", { metaKey: true }), field("wait"))).toBeNull();
  });
});

describe("keyEventIsForCard", () => {
  const inside = {} as EventTarget;
  const card = { contains: (node: unknown) => node === inside } as unknown as Node;

  it("takes every key above a composer, and elsewhere only those pressed in the card", () => {
    expect(keyEventIsForCard("window", card, {} as EventTarget)).toBe(true);
    expect(keyEventIsForCard("card", card, inside)).toBe(true);
    expect(keyEventIsForCard("card", card, {} as EventTarget)).toBe(false);
    expect(keyEventIsForCard("card", null, inside)).toBe(false);
  });
});
