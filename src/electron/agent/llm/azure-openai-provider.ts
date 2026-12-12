import {
  currentTurnStartIndex,
  prepareReasoningReplay,
  reasoningFromResponsesOutput,
  responsesReplayItems,
} from "./reasoning-replay";
import { isGpt6FixedEffortModel } from "../../../shared/llm-provider-catalog";
import {
  LLMProvider,
  LLMProviderConfig,
  LLMProviderError,
  LLMRequest,
  LLMResponse,
  LLMMessage,
  LLMTool,
  LLMContent,
  LLMToolResult,
  LLMToolUse,
  LLMTextContent,
  LLMImageContent,
  StreamProgressCallback,
  type AzureReasoningEffort,
} from "./types";
import {
  buildOpenAICompatibleSystemMessages,
  createToolCallIdMapper,
  finalizeCompatibleToolCalls,
  fromOpenAICompatibleResponse,
  fromResponsesApiOutput,
  parseOpenAICompatibleToolArguments,
  toOpenAICompatibleMessages,
  toOpenAICompatibleTools,
} from "./openai-compatible";
import {
  buildOpenAIPromptCacheFields,
  extractOpenAICompatibleCacheUsage,
  isPromptCacheRequestUnsupportedError,
  splitSystemBlocksForOpenAIPrefix,
} from "./prompt-cache";
import { throwIfProviderBlocked } from "./provider-error-classifier";
import { withReasoningOutputHeadroom } from "./output-token-policy";
import { throwIfResponsesStreamBlocked } from "./responses-stream";
import { createLogger } from "../../utils/logger";
import type { ProviderDiagnosticFetch } from "./provider-diagnostic-fetch";

const logger = createLogger("azure-openai");
const DEFAULT_AZURE_API_VERSION = "2024-12-01-preview";
const AZURE_MAX_TOOLS = 128;
const AZURE_CHAT_MAX_TOOL_CALL_ID_LENGTH = 64;
const AZURE_RESPONSES_MAX_CALL_ID_LENGTH = 64;

const isToolResult = (item: LLMContent | LLMToolResult): item is LLMToolResult =>
  item?.type === "tool_result";
const isToolUse = (item: LLMContent | LLMToolResult): item is LLMToolUse =>
  item?.type === "tool_use";
const isTextContent = (item: LLMContent | LLMToolResult): item is LLMTextContent =>
  item?.type === "text";
const isImageContent = (item: LLMContent | LLMToolResult): item is LLMImageContent =>
  item?.type === "image";

type AzureRequestKind = "chat_completions" | "responses" | "test_connection";
type AzureRequestReasoningEffort = "none" | "low" | "medium" | "high" | "xhigh" | "max";

export class AzureOpenAIProvider implements LLMProvider {
  readonly type = "azure" as const;
  private apiKey: string;
  private endpoint: string;
  private deployment: string;
  private apiVersion: string;
  private reasoningEffort?: AzureReasoningEffort;
  private diagnosticFetch?: ProviderDiagnosticFetch;

  constructor(config: LLMProviderConfig) {
    const apiKey = config.azureApiKey?.trim();
    const endpoint = config.azureEndpoint?.trim();
    const deployment = config.azureDeployment?.trim();

    if (!apiKey) {
      throw new Error("Azure OpenAI API key is required. Configure it in Settings.");
    }
    if (!endpoint) {
      throw new Error("Azure OpenAI endpoint is required. Configure it in Settings.");
    }
    if (!deployment) {
      throw new Error("Azure OpenAI deployment name is required. Configure it in Settings.");
    }

    this.apiKey = apiKey;
    this.diagnosticFetch = config.diagnosticFetch;
    this.endpoint = endpoint.replace(/\/+$/, "");
    this.deployment = deployment;
    this.apiVersion = config.azureApiVersion?.trim() || DEFAULT_AZURE_API_VERSION;
    this.reasoningEffort = config.azureReasoningEffort?.trim() as AzureReasoningEffort | undefined;
  }

  private getReasoningEffort(
    model = this.deployment,
    effort: LLMRequest["reasoningEffort"] | AzureReasoningEffort | undefined = this.reasoningEffort,
  ): AzureRequestReasoningEffort | undefined {
    switch (effort) {
      case "none":
        return isGpt6FixedEffortModel(model) ? "low" : "none";
      case "low":
      case "medium":
      case "high":
      case "xhigh":
      case "max":
        return effort;
      case "ultra":
      case "extra_high":
        return "xhigh";
      default:
        return undefined;
    }
  }

  private getFallbackReasoningEffort(
    effort: AzureRequestReasoningEffort | undefined,
  ): AzureRequestReasoningEffort | undefined {
    if (effort === "xhigh") {
      return "high";
    }
    return undefined;
  }

  private getChatCompletionsUrl(): string {
    const deployment = encodeURIComponent(this.deployment);
    const apiVersion = encodeURIComponent(this.apiVersion);
    return `${this.endpoint}/openai/deployments/${deployment}/chat/completions?api-version=${apiVersion}`;
  }

  private getResponsesUrl(): string {
    return `${this.endpoint}/openai/v1/responses`;
  }

  private requiresResponsesApi(model: string): boolean {
    return (
      isGpt6FixedEffortModel(model) ||
      model === "gpt-6-sol" ||
      model === "gpt-6-luna" ||
      model === "gpt-6.1-terra"
    );
  }

  private isMaxTokensUnsupported(errorData: Any): boolean {
    const message = errorData?.error?.message || "";
    return /max_tokens/i.test(message) && /max_completion_tokens/i.test(message);
  }

  private isChatCompletionUnsupported(errorData: Any): boolean {
    const message = errorData?.error?.message || "";
    return (
      (/chatcompletion/i.test(message) &&
        /(does not work|not supported|unsupported)/i.test(message)) ||
      (/\/v1\/responses/i.test(message) &&
        (/\/v1\/chat\/completions/i.test(message) ||
          /chat completions?/i.test(message) ||
          /please use/i.test(message))) ||
      (/tool call|function call/i.test(message) && /responses(?: api| endpoint)/i.test(message))
    );
  }

