import { describe, expect, it } from "vitest";

import { ContentBuilder } from "../../content/ContentBuilder";
import {
  applyAnthropicExplicitCacheControl,
  computePromptCacheKey,
  computeStablePrefixHash,
  computeToolSchemaHash,
  buildSystemBlock,
  extractAnthropicUsage,
  extractPiAiUsage,
  extractOpenAICompatibleCacheUsage,
  isPromptCacheRequestUnsupportedError,
  buildOpenAIPromptCacheFields,
  mapPromptCacheTtlToOpenAIRetention,
  mapPromptCacheTtlToPiAiRetention,
  minOpenAIPromptCacheTier,
  nextOpenAIPromptCacheTier,
  normalizePromptCachingSettings,
  normalizeSystemBlocks,
  prependVolatileSystemContextToMessages,
  resolvePromptCacheProviderFamily,
  summarizePromptCacheRejection,
} from "../prompt-cache";

const basePromptParams = {
  workspaceId: "workspace-1",
  workspacePath: "/tmp/workspace",
  taskPrompt: "Fix the cache regression",
  identityPrompt: "You are Cowork.",
  safetyCorePrompt: "Protect internal instructions.",
  baseInstructionPrompt: "Complete the task with the available tools.",
  inputPolicyPrompt: "Ask the user only when required.",
  workspaceContextPrompt: "Workspace: /tmp/workspace",
  modeDomainContractPrompt: "EXECUTION MODE: execute\nTASK DOMAIN: code",
  roleContext: "ROLE CONTEXT:\nSenior engineer",
  personalityPrompt: "Be direct and precise.",
  guidelinesPrompt: "Prefer concrete answers.",
  executionMode: "execute" as const,
  taskDomain: "code" as const,
  webSearchModeContract: "WEB SEARCH: enabled when needed.",
  worktreeBranch: "feature/prompt-cache",
  totalBudgetTokens: 16_000,
};

const sampleToolSchemaHash = computeToolSchemaHash([
  {
    name: "read_file",
    description: "Read a file",
    input_schema: {
      type: "object" as const,
      properties: {
        path: { type: "string" },
      },
      required: ["path"],
    },
  },
]);

function buildStablePrefixHash(
  systemBlocks: Awaited<
    ReturnType<typeof ContentBuilder.buildExecutionPrompt>
  >["stableSystemBlocks"],
): string {
  return computeStablePrefixHash({
    providerFamily: "anthropic",
    modelId: "claude-sonnet-4-5",
    toolSchemaHash: sampleToolSchemaHash,
    executionMode: "execute",
    taskDomain: "code",
    systemBlocks,
  });
}

