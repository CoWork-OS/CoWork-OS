import { describe, expect, it } from "vitest";
import {
  fromOpenAICompatibleResponse,
  parseOpenAICompatibleToolArguments,
  sanitizeToolCallHistory,
  toOpenAICompatibleMessages,
  toOpenAICompatibleTools,
} from "../openai-compatible";
import { classifyProviderError } from "../provider-error-classifier";

describe("parseOpenAICompatibleToolArguments", () => {
  it.each([
    ["valid object", '{"query":"status"}', { query: "status" }, undefined],
    ["already decoded object", { query: "status" }, { query: "status" }, undefined],
    ["explicit empty object", "{}", {}, undefined],
  ])("accepts %s", (_label, value, input, inputError) => {
    const result = parseOpenAICompatibleToolArguments(value);
    expect(result.input).toEqual(input);
    expect(result.inputError).toBe(inputError);
  });

  it.each([
    ["malformed JSON", "{", "malformed_json"],
    ["scalar", "42", "invalid_shape"],
    ["array", "[]", "invalid_shape"],
    ["null", "null", "invalid_shape"],
    ["decoded null", null, "invalid_shape"],
    ["blank", "   ", "malformed_json"],
    ["missing", undefined, "malformed_json"],
  ])("rejects %s without throwing", (_label, value, code) => {
    const result = parseOpenAICompatibleToolArguments(value);
    expect(result.input).toEqual({});
    expect(result.inputError?.code).toBe(code);
    expect(result.inputError?.message).toContain("JSON");
  });
});

