import {
  LLMContent,
  LLMImageContent,
  LLMMessage,
  LLMProviderError,
  LLMResponse,
  LLMSystemBlock,
  LLMTool,
} from "./types";
import { createHash } from "node:crypto";
import { imageToTextFallback } from "./image-utils";
import { chatReasoningContentReplay, openRouterReasoningDetailsReplay } from "./reasoning-replay";
import { splitReasoningFromText } from "./reasoning-text";
import { normalizeResponseToolMetadata } from "./response-tool-metadata";
import { responsesRefusalReason } from "./responses-stream";
import { throwIfProviderBlocked } from "./provider-error-classifier";
import { createLogger } from "../../utils/logger";
import { assertNormalizedTurnTranscript } from "../runtime/turn-transcript-normalizer";
import {
  extractOpenAICompatibleCacheUsage,
  splitSystemBlocksForOpenAIPrefix,
} from "./prompt-cache";

const logger = createLogger("openai-compat");

export interface OpenAICompatibleToolArgumentParseResult {
  input: Record<string, Any>;
  inputError?: {
    code: "malformed_json" | "invalid_shape";
    message: string;
  };
}

function isToolArgumentObject(value: unknown): value is Record<string, Any> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Parse provider function arguments without ever turning malformed output
 * into an executable default. Providers must send an explicit `{}` for a
 * no-argument tool; blank/missing values are retained as rejection markers.
 */
