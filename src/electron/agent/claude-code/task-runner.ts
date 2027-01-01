/** Connects ClaudeCodeRunner to one CoWork task: its permissions, cards, events and history. */
import type { ImageAttachment, Task, Workspace } from "../../../shared/types";
import { isPlanning } from "../../../shared/interaction-mode";
import { isClaudeCodeReview } from "../../../shared/second-opinion";
import { loadPolicies } from "../../admin/policies";
import type { LLMImageContent, LLMImageMimeType } from "../llm/types";
import { loadImageFromFile } from "../llm/image-utils";
import { createQuestionAsker, type QuestionDaemon } from "../agent-questions";
import { UNATTENDED_ANSWER_MS } from "../approval-timeouts";
import type { AgentDaemon } from "../daemon";
import { resolveClaudeCodeTaskAccess } from "./access";
import { ClaudeCodeError } from "./errors";
import { NobodyAnswered } from "./permission";
import { createSharedTurnTools, type SharedToolsDaemon } from "../shared-tools/turn-tools";
import { ClaudeCodeRunner } from "./runner";
import { ClaudeCodeSettingsManager } from "./settings";
import { studioToolsForTask } from "./studio-tools";
import {
  earlierConversation,
  eventsSinceEntry,
  findSavedSession,
  firstPromptOf,
  openingSourceOf,
  forkedConversation,
  SESSION_EVENT_TYPE,
  SESSION_FIELD,
} from "./history";

type TaskDaemon = Pick<AgentDaemon, "requestApproval"> &
  QuestionDaemon &
  Partial<SharedToolsDaemon> &
  Partial<Pick<AgentDaemon, "getTask" | "getTaskEvents">>;

export function createClaudeCodeTaskRunner(input: {
  daemon: TaskDaemon;
  getTask: () => Task;
  getWorkspace: () => Workspace;
  emitEvent: (type: string, payload: Record<string, unknown>) => void;
  originalPrompt: () => string;
  onReady?: () => void;
}): ClaudeCodeRunner {
  const { daemon } = input;
  const taskId = input.getTask().id;

  const review = isClaudeCodeReview(input.getTask());
  /** A second opinion begins with its request; the task's own prompt only says what it is. */
  const reviewRequest = () => {
    const [first] = daemon.getTaskEvents?.(taskId, { types: ["user_message"] }) ?? [];
    const message = (first?.payload as { message?: unknown } | undefined)?.message;
    return typeof message === "string" ? message : input.originalPrompt();
  };

  return new ClaudeCodeRunner({
    taskId,
    getWorkspace: input.getWorkspace,
    onReady: input.onReady,
    getOptions: () => {
      const runtime = input.getTask().agentConfig?.externalRuntime;
      return runtime?.kind === "acpx" ? runtime : undefined;
    },
    delegated: Boolean(input.getTask().parentTaskId),
    review,
    isPlanning: () => isPlanning(input.getTask().agentConfig),
    emitEvent: input.emitEvent,
    getAccess: () =>
      resolveClaudeCodeTaskAccess(
        input.getTask(),
        input.getWorkspace().permissions,
        loadPolicies().runtime,
      ),
    ask: async (question, signal, access) => {
      // Set when the time to answer ran out, which only Full access has.
      let unanswered = false;
      // Full access answers by the task's own permission rules: an action they allow gets no
      // card, a denied one stays denied, and one that needs consent in every profile still asks.
      // In the other profiles every action that comes here is the person's to decide.
      const approved = await daemon.requestApproval(
        taskId,
        question.type,
        question.description,
        question.details,
        {
          allowAutoApprove: access === "full",
          requireExplicitApproval: access !== "full",
          noStandingApproval: true,
          askInFullAccess: true,
          ...(access === "full"
            ? {
                allowOrdinaryDeletes: true,
                answerWithinMs: UNATTENDED_ANSWER_MS,
                onUnanswered: () => {
                  unanswered = true;
                },
              }
            : {}),
          signal,
        },
      );
      if (unanswered) throw new NobodyAnswered();
      return approved;
    },
    askQuestions: createQuestionAsker(daemon, taskId),
    loadSessionId: () =>
      // A conversation from before the session left Claude Code lacks everything said since.
      findSavedSession(
        eventsSinceEntry(daemon.getTaskEvents?.(taskId, { types: [SESSION_EVENT_TYPE] }) ?? [])
          .events,
        input.getWorkspace().path,
      ),
    saveSessionId: (id) =>
      input.emitEvent(SESSION_EVENT_TYPE, {
        message: "Claude Code conversation started.",
        [SESSION_FIELD]: { id, cwd: input.getWorkspace().path },
      }),
    getStudio: () => studioToolsForTask(taskId),
    getShared: async ({ oneAtATime }) => {
      if (!ClaudeCodeSettingsManager.sharesTools()) return null;
      const access = () =>
        resolveClaudeCodeTaskAccess(
          input.getTask(),
          input.getWorkspace().permissions,
          loadPolicies().runtime,
        );
      return createSharedTurnTools({
        daemon: daemon as SharedToolsDaemon,
        getTask: input.getTask,
        getWorkspace: input.getWorkspace,
        oneAtATime,
        answerWithinMs: () => (access() === "full" ? UNATTENDED_ANSWER_MS : undefined),
        assertAllowed: () => {
          access();
          if (!ClaudeCodeSettingsManager.sharesTools()) throw new Error("Turned off.");
        },
      });
    },
    originalPrompt: review ? reviewRequest : input.originalPrompt,
    earlierHistory: () => {
      // It gets one reply to judge, not the conversation of the session it is about.
      if (review) return "";
      const task = input.getTask();
      const source = openingSourceOf(task, (id) => daemon.getTask?.(id));
      const messages =
        daemon.getTaskEvents?.(taskId, { types: ["user_message", "assistant_message"] }) ?? [];
      const log = daemon.getTaskEvents?.(taskId, { types: [SESSION_EVENT_TYPE] }) ?? [];
      if (eventsSinceEntry(log).entered) {
        return earlierConversation(messages, firstPromptOf(source ?? task));
      }
      return task.branchFromTaskId ? forkedConversation(messages, firstPromptOf(source)) : "";
    },
  });
}

const IMAGE_TYPES: readonly string[] = ["image/png", "image/jpeg", "image/gif", "image/webp"];

/** Pictures the person attached. Anything else is refused instead of silently left out. */
export async function loadClaudeImages(
  images: readonly ImageAttachment[] | undefined,
  name = "Claude Code",
): Promise<LLMImageContent[]> {
  const loaded: LLMImageContent[] = [];
  for (const image of images ?? []) {
    if (!IMAGE_TYPES.includes(image.mimeType)) {
      throw new ClaudeCodeError(
        "startup",
        `${name} can take PNG, JPEG, GIF and WebP pictures only. Remove the other attachment, or save it in the workspace and mention it.`,
      );
    }
    if (image.data) {
      loaded.push({
        type: "image",
        data: image.data,
        mimeType: image.mimeType as LLMImageMimeType,
      });
    } else if (image.filePath) {
      loaded.push(await loadImageFromFile(image.filePath));
    }
  }
  return loaded;
}
