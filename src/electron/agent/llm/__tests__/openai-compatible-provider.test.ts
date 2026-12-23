import { afterEach, describe, expect, it, vi } from "vitest";

import { OpenAICompatibleProvider } from "../openai-compatible-provider";
import { resetTextToolCallFallbackStatsForTests } from "../text-tool-call-parser";
import { clearNativeToolSupportCacheForTests } from "../text-tool-protocol";
import type { LLMProviderType, LLMRequest, LLMTool } from "../types";

const mcpName = "google-workspace.calendar_events_list";
const safeName = "google-workspace_calendar_events_list";

function tool(name: string): LLMTool {
  return { name, description: "Fixture tool", input_schema: { type: "object", properties: {} } };
}

function completion(message: Record<string, unknown>, finishReason: string): Response {
  return {
    ok: true,
    status: 200,
    statusText: "OK",
    json: vi.fn().mockResolvedValue({
      choices: [{ message: { role: "assistant", ...message }, finish_reason: finishReason }],
      usage: { prompt_tokens: 10, completion_tokens: 5 },
    }),
  } as unknown as Response;
}

function provider(type: LLMProviderType, baseUrl: string) {
  return new OpenAICompatibleProvider({
    type,
    providerName: type,
    apiKey: "test-key",
    baseUrl,
    defaultModel: "test-model",
  });
}

function requestBodies(fetchMock: ReturnType<typeof vi.fn>): Array<Record<string, Any>> {
  return fetchMock.mock.calls.map(([, init]) => JSON.parse(String((init as RequestInit).body)));
}

const request: LLMRequest = {
  model: "test-model",
  maxTokens: 256,
  system: "system",
  tools: [tool(mcpName), tool("read_file")],
  messages: [
    { role: "user", content: "What is on my calendar today?" },
    { role: "assistant", content: [{ type: "tool_use", id: "call_1", name: mcpName, input: {} }] },
    { role: "user", content: [{ type: "tool_result", tool_use_id: "call_1", content: "[]" }] },
  ],
};

describe("OpenAICompatibleProvider tool names", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    clearNativeToolSupportCacheForTests();
    resetTextToolCallFallbackStatsForTests();
  });

  it("keeps an Atomic Chat refusal when the provider omits assistant content", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(completion({ refusal: "sensitive" }, "content_filter"));
    vi.stubGlobal("fetch", fetchMock);
    await expect(
      provider("atomic-chat", "http://127.0.0.1:8080/v1").createMessage(request),
    ).resolves.toMatchObject({ stopReason: "refusal", content: [] });
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("sends dotted MCP tool names under a safe alias and maps native tool calls back", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const fetchMock = vi.fn().mockResolvedValue(
      completion(
        {
          content: null,
          tool_calls: [
            { id: "call_2", type: "function", function: { name: safeName, arguments: "{}" } },
          ],
        },
        "tool_calls",
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const response = await provider("groq", "https://api.example.com/v1").createMessage(request);

    const [body] = requestBodies(fetchMock);
    expect(body.tools.map((item: Any) => item.function.name)).toEqual([safeName, "read_file"]);
    expect(body.messages).toContainEqual(
      expect.objectContaining({
        role: "assistant",
        tool_calls: [
          expect.objectContaining({ function: expect.objectContaining({ name: safeName }) }),
        ],
      }),
    );
    expect(JSON.stringify(body)).not.toContain(mcpName);
    expect(response.content).toEqual([
      { type: "tool_use", id: "call_2", name: mcpName, input: {} },
    ]);
  });

  it("keeps the alias on a text-protocol retry and maps the tool call back", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 400,
        json: async () => ({ error: { message: "This model does not support tools" } }),
      })
      .mockResolvedValueOnce(
        completion(
          { content: `<tool_call>{"name": "${safeName}", "arguments": {}}</tool_call>` },
          "stop",
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    const response = await provider("mlx", "http://localhost:8080/v1").createMessage(request);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [nativeRequest, textRequest] = requestBodies(fetchMock);
    expect(nativeRequest.tools[0].function.name).toBe(safeName);
    expect(textRequest).not.toHaveProperty("tools");
    expect(textRequest.messages[0].content).toContain(`- ${safeName}:`);
    expect(response.content).toEqual([
      expect.objectContaining({ type: "tool_use", name: mcpName, input: {} }),
    ]);
  });
});