export function parseOpenAICompatibleToolArguments(
  value: unknown,
): OpenAICompatibleToolArgumentParseResult {
  if (value === undefined || (typeof value === "string" && value.trim().length === 0)) {
    return {
      input: {},
      inputError: {
        code: "malformed_json",
        message:
          "Tool call arguments are missing; provide a JSON object (use {} for no arguments).",
      },
    };
  }

  if (isToolArgumentObject(value)) {
    return { input: value };
  }

  if (typeof value !== "string") {
    return {
      input: {},
      inputError: {
        code: "invalid_shape",
        message: "Tool call arguments must be a JSON object.",
      },
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    return {
      input: {},
      inputError: {
        code: "malformed_json",
        message: "Tool call arguments must be valid JSON.",
      },
    };
  }

  if (!isToolArgumentObject(parsed)) {
    return {
      input: {},
      inputError: {
        code: "invalid_shape",
        message: "Tool call arguments must be a JSON object.",
      },
    };
  }

  return { input: parsed };
}

export interface OpenAICompatibleMessageOptions {
  /** Only enable for endpoints known to accept system messages after conversation history. */
  volatileSystemPlacement?: "tail";
  /** Set to false to replace image blocks with text fallback (default: false) */
  supportsImages?: boolean;
  systemBlocks?: LLMSystemBlock[];
  /** Provider-specific maximum for tool call IDs. Matching tool results are rewritten consistently. */
  maxToolCallIdLength?: number;
  /**
   * Send each assistant message's saved `reasoning_content` back when it was
   * produced by this model (Kimi K3 requires it; see reasoning-replay.ts).
   */
  replayReasoningContentForModel?: string;
  openRouterReasoningDetailsModel?: string;
  replayVertexThoughtSignatures?: boolean;
}

function hashToolCallId(id: string): string {
  return createHash("sha256").update(id).digest("hex");
}

export function createToolCallIdMapper(maxLength?: number): (id: string) => string {
  if (!maxLength || maxLength < 1) {
    return (id) => id;
  }

  const byOriginal = new Map<string, string>();
  const used = new Set<string>();

  return (id: string): string => {
    const existing = byOriginal.get(id);
    if (existing) return existing;

    if (id.length <= maxLength && !used.has(id)) {
      byOriginal.set(id, id);
      used.add(id);
      return id;
    }

    const prefix = "call_az_";
    const hash = hashToolCallId(id);
    const hashBudget = Math.max(1, maxLength - prefix.length);
    let mapped = `${prefix}${hash.slice(0, hashBudget)}`;
    let suffix = 1;

    while (used.has(mapped)) {
      const suffixText = `_${suffix++}`;
      const baseBudget = Math.max(1, maxLength - prefix.length - suffixText.length);
      mapped = `${prefix}${hash.slice(0, baseBudget)}${suffixText}`;
    }

    byOriginal.set(id, mapped);
    used.add(mapped);
    return mapped;
  };
}

export function sanitizeToolCallHistory(messages: LLMMessage[]): LLMMessage[] {
  return assertNormalizedTurnTranscript(messages, (message) => logger.warn(message));
}

export function buildOpenAICompatibleSystemMessages(
  system?: string,
  systemBlocks?: LLMSystemBlock[],
): Array<{ role: "system"; content: string }> {
  const { stableText, volatileText } = splitSystemBlocksForOpenAIPrefix(system || "", systemBlocks);
  const result: Array<{ role: "system"; content: string }> = [];
  if (stableText) {
    result.push({ role: "system", content: stableText });
  }
  if (volatileText) {
    result.push({ role: "system", content: volatileText });
  }
  return result;
}

export function toOpenAICompatibleMessages(
  messages: LLMMessage[],
  system?: string,
  options?: OpenAICompatibleMessageOptions,
): Array<{ role: string; content: Any; tool_call_id?: string; tool_calls?: Any[] }> {
  const sanitizedMessages = sanitizeToolCallHistory(messages);
  const result: Array<{ role: string; content: Any; tool_call_id?: string; tool_calls?: Any[] }> =
    [];
  const supportsImages = options?.supportsImages === true;
  const mapToolCallId = createToolCallIdMapper(options?.maxToolCallIdLength);

  const { stableText, volatileText } = splitSystemBlocksForOpenAIPrefix(
    system || "",
    options?.systemBlocks,
  );
  const tailContext = options?.volatileSystemPlacement === "tail" ? volatileText : "";
  if (tailContext) {
    if (stableText) result.push({ role: "system", content: stableText });
  } else {
    result.push(...buildOpenAICompatibleSystemMessages(system, options?.systemBlocks));
  }

  const replayModel = options?.replayReasoningContentForModel;

  for (const msg of sanitizedMessages) {
    const reasoningContent =
      replayModel && msg.role === "assistant"
        ? chatReasoningContentReplay(msg, replayModel)
        : undefined;
    const details = options?.openRouterReasoningDetailsModel
      ? openRouterReasoningDetailsReplay(msg, options.openRouterReasoningDetailsModel)
      : [];
    const reasoningField = {
      ...(reasoningContent ? { reasoning_content: reasoningContent } : {}),
      ...(details.length > 0 ? { reasoning_details: details } : {}),
    };

    if (typeof msg.content === "string") {
      result.push({ role: msg.role, content: msg.content, ...reasoningField });
      continue;
    }

    if (!Array.isArray(msg.content)) {
      continue;
    }

    const imageBlocks: LLMImageContent[] = [];
    const textParts: string[] = [];
    const toolCalls: Any[] = [];
    const shouldInlineImages = supportsImages && msg.role === "user";

    for (const item of msg.content) {
      if (item.type === "tool_result") {
        // OpenAI/Azure require: tool messages must follow an assistant message with tool_calls.
        // After compaction, we can end up with orphaned tool_result (e.g. pinned message
        // between assistant and user, or compaction edge case). Skip orphaned tool results
        // to avoid "messages with role 'tool' must be a response to a preceding message
        // with 'tool_calls'" API errors.
        const last = result[result.length - 1];
        const lastHasToolCalls =
          last?.role === "assistant" && Array.isArray((last as Any).tool_calls);
        const lastIsTool = last?.role === "tool";
        if (lastHasToolCalls || lastIsTool) {
          result.push({
            role: "tool",
            content: item.content,
            tool_call_id: mapToolCallId(item.tool_use_id),
          });
        }
      } else if (item.type === "tool_use") {
        const signature = options?.replayVertexThoughtSignatures
          ? item.providerMetadata?.vertexThoughtSignature
          : undefined;
        toolCalls.push({
          id: mapToolCallId(item.id),
          ...(signature ? { extra_content: { google: { thought_signature: signature } } } : {}),
          type: "function",
          function: {
            name: item.name,
            arguments: JSON.stringify(item.input),
          },
        });
      } else if (item.type === "text") {
        textParts.push(item.text);
      } else if (item.type === "image") {
        if (shouldInlineImages) {
          imageBlocks.push(item);
        } else {
          textParts.push(imageToTextFallback(item));
        }
      }
    }

    if (msg.role === "assistant" && toolCalls.length > 0) {
      const assistantContent = textParts.length > 0 ? textParts.join("\n") : null;
      result.push({
        role: msg.role,
        content: assistantContent,
        tool_calls: toolCalls,
        ...reasoningField,
      });
      continue;
    }

    if (imageBlocks.length > 0) {
      const contentParts: Any[] = [];
      if (textParts.length > 0) {
        contentParts.push({ type: "text", text: textParts.join("\n") });
      }
      for (const img of imageBlocks) {
        contentParts.push({
          type: "image_url",
          image_url: { url: `data:${img.mimeType};base64,${img.data}` },
        });
      }
      result.push({ role: msg.role, content: contentParts });
      continue;
    }

    if (textParts.length > 0) {
      result.push({ role: msg.role, content: textParts.join("\n"), ...reasoningField });
    } else if (reasoningContent || details.length > 0) {
      // A thinking-only reply still has to be replayed as returned.
      result.push({ role: msg.role, content: "", ...reasoningField });
    }
  }

  // Post-processing: remove assistant messages with tool_calls that don't have complete
  // tool responses. This prevents the Azure error: "An assistant message with 'tool_calls'
  // must be followed by tool messages responding to each 'tool_call_id'."
  const cleaned: typeof result = [];
  let i = 0;
  while (i < result.length) {
    const msg = result[i];
    if (msg.role === "assistant" && Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0) {
      const toolCallIds: string[] = msg.tool_calls.map((tc: Any) => tc.id);
      // Collect all immediately following tool messages
      const toolMessages: typeof result = [];
      let j = i + 1;
      while (j < result.length && result[j].role === "tool") {
        toolMessages.push(result[j]);
        j++;
      }
      const expectedIds = new Set(toolCallIds);
      const matchedToolMessages = toolMessages.filter(
        (tm) => tm.tool_call_id != null && expectedIds.has(tm.tool_call_id),
      );
      const unexpectedToolMessages = toolMessages.filter(
        (tm) => tm.tool_call_id == null || !expectedIds.has(tm.tool_call_id),
      );
      const coveredIds = new Set(matchedToolMessages.map((tm) => tm.tool_call_id));
      const allCovered = toolCallIds.every((id) => coveredIds.has(id));
      if (allCovered) {
        if (unexpectedToolMessages.length > 0) {
          logger.warn(
            `Dropping orphaned tool messages with unexpected tool_call_ids: ${unexpectedToolMessages
              .map((tm) => String(tm.tool_call_id || ""))
              .join(", ")}`,
          );
        }
        cleaned.push(msg, ...matchedToolMessages);
      } else {
        const missing = toolCallIds.filter((id) => !coveredIds.has(id));
        logger.warn(
          `Dropping assistant tool_calls message with uncovered tool_call_ids: ${missing.join(", ")}`,
        );
      }
      i = j;
    } else if (msg.role === "tool") {
      logger.warn(
        `Dropping standalone orphaned tool message with tool_call_id: ${String(
          msg.tool_call_id || "",
        )}`,
      );
      i++;
    } else {
      cleaned.push(msg);
      i++;
    }
  }

  if (tailContext) cleaned.push({ role: "system", content: tailContext });
  return cleaned;
}

export interface OpenAICompatibleToolOptions {
  functionStrict?: boolean;
}

export function toOpenAICompatibleTools(
  tools: LLMTool[],
  options?: OpenAICompatibleToolOptions,
): Array<{
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Any;
    strict?: boolean;
  };
}> {
  return tools.map((tool) => ({
    type: "function" as const,
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.input_schema,
      ...(typeof options?.functionStrict === "boolean" ? { strict: options.functionStrict } : {}),
    },
  }));
}

