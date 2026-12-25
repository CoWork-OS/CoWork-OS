import { throwIfProviderBlocked } from "./provider-error-classifier";
import type {
  BedrockRuntimeClient,
  ContentBlock,
  ConverseCommandInput,
  Message,
  SystemContentBlock,
  ToolConfiguration,
  ToolInputSchema,
  StopReason,
} from "@aws-sdk/client-bedrock-runtime";
import {
  getAnthropicModelCapabilities,
  isClaude56Model,
  isFable52Model,
} from "../../../shared/anthropic-model-capabilities";
import {
  anthropicReasoningFromResponse,
  anthropicThinkingPrefixSeed,
  applyAnthropicThinkingReplay,
  classifyAnthropicThinkingRejection,
  planAnthropicThinking,
  trailingToolTurnStartsWithThinking,
} from "./anthropic-thinking";
import {
  LLMProvider,
  LLMProviderConfig,
  LLMRequest,
  LLMResponse,
  LLMContent,
  LLMMessage,
  LLMSystemBlock,
  LLMTool,
} from "./types";
import {
  convertSystemBlocksToTextParts,
  isPromptCacheRequestUnsupportedError,
  normalizeSystemBlocks,
  resolvePromptCacheProviderFamily,
} from "./prompt-cache";
import { BEDROCK_TOOL_NAME_MAX_LENGTH, withProviderSafeToolNames } from "./provider-tool-names";
import { lazyClient, loadAwsIniCredentialProvider, loadBedrockRuntimeSdk } from "./sdk-loaders";

type BedrockRuntimeSdk = Awaited<ReturnType<typeof loadBedrockRuntimeSdk>>;

type BedrockRequestOptions = {
  fallbackModelId?: string;
  thinking?: "without-replay" | "disabled";
};

/**
 * AWS Bedrock provider implementation
 * Uses the Converse API for AI models
 */
export class BedrockProvider implements LLMProvider {
  readonly type = "bedrock" as const;
  /** The SDK and client, loaded on the first request (see sdk-loaders). */
  private readonly getRuntime: () => Promise<{
    sdk: BedrockRuntimeSdk;
    client: BedrockRuntimeClient;
  }>;
  private readonly getCredentials: () => Promise<Any>;
  private model: string;
  private region: string;
  private resolvedModelCache = new Map<string, string>();
  private readonly promptCacheRejectedModels = new Set<string>();
  private readonly thinkingConfigRejectedModels = new Set<string>();
  private readonly reasoningEffort?: string;
  private inferenceProfileCache?: { fetchedAt: number; profiles: InferenceProfileCandidate[] };
  private static readonly CONTINUE_PLACEHOLDER_TEXT = "I understand. Let me continue.";

  constructor(config: LLMProviderConfig) {
    const region = config.awsRegion || "us-east-1";
    this.region = region;

    // Store the model for use in testConnection
    this.model = config.model || "anthropic.claude-sonnet-4-6";
    this.reasoningEffort = config.reasoningEffort ?? config.anthropicReasoningEffort;

    // Use explicit credentials if provided
    const explicitCredentials =
      config.awsAccessKeyId && config.awsSecretAccessKey
        ? {
            accessKeyId: config.awsAccessKeyId,
            secretAccessKey: config.awsSecretAccessKey,
            ...(config.awsSessionToken && { sessionToken: config.awsSessionToken }),
          }
        : undefined;
    const profile = config.awsProfile;
    this.getCredentials = lazyClient(async () => {
      if (explicitCredentials) return explicitCredentials;
      // Use fromIni to load credentials from a specific profile
      // This avoids mutating process.env which could affect other code
      if (profile) return (await loadAwsIniCredentialProvider()).fromIni({ profile });
      // Otherwise, let the SDK use default credential chain
      // (environment variables, IAM role, etc.)
      return undefined;
    });
    this.getRuntime = lazyClient(async () => {
      const sdk = await loadBedrockRuntimeSdk();
      const credentials = await this.getCredentials();
      const client = new sdk.BedrockRuntimeClient({ region, ...(credentials && { credentials }) });
      return { sdk, client };
    });
  }

  async createMessage(request: LLMRequest): Promise<LLMResponse> {
    return withProviderSafeToolNames(request, BEDROCK_TOOL_NAME_MAX_LENGTH, (safeRequest) =>
      this.createMessageWithSafeToolNames(safeRequest),
    );
  }

