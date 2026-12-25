/** Connects ClaudeCodeRunner to one CoWork task: its permissions, cards, events and history. */
import type {
  ImageAttachment,
  InputRequestResponse,
  RequestUserInputArgs,
  Task,
  Workspace,
} from "../../../shared/types";
import { loadPolicies } from "../../admin/policies";
import { assertAcpxExecutionAuthority } from "../AcpxRuntimeRunner";
import type { LLMImageContent, LLMImageMimeType } from "../llm/types";
import { loadImageFromFile } from "../llm/image-utils";
import type { AgentDaemon } from "../daemon";
import { ClaudeCodeError } from "./errors";
import { ClaudeCodeRunner } from "./runner";
import {
  earlierConversation,
  eventsSinceEntry,
  findSavedSession,
  forkedConversation,
  SESSION_EVENT_TYPE,
  SESSION_FIELD,
} from "./history";

type TaskDaemon = Pick<AgentDaemon, "requestApproval" | "requestUserInput"> &
  Partial<
    Pick<
      AgentDaemon,
      "getTask" | "getTaskEvents" | "getPendingInputRequests" | "respondToInputRequest"
    >
  >;

const firstPromptOf = (task: Task | undefined): string | undefined =>
  task?.rawPrompt || task?.userPrompt || task?.prompt;

export function createClaudeCodeTaskRunner(input: {
  daemon: TaskDaemon;
  getTask: () => Task;
  getWorkspace: () => Workspace;
  emitEvent: (type: string, payload: Record<string, unknown>) => void;
  originalPrompt: () => string;
}): ClaudeCodeRunner {
  const { daemon } = input;
  const taskId = input.getTask().id;

  const askQuestions = async (args: RequestUserInputArgs, signal: AbortSignal) => {
    const withdraw = async () => {
      // The turn ended with its question still open: take the card away.
      const [pending] = (await daemon.getPendingInputRequests?.(taskId)) ?? [];
      if (pending) {
        await daemon.respondToInputRequest?.({ requestId: pending.id, status: "dismissed" });
      }
    };
    const onAbort = () => void withdraw().catch(() => {});
    signal.addEventListener("abort", onAbort, { once: true });
    try {
      const response: InputRequestResponse = await daemon.requestUserInput(taskId, args);
      return response.status === "submitted" ? (response.answers ?? null) : null;
    } catch {
      return null;
    } finally {
      signal.removeEventListener("abort", onAbort);
    }
  };

  return new ClaudeCodeRunner({
    taskId,
    getWorkspace: input.getWorkspace,
    getOptions: () => input.getTask().agentConfig?.externalRuntime,
    delegated: Boolean(input.getTask().parentTaskId),
    emitEvent: input.emitEvent,
    assertAuthority: () =>
      assertAcpxExecutionAuthority(input.getWorkspace().permissions, loadPolicies().runtime),
    ask: (question, signal) =>
      daemon.requestApproval(taskId, question.type, question.description, question.details, {
        allowAutoApprove: false,
        requireExplicitApproval: true,
        noStandingApproval: true,
        askInFullAccess: true,
        signal,
      }),
    askQuestions,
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
    originalPrompt: input.originalPrompt,
    earlierHistory: () => {
      const task = input.getTask();
      const source = task.branchFromTaskId ? daemon.getTask?.(task.branchFromTaskId) : undefined;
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
): Promise<LLMImageContent[]> {
  const loaded: LLMImageContent[] = [];
  for (const image of images ?? []) {
    if (!IMAGE_TYPES.includes(image.mimeType)) {
      throw new ClaudeCodeError(
        "startup",
        "Claude Code can take PNG, JPEG, GIF and WebP pictures only. Remove the other attachment, or save it in the workspace and mention it.",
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