/** Only run after the envelope and completion status have been checked. */
export function finalizeCompatibleToolCalls(response: LLMResponse): LLMResponse {
  const calls = response.content.filter((part) => part.type === "tool_use");
  if (!calls.length) return response;
  // Keep the terminal malformed signal when no call can be correlated. In a
  // mixed batch, keep each rejection alongside its independently valid siblings.
  if (
    !calls.some(
      ({ id, name }) =>
        typeof id === "string" && id.trim() && typeof name === "string" && name.trim(),
    )
  ) {
    return {
      content: [],
      stopReason: "malformed",
      providerStopReason: "MALFORMED_FUNCTION_CALL",
      usage: response.usage,
    };
  }
  return normalizeResponseToolMetadata(response);
}

/** Length of the thinking text in a raw chat message, wherever the server put it. */
function reasoningChars(message: Any): number {
  const lengthOf = (value: unknown) => (typeof value === "string" ? value.length : 0);
  const inContent =
    typeof message?.content === "string"
      ? splitReasoningFromText(message.content).reasoning.length
      : 0;
  // Some servers send the same text under both field names.
  return inContent + Math.max(lengthOf(message?.reasoning_content), lengthOf(message?.reasoning));
}

export function fromOpenAICompatibleResponse(
  response: Any,
  options?: { captureVertexThoughtSignatures?: boolean },
): LLMResponse {
  const result = convertOpenAICompatibleResponse(response, options);
  if (result.usage?.inputTokens || result.usage?.outputTokens) return result;
  const chars = reasoningChars(response?.choices?.[0]?.message);
  return chars > 0 ? { ...result, unreportedReasoningChars: chars } : result;
}

