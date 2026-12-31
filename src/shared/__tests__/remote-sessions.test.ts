import { describe, expect, it } from "vitest";
import {
  answerFitsQuestion,
  approvalToAnswerRemotely,
  questionToAnswerRemotely,
  remoteSessionRowId,
  remoteTaskId,
  requestsToAnswerRemotely,
} from "../remote-sessions";
import type { ApprovalRequest, InputRequest } from "../types";

const HASH = "a".repeat(64);

const approval = (overrides: Partial<ApprovalRequest> = {}): ApprovalRequest => ({
  id: "approval",
  taskId: "task",
  type: "run_command",
  description: "Run a command",
  details: { command: "npm test" },
  status: "pending",
  requestedAt: 1,
  revisionHash: HASH,
  ...overrides,
});

const question = (overrides: Partial<InputRequest["questions"][number]> = {}) =>
  ({
    header: "Color",
    id: "color",
    question: "Which color?",
    options: [
      { label: "Blue", description: "" },
      { label: "Green", description: "" },
    ],
    ...overrides,
  }) as InputRequest["questions"][number];

const input = (questions: InputRequest["questions"]): InputRequest => ({
  id: "request",
  taskId: "task",
  questions,
  status: "pending",
  requestedAt: 1,
});

/** An approval that the session asks as a question in its chat. */
const approvalQuestion = (overrides: Partial<InputRequest["questions"][number]> = {}) =>
  question({
    header: "Approval",
    id: "approval_decision",
    question:
      "Run npm test? Always allow covers npm test in this project. Do you want CoWork OS to do this?",
    options: [
      { label: "Allow once", description: "" },
      { label: "Always allow", description: "" },
      { label: "Deny", description: "" },
    ],
    ...overrides,
  });

describe("ids of a paired computer's sessions", () => {
  it("keep the session's own id apart from the row it has here", () => {
    const node = "remote-gateway:one";
    expect(remoteTaskId({ id: "task", targetNodeId: node })).toBe("task");
    expect(remoteTaskId({ id: remoteSessionRowId(node, "task"), targetNodeId: node })).toBe("task");
    // Another computer's prefix is not this one's.
    expect(remoteTaskId({ id: "remote-gateway:two/task", targetNodeId: node })).toBe(
      "remote-gateway:two/task",
    );
    expect(remoteTaskId({ id: "task" })).toBe("task");
  });
});

describe("approvals answered from another computer", () => {
  it("offers only one-time answers", () => {
    const shown = approvalToAnswerRemotely(
      approval({
        details: {
          command: "npm test",
          permissionPrompt: {
            reason: { summary: "Writes files" },
            suggestedActions: [{ action: "allow_workspace", label: "Always allow" }],
          },
        },
      }),
    );
    expect(shown?.details).toEqual({
      command: "npm test",
      permissionPrompt: { reason: { summary: "Writes files" } },
    });
  });

  it("shows an ordinary command, whose policy bookkeeping arrives hidden or shortened", () => {
    const cut = "[... truncated ...]";
    const prompt = { scopePreview: "commands starting with npm", suggestedActions: [] };
    const shown = approvalToAnswerRemotely(
      approval({
        details: {
          command: "npm test",
          authorization: "[REDACTED]",
          permissionPrompt: {
            ...prompt,
            reason: { type: "other", summary: "Asks first", metadata: { reviewer: cut } },
          },
        },
      }),
    );
    expect(shown?.details).toEqual({
      command: "npm test",
      permissionPrompt: {
        scopePreview: "commands starting with npm",
        reason: { type: "other", summary: "Asks first" },
      },
    });
  });

  it.each([
    ["it was answered", { status: "approved" as const }],
    ["it can't be named exactly", { revisionHash: undefined }],
    ["it needs a saved secret", { type: "protected_credential" as const }],
    ["it has a draft to read", { details: { draftRevision: 2 } }],
    ["it has files to look at", { details: { reviewFiles: ["a.png"] } }],
    ["it would allow a whole run", { details: { taskConsentScope: "run" } }],
    ["its text was cut", { details: { command: "echo [... 9000 chars truncated ...]" } }],
    ["a part was left out", { details: { params: { __truncated_keys__: 4 } } }],
    ["a part was hidden", { description: "Send [REDACTED]" }],
    [
      "its reason was cut",
      { details: { permissionPrompt: { reason: { summary: "[... truncated ...]" } } } },
    ],
  ])("leaves it to its own computer when %s", (_why, overrides) => {
    expect(approvalToAnswerRemotely(approval(overrides as Partial<ApprovalRequest>))).toBeNull();
  });
});