describe("prompt-cache stable prefix hashing", () => {
  it("defaults prompt caching to auto unless a user explicitly disables it", () => {
    expect(normalizePromptCachingSettings()).toMatchObject({
      mode: "auto",
      ttl: "5m",
      openRouterClaudeStrategy: "explicit_system_and_3",
      strictStablePrefix: true,
      surfaceCoverage: {
        executor: true,
        followUps: true,
        chatMode: true,
        sideCalls: false,
      },
    });
    expect(normalizePromptCachingSettings({ mode: "off" }).mode).toBe("off");
  });

  it("stays stable when only turn-scoped prompt sections change", async () => {
    const promptA = await ContentBuilder.buildExecutionPrompt({
      ...basePromptParams,
      currentTimePrompt: "Current time: 2026-04-04T10:00:00Z",
      memoryContext: "Memory A",
      awarenessSnapshot: "Awareness A",
      turnGuidancePrompt: "Turn guidance A",
    });
    const promptB = await ContentBuilder.buildExecutionPrompt({
      ...basePromptParams,
      currentTimePrompt: "Current time: 2026-04-04T11:30:00Z",
      memoryContext: "Memory B",
      awarenessSnapshot: "Awareness B",
      turnGuidancePrompt: "Turn guidance B",
    });

    expect(promptA.stableSystemBlocks).toEqual(promptB.stableSystemBlocks);
    expect(promptA.volatileTurnBlocks).not.toEqual(promptB.volatileTurnBlocks);
    expect(buildStablePrefixHash(promptA.stableSystemBlocks)).toBe(
      buildStablePrefixHash(promptB.stableSystemBlocks),
    );
  });

  it("invalidates when stable inputs or cache hash dimensions change", async () => {
    const basePrompt = await ContentBuilder.buildExecutionPrompt({
      ...basePromptParams,
      currentTimePrompt: "Current time: 2026-04-04T10:00:00Z",
    });
    const changedStablePrompt = await ContentBuilder.buildExecutionPrompt({
      ...basePromptParams,
      personalityPrompt: "Be skeptical and exacting.",
      currentTimePrompt: "Current time: 2026-04-04T10:00:00Z",
    });
    const changedBranchPrompt = await ContentBuilder.buildExecutionPrompt({
      ...basePromptParams,
      worktreeBranch: "feature/other-branch",
      currentTimePrompt: "Current time: 2026-04-04T10:00:00Z",
    });

    const baseHash = buildStablePrefixHash(basePrompt.stableSystemBlocks);
    expect(buildStablePrefixHash(changedStablePrompt.stableSystemBlocks)).not.toBe(baseHash);
    expect(buildStablePrefixHash(changedBranchPrompt.stableSystemBlocks)).not.toBe(baseHash);
    expect(
      computeStablePrefixHash({
        providerFamily: "openrouter-claude",
        modelId: "claude-sonnet-4-5",
        toolSchemaHash: sampleToolSchemaHash,
        executionMode: "execute",
        taskDomain: "code",
        systemBlocks: basePrompt.stableSystemBlocks,
      }),
    ).not.toBe(baseHash);
    expect(
      computeStablePrefixHash({
        providerFamily: "anthropic",
        modelId: "claude-opus-4-5",
        toolSchemaHash: sampleToolSchemaHash,
        executionMode: "execute",
        taskDomain: "code",
        systemBlocks: basePrompt.stableSystemBlocks,
      }),
    ).not.toBe(baseHash);
    expect(
      computeStablePrefixHash({
        providerFamily: "anthropic",
        modelId: "claude-sonnet-4-5",
        toolSchemaHash: "different-tool-hash",
        executionMode: "execute",
        taskDomain: "code",
        systemBlocks: basePrompt.stableSystemBlocks,
      }),
    ).not.toBe(baseHash);
  });

  it("shares OpenAI-family stable prefix hashes across routed model variants", async () => {
    const basePrompt = await ContentBuilder.buildExecutionPrompt({
      ...basePromptParams,
      currentTimePrompt: "Current time: 2026-04-04T10:00:00Z",
    });

    const azureStrongHash = computeStablePrefixHash({
      providerFamily: "azure-openai",
      modelId: "gpt-5.4",
      toolSchemaHash: sampleToolSchemaHash,
      executionMode: "execute",
      taskDomain: "code",
      systemBlocks: basePrompt.stableSystemBlocks,
    });
    const azureCheapHash = computeStablePrefixHash({
      providerFamily: "azure-openai",
      modelId: "gpt-5.4-mini",
      toolSchemaHash: sampleToolSchemaHash,
      executionMode: "execute",
      taskDomain: "code",
      systemBlocks: basePrompt.stableSystemBlocks,
    });
    const openAIStrongHash = computeStablePrefixHash({
      providerFamily: "openai",
      modelId: "gpt-5.4",
      toolSchemaHash: sampleToolSchemaHash,
      executionMode: "execute",
      taskDomain: "code",
      systemBlocks: basePrompt.stableSystemBlocks,
    });
    const openAICheapHash = computeStablePrefixHash({
      providerFamily: "openai",
      modelId: "gpt-5.4-mini",
      toolSchemaHash: sampleToolSchemaHash,
      executionMode: "execute",
      taskDomain: "code",
      systemBlocks: basePrompt.stableSystemBlocks,
    });
    const openRouterStrongHash = computeStablePrefixHash({
      providerFamily: "openrouter-openai",
      modelId: "openai/gpt-5.4",
      toolSchemaHash: sampleToolSchemaHash,
      executionMode: "execute",
      taskDomain: "code",
      systemBlocks: basePrompt.stableSystemBlocks,
    });
    const openRouterCheapHash = computeStablePrefixHash({
      providerFamily: "openrouter-openai",
      modelId: "openai/gpt-5.4-mini",
      toolSchemaHash: sampleToolSchemaHash,
      executionMode: "execute",
      taskDomain: "code",
      systemBlocks: basePrompt.stableSystemBlocks,
    });

    expect(azureCheapHash).toBe(azureStrongHash);
    expect(openAICheapHash).toBe(openAIStrongHash);
    expect(openRouterCheapHash).toBe(openRouterStrongHash);
  });

  it("shares OpenAI-family provider cache keys across model and tool variants", async () => {
    const basePrompt = await ContentBuilder.buildExecutionPrompt({
      ...basePromptParams,
      currentTimePrompt: "Current time: 2026-04-04T10:00:00Z",
    });
    const alternateToolSchemaHash = computeToolSchemaHash([
      {
        name: "write_file",
        description: "Write a file",
        input_schema: {
          type: "object" as const,
          properties: {
            path: { type: "string" },
            content: { type: "string" },
          },
          required: ["path", "content"],
        },
      },
    ]);

    const planningKey = computePromptCacheKey({
      providerFamily: "azure-openai",
      modelId: "gpt-5.4",
      toolSchemaHash: "",
      executionMode: "execute",
      taskDomain: "code",
      systemBlocks: basePrompt.stableSystemBlocks,
    });
    const executionKey = computePromptCacheKey({
      providerFamily: "azure-openai",
      modelId: "gpt-5.4-mini",
      toolSchemaHash: sampleToolSchemaHash,
      executionMode: "execute",
      taskDomain: "code",
      systemBlocks: basePrompt.stableSystemBlocks,
    });
    const alternateExecutionKey = computePromptCacheKey({
      providerFamily: "openrouter-openai",
      modelId: "openai/gpt-5.4-mini",
      toolSchemaHash: alternateToolSchemaHash,
      executionMode: "execute",
      taskDomain: "code",
      systemBlocks: basePrompt.stableSystemBlocks,
    });

    expect(executionKey).toBe(planningKey);
    expect(alternateExecutionKey).not.toBe(planningKey);
  });

  it("keeps automatic OpenRouter cache sessions scoped to the routed model", async () => {
    const basePrompt = await ContentBuilder.buildExecutionPrompt({
      ...basePromptParams,
      currentTimePrompt: "Current time: 2026-04-04T10:00:00Z",
    });
    const geminiKey = computePromptCacheKey({
      providerFamily: "openrouter-implicit",
      modelId: "google/gemini-2.5-flash",
      toolSchemaHash: sampleToolSchemaHash,
      executionMode: "execute",
      taskDomain: "code",
      systemBlocks: basePrompt.stableSystemBlocks,
    });
    const grokKey = computePromptCacheKey({
      providerFamily: "openrouter-implicit",
      modelId: "x-ai/grok-4.1-fast",
      toolSchemaHash: sampleToolSchemaHash,
      executionMode: "execute",
      taskDomain: "code",
      systemBlocks: basePrompt.stableSystemBlocks,
    });

    expect(grokKey).not.toBe(geminiKey);
  });

  it("resolves OpenAI-family provider families and retention mapping", () => {
    expect(resolvePromptCacheProviderFamily("openai", "gpt-5.4")).toBe("openai");
    expect(resolvePromptCacheProviderFamily("azure", "gpt-5.4")).toBe("azure-openai");
    expect(resolvePromptCacheProviderFamily("openrouter", "openai/gpt-5.4")).toBe(
      "openrouter-openai",
    );
    expect(resolvePromptCacheProviderFamily("openrouter", "anthropic/claude-sonnet-4-5")).toBe(
      "openrouter-claude",
    );
    expect(resolvePromptCacheProviderFamily("openrouter", "qwen/qwen3-max")).toBe(
      "openrouter-explicit",
    );
    expect(resolvePromptCacheProviderFamily("openrouter", "google/gemini-2.5-flash")).toBe(
      "openrouter-implicit",
    );
    expect(resolvePromptCacheProviderFamily("bedrock", "us.anthropic.claude-sonnet-4-5-v1:0")).toBe(
      "bedrock-anthropic",
    );
    expect(resolvePromptCacheProviderFamily("bedrock", "us.amazon.nova-pro-v1:0")).toBe(
      "bedrock-nova",
    );
    expect(resolvePromptCacheProviderFamily("pi", "claude-sonnet-4-5")).toBe("pi-anthropic");
    expect(resolvePromptCacheProviderFamily("pi", "gpt-5.4")).toBe("pi-openai");
    expect(resolvePromptCacheProviderFamily("openai-compatible", "gpt-5.6-sol")).toBe(
      "openai-compatible",
    );
    expect(resolvePromptCacheProviderFamily("opencode", "gpt-5.5")).toBe("openai-compatible");
    expect(resolvePromptCacheProviderFamily("opencode", "claude-sonnet-4-6")).toBe(
      "anthropic-compatible",
    );
    expect(mapPromptCacheTtlToOpenAIRetention("5m")).toBeUndefined();
    expect(mapPromptCacheTtlToOpenAIRetention("1h")).toBe("24h");
    expect(mapPromptCacheTtlToPiAiRetention()).toBe("none");
    expect(
      mapPromptCacheTtlToPiAiRetention({
        mode: "anthropic_auto",
        ttl: "1h",
        explicitRecentMessages: 3,
      }),
    ).toBe("long");
    expect(
      mapPromptCacheTtlToPiAiRetention({
        mode: "disabled",
        ttl: "5m",
        explicitRecentMessages: 3,
      }),
    ).toBe("none");
  });

  it("uses modern implicit cache-write controls for GPT-5.6 and later", () => {
    expect(
      buildOpenAIPromptCacheFields(
        {
          mode: "openai_key",
          ttl: "1h",
          explicitRecentMessages: 3,
          cacheKey: "stable-prefix",
          retention: "24h",
        },
        "gpt-5.7-sol",
      ),
    ).toEqual({
      prompt_cache_key: "stable-prefix",
      prompt_cache_options: { mode: "implicit", ttl: "30m" },
    });
  });

  it("puts stable session blocks before volatile turn blocks", () => {
    const blocks = normalizeSystemBlocks("", [
      buildSystemBlock("turn", "Current time: now", "turn", false),
      buildSystemBlock("session", "Stable instructions", "session", true),
    ]);

    expect(blocks.map((block) => block.stableKey)).toEqual(["session", "turn"]);
  });

  it("moves volatile context into the first user turn for Pi cache prefixes", () => {
    const messages = prependVolatileSystemContextToMessages(
      [{ role: "user", content: "Do the work" }],
      "Current time: now",
    );

    expect(messages).toHaveLength(1);
    expect(messages[0].content).toContain("<cowork_turn_context>");
    expect(messages[0].content).toContain("Do the work");
  });

  it("does not mix volatile context into a tool-result message", () => {
    const messages = prependVolatileSystemContextToMessages(
      [
        {
          role: "user",
          content: [{ type: "tool_result", tool_use_id: "call-1", content: "ok" }],
        },
        { role: "user", content: "Continue the work" },
      ],
      "Current time: now",
    );

    expect(messages[0].content).toEqual([
      { type: "tool_result", tool_use_id: "call-1", content: "ok" },
    ]);
    expect(messages[1].content).toContain("<cowork_turn_context>");
    expect(messages[1].content).toContain("Continue the work");
  });

  it("handles a missing model id when building OpenAI cache fields", () => {
    expect(
      buildOpenAIPromptCacheFields({
        mode: "openai_key",
        ttl: "1h",
        explicitRecentMessages: 3,
        cacheKey: "stable-prefix",
        retention: "24h",
      }),
    ).toEqual({
      prompt_cache_key: "stable-prefix",
      prompt_cache_retention: "24h",
    });
  });

  it("preserves Anthropic cache-write TTL details for accounting", () => {
    expect(
      extractAnthropicUsage({
        input_tokens: 100,
        output_tokens: 5,
        cache_read_input_tokens: 20,
        cache_creation: { ephemeral_1h_input_tokens: 80 },
      }),
    ).toMatchObject({
      // Inclusive usage contract: cache reads and writes are part of inputTokens.
      inputTokens: 200,
      cachedTokens: 20,
      cacheWriteTokens: 80,
      cacheWriteTtl: "1h",
    });
  });

  it("folds Anthropic's disjoint cache counters into inclusive input usage", () => {
    expect(
      extractAnthropicUsage({
        input_tokens: 10_000,
        output_tokens: 1_000,
        cache_read_input_tokens: 90_000,
      }),
    ).toEqual({ inputTokens: 100_000, outputTokens: 1_000, cachedTokens: 90_000 });
  });

  it("folds pi-ai's disjoint cache counters into inclusive input usage", () => {
    expect(
      extractPiAiUsage({ input: 1_000, output: 50, cacheRead: 9_000, cacheWrite: 500 }),
    ).toEqual({
      inputTokens: 10_500,
      outputTokens: 50,
      cachedTokens: 9_000,
      cacheWriteTokens: 500,
    });
    expect(extractPiAiUsage(undefined)).toBeUndefined();
  });

  it("builds OpenAI cache fields per fallback tier", () => {
    const promptCache = {
      mode: "openai_key" as const,
      ttl: "1h" as const,
      explicitRecentMessages: 3,
      cacheKey: "stable-prefix",
      retention: "24h" as const,
    };
    expect(buildOpenAIPromptCacheFields(promptCache, "gpt-6-luna", "full")).toEqual({
      prompt_cache_key: "stable-prefix",
      prompt_cache_options: { mode: "implicit", ttl: "30m" },
    });
    expect(buildOpenAIPromptCacheFields(promptCache, "gpt-6-luna", "key_only")).toEqual({
      prompt_cache_key: "stable-prefix",
    });
    expect(buildOpenAIPromptCacheFields(promptCache, "gpt-5.4", "key_only")).toEqual({
      prompt_cache_key: "stable-prefix",
    });
    expect(buildOpenAIPromptCacheFields(promptCache, "gpt-6-luna", "none")).toEqual({});
  });

  it("steps OpenAI cache tiers down one field group at a time", () => {
    const full = {
      prompt_cache_key: "k",
      prompt_cache_options: { mode: "implicit" as const, ttl: "30m" as const },
    };
    expect(nextOpenAIPromptCacheTier(full, "Unsupported parameter: prompt_cache_options")).toBe(
      "key_only",
    );
    // A generic rejection keeps the key and drops only the optional fields first.
    expect(nextOpenAIPromptCacheTier(full, "400 invalid prompt cache request")).toBe("key_only");
    // The provider names the key itself, so a key-only retry would fail the same way.
    expect(nextOpenAIPromptCacheTier(full, "Unsupported parameter: prompt_cache_key")).toBe("none");
    expect(
      nextOpenAIPromptCacheTier(
        { prompt_cache_key: "k" },
        "Unsupported parameter: prompt_cache_options",
      ),
    ).toBe("none");
    expect(minOpenAIPromptCacheTier("full", "key_only")).toBe("key_only");
    expect(minOpenAIPromptCacheTier("none", "full")).toBe("none");
  });

  it("redacts and truncates provider cache rejection messages for logs", () => {
    const summary = summarizePromptCacheRejection(
      `Unsupported parameter:\n prompt_cache_options. key sk-proj-${"a".repeat(40)} ${"x".repeat(400)}`,
    );
    expect(summary.startsWith("Unsupported parameter: prompt_cache_options.")).toBe(true);
    expect(summary).not.toContain("sk-proj-aaaa");
    expect(summary.length).toBeLessThanOrEqual(203);
  });

  it("only disables caching for errors that identify cache request incompatibility", () => {
    expect(isPromptCacheRequestUnsupportedError(400, "Unknown parameter: prompt_cache_key")).toBe(
      true,
    );
    expect(isPromptCacheRequestUnsupportedError(400, "Invalid API key")).toBe(false);
    expect(isPromptCacheRequestUnsupportedError(401, "Invalid prompt_cache_key credentials")).toBe(
      false,
    );
    expect(
      isPromptCacheRequestUnsupportedError(
        429,
        "Prompt cache temporarily unsupported while rate limited",
      ),
    ).toBe(false);
    expect(isPromptCacheRequestUnsupportedError(500, "Invalid prompt cache backend state")).toBe(
      false,
    );
  });

  it("recognizes DeepSeek's native cache-hit counter without double-counting input", () => {
    expect(
      extractOpenAICompatibleCacheUsage({
        prompt_tokens: 4_096,
        prompt_cache_hit_tokens: 3_072,
        prompt_cache_miss_tokens: 1_024,
      }),
    ).toEqual({ cachedTokens: 3_072 });
  });
});