  private buildChatCompletionsBody(
    request: LLMRequest,
    useMaxCompletionTokens: boolean,
    reasoningEffortOverride?: AzureRequestReasoningEffort,
  ): Record<string, Any> {
    const messages = toOpenAICompatibleMessages(request.messages, request.system, {
      supportsImages: true,
      systemBlocks: request.systemBlocks,
      maxToolCallIdLength: AZURE_CHAT_MAX_TOOL_CALL_ID_LENGTH,
      volatileSystemPlacement: "tail",
    });
    const rawTools = request.tools ? toOpenAICompatibleTools(request.tools) : undefined;
    if (rawTools && rawTools.length > AZURE_MAX_TOOLS) {
      logger.warn(
        `[Azure] Tool list truncated: ${rawTools.length} → ${AZURE_MAX_TOOLS} (Azure limit). Tools beyond index ${AZURE_MAX_TOOLS - 1} will not be available for this call.`,
      );
    }
    const tools = rawTools ? rawTools.slice(0, AZURE_MAX_TOOLS) : undefined;
    const tokenField = useMaxCompletionTokens ? "max_completion_tokens" : "max_tokens";
    const reasoningEffort = reasoningEffortOverride || this.getReasoningEffort();

    return {
      model: request.model || this.deployment,
      messages,
      [tokenField]: request.maxTokens,
      ...(reasoningEffort ? { reasoning_effort: reasoningEffort } : {}),
      ...(tools && tools.length > 0
        ? {
            tools,
            tool_choice: request.toolChoice || "auto",
          }
        : {}),
      ...buildOpenAIPromptCacheFields(request.promptCache, request.model),
    };
  }

  private buildResponsesInput(
    messages: LLMMessage[],
    system?: string,
    systemBlocks?: LLMRequest["systemBlocks"],
    model = this.deployment,
  ): Any[] {
    const input: Any[] = [];
    const systemMessages = buildOpenAICompatibleSystemMessages(system, systemBlocks);
    const mapToolCallId = createToolCallIdMapper(AZURE_RESPONSES_MAX_CALL_ID_LENGTH);

    const turnStart = currentTurnStartIndex(messages);
    for (const [index, msg] of messages.entries()) {
      if (index >= turnStart) input.push(...responsesReplayItems(msg, model, true));
      if (typeof msg.content === "string") {
        input.push({
          type: "message",
          role: msg.role,
          content: [
            {
              type: msg.role === "assistant" ? "output_text" : "input_text",
              text: msg.content,
            },
          ],
        });
        continue;
      }

      if (!Array.isArray(msg.content)) {
        continue;
      }

      for (const item of msg.content) {
        if (isToolResult(item)) {
          input.push({
            type: "function_call_output",
            call_id: mapToolCallId(item.tool_use_id),
            output:
              typeof item.content === "string" ? item.content : JSON.stringify(item.content ?? ""),
          });
        }
      }

      const textBlocks = msg.content.filter(isTextContent);
      const imageBlocks = msg.content.filter(isImageContent);
      if (textBlocks.length > 0 || imageBlocks.length > 0) {
        const contentParts: Any[] = textBlocks.map((block) => ({
          type: msg.role === "assistant" ? "output_text" : "input_text",
          text: block.text,
        }));
        for (const img of imageBlocks) {
          contentParts.push({
            type: "input_image",
            image_url: `data:${img.mimeType};base64,${img.data}`,
          });
        }
        input.push({
          type: "message",
          role: msg.role,
          content: contentParts,
        });
      }

      if (msg.role === "assistant") {
        const toolUses = msg.content.filter(isToolUse);
        for (const toolUse of toolUses) {
          input.push({
            type: "function_call",
            call_id: mapToolCallId(toolUse.id),
            name: toolUse.name,
            arguments: JSON.stringify(toolUse.input ?? {}),
          });
        }
      }
    }

    for (const systemMessage of systemMessages) {
      input.push({
        type: "message",
        role: systemMessage.role,
        content: [{ type: "input_text", text: systemMessage.content }],
      });
    }
    return input;
  }

  private toResponsesTools(
    tools: LLMTool[],
  ): Array<{ type: "function"; name: string; description: string; parameters: Any }> {
    return tools.map((tool) => ({
      type: "function" as const,
      name: tool.name,
      description: tool.description,
      parameters: this.sanitizeSchemaForResponses(tool.input_schema),
    }));
  }

  private sanitizeSchemaForResponses(schema: Any): Any {
    if (!schema || typeof schema !== "object") {
      return schema;
    }

    const result: Any = Array.isArray(schema) ? [...schema] : { ...schema };

    if (result.properties && typeof result.properties === "object") {
      const sanitizedProperties: Record<string, Any> = {};
      for (const [key, value] of Object.entries(result.properties)) {
        sanitizedProperties[key] = this.sanitizeSchemaForResponses(value);
      }
      result.properties = sanitizedProperties;
    }

    if (result.items) {
      result.items = this.sanitizeSchemaForResponses(result.items);
    }

    if (result.type === "array" && !result.items) {
      result.items = { type: "string" };
    }

    return result;
  }

  private buildResponsesBody(
    request: LLMRequest,
    reasoningEffortOverride?: AzureRequestReasoningEffort,
  ): Record<string, Any> {
    const { stableText, volatileText } = splitSystemBlocksForOpenAIPrefix(
      request.system,
      request.systemBlocks,
    );
    const instructions =
      stableText || (!request.systemBlocks && request.system ? request.system : "") || undefined;
    const input = this.buildResponsesInput(
      request.messages,
      volatileText || undefined,
      undefined,
      request.model || this.deployment,
    );
    const rawResponsesTools = request.tools ? this.toResponsesTools(request.tools) : undefined;
    if (rawResponsesTools && rawResponsesTools.length > AZURE_MAX_TOOLS) {
      console.warn(
        `[Azure] Tool list truncated: ${rawResponsesTools.length} → ${AZURE_MAX_TOOLS} (Azure limit). Tools beyond index ${AZURE_MAX_TOOLS - 1} will not be available for this call.`,
      );
    }
    const tools = rawResponsesTools ? rawResponsesTools.slice(0, AZURE_MAX_TOOLS) : undefined;
    const reasoningEffort = reasoningEffortOverride || this.getReasoningEffort();
    return {
      model: request.model || this.deployment,
      input,
      store: false,
      include: ["reasoning.encrypted_content"],
      ...(instructions ? { instructions } : {}),
      max_output_tokens: request.maxTokens,
      ...(reasoningEffort ? { reasoning: { effort: reasoningEffort } } : {}),
      ...(tools && tools.length > 0
        ? {
            tools,
            tool_choice: request.toolChoice || "auto",
          }
        : {}),
      ...buildOpenAIPromptCacheFields(request.promptCache, request.model),
    };
  }

