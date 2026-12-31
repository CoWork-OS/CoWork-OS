import { describe, expect, it } from "vitest";
import type { EventType, TaskEvent } from "../../../shared/types";
import {
  ASSISTANT_APPROVAL_QUESTION_ID,
  RESPONSIBILITY_ACTION_REVIEW_DECISION_QUESTION_ID,
  isApprovalDecisionQuestionId,
} from "../../../shared/approval-draft-presentation";
import {
  APPROVAL_CARD_QUESTION_IDS,
  deriveApprovalReceipts,
  getApprovalReceiptSignature,
} from "../approval-receipts";

let clock = 0;

function makeEvent(id: string, type: EventType, payload: Record<string, unknown> = {}): TaskEvent {
  clock += 10;
  return { id, taskId: "task-1", timestamp: clock, type, payload } as TaskEvent;
}

const PROMPT =
  "I need your decision before I can continue. Choose **Deny** or **Allow once** below.";

/** The events the inline approval card leaves behind, up to and including the open card. */
function openCard(
  requestId: string,
  question: Record<string, unknown>,
  options: string[] = ["Deny", "Allow once"],
): TaskEvent[] {
  return [
    makeEvent(`${requestId}-prompt`, "assistant_message", {
      message: PROMPT,
      source: "assistant_approval_request",
    }),
    makeEvent(`${requestId}-card`, "input_request_created", {
      request: {
        id: requestId,
        questions: [
          {
            header: "Permission",
            id: ASSISTANT_APPROVAL_QUESTION_ID,
            options: options.map((label) => ({ label, description: "" })),
            ...question,
          },
        ],
      },
    }),
  ];
}

function answer(requestId: string, selection: string): TaskEvent {
  return makeEvent(`${requestId}-answer`, "assistant_message", {
    message: `You chose:\n- Permission: ${selection}`,
    requestId,
    source: "structured_input_selection",
  });
}

const commandQuestion = {
  question: "CoWork OS wants to run a shell command. Do you want CoWork OS to continue?",
  preview: { label: "Command", text: "git push origin main" },
};