  private async createMessageWithSafeToolNames(
    request: LLMRequest,
    options: BedrockRequestOptions = {},
  ): Promise<LLMResponse> {
    const { fallbackModelId, thinking } = options;
    const requestedCache = this.promptCacheRejectedModels.has(request.model)
      ? undefined
      : request.promptCache;
    const isNova = resolvePromptCacheProviderFamily("bedrock", request.model) === "bedrock-nova";
    const shortCacheOnly = isNova || /claude-3-[57]/i.test(request.model);
    const promptCache =
      requestedCache && shortCacheOnly ? { ...requestedCache, ttl: "5m" as const } : requestedCache;
    const preparedMessages = this.prepareMessagesForConverse(request.messages);
    const resolvedModelId = fallbackModelId ?? (await this.resolveModelId(request.model));
    const isFable52 = isFable52Model(resolvedModelId);
    const thinkingMode = getAnthropicModelCapabilities(resolvedModelId)?.thinkingMode;
    const supportsThinking = thinkingMode === "adaptive" || thinkingMode === "budget";
    const convertedMessages = this.convertMessages(
      preparedMessages,
      supportsThinking ? undefined : promptCache,
    );
    const system = this.convertSystem(request.system, request.systemBlocks, promptCache);
    const toolConfig =
      request.tools && request.tools.length > 0
        ? this.convertTools(request.tools, isNova ? undefined : promptCache)
        : undefined;

    // Hash the same prefix that Claude saw, leaving cache markers out of the hash.
    // The shared replay code binds each signed block to its provider, model and prefix.
    const replay = supportsThinking
      ? applyAnthropicThinkingReplay({
          messages: preparedMessages,
          converted: convertedMessages,
          model: resolvedModelId,
          provider: this.type,
          seed: anthropicThinkingPrefixSeed(
            normalizeSystemBlocks(request.system, request.systemBlocks).map(({ text }) => text),
            toolConfig?.tools?.filter((tool) => tool.toolSpec !== undefined),
          ),
          replay: thinking === undefined && !this.thinkingConfigRejectedModels.has(resolvedModelId),
        })
      : undefined;
    const messages = replay ? this.toConverseThinkingMessages(replay.messages) : convertedMessages;
    if (replay) this.addMessageCachePoint(messages, promptCache);
    const effort = request.reasoningEffort ?? this.reasoningEffort;
    let plan =
      supportsThinking &&
      (isFable52 || effort) &&
      thinking !== "disabled" &&
      !this.thinkingConfigRejectedModels.has(resolvedModelId)
        ? planAnthropicThinking({
            model: resolvedModelId,
            effort,
            maxTokens: request.maxTokens,
            outputTokenCap: request.outputTokenCap,
          })
        : { maxTokens: request.maxTokens };
    if (
      plan.thinking?.type === "enabled" &&
      replay &&
      !trailingToolTurnStartsWithThinking(
        replay.messages,
        (block) => block.toolResult !== undefined,
      )
    ) {
      plan = { outputConfig: plan.outputConfig, maxTokens: request.maxTokens };
    }
    const clampedMaxTokens = this.clampToKnownOutputLimit(resolvedModelId, plan.maxTokens);
    // Serialize the Anthropic plan as the JSON document Converse expects.
    const additionalModelRequestFields: NonNullable<
      ConverseCommandInput["additionalModelRequestFields"]
    > = {};
    if (plan.thinking?.type === "enabled") {
      additionalModelRequestFields.thinking = {
        type: "enabled",
        budget_tokens: plan.thinking.budget_tokens,
      };
    } else if (plan.thinking?.type === "adaptive") {
      additionalModelRequestFields.thinking = { type: "adaptive" };
    }
    if (plan.outputConfig) additionalModelRequestFields.output_config = plan.outputConfig;
    const usesThinkingConfig = Object.keys(additionalModelRequestFields).length > 0;
    const { sdk, client } = await this.getRuntime();
    const command = new sdk.ConverseCommand({
      modelId: resolvedModelId,
      messages,
      system,
      inferenceConfig: {
        maxTokens: clampedMaxTokens,
      },
      ...(usesThinkingConfig && { additionalModelRequestFields }),
      ...(toolConfig && { toolConfig }),
    });

    const logTag = request._callId ? `[Bedrock:#${request._callId}]` : `[Bedrock]`;

    try {
      if (resolvedModelId !== request.model) {
        console.log(`${logTag} Resolved model: ${request.model} -> ${resolvedModelId}`);
      }
      console.log(`${logTag} Calling API with model: ${resolvedModelId}`);
      const response = await client.send(
        command,
        // Pass abort signal to allow cancellation
        request.signal ? { abortSignal: request.signal } : undefined,
      );
      return this.convertResponse(
        response,
        replay && { model: resolvedModelId, prefixHash: replay.prefixHash },
      );
    } catch (error: Any) {
      throwIfProviderBlocked(error);
      // Handle abort errors gracefully
      if (error.name === "AbortError" || error.message?.includes("aborted")) {
        console.log(`${logTag} Request aborted`);
        throw new Error("Request cancelled");
      }

      const rawMessage = String(error?.message || "");
      const lower = rawMessage.toLowerCase();

      // If Bedrock rejects the requested model for on-demand invocation, automatically
      // retry with an inference profile that the user has access to (when available).
      if (
        !fallbackModelId &&
        !isFable52 &&
        (lower.includes("inference profile") || lower.includes("on-demand throughput"))
      ) {
        const fallback = await this.resolveInferenceProfileFallback(request.model);
        if (fallback && fallback !== resolvedModelId) {
          console.log(`${logTag} Retrying with inference profile: ${fallback}`);
          // Rebuild the request and its signed replay state for the actual destination.
          const retryResponse = await this.createMessageWithSafeToolNames(request, {
            ...options,
            fallbackModelId: fallback,
          });
          this.resolvedModelCache.set(request.model, fallback);
          return retryResponse;
        }

        throw new Error(
          `Model ${request.model} requires an inference profile in AWS Bedrock, but none could be resolved automatically. ` +
            `Select an inference profile ID/ARN (often starts with "us.") in Settings.`,
        );
      }

      if (
        this.isPromptCacheEnabled(promptCache) &&
        isPromptCacheRequestUnsupportedError(error?.$metadata?.httpStatusCode, rawMessage)
      ) {
        this.promptCacheRejectedModels.add(request.model);
        console.warn(`${logTag} Prompt cache unsupported; retrying without cache controls`);
        return this.createMessageWithSafeToolNames({ ...request, promptCache: undefined }, options);
      }

      const thinkingRejection = classifyAnthropicThinkingRejection(
        error?.$metadata?.httpStatusCode,
        rawMessage,
      );
      if (thinkingRejection === "replay" && replay?.replayedBlocks) {
        console.warn(`${logTag} Thinking replay rejected; retrying without signed blocks`);
        return this.createMessageWithSafeToolNames(request, {
          ...options,
          thinking: "without-replay",
        });
      }
      if (thinkingRejection === "config" && usesThinkingConfig) {
        this.thinkingConfigRejectedModels.add(resolvedModelId);
        console.warn(`${logTag} Thinking configuration rejected; retrying without it`);
        return this.createMessageWithSafeToolNames(request, { ...options, thinking: "disabled" });
      }

      console.error(`${logTag} API error:`, {
        name: error.name,
        message: error.message,
        code: error.$metadata?.httpStatusCode,
        requestId: error.$metadata?.requestId,
      });
      throw error;
    }
  }