  private async sendRequest(
    url: string,
    body: Record<string, Any>,
    signal?: AbortSignal,
    kind?: AzureRequestKind,
    model?: string,
  ): Promise<Response> {
    if (kind && model) {
      const effort = body.reasoning?.effort ?? body.reasoning_effort ?? "default";
      logger.debug(`[Azure OpenAI] ${kind} reasoning level for model ${model}: ${effort}`);
    }
    const request = kind === "test_connection" ? (this.diagnosticFetch ?? fetch) : fetch;
    return request(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "api-key": this.apiKey,
      },
      body: JSON.stringify(body),
      signal,
    });
  }

  private async sendRequestWithReasoningFallback(
    url: string,
    body: Record<string, Any>,
    signal?: AbortSignal,
    kind?: AzureRequestKind,
    model?: string,
    fallbackBody?: Record<string, Any>,
  ): Promise<Response> {
    const response = await this.sendRequest(url, body, signal, kind, model);
    if (!fallbackBody || (response.status !== 400 && response.status !== 422)) {
      return response;
    }

    const details = await response
      .clone?.()
      .json()
      .catch(() => undefined);
    if (!details || typeof details !== "object" || !("error" in details)) return response;
    throwIfProviderBlocked(details);
    const error = details.error;
    if (!error || typeof error !== "object") return response;
    const message = "message" in error ? String(error.message) : "";
    const code = "code" in error ? String(error.code) : "";
    const requested = body.reasoning?.effort ?? body.reasoning_effort;
    const effortParam = /^(?:reasoning_effort|reasoning\.effort)$/i;
    const rejectsValue =
      /^(?:unsupported_value|invalid_value|invalid_enum_value)$/.test(code) ||
      /unsupported value|invalid value|(?:not supported|does not support|not (?:a )?(?:supported|valid) (?:value|effort))|(?:supported|allowed) values|must be one of/i.test(
        message,
      );
    const namesEffort =
      "param" in error && error.param != null
        ? typeof error.param === "string" && effortParam.test(error.param)
        : /^(?:(?:invalid|unsupported) (?:parameter|value)(?: for)?[: ]+)?['"`]?reasoning[._]effort['"`]?(?:[ :]|$)/i.test(
            message.trim(),
          ) && message.toLowerCase().includes(String(requested));
    if (
      !rejectsValue ||
      !namesEffort ||
      this.isChatCompletionUnsupported(details) ||
      this.isMaxTokensUnsupported(details)
    )
      return response;

    const fallbackEffort = String(
      (fallbackBody as Any)?.reasoning?.effort || (fallbackBody as Any)?.reasoning_effort || "",
    );
    if (fallbackEffort) {
      logger.debug(
        `[Azure OpenAI] ${kind || "request"} reasoning fallback for model ${model || this.deployment}: ${fallbackEffort}`,
      );
    }
    return this.sendRequest(url, fallbackBody, signal, kind, model);
  }

  private emitStreamProgress(
    onStreamProgress: StreamProgressCallback | undefined,
    startedAt: number,
    inputTokens: number,
    outputTokens: number,
    outputChars: number,
    streaming: boolean,
    text?: string,
  ): void {
    onStreamProgress?.({
      inputTokens,
      outputTokens,
      outputChars,
      elapsedMs: Date.now() - startedAt,
      streaming,
      ...(typeof text === "string" ? { text } : {}),
    });
  }

  private async consumeSseEvents(
    response: Response,
    onEvent: (eventData: string) => void | false,
  ): Promise<void> {
    const reader = response.body?.getReader();
    if (!reader) {
      throw new Error("Azure OpenAI streaming response body is unavailable");
    }

    let buffer = "";
    let eventDataLines: string[] = [];
    const textDecoder = new TextDecoder();

    const flushEvent = () => {
      if (eventDataLines.length === 0) return true;
      const keepReading = onEvent(eventDataLines.join("\n")) !== false;
      eventDataLines = [];
      if (!keepReading) void reader.cancel().catch(() => undefined);
      return keepReading;
    };

    try {
      while (true) {
        const { value, done } = await reader.read();
        if (value) {
          buffer += textDecoder.decode(value, { stream: !done });
        }

        let newlineIndex = buffer.indexOf("\n");
        while (newlineIndex !== -1) {
          let line = buffer.slice(0, newlineIndex);
          buffer = buffer.slice(newlineIndex + 1);
          if (line.endsWith("\r")) {
            line = line.slice(0, -1);
          }

          if (line === "") {
            if (!flushEvent()) return;
          } else if (line.startsWith("data:")) {
            eventDataLines.push(line.slice(5).trimStart());
          }

          newlineIndex = buffer.indexOf("\n");
        }

        if (done) {
          buffer += textDecoder.decode();
          if (buffer.length > 0) {
            let line = buffer;
            if (line.endsWith("\r")) {
              line = line.slice(0, -1);
            }
            if (line === "") {
              flushEvent();
            } else if (line.startsWith("data:")) {
              eventDataLines.push(line.slice(5).trimStart());
            }
          }
          flushEvent();
          break;
        }
      }
    } catch (error) {
      // Stop consuming the HTTP body immediately, keeping the original failure.
      void reader.cancel().catch(() => undefined);
      throw error;
    } finally {
      reader.releaseLock();
    }
  }

  private async fromChatCompletionsStreamResponse(
    response: Response,
    request: LLMRequest,
    startedAt: number,
  ): Promise<LLMResponse> {
    const streamedToolCalls = new Map<
      number,
      { id?: string; name?: string; argumentsText: string }
    >();
    let contentText = "";
    let inputTokens = 0;
    let outputTokens = 0;
    let cachedTokens = 0;
    let cacheWriteTokens = 0;
    let finishReason: LLMResponse["stopReason"] = "end_turn";
    let streamError: Error | undefined;
    let sawTerminalEvent = false;
    let sawFinishReason = false;
    let refusal: "refusal" | "content_filter" | undefined;

    await this.consumeSseEvents(response, (eventData) => {
      if (!eventData) return;
      if (eventData === "[DONE]") {
        return;
      }

      let payload: Any;
      try {
        payload = JSON.parse(eventData);
      } catch {
        return;
      }

      if (payload?.error) {
        throwIfProviderBlocked(payload);
        streamError = new Error(payload.error.message || "Azure OpenAI streaming request failed");
        return;
      }

      if (payload?.usage) {
        inputTokens = payload.usage.prompt_tokens ?? inputTokens;
        outputTokens = payload.usage.completion_tokens ?? outputTokens;
        const cacheUsage = extractOpenAICompatibleCacheUsage(payload.usage);
        cachedTokens = cacheUsage.cachedTokens ?? cachedTokens;
        cacheWriteTokens = cacheUsage.cacheWriteTokens ?? cacheWriteTokens;
      }

      const choice = Array.isArray(payload?.choices) ? payload.choices[0] : undefined;
      if (
        [choice?.delta, choice?.message].some(
          (message) =>
            message?.refusal ||
            (Array.isArray(message?.content) &&
              message.content.some((part: Any) => part?.type === "refusal")),
        ) ||
        choice?.finish_reason === "refusal" ||
        choice?.finish_reason === "content_filter"
      ) {
        // Do not wait for [DONE]. A stream error after this event cannot
        // override a refusal or send its text to the progress callback.
        refusal = choice.finish_reason === "content_filter" ? "content_filter" : "refusal";
        return false;
      }
      const deltaText = choice?.delta?.content;
      if (typeof deltaText === "string" && deltaText.length > 0) {
        contentText += deltaText;
        this.emitStreamProgress(
          request.onStreamProgress,
          startedAt,
          inputTokens,
          outputTokens,
          contentText.length,
          true,
          contentText,
        );
      }

      const deltaToolCalls = Array.isArray(choice?.delta?.tool_calls)
        ? choice.delta.tool_calls
        : [];
      for (const toolCall of deltaToolCalls) {
        const index =
          typeof toolCall?.index === "number" && Number.isFinite(toolCall.index)
            ? toolCall.index
            : streamedToolCalls.size;
        const existing = streamedToolCalls.get(index) ?? { argumentsText: "" };
        if (typeof toolCall?.id === "string" && toolCall.id.trim()) {
          existing.id = toolCall.id;
        }
        if (typeof toolCall?.function?.name === "string" && toolCall.function.name.trim()) {
          existing.name = toolCall.function.name;
        }
        if (typeof toolCall?.function?.arguments === "string" && toolCall.function.arguments) {
          existing.argumentsText += toolCall.function.arguments;
        }
        streamedToolCalls.set(index, existing);
      }

      const messageToolCalls = Array.isArray(choice?.message?.tool_calls)
        ? choice.message.tool_calls
        : [];
      for (const toolCall of messageToolCalls) {
        const index = streamedToolCalls.size;
        const existing = streamedToolCalls.get(index) ?? { argumentsText: "" };
        if (typeof toolCall?.id === "string" && toolCall.id.trim()) {
          existing.id = toolCall.id;
        }
        if (typeof toolCall?.function?.name === "string" && toolCall.function.name.trim()) {
          existing.name = toolCall.function.name;
        }
        if (typeof toolCall?.function?.arguments === "string") {
          existing.argumentsText = toolCall.function.arguments;
        }
        streamedToolCalls.set(index, existing);
      }

      switch (choice?.finish_reason) {
        case "tool_calls":
          finishReason = "tool_use";
          sawFinishReason = true;
          break;
        case "length":
          finishReason = "max_tokens";
          sawFinishReason = true;
          break;
        case "stop":
          finishReason = "end_turn";
          sawFinishReason = true;
          break;
        case null:
        case undefined:
          break;
        default:
          sawTerminalEvent = true;
          break;
      }
      if (choice?.finish_reason) {
        sawFinishReason = true;
        sawTerminalEvent = true;
      }
    });

    if (refusal) {
      return {
        content: [],
        stopReason: "refusal",
        providerStopReason: refusal,
        usage: { inputTokens, outputTokens, cachedTokens, cacheWriteTokens },
      };
    }
    if (streamError) throw streamError;
    if (!sawTerminalEvent || !sawFinishReason) {
      throw new Error("Azure OpenAI stream ended without a terminal response");
    }

    this.emitStreamProgress(
      request.onStreamProgress,
      startedAt,
      inputTokens,
      outputTokens,
      contentText.length,
      false,
      contentText,
    );

    const content: LLMContent[] = [];
    if (contentText.length > 0) {
      content.push({ type: "text", text: contentText });
    }
    // Drop truncated or filtered calls only. Some Azure-hosted models report
    // "stop" alongside complete tool calls, which the non-streaming path keeps.
    const finalFinishReason: LLMResponse["stopReason"] = finishReason;
    const shouldExposeToolCalls =
      String(finalFinishReason) !== "max_tokens" && String(finalFinishReason) !== "refusal";
    for (const [, toolCall] of shouldExposeToolCalls
      ? [...streamedToolCalls.entries()].sort((a, b) => a[0] - b[0])
      : []) {
      const parsedArguments = parseOpenAICompatibleToolArguments(toolCall.argumentsText);
      content.push({
        type: "tool_use",
        id: toolCall.id ?? "",
        name: toolCall.name ?? "",
        input: parsedArguments.input,
        ...(parsedArguments.inputError ? { inputError: parsedArguments.inputError } : {}),
      });
    }
    if (content.length === 0) {
      content.push({ type: "text", text: "" });
    }

    return finalizeCompatibleToolCalls({
      content,
      stopReason: finishReason,
      usage:
        inputTokens || outputTokens || cachedTokens || cacheWriteTokens
          ? {
              inputTokens,
              outputTokens,
              ...(cachedTokens ? { cachedTokens } : {}),
              ...(cacheWriteTokens ? { cacheWriteTokens } : {}),
            }
          : undefined,
    });
  }

  private async fromResponsesStreamResponse(
    response: Response,
    request: LLMRequest,
    startedAt: number,
  ): Promise<LLMResponse> {
    type StreamedToolCall = {
      order: number;
      id: string;
      name?: string;
      argumentsText: string;
    };
    const streamedToolCalls = new Map<string, StreamedToolCall>();
    const streamedToolCallAliases = new Map<string, string>();
    let nextToolOrder = 0;
    let completedResponse: Any | undefined;
    const streamedReasoning = new Map<number | string, Any>();
    let contentText = "";
    let inputTokens = 0;
    let outputTokens = 0;
    let cachedTokens = 0;
    let cacheWriteTokens = 0;
    let finishReason: LLMResponse["stopReason"] = "end_turn";
    let streamError: Error | undefined;
    let sawTerminalEvent = false;
    let allowStreamedTools = true;
    let incompleteToolItem = false;

    const normalizeStreamedToolCallIdentifier = (value: unknown): string | undefined => {
      if (value === undefined || value === null) {
        return undefined;
      }
      const normalized = String(value).trim();
      return normalized || undefined;
    };

    const getStreamedToolCall = (identifiers: {
      callId?: unknown;
      itemId?: unknown;
      outputIndex?: unknown;
      itemIndex?: unknown;
    }): StreamedToolCall => {
      const callId = normalizeStreamedToolCallIdentifier(identifiers.callId);
      const itemId = normalizeStreamedToolCallIdentifier(identifiers.itemId);
      const outputIndex = normalizeStreamedToolCallIdentifier(identifiers.outputIndex);
      const itemIndex = normalizeStreamedToolCallIdentifier(identifiers.itemIndex);
      const aliases = [
        callId ? `call:${callId}` : undefined,
        itemId ? `item:${itemId}` : callId ? `item:${callId}` : undefined,
        outputIndex ? `output:${outputIndex}` : undefined,
        itemIndex ? `item-index:${itemIndex}` : undefined,
      ].filter((alias): alias is string => Boolean(alias));
      const existingKey = aliases
        .map((alias) => streamedToolCallAliases.get(alias))
        .find((key): key is string => Boolean(key));
      const key = existingKey ?? `streamed_tool_call_${nextToolOrder}`;
      const existing = streamedToolCalls.get(key) ?? {
        order: nextToolOrder++,
        // The stream assembly key is local, never a provider-issued call ID.
        id: callId || itemId || "",
        argumentsText: "",
      };

      // Responses uses both call_id and item_id for the same function call. Some
      // Azure streams omit item.id and repeat call_id as item_id, so retain that
      // compatibility alias while keeping identifiers namespaced.
      if (callId) {
        existing.id = callId;
      } else if (!existing.id && itemId) {
        existing.id = itemId;
      }
      for (const alias of aliases) {
        if (!streamedToolCallAliases.has(alias)) {
          streamedToolCallAliases.set(alias, key);
        }
      }
      streamedToolCalls.set(key, existing);
      return existing;
    };

    await this.consumeSseEvents(response, (eventData) => {
      if (!eventData) return;
      if (eventData === "[DONE]") {
        return;
      }

      let payload: Any;
      try {
        payload = JSON.parse(eventData);
      } catch {
        return;
      }

      throwIfResponsesStreamBlocked(payload);
      if (payload?.type === "response.failed" || payload?.type === "error" || payload?.error) {
        const detail = payload?.response?.error || payload?.error;
        const message = typeof detail === "string" ? detail : detail?.message;
        streamError = new Error(
          message || payload?.message || "Azure OpenAI streaming request failed",
        );
        return;
      }

      if (payload?.usage) {
        inputTokens = payload.usage.input_tokens ?? inputTokens;
        outputTokens = payload.usage.output_tokens ?? outputTokens;
        const cacheUsage = extractOpenAICompatibleCacheUsage(payload.usage);
        cachedTokens = cacheUsage.cachedTokens ?? cachedTokens;
        cacheWriteTokens = cacheUsage.cacheWriteTokens ?? cacheWriteTokens;
      }

      switch (payload?.type) {
        case "response.output_text.delta":
          if (typeof payload.delta === "string" && payload.delta.length > 0) {
            contentText += payload.delta;
            this.emitStreamProgress(
              request.onStreamProgress,
              startedAt,
              inputTokens,
              outputTokens,
              contentText.length,
              true,
              contentText,
            );
          }
          break;
        case "response.output_text.done":
          if (typeof payload.text === "string" && payload.text.length > contentText.length) {
            contentText = payload.text;
          }
          break;
        case "response.output_item.added":
        case "response.output_item.done": {
          const item = payload.item;
          if (item?.type === "reasoning" && typeof item.encrypted_content === "string") {
            streamedReasoning.set(payload.output_index ?? item.id, item);
          }
          if (item?.type === "function_call") {
            if (
              payload.type === "response.output_item.done" &&
              item.status !== undefined &&
              item.status !== "completed"
            ) {
              incompleteToolItem = true;
              break;
            }
            const existing = getStreamedToolCall({
              callId: item.call_id,
              itemId: item.id,
              outputIndex: payload.output_index,
              itemIndex: payload.item_index,
            });
            if (typeof item.name === "string" && item.name.trim()) {
              existing.name = item.name;
            }
            if (typeof item.arguments === "string" && (item.arguments || !existing.argumentsText)) {
              existing.argumentsText = item.arguments;
            }
          }
          break;
        }
        case "response.function_call_arguments.delta": {
          const existing = getStreamedToolCall({
            callId: payload.call_id,
            itemId: payload.item_id,
            outputIndex: payload.output_index,
            itemIndex: payload.item_index,
          });
          if (typeof payload.delta === "string" && payload.delta) {
            existing.argumentsText += payload.delta;
          }
          break;
        }
        case "response.function_call_arguments.done": {
          const existing = getStreamedToolCall({
            callId: payload.call_id,
            itemId: payload.item_id,
            outputIndex: payload.output_index,
            itemIndex: payload.item_index,
          });
          if (
            typeof payload.arguments === "string" &&
            (payload.arguments || !existing.argumentsText)
          ) {
            existing.argumentsText = payload.arguments;
          }
          break;
        }
        case "response.incomplete":
          allowStreamedTools = false;
        case "response.completed":
          sawTerminalEvent = true;
          if (payload.type === "response.completed") {
            allowStreamedTools = true;
          }
          completedResponse =
            payload.type === "response.incomplete"
              ? { ...payload.response, status: "incomplete" }
              : payload.response;
          if (payload.response?.usage) {
            inputTokens = payload.response.usage.input_tokens ?? inputTokens;
            outputTokens = payload.response.usage.output_tokens ?? outputTokens;
            const cacheUsage = extractOpenAICompatibleCacheUsage(payload.response.usage);
            cachedTokens = cacheUsage.cachedTokens ?? cachedTokens;
            cacheWriteTokens = cacheUsage.cacheWriteTokens ?? cacheWriteTokens;
          }
          if (typeof payload.response?.output_text === "string" && payload.response.output_text) {
            contentText = payload.response.output_text;
          }
          if (Array.isArray(payload.response?.output)) {
            for (const [index, item] of payload.response.output.entries()) {
              if (item?.type === "function_call") {
                if (item.status === "incomplete") continue;
                finishReason = "tool_use";
                const existing = getStreamedToolCall({
                  callId: item.call_id,
                  itemId: item.id,
                  outputIndex: item.output_index ?? index,
                  itemIndex: item.item_index ?? index,
                });
                if (typeof item.name === "string" && item.name.trim()) {
                  existing.name = item.name;
                }
                if (
                  typeof item.arguments === "string" &&
                  (item.arguments || !existing.argumentsText)
                ) {
                  existing.argumentsText = item.arguments;
                }
              }
            }
          }
          break;
        default:
          break;
      }
    });

    if (streamError) throw streamError;
    if (!sawTerminalEvent) throw new Error("Azure OpenAI stream ended without a terminal response");

    this.emitStreamProgress(
      request.onStreamProgress,
      startedAt,
      inputTokens,
      outputTokens,
      contentText.length,
      false,
      contentText,
    );

    if (completedResponse) {
      const parsed = this.fromResponsesApiResponse(
        completedResponse,
        request.model || this.deployment,
      );
      if (
        streamedReasoning.size &&
        parsed.stopReason !== "refusal" &&
        parsed.stopReason !== "malformed"
      ) {
        const terminal = parsed.reasoning ?? [];
        const seen = new Set(
          terminal.map((item) => (item.data as Any).id ?? (item.data as Any).encrypted_content),
        );
        const extra = [...streamedReasoning.values()].filter(
          (item) => !seen.has(item.id ?? item.encrypted_content),
        );
        parsed.reasoning = [
          ...reasoningFromResponsesOutput(extra, request.model || this.deployment),
          ...terminal,
        ];
      }
      const shouldFallbackToStreamedText =
        (parsed.stopReason === "end_turn" || parsed.stopReason === "max_tokens") &&
        contentText.length > 0 &&
        parsed.content.length === 0;
      return {
        ...parsed,
        content: shouldFallbackToStreamedText
          ? [{ type: "text", text: contentText }]
          : parsed.content,
        usage:
          parsed.usage ||
          (inputTokens || outputTokens || cachedTokens || cacheWriteTokens
            ? {
                inputTokens,
                outputTokens,
                ...(cachedTokens ? { cachedTokens } : {}),
                ...(cacheWriteTokens ? { cacheWriteTokens } : {}),
              }
            : undefined),
      };
    }

    if (incompleteToolItem) {
      return {
        content: [],
        stopReason: "malformed",
        providerStopReason: "MALFORMED_FUNCTION_CALL",
        usage: { inputTokens, outputTokens, cachedTokens, cacheWriteTokens },
      };
    }
    if (allowStreamedTools && streamedToolCalls.size > 0) {
      finishReason = "tool_use";
    }

    const content: LLMContent[] = [];
    if (contentText.length > 0) {
      content.push({ type: "text", text: contentText });
    }
    for (const toolCall of allowStreamedTools && finishReason === "tool_use"
      ? [...streamedToolCalls.values()].sort((a, b) => a.order - b.order)
      : []) {
      const parsedArguments = parseOpenAICompatibleToolArguments(toolCall.argumentsText);
      content.push({
        type: "tool_use",
        id: toolCall.id,
        name: toolCall.name ?? "",
        input: parsedArguments.input,
        ...(parsedArguments.inputError ? { inputError: parsedArguments.inputError } : {}),
      });
    }
    if (content.length === 0) {
      content.push({ type: "text", text: "" });
    }

    return finalizeCompatibleToolCalls({
      content,
      stopReason: finishReason,
      ...(streamedReasoning.size
        ? {
            reasoning: reasoningFromResponsesOutput(
              [...streamedReasoning.values()],
              request.model || this.deployment,
            ),
          }
        : {}),
      usage:
        inputTokens || outputTokens || cachedTokens || cacheWriteTokens
          ? {
              inputTokens,
              outputTokens,
              ...(cachedTokens ? { cachedTokens } : {}),
              ...(cacheWriteTokens ? { cacheWriteTokens } : {}),
            }
          : undefined,
    });
  }

  private fromResponsesApiResponse(response: Any, model = this.deployment): LLMResponse {
    const result = fromResponsesApiOutput(response);
    const reasoning = reasoningFromResponsesOutput(response?.output, model);
    return {
      ...result,
      ...(reasoning.length && result.stopReason !== "refusal" && result.stopReason !== "malformed"
        ? { reasoning }
        : {}),
      usage: response?.usage
        ? {
            inputTokens: response.usage.input_tokens ?? 0,
            outputTokens: response.usage.output_tokens ?? 0,
            ...extractOpenAICompatibleCacheUsage(response.usage),
          }
        : undefined,
    };
  }

  private isTransientInterruptionMessage(message: string): boolean {
    const normalized = String(message || "").toLowerCase();
    if (!normalized) return false;
    return (
      // "terminated" alone is too broad (e.g. "policy terminated", "process terminated").
      // Match only connection-specific termination phrases.
      normalized.includes("connection terminated") ||
      normalized.includes("stream terminated") ||
      normalized.includes("stream disconnected") ||
      normalized.includes("connection reset") ||
      normalized.includes("unexpected eof") ||
      normalized.includes("socket hang up") ||
      normalized.includes("fetch failed")
    );
  }

  /** Invalid output may recover. Explicit content filtering is terminal. */
  private isModelOutputValidationError(message: string): boolean {
    const normalized = String(message || "").toLowerCase();
    return normalized.includes("model produced invalid content");
  }

  /** Azure occasionally returns transient upstream faults as HTTP 400 with a server-error message. */
  private isTransientServerErrorMessage(message: string): boolean {
    const normalized = String(message || "").toLowerCase();
    return normalized.includes("the server had an error while processing your request");
  }

  private getResponseRequestId(response?: Response): string | undefined {
    const requestId =
      response?.headers.get("x-ms-request-id") ||
      response?.headers.get("apim-request-id") ||
      response?.headers.get("x-request-id") ||
      undefined;
    return typeof requestId === "string" && requestId.trim() ? requestId.trim() : undefined;
  }

  private buildAzureApiError(
    response: Response,
    errorData?: { error?: { message?: string; code?: string } },
  ): LLMProviderError {
    const providerMessage = String(errorData?.error?.message || "").trim();
    const error = new Error(
      `Azure OpenAI API error: ${response.status} ${response.statusText}` +
        (providerMessage ? ` - ${providerMessage}` : ""),
    ) as LLMProviderError;
    const requestId = this.getResponseRequestId(response);
    error.status = response.status;
    error.requestId = requestId;
    error.providerMessage = providerMessage || undefined;
    error.providerCode = errorData?.error?.code;
    error.errorData = errorData;
    return error;
  }

  private toStructuredProviderError(error: Any): LLMProviderError {
    const message = String(error?.message || "Azure OpenAI request failed");
    const wrapped = new Error(message) as LLMProviderError;
    wrapped.name = error?.name || "AzureOpenAIProviderError";
    wrapped.code = String(error?.code || error?.cause?.code || "").trim() || undefined;
    const status =
      typeof error?.status === "number"
        ? error.status
        : typeof error?.cause?.status === "number"
          ? error.cause.status
          : undefined;
    wrapped.retryable =
      (typeof status === "number" && status >= 500) ||
      this.isTransientServerErrorMessage(message) ||
      this.isTransientInterruptionMessage(message) ||
      this.isModelOutputValidationError(message) ||
      wrapped.code === "ECONNRESET" ||
      wrapped.code === "ETIMEDOUT" ||
      wrapped.code === "ENOTFOUND" ||
      wrapped.code === "EAI_AGAIN" ||
      wrapped.code === "ECONNREFUSED";
    if (status !== undefined) {
      wrapped.status = status;
    }
    wrapped.requestId = error?.requestId || error?.cause?.requestId;
    wrapped.providerMessage = error?.providerMessage || error?.cause?.providerMessage;
    wrapped.providerCode = error?.providerCode || error?.cause?.providerCode;
    wrapped.errorData = error?.errorData || error?.cause?.errorData;
    wrapped.cause = error;
    return wrapped;
  }

  async createMessage(originalRequest: LLMRequest): Promise<LLMResponse> {
    const requestedReasoningEffort = this.getReasoningEffort(
      originalRequest.model || this.deployment,
      originalRequest.reasoningEffort,
    );
    // With reasoning configured, hidden reasoning counts against the output cap;
    // keep small caps from being spent entirely before any text is produced.
    const request: LLMRequest = requestedReasoningEffort
      ? {
          ...originalRequest,
          maxTokens: withReasoningOutputHeadroom(
            originalRequest.maxTokens,
            requestedReasoningEffort,
            originalRequest.outputTokenCap,
          ),
        }
      : originalRequest;
    try {
      const chatUrl = this.getChatCompletionsUrl();
      const responsesUrl = this.getResponsesUrl();
      const model = request.model || this.deployment;
      const startedAt = Date.now();
      const shouldStream = request.onStreamProgress !== undefined;
      const fallbackReasoningEffort = this.getFallbackReasoningEffort(requestedReasoningEffort);

      const runResponses = async (
        streaming: boolean,
        reasoningEffortOverride?: AzureRequestReasoningEffort,
      ): Promise<LLMResponse> => {
        const replay = prepareReasoningReplay(
          request,
          JSON.stringify([this.type, this.endpoint, this.deployment, model]),
          "openai-responses",
        );
        const replayRequest = { ...request, messages: replay.messages };
        const body = this.buildResponsesBody(replayRequest, reasoningEffortOverride);
        const fallbackBody =
          fallbackReasoningEffort && reasoningEffortOverride === requestedReasoningEffort
            ? this.buildResponsesBody(replayRequest, fallbackReasoningEffort)
            : undefined;
        if (streaming) {
          body.stream = true;
          if (fallbackBody) {
            fallbackBody.stream = true;
          }
        }

        const response = await this.sendRequestWithReasoningFallback(
          responsesUrl,
          body,
          request.signal,
          "responses",
          model,
          fallbackBody,
        );
        if (!response.ok) {
          const errorData = (await response.json().catch(() => ({}))) as {
            error?: { message?: string };
          };
          throw this.buildAzureApiError(response, errorData);
        }

        if (streaming) {
          return replay.bind(await this.fromResponsesStreamResponse(response, request, startedAt));
        }

        const data = (await response.json()) as Any;
        return replay.bind(this.fromResponsesApiResponse(data, model));
      };

      const runChatCompletions = async (
        useMaxCompletionTokens: boolean,
        reasoningEffortOverride?: AzureRequestReasoningEffort,
      ): Promise<LLMResponse> => {
        const body = this.buildChatCompletionsBody(
          request,
          useMaxCompletionTokens,
          reasoningEffortOverride,
        );
        const fallbackBody =
          fallbackReasoningEffort && reasoningEffortOverride === requestedReasoningEffort
            ? this.buildChatCompletionsBody(
                request,
                useMaxCompletionTokens,
                fallbackReasoningEffort,
              )
            : undefined;
        if (shouldStream) {
          body.stream = true;
          body.stream_options = { include_usage: true };
          if (fallbackBody) {
            fallbackBody.stream = true;
            fallbackBody.stream_options = { include_usage: true };
          }
        }

        const response = await this.sendRequestWithReasoningFallback(
          chatUrl,
          body,
          request.signal,
          "chat_completions",
          model,
          fallbackBody,
        );
        if (!response.ok) {
          const errorData = (await response.json().catch(() => ({}))) as {
            error?: { message?: string };
          };
          return {
            content: [],
            stopReason: "end_turn",
            usage: undefined,
            errorData,
            response,
          } as Any;
        }

        if (shouldStream) {
          return await this.fromChatCompletionsStreamResponse(response, request, startedAt);
        }

        const data = (await response.json()) as Any;
        return fromOpenAICompatibleResponse(data);
      };

      if (this.requiresResponsesApi(model) || requestedReasoningEffort === "max") {
        return await runResponses(shouldStream, requestedReasoningEffort);
      }

      const firstChatResult = await runChatCompletions(false, requestedReasoningEffort);
      if ((firstChatResult as Any).errorData) {
        let errorData = (firstChatResult as Any).errorData as { error?: { message?: string } };
        const response = (firstChatResult as Any).response as Response;

        throwIfProviderBlocked(errorData);
        if (this.isChatCompletionUnsupported(errorData)) {
          return await runResponses(shouldStream, requestedReasoningEffort);
        }

        if (this.isMaxTokensUnsupported(errorData)) {
          const retryResult = await runChatCompletions(true, requestedReasoningEffort);
          if (!(retryResult as Any).errorData) {
            return retryResult;
          }

          errorData = (retryResult as Any).errorData as { error?: { message?: string } };
          const retryResponse = (retryResult as Any).response as Response;
          throwIfProviderBlocked(errorData);
          if (this.isChatCompletionUnsupported(errorData)) {
            return await runResponses(shouldStream, requestedReasoningEffort);
          }

          throw this.buildAzureApiError(retryResponse || response, errorData);
        }

        throw this.buildAzureApiError(response, errorData);
      }

      return firstChatResult;
    } catch (error: Any) {
      throwIfProviderBlocked(error);
      if (error.name === "AbortError" || error.message?.includes("aborted")) {
        logger.debug("[Azure OpenAI] Request aborted");
        throw new Error("Request cancelled");
      }

      if (
        request.promptCache &&
        isPromptCacheRequestUnsupportedError(
          error?.status,
          error?.providerMessage || error?.message || "",
        )
      ) {
        logger.warn("Azure prompt cache controls rejected; retrying without cache controls", {
          model: request.model,
          status: error?.status,
        });
        return this.createMessage({ ...originalRequest, promptCache: undefined });
      }

      const structuredError = this.toStructuredProviderError(error);
      const logPayload = {
        message: structuredError.message,
        status: structuredError.status,
        code: structuredError?.code || (structuredError as Any)?.cause?.code,
        requestId: (structuredError as Any).requestId,
        retryable: structuredError.retryable === true,
      };
      if (structuredError.retryable) {
        logger.warn("[Azure OpenAI] Transient provider interruption:", logPayload);
      } else {
        logger.error("[Azure OpenAI] API error:", logPayload);
      }
      throw structuredError;
    }
  }

  async testConnection(): Promise<{ success: boolean; error?: string }> {
    const testMaxTokens = 16;
    try {
      const chatUrl = this.getChatCompletionsUrl();
      const responsesUrl = this.getResponsesUrl();
      const model = this.deployment;
      const requestedReasoningEffort = this.getReasoningEffort();
      const fallbackReasoningEffort = this.getFallbackReasoningEffort(requestedReasoningEffort);

      const runResponses = async (): Promise<{ success: boolean; error?: string }> => {
        const body: Record<string, Any> = {
          model: this.deployment,
          input: [
            {
              type: "message",
              role: "user",
              content: [{ type: "input_text", text: "Hi" }],
            },
          ],
          max_output_tokens: testMaxTokens,
          ...(requestedReasoningEffort ? { reasoning: { effort: requestedReasoningEffort } } : {}),
        };
        const fallbackBody = fallbackReasoningEffort
          ? {
              ...body,
              reasoning: { effort: fallbackReasoningEffort },
            }
          : undefined;
        const response = await this.sendRequestWithReasoningFallback(
          responsesUrl,
          body,
          undefined,
          "test_connection",
          model,
          fallbackBody,
        );
        if (!response.ok) {
          const errorData = (await response.json().catch(() => ({}))) as {
            error?: { message?: string };
          };
          return {
            success: false,
            error: errorData.error?.message || `HTTP ${response.status}: ${response.statusText}`,
          };
        }
        return { success: true };
      };

      if (this.requiresResponsesApi(model) || requestedReasoningEffort === "max") {
        return await runResponses();
      }

      const chatBody: Record<string, Any> = {
        model: this.deployment,
        messages: [{ role: "user", content: "Hi" }],
        max_tokens: testMaxTokens,
        ...(requestedReasoningEffort ? { reasoning_effort: requestedReasoningEffort } : {}),
      };
      const chatFallbackBody = fallbackReasoningEffort
        ? {
            ...chatBody,
            reasoning_effort: fallbackReasoningEffort,
          }
        : undefined;

      let response = await this.sendRequestWithReasoningFallback(
        chatUrl,
        chatBody,
        undefined,
        "test_connection",
        model,
        chatFallbackBody,
      );

      if (!response.ok) {
        let errorData = (await response.json().catch(() => ({}))) as {
          error?: { message?: string };
        };
        if (this.isChatCompletionUnsupported(errorData)) {
          return await runResponses();
        }
        if (this.isMaxTokensUnsupported(errorData)) {
          response = await this.sendRequestWithReasoningFallback(
            chatUrl,
            {
              model: this.deployment,
              messages: [{ role: "user", content: "Hi" }],
              max_completion_tokens: testMaxTokens,
              ...(requestedReasoningEffort ? { reasoning_effort: requestedReasoningEffort } : {}),
            },
            undefined,
            "test_connection",
            model,
            fallbackReasoningEffort
              ? {
                  model: this.deployment,
                  messages: [{ role: "user", content: "Hi" }],
                  max_completion_tokens: testMaxTokens,
                  reasoning_effort: fallbackReasoningEffort,
                }
              : undefined,
          );
          if (response.ok) {
            return { success: true };
          }
          errorData = (await response.json().catch(() => ({}))) as { error?: { message?: string } };
          if (this.isChatCompletionUnsupported(errorData)) {
            return await runResponses();
          }
        }
        return {
          success: false,
          error: errorData.error?.message || `HTTP ${response.status}: ${response.statusText}`,
        };
      }

      return { success: true };
    } catch (error: Any) {
      return {
        success: false,
        error: error.message || "Failed to connect to Azure OpenAI",
      };
    }
  }
}