describe("deriveApprovalReceipts", () => {
  it("folds an allowed command into one receipt on the answer row", () => {
    const events = [
      ...openCard("req-1", commandQuestion),
      answer("req-1", "Allow once"),
      makeEvent("req-1-resolved", "input_request_resolved", { requestId: "req-1" }),
      makeEvent("req-1-granted", "approval_granted", {
        requestId: "req-1",
        assistantInput: true,
        action: "allow_once",
        reason: "assistant_input",
      }),
    ];
    const { receiptByEventId, foldedEventIds } = deriveApprovalReceipts(events);

    expect(receiptByEventId.get("req-1-answer")).toMatchObject({
      outcome: "approved",
      label: "Approved",
      subject: "git push origin main",
      subjectKind: "command",
      detail: "CoWork OS wants to run a shell command.",
      preview: { label: "Command", text: "git push origin main" },
    });
    // The receipt stands in for everything else the card left behind.
    expect([...foldedEventIds].sort()).toEqual([
      "req-1-card",
      "req-1-granted",
      "req-1-prompt",
      "req-1-resolved",
    ]);
    // The outcome row names the same approval where a verbose view still lists it.
    expect(receiptByEventId.get("req-1-granted")?.subject).toBe("git push origin main");
  });

  it("keeps a denial and the reply typed with it", () => {
    const events = [
      ...openCard("req-2", commandQuestion),
      answer("req-2", "Deny — use the staging remote"),
      makeEvent("req-2-denied", "approval_denied", {
        requestId: "req-2",
        assistantInput: true,
        reason: "assistant_input_denied",
        userDeclined: true,
      }),
    ];
    const { receiptByEventId, foldedEventIds } = deriveApprovalReceipts(events);

    expect(receiptByEventId.get("req-2-answer")).toMatchObject({
      outcome: "denied",
      label: "Denied",
      reply: "use the staging remote",
    });
    expect(foldedEventIds.has("req-2-denied")).toBe(true);
  });

  it("reads an answer in the person's own words as a reply, not an option", () => {
    const events = [...openCard("req-3", commandQuestion), answer("req-3", "Allow it tomorrow")];
    expect(deriveApprovalReceipts(events).receiptByEventId.get("req-3-answer")).toMatchObject({
      outcome: "denied",
      label: "Replied instead",
      reply: "Allow it tomorrow",
    });
  });

  it("lets the outcome correct the answer when the allow was refused", () => {
    const events = [
      ...openCard("req-4", commandQuestion, ["Deny", "Always allow", "Allow once"]),
      answer("req-4", "Always allow"),
      makeEvent("req-4-denied", "approval_denied", {
        requestId: "req-4",
        assistantInput: true,
        reason: "assistant_input_denied",
        userDeclined: false,
      }),
    ];
    expect(deriveApprovalReceipts(events).receiptByEventId.get("req-4-answer")).toMatchObject({
      outcome: "denied",
      label: "Denied",
    });
  });

  it("says Always allowed only when the standing grant was really saved", () => {
    const saved = [
      ...openCard("req-5", commandQuestion, ["Deny", "Always allow", "Allow once"]),
      answer("req-5", "Always allow"),
      makeEvent("req-5-granted", "approval_granted", {
        requestId: "req-5",
        assistantInput: true,
        action: "allow_workspace",
      }),
    ];
    expect(deriveApprovalReceipts(saved).receiptByEventId.get("req-5-answer")?.label).toBe(
      "Always allowed",
    );

    const downgraded = [
      ...openCard("req-6", commandQuestion, ["Deny", "Always allow", "Allow once"]),
      answer("req-6", "Always allow"),
      makeEvent("req-6-granted", "approval_granted", {
        requestId: "req-6",
        assistantInput: true,
        action: "allow_once",
      }),
    ];
    expect(deriveApprovalReceipts(downgraded).receiptByEventId.get("req-6-answer")?.label).toBe(
      "Approved",
    );
  });

  it("uses the request's first sentence when there is no command, and clips a long script", () => {
    const text = [
      ...openCard("req-7", {
        question:
          "Allow network access to api.github.com. Scope: this task. Do you want CoWork OS to continue?",
      }),
      answer("req-7", "Allow once"),
    ];
    expect(deriveApprovalReceipts(text).receiptByEventId.get("req-7-answer")).toMatchObject({
      subject: "Allow network access to api.github.com",
      subjectKind: "text",
      detail: "Allow network access to api.github.com. Scope: this task.",
    });

    const script = [
      ...openCard("req-8", {
        question: "Run this script? Do you want CoWork OS to continue?",
        preview: { label: "Command", text: "set -e\nnpm ci\nnpm test" },
      }),
      answer("req-8", "Allow once"),
    ];
    const receipt = deriveApprovalReceipts(script).receiptByEventId.get("req-8-answer");
    expect(receipt?.subject).toBe("set -e …");
    expect(receipt?.preview?.text).toBe("set -e\nnpm ci\nnpm test");
  });

  it("leaves other cards and approvals that closed without an answer alone", () => {
    const events = [
      // An ordinary question card.
      makeEvent("q-card", "input_request_created", {
        request: {
          id: "req-q",
          questions: [{ header: "Format", id: "format", question: "Which format?", options: [] }],
        },
      }),
      makeEvent("q-answer", "assistant_message", {
        message: "You chose:\n- Format: PDF",
        requestId: "req-q",
        source: "structured_input_selection",
      }),
      // A calendar change keeps its own drawn receipt.
      ...openCard("req-cal", {
        question: "Create the event?",
        actionCard: { kind: "calendar_event" },
      }),
      makeEvent("cal-answer", "assistant_message", {
        message: "You chose:\n- Permission: Allow once",
        requestId: "req-cal",
        source: "structured_input_selection",
        actionCard: { kind: "calendar_event" },
      }),
      // An app card is announced by its prompt, also while it waits.
      ...openCard("req-app", { ...commandQuestion, appCard: { name: "TextEdit" } }),
      // Closed without an answer: the prompt is what is left of it.
      ...openCard("req-closed", commandQuestion),
      makeEvent("closed", "input_request_dismissed", { requestId: "req-closed" }),
      // Timed out with no answer: the outcome row stays as the only record.
      makeEvent("timeout", "approval_denied", { assistantInput: true, reason: "timeout" }),
    ];
    const { receiptByEventId, foldedEventIds } = deriveApprovalReceipts(events);
    expect(receiptByEventId.size).toBe(0);
    expect(foldedEventIds.size).toBe(0);
  });

  it("names a queued approval on its outcome row, but not one the app granted itself", () => {
    const events = [
      makeEvent("queued-request", "approval_requested", {
        approval: {
          id: "ap-1",
          type: "run_command",
          description: "Run command: rm -rf build",
          details: { command: "rm -rf build" },
        },
      }),
      makeEvent("queued-granted", "approval_granted", { approvalId: "ap-1", action: "allow_once" }),
      makeEvent("auto-request", "approval_requested", {
        approval: { id: "ap-2", description: "Run command: ls", details: { command: "ls" } },
      }),
      makeEvent("auto-granted", "approval_granted", {
        approvalId: "ap-2",
        reason: "session_auto_approve",
      }),
      makeEvent("queued-request-2", "approval_requested", {
        approval: { id: "ap-3", description: "Send the weekly report to the team." },
      }),
      makeEvent("queued-denied", "approval_denied", { approvalId: "ap-3", userDeclined: true }),
    ];
    const { receiptByEventId, foldedEventIds } = deriveApprovalReceipts(events);

    expect(receiptByEventId.get("queued-granted")).toMatchObject({
      outcome: "approved",
      label: "Approved",
      subject: "rm -rf build",
      subjectKind: "command",
    });
    expect(receiptByEventId.has("auto-granted")).toBe(false);
    expect(receiptByEventId.get("queued-denied")).toMatchObject({
      outcome: "denied",
      subject: "Send the weekly report to the team",
      subjectKind: "text",
    });
    // A queued approval has no prompt or answer row to fold.
    expect(foldedEventIds.size).toBe(0);
  });

  it("gives each of two back-to-back cards its own prompt", () => {
    const events = [
      ...openCard("req-a", commandQuestion),
      answer("req-a", "Allow once"),
      ...openCard("req-b", {
        question: "Run it again? Do you want CoWork OS to continue?",
        preview: { label: "Command", text: "npm test" },
      }),
      answer("req-b", "Deny"),
    ];
    const { receiptByEventId, foldedEventIds } = deriveApprovalReceipts(events);
    expect(receiptByEventId.get("req-a-answer")?.subject).toBe("git push origin main");
    expect(receiptByEventId.get("req-b-answer")).toMatchObject({
      outcome: "denied",
      subject: "npm test",
    });
    expect([...foldedEventIds].sort()).toEqual([
      "req-a-card",
      "req-a-prompt",
      "req-b-card",
      "req-b-prompt",
    ]);
  });

  it("folds the call that asked, and no other command", () => {
    const events = [
      makeEvent("other-call", "tool_call", {
        tool: "run_command",
        toolUseId: "use-0",
        input: { command: "git status" },
      }),
      makeEvent("other-result", "tool_result", { tool: "run_command", toolUseId: "use-0" }),
      makeEvent("call", "tool_call", {
        tool: "run_command",
        toolUseId: "use-1",
        input: { command: "git push origin main" },
      }),
      ...openCard("req-c", commandQuestion),
    ];
    // Until the card is answered there is no receipt. The open card says what its rows would.
    expect(deriveApprovalReceipts(events).receiptByEventId.size).toBe(0);
    expect([...deriveApprovalReceipts(events).foldedEventIds].sort()).toEqual([
      "req-c-card",
      "req-c-prompt",
    ]);

    const { foldedEventIds, askedToolUseIds } = deriveApprovalReceipts([
      ...events,
      answer("req-c", "Allow once"),
      makeEvent("result", "tool_result", { tool: "run_command", toolUseId: "use-1" }),
    ]);
    expect([...foldedEventIds].sort()).toEqual(["call", "req-c-card", "req-c-prompt"]);
    expect([...askedToolUseIds]).toEqual(["use-1"]);
  });
});