  async testConnection(): Promise<{ success: boolean; error?: string }> {
    try {
      // Send a minimal request to test the connection using the configured model
      console.log(`[Bedrock] Testing connection with model: ${this.model}`);
      const { sdk, client } = await this.getRuntime();
      const command = new sdk.ConverseCommand({
        modelId: await this.resolveModelId(this.model),
        messages: [
          {
            role: "user",
            content: [{ text: "Hi" }],
          },
        ],
        inferenceConfig: {
          maxTokens: 10,
        },
      });

      await client.send(command);
      return { success: true };
    } catch (error: Any) {
      // Provide helpful error message for common issues
      let errorMessage = error.message || "Failed to connect to AWS Bedrock";

      // Check for inference profile requirement
      if (
        errorMessage.includes("inference profile") ||
        errorMessage.toLowerCase().includes("on-demand throughput")
      ) {
        const fallback = await this.resolveInferenceProfileFallback(this.model);
        if (fallback) {
          try {
            const { sdk, client } = await this.getRuntime();
            await client.send(
              new sdk.ConverseCommand({
                modelId: fallback,
                messages: [
                  {
                    role: "user",
                    content: [{ text: "Hi" }],
                  },
                ],
                inferenceConfig: { maxTokens: 10 },
              }),
            );
            // Persist within this provider instance for subsequent tests.
            this.model = fallback;
            return { success: true };
          } catch (fallbackError: Any) {
            errorMessage = fallbackError?.message || errorMessage;
          }
        }

        errorMessage =
          `Model ${this.model} requires an inference profile. ` +
          `Try selecting a different model or create/select an inference profile in AWS Console.`;
      }

      return {
        success: false,
        error: errorMessage,
      };
    }
  }

