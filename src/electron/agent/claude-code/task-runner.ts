/** Connects ClaudeCodeRunner to one CoWork task: its permissions, cards, events and history. */
import type {
  ImageAttachment,
  InputRequestResponse,
  RequestUserInputArgs,
  Task,
  TaskEvent,
  Workspace,
} from "../../../shared/types";
import { loadPolicies } from "../../admin/policies";
import { assertAcpxExecutionAuthority } from "../AcpxRuntimeRunner";
import type { LLMImageContent, LLMImageMimeType } from "../llm/types";
import { loadImageFromFile } from "../llm/image-utils";
import type { AgentDaemon } from "../daemon";
import { ClaudeCodeError } from "./errors";
import { ClaudeCodeRunner, isClaudeSessionId } from "./runner";

/** The conversation id is Claude Code's own; CoWork keeps it in the task's history. */
const SESSION_EVENT_TYPE = "log";
const SESSION_FIELD = "claudeCodeSession";

type TaskDaemon = Pick<AgentDaemon, "requestApproval" | "requestUserInput"> &
  Partial<
    Pick<
      AgentDaemon,
      "getTask" | "getTaskEvents" | "getPendingInputRequests" | "respondToInputRequest"
    >
  >;

/** The newest conversation id saved for this folder; one from another folder can't be continued. */
export function findSavedSession(events: readonly TaskEvent[], cwd: string): string | undefined {
  let newest: { id: string; at: number } | undefined;
  for (const event of events) {
    const saved = (event.payload as Record<string, unknown> | undefined)?.[SESSION_FIELD] as
      | { id?: unknown; cwd?: unknown }
      | undefined;
    if (!saved || saved.cwd !== cwd || !isClaudeSessionId(saved.id)) continue;
    if (!newest || event.timestamp >= newest.at) newest = { id: saved.id, at: event.timestamp };
  }
  return newest?.id;
}

/** The end of a long conversation matters most, so the start is what gets left out. */
const MAX_FORKED_HISTORY = 40_000;

/**
 * The messages copied into a forked task; its own are not part of this. The first prompt of the
 * task it came from is not stored as a message, so it is given separately.
 */
export function forkedConversation(events: readonly TaskEvent[], firstPrompt = ""): string {
  const lines: string[] = [];
  for (const event of events) {
    const payload = event.payload as Record<string, unknown> | undefined;
    const message = typeof payload?.message === "string" ? payload.message.trim() : "";
    if (!payload?.forkedFromTaskId || payload.internal === true || !message) continue;
    const speaker = (event.legacyType ?? event.type) === "user_message" ? "User" : "Assistant";
    lines.push(`${speaker}: ${message}`);
  }
  const opening = firstPrompt.trim() ? `User: ${firstPrompt.trim()}` : "";
  if (opening && !lines.includes(opening)) lines.unshift(opening);
  const text = lines.join("\n\n");
  return text.length > MAX_FORKED_HISTORY
    ? `[Earlier messages left out]\n\n${text.slice(-MAX_FORKED_HISTORY)}`
    : text;
}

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
      findSavedSession(
        daemon.getTaskEvents?.(taskId, { types: [SESSION_EVENT_TYPE] }) ?? [],
        input.getWorkspace().path,
      ),
    saveSessionId: (id) =>
      input.emitEvent(SESSION_EVENT_TYPE, {
        message: "Claude Code conversation started.",
        [SESSION_FIELD]: { id, cwd: input.getWorkspace().path },
      }),
    originalPrompt: input.originalPrompt,
    forkedHistory: () => {
      const sourceId = input.getTask().branchFromTaskId;
      if (!sourceId) return "";
      const source = daemon.getTask?.(sourceId);
      return forkedConversation(
        daemon.getTaskEvents?.(taskId, { types: ["user_message", "assistant_message"] }) ?? [],
        source?.rawPrompt || source?.userPrompt || source?.prompt,
      );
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