describe("fromOpenAICompatibleResponse", () => {
  const toolCalls = [
    { type: "function", id: "id", function: { name: "write_file", arguments: "{}" } },
  ];

  it("preserves correlated rejections and valid calls in a completed batch", () => {
    const result = fromOpenAICompatibleResponse({
      choices: [
        {
          finish_reason: "tool_calls",
          message: {
            tool_calls: [
              { type: "function", id: "no-name", function: { arguments: "{}" } },
              ...toolCalls,
              { type: "function", function: { name: "read_file", arguments: "{}" } },
            ],
          },
        },
      ],
      usage: { prompt_tokens: 10, completion_tokens: 42 },
    });
    expect(result.stopReason).toBe("tool_use");
    expect(result.usage).toMatchObject({ inputTokens: 10, outputTokens: 42 });
    expect(result.content).toEqual([
      expect.objectContaining({
        id: "no-name",
        inputError: expect.objectContaining({ code: "invalid_shape" }),
      }),
      { type: "tool_use", id: "id", name: "write_file", input: {} },
      expect.objectContaining({
        id: expect.stringMatching(/^rejected_/),
        inputError: expect.objectContaining({ code: "invalid_shape" }),
      }),
    ]);
  });

  it("preserves a malformed stop if no call has an ID and a name", () => {
    const result = fromOpenAICompatibleResponse({
      choices: [
        {
          finish_reason: "tool_calls",
          message: { tool_calls: [{ type: "function", id: "no-name" }] },
        },
      ],
    });
    expect(result).toMatchObject({
      stopReason: "malformed",
      providerStopReason: "MALFORMED_FUNCTION_CALL",
      content: [],
    });
  });

  it("preserves partial Chat Completions text without exposing a truncated call", () => {
    const result = fromOpenAICompatibleResponse({
      choices: [
        { finish_reason: "length", message: { content: "Partial", tool_calls: toolCalls } },
      ],
    });
    expect(result).toMatchObject({
      stopReason: "max_tokens",
      content: [{ type: "text", text: "Partial" }],
    });
  });

  it("treats a reply DeepSeek ended with aborted as cut off, not as finished", () => {
    const result = fromOpenAICompatibleResponse({
      choices: [
        { finish_reason: "aborted", message: { content: "Partial", tool_calls: toolCalls } },
      ],
    });
    expect(result).toMatchObject({
      stopReason: "max_tokens",
      content: [{ type: "text", text: "Partial" }],
    });
    expect(result.content).toHaveLength(1);
  });

  it.each([
    ["partial text and a tool call", { content: "Partial", tool_calls: toolCalls }],
    ["no output", { content: null }],
  ])(
    "raises a retryable overload when DeepSeek runs out of capacity with %s",
    (_label, message) => {
      let error: unknown;
      try {
        fromOpenAICompatibleResponse({
          choices: [{ finish_reason: "insufficient_system_resource", message }],
        });
      } catch (caught) {
        error = caught;
      }
      expect(classifyProviderError(error)).toMatchObject({
        reason: "overloaded",
        retryable: true,
        failoverEligible: true,
      });
    },
  );

  it.each(["envelope", "choice"])(
    "blocks a structured %s error even alongside a completed tool call",
    (location) => {
      const error = { code: "content_filter" };
      expect(() =>
        fromOpenAICompatibleResponse({
          ...(location === "envelope" ? { error } : {}),
          choices: [
            {
              ...(location === "choice" ? { error } : {}),
              finish_reason: "tool_calls",
              message: { tool_calls: toolCalls },
            },
          ],
        }),
      ).toThrow(expect.objectContaining({ code: "model_refusal", retryable: false }));
    },
  );

  it("treats a structured refusal as authoritative even with a valid tool and a stop finish reason", () => {
    const response = fromOpenAICompatibleResponse({
      choices: [
        {
          finish_reason: "stop",
          message: {
            content: "do not execute",
            refusal: "private rejection text",
            tool_calls: [
              { type: "function", id: "call_1", function: { name: "write_file", arguments: "{}" } },
            ],
          },
        },
      ],
    });
    expect(response).toMatchObject({ stopReason: "refusal", content: [] });
    expect(JSON.stringify(response)).not.toContain("private rejection text");
  });

  it("reports a content-filtered completion as a refusal rather than a stop sequence", () => {
    const response = fromOpenAICompatibleResponse({
      choices: [{ message: { content: "" }, finish_reason: "content_filter" }],
    });
    expect(response.stopReason).toBe("refusal");
  });

  it("keeps valid siblings and rejects malformed arguments by call ID", () => {
    const response = fromOpenAICompatibleResponse({
      choices: [
        {
          finish_reason: "tool_calls",
          message: {
            content: "I will inspect these.",
            tool_calls: [
              {
                type: "function",
                id: "call_valid",
                function: { name: "read_file", arguments: '{"path":"a.ts"}' },
              },
              {
                type: "function",
                id: "call_bad",
                function: { name: "write_file", arguments: '{"path":' },
              },
              {
                type: "function",
                id: "call_array",
                function: { name: "glob", arguments: "[]" },
              },
              {
                type: "function",
                id: "call_empty_object",
                function: { name: "noop", arguments: "{}" },
              },
            ],
          },
        },
      ],
    });

    expect(response.stopReason).toBe("tool_use");
    expect(response.content).toEqual([
      { type: "text", text: "I will inspect these." },
      {
        type: "tool_use",
        id: "call_valid",
        name: "read_file",
        input: { path: "a.ts" },
      },
      {
        type: "tool_use",
        id: "call_bad",
        name: "write_file",
        input: {},
        inputError: {
          code: "malformed_json",
          message: "Tool call arguments must be valid JSON.",
        },
      },
      {
        type: "tool_use",
        id: "call_array",
        name: "glob",
        input: {},
        inputError: {
          code: "invalid_shape",
          message: "Tool call arguments must be a JSON object.",
        },
      },
      {
        type: "tool_use",
        id: "call_empty_object",
        name: "noop",
        input: {},
      },
    ]);
  });
});