function convertOpenAICompatibleResponse(
  response: Any,
  options?: { captureVertexThoughtSignatures?: boolean },
): LLMResponse {
  const content: LLMContent[] = [];
  const choice = response?.choices?.[0];
  const usage = response?.usage
    ? {
        inputTokens: response.usage.prompt_tokens ?? response.usage.input_tokens ?? 0,
        outputTokens: response.usage.completion_tokens ?? response.usage.output_tokens ?? 0,
        ...extractOpenAICompatibleCacheUsage(response.usage),
      }
    : undefined;
  if (response?.error) throwIfProviderBlocked(response);
  if (choice?.error) throwIfProviderBlocked(choice);
  const message = choice?.message;
  const stopReason = mapStopReason(choice?.finish_reason);
  if (
    stopReason === "refusal" ||
    message?.refusal ||
    (Array.isArray(message?.content) &&
      message.content.some((part: Any) => part?.type === "refusal"))
  ) {
    return {
      content: [],
      stopReason: "refusal",
      providerStopReason: choice.finish_reason === "content_filter" ? "content_filter" : "refusal",
      usage,
    };
  }
  if (response?.error || choice?.error) {
    return {
      content: [],
      stopReason: "malformed",
      providerStopReason: "MALFORMED_MODEL_OUTPUT",
      usage,
    };
  }
  if (isCapacityInterruption(choice?.finish_reason)) throw buildCapacityInterruptionError();
  if (!choice) return { content, stopReason: "empty", providerStopReason: "NO_CHOICES", usage };
  // Local servers can mix a reasoning model's thinking into content
  // (see reasoning-text.ts); only the answer belongs in the reply.
  const text =
    typeof message?.content === "string"
      ? splitReasoningFromText(message.content).text
      : message?.content;

  if (text) {
    content.push({
      type: "text",
      text,
    });
  }

  if (stopReason !== "max_tokens" && message?.tool_calls) {
    if (!Array.isArray(message.tool_calls)) {
      return {
        content: [],
        stopReason: "malformed",
        providerStopReason: "MALFORMED_FUNCTION_CALL",
        usage,
      };
    }
    for (const toolCall of message.tool_calls) {
      if (toolCall?.type === "function") {
        const parsedArguments = parseOpenAICompatibleToolArguments(toolCall.function?.arguments);
        const signature = options?.captureVertexThoughtSignatures
          ? toolCall.extra_content?.google?.thought_signature
          : undefined;
        content.push({
          type: "tool_use",
          ...(typeof signature === "string"
            ? { providerMetadata: { vertexThoughtSignature: signature } }
            : {}),
          id: toolCall.id,
          name: toolCall.function?.name,
          input: parsedArguments.input,
          ...(parsedArguments.inputError ? { inputError: parsedArguments.inputError } : {}),
        });
      }
    }
  }

  if (content.length === 0) {
    content.push({ type: "text", text: "" });
  }

  return finalizeCompatibleToolCalls({
    content,
    stopReason,
    ...(stopReason === "max_tokens" ? { providerStopReason: "length" } : {}),
    usage,
  });
}

