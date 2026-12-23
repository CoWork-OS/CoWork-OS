import { describe, expect, it } from "vitest";
import type { EventType, TaskEvent } from "../../../shared/types";
import { ASSISTANT_APPROVAL_QUESTION_ID } from "../../../shared/approval-draft-presentation";
import { deriveQuestionAnswers, getQuestionAnswersSignature } from "../question-answers";

let clock = 0;

function makeEvent(id: string, type: EventType, payload: Record<string, unknown> = {}): TaskEvent {
  clock += 10;
  return { id, taskId: "task-1", timestamp: clock, type, payload } as TaskEvent;
}

const QUESTIONS = [
  { id: "scope", header: "Scope", question: "How far should the change go?" },
  { id: "tests", header: "Tests", question: "How much should I test?" },
];

function asked(requestId = "req-1", questions: Array<Record<string, unknown>> = QUESTIONS) {
  return makeEvent(`${requestId}-asked`, "input_request_created", {
    request: { id: requestId, questions },
  });
}

function chose(message: string, requestId = "req-1") {
  return makeEvent(`${requestId}-chose`, "assistant_message", {
    message,
    requestId,
    source: "structured_input_selection",
  });
}

function resolved(answers: Record<string, unknown>, requestId = "req-1") {
  return makeEvent(`${requestId}-resolved`, "input_request_resolved", { requestId, answers });
}

describe("deriveQuestionAnswers", () => {
  it("puts each full question next to its answer and folds the rows that repeat it", () => {
    const { answersByEventId, foldedEventIds } = deriveQuestionAnswers([
      asked(),
      chose("You chose:\n- Scope: Wide (Recommended)\n- Tests: Scale to risk"),
      resolved({
        scope: { optionLabel: "Wide (Recommended)" },
        tests: { optionLabel: "Scale to risk" },
      }),
    ]);
    expect(answersByEventId.get("req-1-chose")).toEqual([
      { question: "How far should the change go?", answer: "Wide (Recommended)" },
      { question: "How much should I test?", answer: "Scale to risk" },
    ]);
    expect([...foldedEventIds]).toEqual(["req-1-asked", "req-1-resolved"]);
  });

  it("marks a skipped question, in the current and the older wording", () => {
    for (const wording of ["skipped", "no selection recorded"]) {
      const { answersByEventId } = deriveQuestionAnswers([
        asked(),
        chose(`You chose:\n- Scope: Wide\n- Tests: ${wording}`),
      ]);
      expect(answersByEventId.get("req-1-chose")?.[1].answer).toBe("");
    }
  });

  it("restores a typed answer the message shortened", () => {
    const typed = `Only the settings page.\n${"Keep the rest as it is. ".repeat(12)}`.trim();
    const { answersByEventId } = deriveQuestionAnswers([
      asked("req-1", [QUESTIONS[0]]),
      chose(`You chose:\n- Scope: ${typed.replace(/\s+/g, " ").slice(0, 220)}…`),
      resolved({ scope: { otherText: typed } }),
    ]);
    expect(answersByEventId.get("req-1-chose")).toEqual([
      { question: "How far should the change go?", answer: typed },
    ]);
  });

  it("shows only the question itself when it carries attached material", () => {
    const { answersByEventId } = deriveQuestionAnswers([
      asked("req-1", [
        { id: "review", header: "Review", question: "Apply this change?\n\nRename 4 files" },
      ]),
      chose("You chose:\n- Review: Continue"),
    ]);
    expect(answersByEventId.get("req-1-chose")).toEqual([
      { question: "Apply this change?", answer: "Continue" },
    ]);
  });

  it("keeps the row of a question that is still open or was dismissed", () => {
    const dismissed = makeEvent("req-1-dismissed", "input_request_dismissed", {
      requestId: "req-1",
    });
    for (const events of [[asked()], [asked(), dismissed]]) {
      const { answersByEventId, foldedEventIds } = deriveQuestionAnswers(events);
      expect(answersByEventId.size).toBe(0);
      expect(foldedEventIds.size).toBe(0);
    }
  });

  it("leaves approvals, unknown cards and unreadable messages alone", () => {
    const approval = [
      asked("req-1", [
        { id: ASSISTANT_APPROVAL_QUESTION_ID, header: "Permission", question: "Run it?" },
      ]),
      chose("You chose:\n- Permission: Allow once"),
    ];
    const unknown = [chose("You chose:\n- Scope: Wide")];
    const unreadable = [asked(), chose("You chose:\n- Scope: Wide")];
    for (const events of [approval, unknown, unreadable]) {
      expect(deriveQuestionAnswers(events).answersByEventId.size).toBe(0);
    }
  });

  it("changes its signature with the answers", () => {
    const entry = { question: "Scope?", answer: "Wide" };
    expect(getQuestionAnswersSignature(undefined)).toBe("");
    expect(getQuestionAnswersSignature([entry])).not.toBe(
      getQuestionAnswersSignature([{ ...entry, answer: "Narrow" }]),
    );
  });
});
