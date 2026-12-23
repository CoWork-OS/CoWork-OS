import { describe, expect, it, vi } from "vitest";
import { XAIProvider } from "../xai-provider";

const call = { type: "function_call", call_id: "id-1", name: "write_file", arguments: "{}" };
const answer = {
  type: "message",
  content: [{ type: "output_text", text: "PDF is not supported." }],
};
const declined = { type: "refusal", refusal: "private rejection" };
const usage = { input_tokens: 18, output_tokens: 9 };

function request(response: unknown) {
  const provider = new XAIProvider({
    type: "xai-oauth",
    model: "grok-4.3",
    xaiAccessToken: "fixture",
    xaiRefreshToken: "fixture",
    xaiTokenExpiresAt: Date.now() + 3_600_000,
  });
  const create = vi.fn().mockResolvedValue(response);
  Object.assign(provider, { responsesClient: async () => ({ responses: { create } }) });
  return provider.createMessage({
    model: "grok-4.3",
    maxTokens: 256,
    system: "",
    messages: [{ role: "user", content: "Hi" }],
  });
}

describe("xAI OAuth Responses outcomes", () => {
  it.each([
    { reason: "refusal", response: { output: [declined] } },
    {
      reason: "refusal",
      response: { output: [call, answer, { type: "message", content: [declined] }] },
    },
    {
      reason: "content_filter",
      response: {
        status: "incomplete",
        incomplete_details: { reason: "content_filter" },
        output: [answer, call],
      },
    },
  ])("discards all output when the provider marks $reason", async ({ reason, response }) => {
    const result = await request({ ...response, usage });
    expect(result).toMatchObject({
      stopReason: "refusal",
      providerStopReason: reason,
      content: [],
      usage: { inputTokens: 18, outputTokens: 9 },
    });
    expect(JSON.stringify(result)).not.toContain("private rejection");
  });

  it("preserves partial text without an unfinished tool call", async () => {
    await expect(
      request({
        status: "incomplete",
        incomplete_details: { reason: "max_output_tokens" },
        output: [call, answer],
      }),
    ).resolves.toMatchObject({
      stopReason: "max_tokens",
      content: [{ type: "text", text: "PDF is not supported." }],
    });
  });

  it.each([
    { status: "failed", output: [call] },
    { status: "completed", output: [{ ...call, name: "" }] },
    { status: "completed", output: [{ ...call, call_id: "" }] },
    { status: "completed", output: [{ ...call, status: "incomplete" }] },
  ])("never dispatches a failed or incomplete call %#", async (response) => {
    await expect(request(response)).resolves.toMatchObject({
      stopReason: "malformed",
      content: [],
    });
  });

  it("recognizes a typed error even with a populated output", async () => {
    await expect(
      request({ status: "failed", error: { code: "content_filter" }, output: [call] }),
    ).rejects.toMatchObject({ code: "model_refusal", retryable: false });
  });

  it("isolates bad metadata from valid siblings in a completed Responses batch", async () => {
    const result = await request({
      status: "completed",
      output: [{ ...call, call_id: "no-name", name: "" }, call, { ...call, call_id: "" }],
    });
    expect(result.stopReason).toBe("tool_use");
    expect(result.content).toEqual([
      expect.objectContaining({
        id: "no-name",
        inputError: expect.objectContaining({ code: "invalid_shape" }),
      }),
      { type: "tool_use", id: "id-1", name: "write_file", input: {} },
      expect.objectContaining({
        id: expect.stringMatching(/^rejected_/),
        inputError: expect.objectContaining({ code: "invalid_shape" }),
      }),
    ]);
  });

  it("retains normal text and valid function calls", async () => {
    await expect(request({ status: "completed", output: [answer] })).resolves.toMatchObject({
      stopReason: "end_turn",
      content: [{ type: "text", text: "PDF is not supported." }],
    });
    await expect(request({ status: "completed", output: [call] })).resolves.toMatchObject({
      stopReason: "tool_use",
      content: [{ type: "tool_use", id: "id-1", name: "write_file", input: {} }],
    });
  });
});