describe("questions answered from another computer", () => {
  it("shows an ordinary question as it is", () => {
    const request = input([question()]);
    expect(questionToAnswerRemotely(request, [])).toBe(request);
  });

  it("keeps one-time answers of an approval asked as a question", () => {
    const shown = questionToAnswerRemotely(input([approvalQuestion()]), [approval()]);
    expect(shown?.questions[0].options.map((option) => option.label)).toEqual([
      "Allow once",
      "Deny",
    ]);
    expect(shown?.questions[0].question).toBe("Run npm test? Do you want CoWork OS to do this?");
  });

  it("leaves a question to its own computer when it can't be shown in full", () => {
    const cut = input([question({ question: "Which [... 500 chars truncated ...]" })]);
    expect(questionToAnswerRemotely(cut, [])).toBeNull();
    expect(questionToAnswerRemotely(input([]), [])).toBeNull();
    // The approval behind it is gone, unclear, or needs its own computer.
    const asked = input([approvalQuestion()]);
    expect(questionToAnswerRemotely(asked, [])).toBeNull();
    expect(questionToAnswerRemotely(asked, [approval(), approval({ id: "other" })])).toBeNull();
    expect(
      questionToAnswerRemotely(asked, [approval({ details: { draftRevision: 1 } })]),
    ).toBeNull();
    expect(questionToAnswerRemotely(asked, [approval({ taskId: "another" })])).toBeNull();
  });

  it("accepts only the answers that were shown", () => {
    const plain = input([question()]);
    expect(answerFitsQuestion(plain, { color: { optionLabel: "Blue" } })).toBe(true);
    expect(answerFitsQuestion(plain, { color: { otherText: "Red" } })).toBe(true);
    expect(answerFitsQuestion(plain, { color: { otherText: " " } })).toBe(false);
    expect(answerFitsQuestion(plain, { color: { optionLabel: "Red" } })).toBe(false);
    expect(answerFitsQuestion(plain, {})).toBe(false);

    const asked = questionToAnswerRemotely(input([approvalQuestion()]), [approval()])!;
    const id = "approval_decision";
    expect(answerFitsQuestion(asked, { [id]: { optionLabel: "Allow once" } })).toBe(true);
    expect(answerFitsQuestion(asked, { [id]: { optionLabel: "Always allow" } })).toBe(false);
    expect(answerFitsQuestion(asked, { [id]: { otherText: "Always allow" } })).toBe(false);
    expect(
      answerFitsQuestion(asked, { [id]: { optionLabel: "Allow once", otherText: "always" } }),
    ).toBe(false);
  });
});

describe("what waits in a session", () => {
  it("shows an approval asked as a question once", () => {
    const found = requestsToAnswerRemotely([approval()], [input([approvalQuestion()])]);
    expect(found.approvals).toEqual([]);
    expect(found.inputRequests).toHaveLength(1);
    expect(found.elsewhere).toBe(false);
  });

  it("says when something has to be answered over there", () => {
    const found = requestsToAnswerRemotely(
      [approval(), approval({ id: "draft", details: { draftRevision: 1 } })],
      [],
    );
    expect(found.approvals.map((entry) => entry.id)).toEqual(["approval"]);
    expect(found.elsewhere).toBe(true);
  });
});
