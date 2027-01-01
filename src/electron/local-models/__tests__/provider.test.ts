import * as http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LLMRequest } from "../../agent/llm/types";
import type { EngineConnection } from "../engine";
import { LocalModelProvider } from "../provider";

const request = {
  model: "small",
  maxTokens: 100,
  system: "Be brief.",
  messages: [{ role: "user", content: "Hello" }],
} as LLMRequest;
const answer = {
  choices: [{ message: { role: "assistant", content: "Hi" }, finish_reason: "stop" }],
  usage: { prompt_tokens: 3, completion_tokens: 1 },
};

describe("the provider for models on this computer", () => {
  let server: http.Server;
  let failures: number;
  let answers: unknown[];
  const seen: Array<{ url?: string; key?: string; body: Any }> = [];
  const release = vi.fn();
  const crashed = vi.fn(async () => true);
  const use = vi.fn(async (_model: string, _signal?: AbortSignal): Promise<EngineConnection> => ({
    baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`,
    apiKey: "key-of-this-start",
    release,
    crashed,
  }));
  const provider = () => new LocalModelProvider({ model: "small", use });

  beforeEach(async () => {
    vi.clearAllMocks();
    seen.length = 0;
    failures = 0;
    answers = [];
    server = http.createServer(async (incoming, response) => {
      let body = "";
      for await (const chunk of incoming) body += chunk;
      seen.push({
        url: incoming.url,
        key: incoming.headers.authorization,
        body: JSON.parse(body),
      });
      if (failures > 0) {
        failures -= 1;
        return incoming.socket.destroy();
      }
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify(answers.shift() ?? answer));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  });
  afterEach(() => {
    server.closeAllConnections();
    server.close();
  });

  it("starts the model, asks it with the key of this start, and lets it go", async () => {
    const response = await provider().createMessage(request);
    expect(response.content).toEqual([expect.objectContaining({ type: "text", text: "Hi" })]);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({
      url: "/v1/chat/completions",
      key: "Bearer key-of-this-start",
      body: { model: "small" },
    });
    expect(release).toHaveBeenCalledOnce();
  });

  it("sends one system message, because some models refuse a second one", async () => {
    const systemBlocks = [
      { text: "Be brief.", scope: "session", cacheable: true, stableKey: "rules" },
      { text: "It is Friday.", scope: "turn", cacheable: false, stableKey: "day" },
    ] as LLMRequest["systemBlocks"];
    const system = "Be brief.\n\nIt is Friday.";
    await provider().createMessage({ ...request, system, systemBlocks });
    expect(seen[0].body.messages).toEqual([
      { role: "system", content: system },
      { role: "user", content: "Hello" },
    ]);
  });

  it("asks again without thinking when the model only thought", async () => {
    const message = { role: "assistant", content: "", reasoning_content: "One test failed." };
    const onlyThought = { choices: [{ message, finish_reason: "stop" }] };
    answers = [onlyThought];
    const response = await provider().createMessage(request);
    expect(response.content).toEqual([expect.objectContaining({ type: "text", text: "Hi" })]);
    expect(seen.map(({ body }) => body.chat_template_kwargs)).toEqual([
      undefined,
      { enable_thinking: false },
    ]);
    expect(release).toHaveBeenCalledOnce();

    // Once is enough: some models have nothing to say.
    answers = [onlyThought, onlyThought, answer];
    await provider().createMessage(request);
    expect(seen).toHaveLength(4);
  });

  it("asks once more when the server ended by itself", async () => {
    failures = 1;
    await expect(provider().createMessage(request)).resolves.toBeDefined();
    expect(use).toHaveBeenCalledTimes(2);
    expect(release).toHaveBeenCalledTimes(2);
  });

  it("says what may help when it ends again", async () => {
    failures = 2;
    await expect(provider().createMessage(request)).rejects.toThrow("close other apps");
    expect(use).toHaveBeenCalledTimes(2);
  });

  it("does not ask again after another error", async () => {
    failures = 1;
    crashed.mockResolvedValueOnce(false);
    await expect(provider().createMessage(request)).rejects.toThrow();
    expect(use).toHaveBeenCalledOnce();
    expect(release).toHaveBeenCalledOnce();
  });

  it("reports whether the model starts", async () => {
    expect(await provider().testConnection()).toEqual({ success: true });
    use.mockRejectedValueOnce(new Error("not on this computer"));
    expect(await provider().testConnection()).toEqual({
      success: false,
      error: "not on this computer",
    });
  });
});
