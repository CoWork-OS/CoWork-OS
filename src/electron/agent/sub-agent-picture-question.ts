import type { Task } from "../../shared/types";
import { isAutomatedTaskLike, isSpeculativeTask } from "../../shared/automated-task-detection";
import { canAnswerInlineApproval } from "./approval-policy";
import { NO_PICTURE_CONSENT_MESSAGE } from "./picture-consent-cards";
import { isVisualAnalysisConsentRequest } from "./visual-consent-policy";

const MAX_ANCESTORS = 20;

/** Work with its own rules about asking: nobody follows it, or its questions go elsewhere. */
function neverAsksAPerson(task: Task): boolean {
  const config = task.agentConfig;
  return Boolean(
    config?.autonomousMode ||
    config?.gatewayContext ||
    config?.cli?.owner === "cowork-run" ||
    config?.liveSession ||
    isSpeculativeTask(task) ||
    isAutomatedTaskLike(task),
  );
}

/**
 * Whether a sub-agent's "send this picture to your model provider?" card can be shown in its main
 * task's chat and answered there. The request stays the sub-agent's own: its rules, access and
 * file are what the answer is checked against, and "Allow once" ends with that one call. Every
 * other question of a sub-agent is still refused (canAnswerInlineApproval).
 */
export function mainTaskCanAnswerPictureQuestion(
  task: Task | null | undefined,
  request: { toolName?: string; approvalType?: string | null },
  readTask: (taskId: string) => Task | null | undefined,
  runtime: { headless: boolean },
): boolean {
  if (!isVisualAnalysisConsentRequest(request.toolName, request.approvalType)) return false;
  let current = task;
  for (let depth = 0; current && depth < MAX_ANCESTORS; depth += 1) {
    if (neverAsksAPerson(current)) return false;
    // The task itself has to be a sub-agent; canAnswerInlineApproval speaks for any other.
    if (!current.parentTaskId) return depth > 0 && canAnswerInlineApproval(current, runtime);
    current = readTask(current.parentTaskId);
  }
  return false;
}

/** An Allow that no longer held: nothing was sent, and the person did not say no. */
export const PICTURE_CHANGED_MESSAGE =
  "The file or the permission rules changed while the question about it was open, so the answer no longer applied and nothing was sent. " +
  "You can make this call again.";

/** Nobody was asked, because the sub-agent could not open the picture anyway. */
export const picturePathMessage = (file: unknown, problem: string): string =>
  `Invalid path ${JSON.stringify(file ?? "")}: ${problem}. Call the tool again with the path of a file you can read.`;

/** The person did not let this sub-agent send the picture: it goes on without looking. */
export class PictureConsentRefusedError extends Error {
  constructor() {
    super(NO_PICTURE_CONSENT_MESSAGE);
    this.name = "PictureConsentRefusedError";
  }
}