describe("toOpenAICompatibleMessages", () => {
  it("splits stable and turn-scoped system blocks into separate leading system messages", () => {
    const result = toOpenAICompatibleMessages(
      [{ role: "user" as const, content: "hello" }],
      "Stable instructions\n\nCurrent time: 2026-04-04T10:00:00Z",
      {
        systemBlocks: [
          {
            text: "Stable instructions",
            scope: "session",
            cacheable: true,
            stableKey: "identity:1",
          },
          {
            text: "Current time: 2026-04-04T10:00:00Z",
            scope: "turn",
            cacheable: false,
            stableKey: "time:1",
          },
        ],
      },
    );

    expect(result).toEqual([
      { role: "system", content: "Stable instructions" },
      { role: "system", content: "Current time: 2026-04-04T10:00:00Z" },
      { role: "user", content: "hello" },
    ]);
  });

  it("keeps assistant text and tool calls in one ordered message block", () => {
    const input = [
      {
        role: "assistant" as const,
        content: [
          { type: "text" as const, text: "Preparing your summary." },
          {
            type: "tool_use" as const,
            id: "tool-1",
            name: "search_web",
            input: { query: "workspace status" },
          },
        ],
      },
      {
        role: "user" as const,
        content: [{ type: "tool_result" as const, tool_use_id: "tool-1", content: "done" }],
      },
    ];

    const result = toOpenAICompatibleMessages(input);

    expect(result).toHaveLength(2);
    expect(result[0]).toMatchObject({
      role: "assistant",
      content: "Preparing your summary.",
      tool_calls: [
        {
          id: "tool-1",
          type: "function",
          function: {
            name: "search_web",
            arguments: '{"query":"workspace status"}',
          },
        },
      ],
    });
    expect(result[1]).toMatchObject({ role: "tool", tool_call_id: "tool-1", content: "done" });
  });

  it("shortens long tool call IDs consistently when a provider limit is set", () => {
    const longId =
      "call_fTqRlz9aYMXqPEzJkcc0NrzA|fc_074924a6cf3a48280169f173f70f988191b1e8342ae256b142";
    const input = [
      {
        role: "assistant" as const,
        content: [
          {
            type: "tool_use" as const,
            id: longId,
            name: "scratchpad_write",
            input: {
              key: "heartbeat-190f8bd3-bf28-458d-8819-333337121d6d-duplicate-already-covered",
              content: "Heartbeat run id: 190f8bd3-bf28-458d-8819-333337121d6d.",
            },
          },
        ],
      },
      {
        role: "user" as const,
        content: [{ type: "tool_result" as const, tool_use_id: longId, content: "done" }],
      },
    ];

    const result = toOpenAICompatibleMessages(input, undefined, { maxToolCallIdLength: 64 });
    const toolCallId = result[0].tool_calls?.[0]?.id;

    expect(toolCallId).toBeDefined();
    expect(toolCallId).not.toBe(longId);
    expect(toolCallId?.length).toBeLessThanOrEqual(64);
    expect(result[1]).toMatchObject({ role: "tool", tool_call_id: toolCallId, content: "done" });
  });

  it("does not drop text when image and tool_use are both present for an assistant message", () => {
    const input = [
      {
        role: "assistant" as const,
        content: [
          { type: "text" as const, text: "Analyzing image and tools." },
          {
            type: "tool_use" as const,
            id: "tool-2",
            name: "scan_image",
            input: { confidence: 0.9 },
          },
          {
            type: "image" as const,
            mimeType: "image/png",
            data: "AAECAw==",
          },
        ],
      },
      {
        role: "user" as const,
        content: [{ type: "tool_result" as const, tool_use_id: "tool-2", content: "done" }],
      },
    ];

    const result = toOpenAICompatibleMessages(input);

    expect(result[0]).toMatchObject({
      role: "assistant",
      content:
        "Analyzing image and tools.\n[Image attached: image/png, 0.0MB - this provider does not support inline images. Switch to an image-capable model/provider and resend the image.]",
      tool_calls: [
        {
          id: "tool-2",
        },
      ],
    });
    expect(result).toHaveLength(2);
    expect(result[0].content).toContain("[Image attached: image/png");
    expect(result[1]).toMatchObject({ role: "tool", tool_call_id: "tool-2", content: "done" });
  });

  it("falls back to text for assistant image content", () => {
    const input = [
      {
        role: "assistant" as const,
        content: [
          { type: "image" as const, mimeType: "image/jpeg", data: "AQIDBA==" },
          { type: "text" as const, text: "Summary from previous model." },
        ],
      },
    ];

    const result = toOpenAICompatibleMessages(input, undefined, { supportsImages: true });

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      role: "assistant",
    });
    expect(result[0].content).toContain("[Image attached: image/jpeg");
    expect(result[0].content).toContain("Summary from previous model.");
    expect(result[0].content).not.toContain("image_url");
  });

  it("falls back to text for user image content by default", () => {
    const input = [
      {
        role: "user" as const,
        content: [
          { type: "text" as const, text: "Here is an image:" },
          { type: "image" as const, mimeType: "image/png", data: "AQIDBA==" },
        ],
      },
    ];

    const result = toOpenAICompatibleMessages(input);

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      role: "user",
      content:
        "Here is an image:\n[Image attached: image/png, 0.0MB - this provider does not support inline images. Switch to an image-capable model/provider and resend the image.]",
    });
  });

  it("keeps assistant text and tool calls in one block with image fallback when text is empty", () => {
    const input = [
      {
        role: "assistant" as const,
        content: [
          {
            type: "tool_use" as const,
            id: "tool-3",
            name: "fetch_status",
            input: { taskId: "task-7" },
          },
          {
            type: "image" as const,
            mimeType: "image/jpeg",
            data: "AQIDBA==",
          },
        ],
      },
      {
        role: "user" as const,
        content: [{ type: "tool_result" as const, tool_use_id: "tool-3", content: "done" }],
      },
    ];

    const result = toOpenAICompatibleMessages(input);

    expect(result).toHaveLength(2);
    expect(result[0]).toMatchObject({
      role: "assistant",
      tool_calls: [
        {
          id: "tool-3",
          type: "function",
          function: {
            name: "fetch_status",
            arguments: '{"taskId":"task-7"}',
          },
        },
      ],
    });
    expect(result[0].content).toContain("[Image attached: image/jpeg");
    expect(result[1]).toMatchObject({ role: "tool", tool_call_id: "tool-3", content: "done" });
  });

  it("does not emit image_url for assistant messages with text, tool calls, and images", () => {
    const input = [
      {
        role: "assistant" as const,
        content: [
          { type: "text" as const, text: "Reviewing attached screenshot." },
          {
            type: "tool_use" as const,
            id: "tool-4",
            name: "describe_image",
            input: { confidence: 0.95 },
          },
          { type: "image" as const, mimeType: "image/png", data: "AQIDBA==" },
        ],
      },
      {
        role: "user" as const,
        content: [{ type: "tool_result" as const, tool_use_id: "tool-4", content: "done" }],
      },
    ];

    const result = toOpenAICompatibleMessages(input, undefined, { supportsImages: true });

    expect(result).toHaveLength(2);
    expect(result[0]).toMatchObject({
      role: "assistant",
      content:
        "Reviewing attached screenshot.\n[Image attached: image/png, 0.0MB - this provider does not support inline images. Switch to an image-capable model/provider and resend the image.]",
      tool_calls: [
        {
          id: "tool-4",
          type: "function",
          function: {
            name: "describe_image",
            arguments: '{"confidence":0.95}',
          },
        },
      ],
    });
    expect(result[0].content).not.toContain("image_url");
    expect(result[1]).toMatchObject({ role: "tool", tool_call_id: "tool-4", content: "done" });
  });

  it("skips orphaned tool_result when preceding message has no tool_calls (compaction edge case)", () => {
    // After compaction, a user message with tool_result can end up without its preceding
    // assistant (tool_use). OpenAI/Azure reject "tool" messages that don't follow assistant
    // with tool_calls. We must skip orphaned tool_result blocks.
    const input = [
      { role: "user" as const, content: "task context" },
      {
        role: "user" as const,
        content: [{ type: "tool_result" as const, tool_use_id: "call_1", content: "result" }],
      },
    ];

    const result = toOpenAICompatibleMessages(input);

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ role: "user", content: "task context" });
    expect(result.some((m) => m.role === "tool")).toBe(false);
  });

  it("drops unexpected tool_call_id entries from an otherwise valid tool response block", () => {
    const input = [
      {
        role: "assistant" as const,
        content: [
          {
            type: "tool_use" as const,
            id: "call_1",
            name: "search_web",
            input: { query: "status" },
          },
        ],
      },
      {
        role: "user" as const,
        content: [
          { type: "tool_result" as const, tool_use_id: "call_1", content: "ok" },
          { type: "tool_result" as const, tool_use_id: "call_orphan", content: "stale" },
        ],
      },
    ];

    const result = toOpenAICompatibleMessages(input);

    expect(result).toHaveLength(2);
    expect(result[0]).toMatchObject({
      role: "assistant",
      tool_calls: [{ id: "call_1" }],
    });
    expect(result[1]).toMatchObject({
      role: "tool",
      tool_call_id: "call_1",
      content: "ok",
    });
  });

  it("drops standalone raw tool messages left behind by malformed restored history", () => {
    const input = [
      { role: "user", content: "task context" },
      { role: "tool", content: "stale tool output", tool_call_id: "call_orphan" },
    ] as unknown as Parameters<typeof toOpenAICompatibleMessages>[0];

    const result = toOpenAICompatibleMessages(input);

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ role: "user", content: "task context" });
    expect(result.some((m) => m.role === "tool")).toBe(false);
  });

  it("drops incomplete assistant tool batches before provider conversion", () => {
    const input = [
      {
        role: "assistant" as const,
        content: [
          { type: "text" as const, text: "Fetching sources." },
          {
            type: "tool_use" as const,
            id: "call_1",
            name: "web_fetch",
            input: { url: "https://example.com" },
          },
          {
            type: "tool_use" as const,
            id: "call_2",
            name: "web_fetch",
            input: { url: "https://example.org" },
          },
        ],
      },
      {
        role: "user" as const,
        content: [
          { type: "tool_result" as const, tool_use_id: "call_1", content: "only one result" },
        ],
      },
      { role: "assistant" as const, content: "Recovered later." },
    ];

    expect(sanitizeToolCallHistory(input)).toEqual([
      { role: "assistant", content: "Recovered later." },
    ]);
    expect(toOpenAICompatibleMessages(input)).toEqual([
      { role: "assistant", content: "Recovered later." },
    ]);
  });

  it("omits image payload when provider does not support images", () => {
    const input = [
      {
        role: "user" as const,
        content: [
          { type: "text" as const, text: "Here is an image:" },
          { type: "image" as const, mimeType: "image/png", data: "AQIDBA==" },
        ],
      },
    ];

    const result = toOpenAICompatibleMessages(input, undefined, { supportsImages: false });

    expect(result).toHaveLength(1);
    expect(result[0].content).toBe(
      "Here is an image:\n[Image attached: image/png, 0.0MB - this provider does not support inline images. Switch to an image-capable model/provider and resend the image.]",
    );
    expect(result[0].content).not.toContain("image_url");
  });
});

describe("toOpenAICompatibleTools", () => {
  it("can mark functions non-strict for providers with strict schema defaults", () => {
    const result = toOpenAICompatibleTools(
      [
        {
          name: "web_search",
          description: "Search the web",
          input_schema: {
            type: "object",
            properties: {
              query: { type: "string" },
            },
            required: ["query"],
          },
        },
      ],
      { functionStrict: false },
    );

    expect(result[0].function.strict).toBe(false);
  });
});