describe("APPROVAL_CARD_QUESTION_IDS", () => {
  // The ids are repeated in the renderer to keep the shared module out of the lazy transcript
  // chunk; this is what stops the copy from drifting.
  it("is exactly the approval question ids the main process uses", () => {
    expect([...APPROVAL_CARD_QUESTION_IDS].sort()).toEqual(
      [ASSISTANT_APPROVAL_QUESTION_ID, RESPONSIBILITY_ACTION_REVIEW_DECISION_QUESTION_ID].sort(),
    );
    for (const id of APPROVAL_CARD_QUESTION_IDS) {
      expect(isApprovalDecisionQuestionId(id)).toBe(true);
    }
  });

  it("recognises a reviewed-write card as an approval too", () => {
    const events = [
      ...openCard("req-review", {
        id: RESPONSIBILITY_ACTION_REVIEW_DECISION_QUESTION_ID,
        question: "Write the reviewed summary to notes.md. Do you want CoWork OS to continue?",
      }),
      answer("req-review", "Allow once"),
    ];
    expect(deriveApprovalReceipts(events).receiptByEventId.get("req-review-answer")).toMatchObject({
      outcome: "approved",
      subject: "Write the reviewed summary to notes.md",
    });
  });
});

describe("getApprovalReceiptSignature", () => {
  it("changes with the decision and is empty without a receipt", () => {
    const events = [...openCard("req-s", commandQuestion), answer("req-s", "Allow once")];
    const receipt = deriveApprovalReceipts(events).receiptByEventId.get("req-s-answer");
    expect(getApprovalReceiptSignature(undefined)).toBe("");
    expect(getApprovalReceiptSignature(receipt)).not.toBe(
      getApprovalReceiptSignature(receipt && { ...receipt, outcome: "denied", label: "Denied" }),
    );
  });
});