  private async resolveModelId(requested: string): Promise<string> {
    const trimmed = (requested || "").trim();
    if (!trimmed) return trimmed;

    const cached = this.resolvedModelCache.get(trimmed);
    if (cached) return cached;

    // If it's already an inference profile ID/ARN, use as-is.
    if (/^(?:us|eu|apac|au|jp|ca|in|global|us-gov)\./.test(trimmed) || trimmed.startsWith("arn:")) {
      this.resolvedModelCache.set(trimmed, trimmed);
      return trimmed;
    }

    // Attempt to map a foundation model ID to an accessible inference profile.
    if (this.isClaudeModelId(trimmed)) {
      const fallback = await this.resolveInferenceProfileFallback(trimmed);
      if (fallback) {
        this.resolvedModelCache.set(trimmed, fallback);
        return fallback;
      }
    }

    // No inference profile found; fall back to requested model (may still work for older on-demand models).
    this.resolvedModelCache.set(trimmed, trimmed);
    return trimmed;
  }

  private async resolveInferenceProfileFallback(requestedModel: string): Promise<string | null> {
    if (!this.isClaudeModelId(requestedModel)) return null;

    const profiles = await this.getClaudeInferenceProfiles();
    if (profiles.length === 0) return null;

    const token = this.extractModelToken(requestedModel);
    // "claude-opus-5" is a prefix of "claude-opus-5-6", so a partial match would
    // silently run (and bill) an older model.
    const exactModelOnly = isFable52Model(requestedModel) || isClaude56Model(requestedModel);
    let best: { id: string; score: number; tokenMatchRank: number } | null = null;
    let sawTokenCompatibleProfile = false;

    for (const profile of profiles) {
      let score = 0;
      let tokenMatchRank = 0; // 0 = none, 1 = partial family match, 2 = exact family match
      if (profile.id.startsWith("us.")) score += 5;
      if (profile.type === "SYSTEM_DEFINED") score += 2;

      if (token) {
        for (const modelArn of profile.modelArns) {
          const arnToken = this.extractModelToken(modelArn);
          if (!arnToken) continue;
          if (arnToken === token) {
            tokenMatchRank = Math.max(tokenMatchRank, 2);
            score += 100;
          } else if (!exactModelOnly && (arnToken.includes(token) || token.includes(arnToken))) {
            tokenMatchRank = Math.max(tokenMatchRank, 1);
            score += 30;
          }
        }
        if (tokenMatchRank > 0) {
          sawTokenCompatibleProfile = true;
        }
      }

      if (
        !best ||
        tokenMatchRank > best.tokenMatchRank ||
        (tokenMatchRank === best.tokenMatchRank && score > best.score)
      ) {
        best = { id: profile.id, score, tokenMatchRank };
      }
    }

    if (!best) return null;

    // Do not silently downgrade model families when a specific family was requested.
    // If no compatible profile exists for the requested token, let callers surface a
    // clear configuration error instead of routing to a different family.
    if (token && !sawTokenCompatibleProfile) {
      return null;
    }

    // Tokenless requests can still use the best available profile.
    if (!token && best.score === 0) {
      return profiles[0].id;
    }

    return best.id;
  }

  private async getClaudeInferenceProfiles(): Promise<InferenceProfileCandidate[]> {
    const now = Date.now();
    if (this.inferenceProfileCache && now - this.inferenceProfileCache.fetchedAt < 5 * 60 * 1000) {
      return this.inferenceProfileCache.profiles;
    }

    try {
      const { BedrockClient, ListInferenceProfilesCommand } =
        await import("@aws-sdk/client-bedrock");
      const credentials = await this.getCredentials();
      const client = new BedrockClient({
        region: this.region,
        ...(credentials && { credentials }),
      } as Any);

      const results: InferenceProfileCandidate[] = [];
      let nextToken: string | undefined;
      let pageCount = 0;

      do {
        pageCount++;
        const response = await client.send(
          new ListInferenceProfilesCommand({
            maxResults: 100,
            nextToken,
          }),
        );

        const profiles = (response.inferenceProfileSummaries || []) as Any[];
        for (const p of profiles) {
          if (p?.status && p.status !== "ACTIVE") continue;

          const modelArns = Array.isArray(p?.models)
            ? p.models.map((m: Any) => String(m?.modelArn || "")).filter(Boolean)
            : [];
          const hasClaude = modelArns.some((arn: string) => {
            const lower = arn.toLowerCase();
            return lower.includes("anthropic") && lower.includes("claude");
          });
          if (!hasClaude) continue;

          const id = String(p?.inferenceProfileId || p?.inferenceProfileArn || "").trim();
          if (!id) continue;

          results.push({
            id,
            type: p?.type ? String(p.type) : undefined,
            modelArns,
          });
        }

        nextToken = response.nextToken;
      } while (nextToken && pageCount < 10);

      this.inferenceProfileCache = { fetchedAt: now, profiles: results };
      return results;
    } catch {
      // If the caller doesn't have permissions to list inference profiles, we can't auto-resolve.
      this.inferenceProfileCache = { fetchedAt: now, profiles: [] };
      return [];
    }
  }