/** DeepSeek sends this when its servers run out of capacity partway through a reply. */
export function isCapacityInterruption(finishReason: unknown): boolean {
  return finishReason === "insufficient_system_resource";
}

/**
 * A capacity cut arrives as HTTP 200 but is an outage, not an output limit. Raising it
 * as a 503 gives it the normal provider backoff and failover.
 */
export function buildCapacityInterruptionError(): LLMProviderError {
  const error = new Error(
    "The provider ran out of capacity before finishing its reply.",
  ) as LLMProviderError;
  error.status = 503;
  error.code = "insufficient_system_resource";
  return error;
}

export function mapStopReason(finishReason?: string): LLMResponse["stopReason"] {
  switch (finishReason) {
    case "stop":
      return "end_turn";
    case "length":
    // DeepSeek ends an interrupted reply with this: recover like a truncation.
    case "aborted":
      return "max_tokens";
    case "tool_calls":
      return "tool_use";
    case "content_filter":
    case "refusal":
      return "refusal";
    default:
      return "end_turn";
  }
}

/**
 * OpenAI, Azure and xAI share the Responses wire format. Inspect the terminal
 * envelope before extracting any calls. A sparse terminal event can omit the
 * status, but an explicit failure or incomplete call is never dispatchable.
 */
export function fromResponsesApiOutput(response: Any): LLMResponse {
  const refusal = responsesRefusalReason(response);
  if (refusal) return { content: [], stopReason: "refusal", providerStopReason: refusal };
  if (response?.error) throwIfProviderBlocked(response);
  if (
    response?.error ||
    (response?.status !== undefined &&
      response.status !== "completed" &&
      response.status !== "incomplete") ||
    (response?.output != null && !Array.isArray(response.output))
  ) {
    return { content: [], stopReason: "malformed", providerStopReason: "MALFORMED_MODEL_OUTPUT" };
  }
  const truncated =
    response?.status === "incomplete" ||
    response?.incomplete_details?.reason === "max_output_tokens";
  const content: LLMContent[] = [];
  for (const item of response?.output ?? []) {
    if (item?.type === "message") {
      for (const part of Array.isArray(item.content) ? item.content : []) {
        const text = part?.text ?? part?.content;
        if (
          typeof text === "string" &&
          text &&
          (!part.type ||
            part.type === "output_text" ||
            part.type === "text" ||
            part.type === "input_text")
        ) {
          content.push({ type: "text", text });
        }
      }
    } else if (item?.type === "output_text" && typeof item.text === "string" && item.text) {
      content.push({ type: "text", text: item.text });
    } else if (item?.type === "function_call" && !truncated) {
      if (item.status !== undefined && item.status !== "completed") {
        return {
          content: [],
          stopReason: "malformed",
          providerStopReason: "MALFORMED_FUNCTION_CALL",
        };
      }
      content.push({
        type: "tool_use",
        id: item.call_id || item.id,
        name: item.name,
        ...parseOpenAICompatibleToolArguments(item.arguments),
      });
    }
  }
  if (!content.length && typeof response?.output_text === "string" && response.output_text) {
    content.push({ type: "text", text: response.output_text });
  }
  if (truncated)
    return {
      content,
      stopReason: "max_tokens",
      ...(response?.incomplete_details?.reason === "max_output_tokens"
        ? { providerStopReason: "max_output_tokens" }
        : {}),
    };
  return finalizeCompatibleToolCalls({
    content,
    stopReason: "end_turn",
  });
}
