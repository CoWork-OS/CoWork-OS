import { createHash } from "node:crypto";
import type { LLMMessage, LLMReasoningItem, LLMRequest, LLMResponse } from "./types";

/**
 * Reasoning replay.
 *
 * Reasoning models return opaque reasoning state (OpenAI Responses `reasoning` items with
 * `encrypted_content`, pi-ai `thinking` blocks with signatures). Sending it back on the
 * next request in the same turn lets the model continue its chain of thought across tool
 * calls instead of re-deriving it. The state is only valid for the model that produced
 * it, so it is replayed only to that model and only within the current turn (assistant
 * messages after the latest user text), which is all providers need.
 */

/** Bind opaque state to the route and transcript that produced it. A checkpoint
 * without a binding can still supply all its visible text and tool calls. */
export function prepareReasoningReplay(
  request: LLMRequest,
  route: string,
  format: LLMReasoningItem["format"],
) {
  const digest = (value: unknown) =>
    createHash("sha256").update(JSON.stringify(value)).digest("hex");
  let prefix: string | undefined;
  let nextMessage = 0;
  // Defer hashing long transcripts (including images) until the provider returns
  // reasoning or a continuation actually needs to validate a signed item.
  function through(end: number): string {
    prefix ??= digest([
      route,
      request.systemBlocks?.length
        ? request.systemBlocks.map((block) => block.text)
        : request.system,
      request.tools,
    ]);
    while (nextMessage < end) {
      const { role, content } = request.messages[nextMessage++];
      prefix = digest([prefix, role, content]);
    }
    return prefix;
  }
  const messages = request.messages.map((message, index) => {
    if (!message.reasoning?.length) return message;
    // Foreign or unbound items cannot replay. Leave their visible messages
    // for through() to include if a later signed item needs the prefix.
    let visibleHash: string | undefined;
    const reasoning = message.reasoning.filter((item) => {
      if (item.format !== format || !item.replayHash) return false;
      visibleHash ??= through(index + 1);
      return item.replayHash === digest([visibleHash, item.data]);
    });
    // Later signed items depend on this assistant's verified opaque state too.
    if (reasoning.length) prefix = digest([visibleHash, reasoning.map((item) => item.replayHash)]);
    return { ...message, reasoning };
  });
  return {
    messages,
    bind(response: LLMResponse): LLMResponse {
      if (!response.reasoning?.length) return response;
      const visibleHash = digest([through(request.messages.length), "assistant", response.content]);
      return {
        ...response,
        reasoning: response.reasoning.map((item) => ({
          ...item,
          replayHash: digest([visibleHash, item.data]),
        })),
      };
    },
  };
}

function isUserTextMessage(message: LLMMessage): boolean {
  if (message.role !== "user") return false;
  if (typeof message.content === "string") return message.content.trim().length > 0;
  return (message.content as Any[]).some((item) => item?.type === "text" || item?.type === "image");
}

/** Index of the first message of the current turn (after the latest user text message). */
export function currentTurnStartIndex(messages: LLMMessage[]): number {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (isUserTextMessage(messages[i])) return i + 1;
  }
  return 0;
}

function itemsFor(
  message: LLMMessage,
  format: LLMReasoningItem["format"],
  model: string,
): LLMReasoningItem[] {
  if (message.role !== "assistant" || !Array.isArray(message.reasoning)) return [];
  return message.reasoning.filter((item) => item?.format === format && item.model === model);
}

// ---- OpenAI Responses API -------------------------------------------------------------

export function reasoningFromResponsesOutput(output: unknown, model: string): LLMReasoningItem[] {
  if (!Array.isArray(output)) return [];
  return output
    .filter((item: Any) => item?.type === "reasoning" && typeof item.encrypted_content === "string")
    .map((item: Any) => ({ format: "openai-responses" as const, model, data: item }));
}

/** Reasoning input items to send before this assistant message's other items. */
export function responsesReplayItems(
  message: LLMMessage,
  model: string,
  boundToRequest = false,
): Any[] {
  return itemsFor(message, "openai-responses", model)
    .filter((item) => Boolean(item.replayHash) === boundToRequest)
    .map((item) => {
      const data = item.data as Any;
      return {
        type: "reasoning",
        ...(typeof data.id === "string" ? { id: data.id } : {}),
        summary: Array.isArray(data.summary) ? data.summary : [],
        encrypted_content: data.encrypted_content,
      };
    });
}

// ---- pi-ai (Pi provider, ChatGPT sign-in) ---------------------------------------------

export function reasoningFromPiAiResponse(response: Any): LLMReasoningItem[] {
  const model = typeof response?.model === "string" ? response.model : "";
  if (!model || !Array.isArray(response?.content)) return [];
  return response.content
    .filter((block: Any) => block?.type === "thinking")
    .map((block: Any) => ({
      format: "pi-ai" as const,
      model,
      data: { api: response.api, provider: response.provider, block },
    }));
}

/**
 * pi-ai only replays thinking blocks when the assistant message's api/provider/model
 * match the request, so replayed messages must carry the original metadata.
 */
export function piAiReplay(
  message: LLMMessage,
  model: string,
): { blocks: Any[]; api?: string; provider?: string } | null {
  const items = itemsFor(message, "pi-ai", model);
  if (items.length === 0) return null;
  const first = items[0].data as Any;
  return {
    blocks: items.map((item) => (item.data as Any).block).filter(Boolean),
    api: typeof first?.api === "string" ? first.api : undefined,
    provider: typeof first?.provider === "string" ? first.provider : undefined,
  };
}

// ---- Chat Completions `reasoning_content` (Kimi K3, K2.7 Code) ------------------------

/**
 * Kimi K3 always thinks and requires each assistant message to be sent back
 * exactly as returned, including `reasoning_content`, on every later request:
 * across tool calls and across turns, since the model was trained on preserved
 * thinking history (https://platform.kimi.ai/docs/guide/use-thinking-effort.md).
 */
export function reasoningFromChatCompletionMessage(
  message: unknown,
  model: string,
): LLMReasoningItem[] {
  const reasoningContent = (message as Any)?.reasoning_content;
  if (typeof reasoningContent !== "string" || reasoningContent.length === 0) return [];
  return [
    { format: "chat-reasoning-content", model, data: { reasoning_content: reasoningContent } },
  ];
}

/** The `reasoning_content` to send with this assistant message to `model`, if any. */
export function chatReasoningContentReplay(message: LLMMessage, model: string): string | undefined {
  const parts = itemsFor(message, "chat-reasoning-content", model)
    .map((item) => (item.data as Any)?.reasoning_content)
    .filter((value): value is string => typeof value === "string" && value.length > 0);
  return parts.length > 0 ? parts.join("") : undefined;
}

// OpenRouter carries Gemini thought signatures in opaque reasoning_details blocks.
export function reasoningFromOpenRouterMessage(message: Any, model: string): LLMReasoningItem[] {
  const details = message?.reasoning_details;
  return Array.isArray(details) && details.length > 0
    ? [{ format: "openrouter-reasoning-details", model, data: details }]
    : [];
}

export function openRouterReasoningDetailsReplay(message: LLMMessage, model: string): unknown[] {
  return itemsFor(message, "openrouter-reasoning-details", model).flatMap(({ data }) =>
    Array.isArray(data) ? data : [],
  );
}