  private extractModelToken(input: string): string {
    let s = (input || "").toLowerCase().trim();
    if (!s) return "";

    // Support matching against ARNs like .../foundation-model/<modelId>
    if (s.startsWith("arn:")) {
      const idx = s.lastIndexOf("/");
      if (idx !== -1 && idx + 1 < s.length) {
        s = s.slice(idx + 1);
      }
    }

    s = s.replace(/^(?:(?:us|eu|apac|au|jp|ca|in|global|us-gov)\.)?anthropic\./, "");

    // Drop trailing :N.
    s = s.replace(/:\d+$/, "");

    // Drop trailing -vN.
    s = s.replace(/-v\d+$/, "");

    // Drop trailing -YYYYMMDD (common in Bedrock model IDs).
    s = s.replace(/-20\d{6,8}$/, "");

    return s;
  }

  private isClaudeModelId(modelId: string): boolean {
    const lower = (modelId || "").toLowerCase();
    return lower.includes("claude") || lower.includes("anthropic");
  }

  /**
   * Known output token limits for Bedrock Claude models.
   * Pre-clamping avoids a wasted first API call that would otherwise fail with
   * a "must be less than or equal to N" ValidationException.
   */
  private static readonly KNOWN_OUTPUT_LIMITS: Array<{ pattern: RegExp; limit: number }> = [
    // Claude 3.x models: 4096 output tokens
    { pattern: /claude-3-opus/i, limit: 4096 },
    { pattern: /claude-3-sonnet/i, limit: 4096 },
    { pattern: /claude-3-haiku/i, limit: 4096 },
    // Claude 3.5: 8192 output tokens
    { pattern: /claude-3-5-sonnet/i, limit: 8192 },
    { pattern: /claude-3-5-haiku/i, limit: 8192 },
    { pattern: /claude-(?:fable-5-2|(?:opus|sonnet)-5-6)/i, limit: 128_000 },
  ];

  private clampToKnownOutputLimit(resolvedModel: string, requestedMaxTokens: number): number {
    for (const entry of BedrockProvider.KNOWN_OUTPUT_LIMITS) {
      if (entry.pattern.test(resolvedModel)) {
        if (requestedMaxTokens > entry.limit) {
          console.log(
            `[Bedrock] Pre-clamping maxTokens from ${requestedMaxTokens} to ${entry.limit} ` +
              `(known limit for ${resolvedModel})`,
          );
          return entry.limit;
        }
        break;
      }
    }
    return requestedMaxTokens;
  }

  private convertSystem(
    system: string,
    systemBlocks?: LLMSystemBlock[],
    promptCache?: LLMRequest["promptCache"],
  ): SystemContentBlock[] {
    const blocks = normalizeSystemBlocks(system, systemBlocks);
    if (blocks.length === 0) {
      return [{ text: system }];
    }

    const textParts = convertSystemBlocksToTextParts(system, systemBlocks);
    const result: SystemContentBlock[] = textParts.map((part) => ({ text: part.text }));
    if (!this.isPromptCacheEnabled(promptCache)) {
      return result;
    }

    const stableIndex = blocks.reduce(
      (lastIndex, block, index) =>
        block.scope === "session" && block.cacheable ? index : lastIndex,
      -1,
    );
    const cachePoint = this.buildCachePoint(promptCache?.ttl);
    result.splice(stableIndex >= 0 ? stableIndex + 1 : result.length, 0, cachePoint);
    return result;
  }

  private ensureConversationEndsWithUserMessage(messages: LLMMessage[]): LLMMessage[] {
    if (!Array.isArray(messages) || messages.length === 0) {
      return messages;
    }

    const last = messages[messages.length - 1];
    if (last?.role !== "assistant") return messages;

    if (!this.isSyntheticAssistantPlaceholder(last)) {
      return messages;
    }

    console.log(
      `[Bedrock] Rewriting terminal assistant message as user message to satisfy Converse user-terminal format`,
    );

    return [
      ...messages.slice(0, -1),
      {
        role: "user",
        content: last.content,
      },
    ];
  }

  private isSyntheticAssistantPlaceholder(message: LLMMessage): boolean {
    if (typeof message?.content === "string") {
      return message.content.trim().length === 0;
    }

    if (!Array.isArray(message?.content)) return false;
    if (message.content.length === 0) return true;

    return (
      message.content.length === 1 &&
      message.content[0]?.type === "text" &&
      message.content[0].text === BedrockProvider.CONTINUE_PLACEHOLDER_TEXT
    );
  }