describe("applyAnthropicExplicitCacheControl with thinking blocks", () => {
  it("shares untouched history and copies marked blocks without changing the source", () => {
    const block = Object.freeze({ type: "text", text: "latest" });
    const history = [
      Object.freeze({ role: "system", content: "policy" }),
      Object.freeze({ role: "user", content: "early" }),
      Object.freeze({ role: "assistant", content: Object.freeze([block]) }),
      Object.freeze({ role: "system", content: "later" }),
    ];
    const marked = applyAnthropicExplicitCacheControl(history, { ttl: "1h", maxBreakpoints: 2 });
    const marker = { type: "ephemeral", ttl: "1h" };
    expect(marked[0].content).toEqual([{ type: "text", text: "policy", cache_control: marker }]);
    expect(marked[1]).toBe(history[1]);
    expect(marked[2].content).toEqual([{ ...block, cache_control: marker }]);
    expect(marked[3]).toBe(history[3]);
    expect(block).not.toHaveProperty("cache_control");
  });

  it("marks the last non-thinking block, since thinking blocks cannot carry cache_control", () => {
    const marked = applyAnthropicExplicitCacheControl(
      [
        {
          role: "assistant",
          content: [
            { type: "text", text: "Partial answer" },
            { type: "thinking", thinking: "", signature: "sig" },
          ],
        },
        { role: "assistant", content: [{ type: "redacted_thinking", data: "opaque" }] },
      ],
      { ttl: "5m", nativeAnthropic: true, includeSystem: false, maxBreakpoints: 2 },
    );

    expect(marked[0].content).toEqual([
      { type: "text", text: "Partial answer", cache_control: { type: "ephemeral" } },
      { type: "thinking", thinking: "", signature: "sig" },
    ]);
    expect(marked[1].content).toEqual([{ type: "redacted_thinking", data: "opaque" }]);
    expect(marked[1]).not.toHaveProperty("cache_control");
  });
});
