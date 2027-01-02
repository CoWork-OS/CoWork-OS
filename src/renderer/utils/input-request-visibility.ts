import type { InputRequest, Task } from "../../shared/types";

const MAX_ANCESTORS = 20;
/**
 * `ASSISTANT_APPROVAL_QUESTION_ID` in src/shared/approval-draft-presentation.ts, repeated for the
 * reason given at APPROVAL_CARD_QUESTION_IDS in ./approval-receipts. A test compares the two.
 */
const PERMISSION_CARD_QUESTION_ID = "approval_decision";

/**
 * A permission card. The main process opens one for a helper only when it is to be answered in
 * the chat of the task the helper works for (a team lane, or a sub-agent's look at a picture).
 */
export function isPermissionCard(request: InputRequest): boolean {
  return Boolean(
    request.questions?.some((question) => question.id === PERMISSION_CARD_QUESTION_ID),
  );
}

/**
 * An approval whose card says by itself who asks for what. One drawn as an app or as a calendar
 * event keeps the status line above it.
 */
export function isPlainApprovalCard(request: InputRequest): boolean {
  const [question, ...more] = request.questions ?? [];
  return (
    question?.id === PERMISSION_CARD_QUESTION_ID &&
    more.length === 0 &&
    !question.appCard &&
    !question.rentalCard &&
    !question.actionCard
  );
}

/** When an unanswered permission counts as a no; null when the usual long wait holds. */
export function lapsesAt(request: Pick<InputRequest, "questions" | "requestedAt">): number | null {
  const after = request.questions?.[0]?.lapsesAfterMs;
  return after ? request.requestedAt + after : null;
}

/** The text of an "Input needed" notice, with the deadline first: a long question is cut. */
export function inputNoticeText(
  request: Partial<Pick<InputRequest, "questions">> | undefined,
): string | undefined {
  const question = request?.questions?.[0];
  if (!question?.lapsesAfterMs) return question?.question;
  const minutes = Math.round(question.lapsesAfterMs / 60_000);
  return `Without an answer within ${minutes} minutes this counts as a no. ${question.question}`;
}

/** Whether a task's chat shows this request: its own, a team lane's, or a helper's permission card. */
export function showsInputRequest(request: InputRequest, taskId: string, tasks: Task[]): boolean {
  if (request.taskId === taskId) return true;
  let helper = tasks.find((task) => task.id === request.taskId);
  if (helper?.parentTaskId === taskId && helper.agentConfig?.teamWorkItemLane === true) return true;
  if (!isPermissionCard(request)) return false;
  for (let depth = 0; helper?.parentTaskId && depth < MAX_ANCESTORS; depth += 1) {
    const parentTaskId: string = helper.parentTaskId;
    if (parentTaskId === taskId) return true;
    helper = tasks.find((task) => task.id === parentTaskId);
  }
  return false;
}