  private prepareMessagesForConverse(messages: LLMMessage[]): LLMMessage[] {
    const userTerminal = this.ensureConversationEndsWithUserMessage(messages);
    const mergeResult = this.mergeConsecutiveUserMessages(userTerminal);
    const assistantRepair = this.rewriteUnpairedAssistantToolUse(mergeResult.messages);
    const repairResult = this.rewriteInvalidUserToolResults(assistantRepair.messages);
    const totalRewritten = assistantRepair.rewrittenBlocks + repairResult.rewrittenBlocks;

    if (mergeResult.mergedTurns > 0 || totalRewritten > 0) {
      console.warn(
        `[Bedrock] Repaired message transcript before Converse call ` +
          `(mergedUserTurns=${mergeResult.mergedTurns}, rewrittenToolBlocks=${totalRewritten})`,
      );
    }

    return repairResult.messages;
  }

  private mergeConsecutiveUserMessages(messages: LLMMessage[]): {
    messages: LLMMessage[];
    mergedTurns: number;
  } {
    type Normalized = {
      role: "user" | "assistant";
      blocks: Any[];
      reasoning?: LLMMessage["reasoning"];
    };

    const merged: Normalized[] = [];
    let mergedTurns = 0;

    for (const msg of messages || []) {
      if (!msg || (msg.role !== "user" && msg.role !== "assistant")) continue;
      const blocks = this.messageContentToBlocks(msg.content);
      const last = merged[merged.length - 1];
      // Only merge consecutive user turns (pinned/context blocks). Assistant turns
      // are kept distinct so tool_use semantics remain tied to their own turn.
      if (last && last.role === "user" && msg.role === "user") {
        last.blocks.push(...blocks);
        mergedTurns++;
        continue;
      }
      merged.push({ role: msg.role, blocks: [...blocks], reasoning: msg.reasoning });
    }

    return {
      mergedTurns,
      messages: merged.map((msg) => ({
        role: msg.role,
        content: this.blocksToMessageContent(msg.blocks),
        ...(msg.reasoning && { reasoning: msg.reasoning }),
      })),
    };
  }

  private rewriteUnpairedAssistantToolUse(messages: LLMMessage[]): {
    messages: LLMMessage[];
    rewrittenBlocks: number;
  } {
    const out: LLMMessage[] = [...messages];
    let rewrittenBlocks = 0;

    for (let i = 0; i < out.length; i++) {
      const message = out[i];
      if (message.role !== "assistant") continue;

      const blocks = this.messageContentToBlocks(message.content);
      const hasToolUse = blocks.some((b) => b?.type === "tool_use");
      if (!hasToolUse) continue;

      const nextMessage = i + 1 < out.length ? out[i + 1] : null;
      const nextResultIds = this.collectUserToolResultIds(nextMessage);
      const matchedIds = new Set<string>();

      const repaired = blocks.map((block) => {
        if (block?.type !== "tool_use") return block;

        const id = String(block.id || "").trim();
        const hasImmediateResult = id.length > 0 && nextResultIds.has(id);
        const duplicate = matchedIds.has(id);

        if (hasImmediateResult && !duplicate) {
          matchedIds.add(id);
          return block;
        }

        rewrittenBlocks++;
        return {
          type: "text" as const,
          text: "[Recovered prior tool request omitted to preserve valid tool-call sequencing.]",
        };
      });

      out[i] = {
        ...message,
        role: "assistant",
        content: this.blocksToMessageContent(repaired),
      };
    }

    return { messages: out, rewrittenBlocks };
  }

  private rewriteInvalidUserToolResults(messages: LLMMessage[]): {
    messages: LLMMessage[];
    rewrittenBlocks: number;
  } {
    const out: LLMMessage[] = [];
    let rewrittenBlocks = 0;

    for (const message of messages) {
      if (message.role !== "user") {
        out.push(message);
        continue;
      }

      const blocks = this.messageContentToBlocks(message.content);
      const hasToolResult = blocks.some((b) => b?.type === "tool_result");
      if (!hasToolResult) {
        out.push(message);
        continue;
      }

      const prev = out.length > 0 ? out[out.length - 1] : null;
      const allowedToolUseIds = this.collectToolUseIds(prev);
      const seenToolUseIds = new Set<string>();
      const validToolResultBlocks: Any[] = [];
      const trailingUserBlocks: Any[] = [];

      for (const block of blocks) {
        if (block?.type !== "tool_result") {
          trailingUserBlocks.push(block);
          continue;
        }

        const toolUseId = String(block.tool_use_id || "").trim();
        const isValid = toolUseId.length > 0 && allowedToolUseIds.has(toolUseId);
        const isDuplicate = seenToolUseIds.has(toolUseId);
        if (isValid && !isDuplicate) {
          seenToolUseIds.add(toolUseId);
          validToolResultBlocks.push(block);
          continue;
        }

        rewrittenBlocks++;
        trailingUserBlocks.push({
          type: "text" as const,
          text: "[Recovered prior tool output omitted to preserve valid tool-call sequencing.]",
        });
      }

      // Keep tool_result blocks as a dedicated immediate user turn after tool_use.
      if (validToolResultBlocks.length > 0) {
        out.push({
          role: "user",
          content: this.blocksToMessageContent(validToolResultBlocks),
        });
      }

      if (trailingUserBlocks.length > 0) {
        out.push({
          role: "user",
          content: this.blocksToMessageContent(trailingUserBlocks),
        });
      }
    }

    return { messages: out, rewrittenBlocks };
  }

