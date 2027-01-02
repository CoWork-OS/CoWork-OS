import { describe, expect, it } from "vitest";
import { ASSISTANT_APPROVAL_QUESTION_ID } from "../../../shared/approval-draft-presentation";
import type { InputRequest, Task } from "../../../shared/types";
import {
  inputNoticeText,
  isPlainApprovalCard,
  showsInputRequest,
} from "../input-request-visibility";

const tasks = [
  { id: "main" },
  { id: "other" },
  { id: "helper", parentTaskId: "main" },
  { id: "nested", parentTaskId: "helper" },
  { id: "lane", parentTaskId: "main", agentConfig: { teamWorkItemLane: true } },
  { id: "loop", parentTaskId: "loop" },
] as Task[];
const request = (taskId: string, id = ASSISTANT_APPROVAL_QUESTION_ID) =>
  ({ id: "request", taskId, questions: [{ id }] }) as InputRequest;

describe("which chat shows an input request", () => {
  it("shows a helper's permission card in the chat of the task it works for", () => {
    expect(showsInputRequest(request("helper"), "main", tasks)).toBe(true);
    expect(showsInputRequest(request("nested"), "main", tasks)).toBe(true);
    expect(showsInputRequest(request("helper"), "helper", tasks)).toBe(true);
    for (const [from, chat] of [
      ["helper", "other"],
      ["main", "helper"],
      ["unknown", "main"],
      ["loop", "main"],
    ])
      expect(showsInputRequest(request(from), chat, tasks), `${from} in ${chat}`).toBe(false);
  });

  it("keeps a helper's other questions out of it, except a team lane's", () => {
    expect(showsInputRequest(request("helper", "choice"), "main", tasks)).toBe(false);
    expect(showsInputRequest(request("lane", "choice"), "main", tasks)).toBe(true);
    expect(showsInputRequest(request("main", "choice"), "main", tasks)).toBe(true);
  });
});

it("tells an approval that explains itself from one with a card of its own", () => {
  const approval = request("main");
  expect(isPlainApprovalCard(approval)).toBe(true);
  expect(isPlainApprovalCard(request("main", "choice"))).toBe(false);
  for (const card of [{ appCard: {} }, { actionCard: {} }]) {
    const questions = [{ ...approval.questions[0], ...card }] as InputRequest["questions"];
    expect(isPlainApprovalCard({ ...approval, questions })).toBe(false);
  }
});

describe("the notice of a request", () => {
  const ask = (lapsesAfterMs?: number) => ({
    questions: [
      { id: "approval_decision", header: "", question: "Run rm?", options: [], lapsesAfterMs },
    ],
  });

  it("begins with the deadline when there is one", () => {
    expect(inputNoticeText(ask(900_000))).toBe(
      "Without an answer within 15 minutes this counts as a no. Run rm?",
    );
    expect(inputNoticeText(ask())).toBe("Run rm?");
    expect(inputNoticeText(undefined)).toBeUndefined();
  });
});
