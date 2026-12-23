import { describe, expect, it, vi } from "vitest";
import { AzureOpenAIProvider } from "../azure-openai-provider";
import { classifyProviderError } from "../provider-error-classifier";

function provider() {
  return Object.create(AzureOpenAIProvider.prototype) as Any;
}

function events(payloads: unknown[]) {
  return new Response(payloads.map((payload) => `data: ${JSON.stringify(payload)}\n\n`).join(""), {
    headers: { "content-type": "text/event-stream" },
  });
}

describe("Azure stream failure boundaries", () => {
  it.each(["chat", "responses"])(
    "keeps valid siblings and rejects missing metadata on completed %s streams",
    async (format) => {
      const calls = [
        { id: "missing-name", name: undefined },
        { id: undefined, name: "write_file" },
        { id: "valid", name: "read_file" },
      ];
      const result =
        format === "chat"
          ? await provider().fromChatCompletionsStreamResponse(
              events([
                {
                  choices: [
                    {
                      delta: {
                        tool_calls: calls.map(({ id, name }, index) => ({
                          index,
                          id,
                          type: "function",
                          function: { name, arguments: "{}" },
                        })),
                      },
                      finish_reason: "tool_calls",
                    },
                  ],
                },
              ]),
              {},
              Date.now(),
            )
          : await provider().fromResponsesStreamResponse(
              events([
                ...calls.map(({ id, name }, index) => ({
                  type: "response.output_item.done",
                  output_index: index,
                  item: { type: "function_call", call_id: id, name, arguments: "{}" },
                })),
                { type: "response.completed" },
              ]),
              {},
              Date.now(),
            );
      expect(result.stopReason).toBe("tool_use");
      expect(result.content).toEqual([
        expect.objectContaining({
          id: "missing-name",
          inputError: expect.objectContaining({ code: "invalid_shape" }),
        }),
        expect.objectContaining({
          id: expect.stringMatching(/^rejected_/),
          inputError: expect.objectContaining({ code: "invalid_shape" }),
        }),
        { type: "tool_use", id: "valid", name: "read_file", input: {} },
      ]);
    },
  );

  const interruptedChat = (finish_reason: string) =>
    provider().fromChatCompletionsStreamResponse(
      events([
        {
          choices: [
            {
              delta: {
                content: "Partial",
                tool_calls: [
                  {
                    index: 0,
                    id: "call",
                    type: "function",
                    function: { name: "write_file", arguments: "{}" },
                  },
                ],
              },
              finish_reason,
            },
          ],
        },
      ]),
      {},
      Date.now(),
    );

  it("does not dispatch a tool call from an aborted chat stream", async () => {
    await expect(interruptedChat("aborted")).resolves.toMatchObject({
      stopReason: "max_tokens",
      content: [{ type: "text", text: "Partial" }],
    });
  });

  it("raises a retryable overload when a chat stream runs out of capacity", async () => {
    const error = await interruptedChat("insufficient_system_resource").catch(
      (caught: unknown) => caught,
    );
    expect(classifyProviderError(error)).toMatchObject({ reason: "overloaded", retryable: true });
  });

  it("does not revive an incomplete item when a completion event omits its envelope", async () => {
    const item = {
      type: "function_call",
      call_id: "write",
      name: "write_file",
      arguments: "{}",
      status: "incomplete",
    };
    const result = await provider().fromResponsesStreamResponse(
      events([{ type: "response.output_item.done", item }, { type: "response.completed" }]),
      {},
      Date.now(),
    );
    expect(result).toMatchObject({ stopReason: "malformed", content: [] });
  });
  it("does not expose text from a failed response with a structured refusal", () => {
    expect(() =>
      provider().fromResponsesApiResponse({
        status: "failed",
        error: { code: "content_filter" },
        output_text: "private text",
      }),
    ).toThrow(expect.objectContaining({ code: "model_refusal", retryable: false }));
  });

  it("does not dispatch on sparse incomplete events with a function call", async () => {
    const item = { type: "function_call", call_id: "write", name: "write_file", arguments: "{}" };
    const result = await provider().fromResponsesStreamResponse(
      events([
        { type: "response.output_item.done", item },
        { type: "response.incomplete", response: { output: [item] } },
      ]),
      {},
      Date.now(),
    );
    expect(result.stopReason).toBe("max_tokens");
    expect(result.content.some((block: Any) => block.type === "tool_use")).toBe(false);
  });

  it("does not keep a valid sibling of an explicitly incomplete function call", () => {
    const item = { type: "function_call", call_id: "write", name: "write_file", arguments: "{}" };
    expect(
      provider().fromResponsesApiResponse({
        status: "completed",
        output: [item, { ...item, call_id: "other", status: "in_progress" }],
      }),
    ).toMatchObject({ stopReason: "malformed", content: [] });
  });
  it("does not expose a Responses function call from an incomplete response", () => {
    const result = provider().fromResponsesApiResponse({
      status: "incomplete",
      incomplete_details: { reason: "max_output_tokens" },
      output: [
        {
          type: "function_call",
          call_id: "write",
          name: "write_file",
          arguments: '{"path":"file.txt"}',
        },
      ],
    });
    expect(result.stopReason).toBe("max_tokens");
    expect(result.content).toEqual([]);
  });

  it("does not expose a filtered or incomplete function-call item", () => {
    const result = provider().fromResponsesApiResponse({
      status: "completed",
      output: [
        {
          type: "function_call",
          status: "incomplete",
          call_id: "write",
          name: "write_file",
          arguments: '{"path":"file.txt"}',
        },
      ],
    });
    expect(result.stopReason).toBe("malformed");
    expect(result.content).toEqual([]);
  });

  it("does not expose a function call alongside a Responses refusal", () => {
    const result = provider().fromResponsesApiResponse({
      status: "completed",
      output: [
        {
          type: "message",
          content: [{ type: "refusal", refusal: "cannot comply" }],
        },
        {
          type: "function_call",
          call_id: "write",
          name: "write_file",
          arguments: '{"path":"file.txt"}',
        },
      ],
    });
    expect(result.stopReason).toBe("refusal");
    expect(result.content.some((block: Any) => block.type === "tool_use")).toBe(false);
  });

  it("does not expose an in-progress function-call item at a terminal response", () => {
    const result = provider().fromResponsesApiResponse({
      status: "completed",
      output: [
        {
          type: "function_call",
          status: "in_progress",
          call_id: "write",
          name: "write_file",
          arguments: '{"path":"file.txt"}',
        },
      ],
    });
    expect(result.stopReason).toBe("malformed");
    expect(result.content.some((block: Any) => block.type === "tool_use")).toBe(false);
  });

  it("keeps a completed Responses function call executable", () => {
    const result = provider().fromResponsesApiResponse({
      status: "completed",
      output: [
        {
          type: "function_call",
          status: "completed",
          call_id: "write",
          name: "write_file",
          arguments: '{"path":"file.txt"}',
        },
      ],
    });
    expect(result.stopReason).toBe("tool_use");
    expect(result.content).toEqual([
      {
        type: "tool_use",
        id: "write",
        name: "write_file",
        input: { path: "file.txt" },
      },
    ]);
  });

  it("rejects a Chat Completions stream that only sends DONE", async () => {
    await expect(
      provider().fromChatCompletionsStreamResponse(
        new Response("data: [DONE]\n\n"),
        {},
        Date.now(),
      ),
    ).rejects.toThrow("without a terminal response");
  });

  it.each([
    { delta: { refusal: "private refusal", content: "private refusal" } },
    { delta: { content: [{ type: "refusal", refusal: "private refusal" }] } },
    { message: { refusal: "private refusal" } },
    { finish_reason: "refusal" },
  ])("closes Chat Completions on refusal before a disconnect", async (choice) => {
    const cancel = vi.fn();
    const onStreamProgress = vi.fn();
    const body = new ReadableStream(
      {
        start(controller) {
          const event = JSON.stringify({ choices: [choice] });
          controller.enqueue(new TextEncoder().encode("data: " + event + "\n\n"));
        },
        pull(controller) {
          controller.error(new Error("network timeout"));
        },
        cancel,
      },
      { highWaterMark: 0 },
    );
    const result = await provider().fromChatCompletionsStreamResponse(
      new Response(body),
      { onStreamProgress },
      Date.now(),
    );
    expect(result).toMatchObject({
      stopReason: "refusal",
      providerStopReason: "refusal",
      content: [],
    });
    expect(onStreamProgress).not.toHaveBeenCalled();
    expect(cancel).toHaveBeenCalledOnce();
  });

  it.each(["length", "content_filter"] as const)(
    "does not expose valid-argument tools for Chat finish_reason %s",
    async (finish_reason) => {
      const response = events([
        {
          choices: [
            {
              delta: {
                tool_calls: [
                  {
                    index: 0,
                    id: "write",
                    function: { name: "write_file", arguments: '{"path":"file.txt"}' },
                  },
                ],
              },
              finish_reason,
            },
          ],
        },
      ]);
      const result = await provider().fromChatCompletionsStreamResponse(response, {}, Date.now());
      expect(result.stopReason).toBe(finish_reason === "length" ? "max_tokens" : "refusal");
      expect(result.content.some((block: Any) => block.type === "tool_use")).toBe(false);
    },
  );

  it.each([
    { type: "response.failed", response: { error: { message: "generation failed" } } },
    { type: "error", message: "generation failed" },
  ])("rejects a failed response after a complete partial tool call: $type", async (failure) => {
    const response = events([
      {
        type: "response.output_item.done",
        output_index: 0,
        item: {
          type: "function_call",
          call_id: "write",
          name: "write_file",
          arguments: '{"path":"file.txt","content":"partial"}',
        },
      },
      failure,
    ]);
    await expect(provider().fromResponsesStreamResponse(response, {}, Date.now())).rejects.toThrow(
      "generation failed",
    );
  });

  it("rejects a Chat Completions error after streamed text", async () => {
    const response = events([
      { choices: [{ delta: { content: "partial answer" }, finish_reason: null }] },
      { error: { message: "generation failed" } },
    ]);
    await expect(
      provider().fromChatCompletionsStreamResponse(response, {}, Date.now()),
    ).rejects.toThrow("generation failed");
  });

  it("does not consider output-item completion or DONE a completed Responses generation", async () => {
    const body =
      'data: {"type":"response.output_item.done","output_index":0,"item":{"type":"function_call","call_id":"write","name":"write_file","arguments":"{}"}}\n\ndata: [DONE]\n\n';
    await expect(
      provider().fromResponsesStreamResponse(new Response(body), {}, Date.now()),
    ).rejects.toThrow("without a terminal response");
  });

  it("keeps partial UTF-8 bytes isolated between concurrent provider streams", async () => {
    const encoder = new TextEncoder();
    let firstController!: ReadableStreamDefaultController<Uint8Array>;
    const first = new ReadableStream<Uint8Array>({
      start(controller) {
        firstController = controller;
      },
    });
    const firstEvents: string[] = [];
    const firstParse = provider().consumeSseEvents(new Response(first), (event: string) =>
      firstEvents.push(event),
    );
    firstController.enqueue(encoder.encode('data: {"text":"'));
    firstController.enqueue(new Uint8Array([0xe2, 0x82]));
    // Let stream A retain an incomplete Euro character before stream B reads.
    await new Promise((resolve) => setTimeout(resolve, 0));
    const secondEvents: string[] = [];
    await provider().consumeSseEvents(events([{ text: "stream B" }]), (event: string) =>
      secondEvents.push(event),
    );
    firstController.enqueue(new Uint8Array([0xac]));
    firstController.enqueue(encoder.encode('"}\n\n'));
    firstController.close();
    await firstParse;
    expect(firstEvents).toEqual(['{"text":"€"}']);
    expect(secondEvents).toEqual(['{"text":"stream B"}']);
  });
});