  private messageContentToBlocks(content: LLMMessage["content"]): Any[] {
    if (typeof content === "string") {
      if (!content) return [];
      return [{ type: "text", text: content }];
    }
    if (!Array.isArray(content)) return [];
    return content.filter(Boolean);
  }

  private blocksToMessageContent(blocks: Any[]): LLMMessage["content"] {
    if (blocks.length === 1 && blocks[0]?.type === "text") {
      return String(blocks[0].text || "");
    }
    return blocks as Any;
  }

  private collectToolUseIds(message: LLMMessage | null): Set<string> {
    if (!message || message.role !== "assistant" || !Array.isArray(message.content)) {
      return new Set<string>();
    }
    const ids = new Set<string>();
    for (const block of message.content as Any[]) {
      if (block?.type !== "tool_use") continue;
      const id = String(block.id || "").trim();
      if (id) ids.add(id);
    }
    return ids;
  }

  private collectUserToolResultIds(message: LLMMessage | null): Set<string> {
    if (!message || message.role !== "user" || !Array.isArray(message.content)) {
      return new Set<string>();
    }
    const ids = new Set<string>();
    for (const block of message.content as Any[]) {
      if (block?.type !== "tool_result") continue;
      const id = String(block.tool_use_id || "").trim();
      if (id) ids.add(id);
    }
    return ids;
  }

  private convertMessages(
    messages: LLMMessage[],
    promptCache?: LLMRequest["promptCache"],
  ): Array<{ role: LLMMessage["role"]; content: ContentBlock[] }> {
    const result = messages.map((msg) => {
      const content: ContentBlock[] = [];

      if (typeof msg.content === "string") {
        content.push({ text: msg.content });
      } else {
        for (const item of msg.content) {
          if (item.type === "text") {
            content.push({ text: item.text });
          } else if (item.type === "tool_use") {
            content.push({
              toolUse: {
                toolUseId: item.id,
                name: item.name,
                input: item.input,
              },
            });
          } else if (item.type === "tool_result") {
            content.push({
              toolResult: {
                toolUseId: item.tool_use_id,
                content: [{ text: item.content }],
                status: item.is_error ? "error" : "success",
              },
            });
          } else if (item.type === "image") {
            content.push({
              image: {
                format: item.mimeType.split("/")[1] as "jpeg" | "png" | "gif" | "webp",
                source: {
                  bytes: new Uint8Array(Buffer.from(item.data, "base64")),
                },
              },
            });
          }
        }
      }

      return {
        role: msg.role,
        content,
      };
    });

    this.addMessageCachePoint(result, promptCache);
    return result;
  }

  private addMessageCachePoint(messages: Message[], promptCache?: LLMRequest["promptCache"]): void {
    if (this.isPromptCacheEnabled(promptCache)) {
      const lastUserMessage = [...messages].reverse().find((message) => message.role === "user");
      if (lastUserMessage) {
        lastUserMessage.content?.push(this.buildCachePoint(promptCache?.ttl));
      }
    }
  }

  private toConverseThinkingMessages(messages: Message[]): Message[] {
    return messages.map((message) => ({
      ...message,
      content: message.content?.map((content) => {
        const block = content as ContentBlock & {
          type?: "thinking" | "redacted_thinking";
          thinking?: string;
          signature?: string;
          data?: string;
        };
        if (block.type === "thinking") {
          return {
            reasoningContent: {
              reasoningText: { text: block.thinking, signature: block.signature },
            },
          };
        }
        if (block.type === "redacted_thinking" && block.data) {
          return {
            reasoningContent: {
              redactedContent: new Uint8Array(Buffer.from(block.data, "base64")),
            },
          };
        }
        return content;
      }),
    }));
  }

