import { isConnectorConnectInputRequest } from "./connector-connect";
import {
  ASSISTANT_APPROVAL_QUESTION_ID,
  isApprovalDecisionQuestionId,
} from "./approval-draft-presentation";
import { isPactAuthorizationInputRequest } from "./pact";
import { isProtectedCredentialInputRequest } from "./protected-credential-card";
import type { ApprovalRequest, InputRequest, InputRequestAnswer, Task, TaskEvent } from "./types";

/** Sessions of paired computers in this computer's own lists. */

export const REMOTE_SESSION_CHANNELS = {
  /** What is happening in one session, for the view that has it open. */
  EVENT: "remoteSession:event",
  CHANGED: "remoteSession:changed",
  COMPUTERS: "remoteSession:computers",
  REQUESTS: "remoteSession:requests",
  ANSWER: "remoteSession:answer",
} as const;

export interface PairedComputer {
  id: string;
  name: string;
  /** The node id its sessions carry here. */
  nodeId: string;
  /** Connected now. An offline computer's sessions keep their last known state. */
  online: boolean;
}

export interface RemoteSessionsChange {
  /** The paired computers, when one was added, renamed or removed, connected or went away. */
  computers?: PairedComputer[];
  /** Sessions stored anew, as the sidebar lists them. */
  tasks?: Task[];
  removedTaskIds?: string[];
}

/** What a session on a paired computer waits for, as far as it can be answered from here. */
export interface RemoteSessionRequests {
  approvals: ApprovalRequest[];
  inputRequests: InputRequest[];
  /** Something else waits that has to be answered on that computer. */
  elsewhere: boolean;
}

export type RemoteSessionAnswer =
  | { kind: "approval"; approvalId: string; revisionHash: string; approved: boolean }
  | {
      kind: "question";
      requestId: string;
      status: "submitted" | "dismissed";
      answers?: Record<string, InputRequestAnswer>;
    };

/** The row a session gets here when another session already has its id, as in a restored backup. */
export function remoteSessionRowId(nodeId: string, taskId: string): string {
  return `${nodeId}/${taskId}`;
}

/** The id a listed session has on the computer it runs on. */
export function remoteTaskId(task: Pick<Task, "id" | "targetNodeId">): string {
  const prefix = task.targetNodeId ? `${task.targetNodeId}/` : "";
  return prefix && task.id.startsWith(prefix) ? task.id.slice(prefix.length) : task.id;
}

/** The marks a paired computer leaves where it shortened or hid part of a request. */
const CUT = /\[\.\.\. [^\]]*truncated[^\]]*\]|\[REDACTED\]|__truncated_keys__|\[unserializable\]/;

const isCut = (value: unknown) => CUT.test(JSON.stringify(value) ?? "");

const recordOf = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

/**
 * Whether an approval depends on something only that computer can show (a draft, a picture, a
 * saved secret), or would allow more than this one request.
 */
function needsItsOwnComputer(approval: ApprovalRequest): boolean {
  const details = recordOf(approval.details);
  return Boolean(
    approval.type === "protected_credential" ||
    details.draftRevision ||
    details.reviewFiles ||
    details.taskConsentScope,
  );
}

/** An approval that can be allowed or denied once from here, or null when it is not shown in full. */
export function approvalToAnswerRemotely(approval: ApprovalRequest): ApprovalRequest | null {
  if (approval.status !== "pending" || !approval.revisionHash) return null;
  if (needsItsOwnComputer(approval)) return null;
  const details = { ...recordOf(approval.details) };
  // That computer's own bookkeeping, which it hides or shortens and which no approval card shows,
  // there or here: the key it files the answer under, and what its policy looked at.
  delete details.authorization;
  if (details.permissionPrompt) {
    // The wider answers, such as for the whole session. Only one-time answers are sent.
    const { suggestedActions: _wider, ...prompt } = recordOf(details.permissionPrompt);
    if (prompt.reason) {
      const { metadata: _internal, ...reason } = recordOf(prompt.reason);
      prompt.reason = reason;
    }
    details.permissionPrompt = prompt;
  }
  if (isCut(details) || isCut(approval.description)) return null;
  return { ...approval, details };
}

/**
 * A question that can be answered from here, or null. For an approval asked as a question,
 * `approvals` are the ones pending for its session: the one behind it says what it depends on.
 */
export function questionToAnswerRemotely(
  request: InputRequest,
  approvals: readonly ApprovalRequest[],
): InputRequest | null {
  if (request.status !== "pending" || !Array.isArray(request.questions)) return null;
  if (
    request.questions.length === 0 ||
    isPactAuthorizationInputRequest(request) ||
    isProtectedCredentialInputRequest(request) ||
    isConnectorConnectInputRequest(request) ||
    isCut(request.questions)
  )
    return null;
  if (!request.questions.some((question) => isApprovalDecisionQuestionId(question.id)))
    return request;

  const [question] = request.questions;
  const behind = approvals.filter((approval) => approval.taskId === request.taskId);
  if (
    request.questions.length !== 1 ||
    question.id !== ASSISTANT_APPROVAL_QUESTION_ID ||
    question.preview?.omittedChars ||
    behind.length !== 1 ||
    needsItsOwnComputer(behind[0])
  )
    return null;
  const options = question.options.filter((option) => /^(deny|allow once)$/i.test(option.label));
  if (options.length !== 2) return null;
  const { alwaysCovers: _always, ...appCard } =
    question.appCard ?? ({} as { alwaysCovers?: string });
  return {
    ...request,
    questions: [
      {
        ...question,
        question: question.question.replace(/ Always allow covers .*?(?= Do you want CoWork)/s, ""),
        options,
        ...(question.appCard ? { appCard: appCard as typeof question.appCard } : {}),
      },
    ],
  };
}

/** Whether an answer is one the shown question offers: for an approval, only a one-time one. */
export function answerFitsQuestion(
  request: InputRequest,
  answers: Record<string, InputRequestAnswer> | undefined,
): boolean {
  return request.questions.every((question) => {
    const answer = answers?.[question.id];
    if (!answer) return false;
    if (isApprovalDecisionQuestionId(question.id) && answer.otherText !== undefined) return false;
    if (answer.optionLabel === undefined) return Boolean(answer.otherText?.trim());
    return question.options.some((option) => option.label === answer.optionLabel);
  });
}

export interface RemoteSessionRef {
  deviceId: string;
  /** The session's id on that computer. */
  taskId: string;
}

/** An event of a session, with the computer it runs on and the id it has there. */
export type RemoteSessionEvent = TaskEvent & { deviceId: string };

/** What waits in a session, split into what can be answered from here and what can't. */
export function requestsToAnswerRemotely(
  approvals: readonly ApprovalRequest[],
  inputRequests: readonly InputRequest[],
): RemoteSessionRequests {
  const questions = inputRequests.map((request) => questionToAnswerRemotely(request, approvals));
  // An approval asked as a question is pending twice: as the question and behind it.
  const askedAsQuestion = new Set(
    inputRequests
      .filter((request) => request.questions?.some((q) => isApprovalDecisionQuestionId(q.id)))
      .map((request) => request.taskId),
  );
  const own = approvals
    .filter((approval) => !askedAsQuestion.has(approval.taskId))
    .map(approvalToAnswerRemotely);
  return {
    approvals: own.filter((approval) => approval !== null),
    inputRequests: questions.filter((question) => question !== null),
    elsewhere: [...own, ...questions].includes(null),
  };
}