  private convertTools(
    tools: LLMTool[],
    promptCache?: LLMRequest["promptCache"],
  ): ToolConfiguration | undefined {
    if (!tools.length) return undefined;
    const bedrockTools: Any[] = tools.map((tool) => ({
      toolSpec: {
        name: tool.name,
        description: tool.description,
        inputSchema: {
          json: tool.input_schema,
        } as ToolInputSchema,
      },
    }));
    if (this.isPromptCacheEnabled(promptCache)) {
      bedrockTools.push(this.buildCachePoint(promptCache?.ttl));
    }
    return { tools: bedrockTools } as ToolConfiguration;
  }

  private isPromptCacheEnabled(promptCache?: LLMRequest["promptCache"]): boolean {
    return Boolean(promptCache && promptCache.mode !== "disabled");
  }

  private buildCachePoint(ttl?: NonNullable<LLMRequest["promptCache"]>["ttl"]): Any {
    return {
      cachePoint: {
        type: "default",
        ...(ttl === "1h" ? { ttl: "1h" } : {}),
      },
    };
  }

  private convertResponse(
    response: Any,
    replay?: { model: string; prefixHash: string },
  ): LLMResponse {
    const content: LLMContent[] = [];
    const thinkingResponseBlocks: unknown[] = [];

    if (response.output?.message?.content) {
      for (const block of response.output.message.content) {
        if (block.text) {
          content.push({
            type: "text",
            text: block.text,
          });
          if (replay) thinkingResponseBlocks.push({ type: "text" });
        } else if (block.toolUse) {
          content.push({
            type: "tool_use",
            id: block.toolUse.toolUseId,
            name: block.toolUse.name,
            input: block.toolUse.input,
          });
          if (replay) thinkingResponseBlocks.push({ type: "tool_use" });
        } else if (replay && block.reasoningContent?.reasoningText) {
          const { text, signature } = block.reasoningContent.reasoningText;
          thinkingResponseBlocks.push({ type: "thinking", thinking: text, signature });
        } else if (replay && block.reasoningContent?.redactedContent) {
          thinkingResponseBlocks.push({
            type: "redacted_thinking",
            data: Buffer.from(block.reasoningContent.redactedContent).toString("base64"),
          });
        }
      }
    }
    const reasoning = replay
      ? anthropicReasoningFromResponse({
          ...replay,
          provider: this.type,
          content: thinkingResponseBlocks,
          visibleContent: this.convertMessages([{ role: "assistant", content }])[0].content,
        })
      : [];

    const cacheWriteTokens = Number(response.usage?.cacheWriteInputTokens || 0);
    const cacheWriteTtl =
      cacheWriteTokens > 0
        ? response.usage?.cacheDetails?.find((detail: Any) => Number(detail?.inputTokens || 0) > 0)
            ?.ttl
        : undefined;

    const cacheReadTokens = Number(response.usage?.cacheReadInputTokens || 0);
    const stopReason = this.mapStopReason(response.stopReason);
    return {
      content: stopReason === "refusal" ? [] : content,
      ...(stopReason !== "refusal" && reasoning.length > 0 && { reasoning }),
      stopReason,
      ...(stopReason === "refusal" ? { providerStopReason: response.stopReason } : {}),
      usage: response.usage
        ? {
            // Converse reports cache reads/writes outside inputTokens; the shared
            // usage contract counts them inside it.
            inputTokens: (response.usage.inputTokens || 0) + cacheReadTokens + cacheWriteTokens,
            outputTokens: response.usage.outputTokens || 0,
            cachedTokens: response.usage.cacheReadInputTokens || undefined,
            cacheWriteTokens: cacheWriteTokens || undefined,
            ...(cacheWriteTtl === "5m" || cacheWriteTtl === "1h" ? { cacheWriteTtl } : {}),
          }
        : undefined,
    };
  }

  private mapStopReason(reason: StopReason | undefined): LLMResponse["stopReason"] {
    switch (reason) {
      case "end_turn":
        return "end_turn";
      case "tool_use":
        return "tool_use";
      case "max_tokens":
        return "max_tokens";
      case "stop_sequence":
        return "stop_sequence";
      case "content_filtered":
      case "guardrail_intervened":
        return "refusal";
      // The context window, not max_tokens, cut the answer off: recover like a truncation.
      case "model_context_window_exceeded":
        return "max_tokens";
      case "malformed_model_output":
      case "malformed_tool_use":
        // Bedrock could not parse the model's output; a fresh attempt usually succeeds.
        throw Object.assign(new Error(`Bedrock returned malformed model output (${reason}).`), {
          retryable: true,
          code: reason,
        });
      default:
        return "end_turn";
    }
  }
}

interface InferenceProfileCandidate {
  id: string;
  type?: string;
  modelArns: string[];
}
