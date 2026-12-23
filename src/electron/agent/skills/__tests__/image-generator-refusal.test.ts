import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readBuiltInProviderRefusal } from "../../llm/provider-outcome";
import { ImageGenerator, type ImageProvider } from "../image-generator";

const settings = vi.hoisted(() => vi.fn());
vi.mock("../../llm/provider-factory", () => ({
  LLMProviderFactory: { loadSettings: settings },
}));

describe("image provider refusal", () => {
  const privateText = "private refusal 503 service unavailable";
  const prompt = "draw a poster for the private launch";
  let directory: string;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "image-refusal-"));
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    rmSync(directory, { recursive: true, force: true });
  });

  const run = async (provider: ImageProvider, payload: unknown, status: number, count = 1) => {
    settings.mockReturnValue({
      imageGeneration: {
        defaultProvider: provider,
        backupProvider: provider === "openai" ? "gemini" : "openai",
      },
      openai: { apiKey: "test-openai" },
      gemini: { apiKey: "test-gemini" },
      azure: {
        apiKey: "test-azure",
        endpoint: "https://example.openai.azure.com",
        deployments: ["gpt-image-2", "gpt-image-1.5"],
      },
      openrouter: { apiKey: "test-openrouter" },
    });
    const calls: string[] = [];
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      if (init?.method !== "POST") return Response.json({ data: [] });
      calls.push(url);
      return Response.json(payload, { status });
    });
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const onProgress = vi.fn();
    const result = await new ImageGenerator({
      path: directory,
      permissions: { read: true, write: true, network: true },
    } as Any).generate({ prompt, numberOfImages: count, filename: "poster", onProgress });
    return {
      calls,
      result,
      publicOutput: JSON.stringify([
        log.mock.calls,
        errors.mock.calls,
        onProgress.mock.calls,
        result,
      ]),
    };
  };

  it.each([
    ["gemini", { error: { code: "content_filter", message: privateText } }],
    ["openai", { error: { code: "content_policy_violation", message: privateText } }],
    [
      "azure",
      { error: { innererror: { code: "ResponsibleAIPolicyViolation" }, message: privateText } },
    ],
    ["openrouter", { error: { code: "content_filter", message: privateText } }],
  ] as const)("keeps %s structured blocks out of fallback and logs", async (provider, response) => {
    const { calls, result, publicOutput } = await run(provider, response, 400);
    expect(result).toMatchObject({ provider, success: false, images: [], providerStop: "refusal" });
    expect(readBuiltInProviderRefusal(result)?.providerStop).toBe("refusal");
    expect(calls).toHaveLength(1);
    expect(publicOutput).not.toContain(privateText);
    expect(publicOutput).not.toContain(prompt);
    expect(publicOutput).not.toContain("image_generation_fallback");
  });

  it.each([
    ["prompt", { promptFeedback: { blockReason: "SAFETY", blockReasonMessage: privateText } }],
    [
      "response",
      {
        candidates: [
          {
            finishReason: "IMAGE_SAFETY",
            content: {
              parts: [
                {
                  inlineData: {
                    data: Buffer.from("preview").toString("base64"),
                    mimeType: "image/png",
                  },
                },
                { text: privateText },
              ],
            },
          },
        ],
      },
    ],
  ] as const)("stops a Gemini batch at the first %s block", async (providerBlock, response) => {
    const { calls, result, publicOutput } = await run("gemini", response, 200, 3);
    expect(calls).toHaveLength(1);
    expect(result).toMatchObject({ success: false, images: [], providerStop: "refusal" });
    expect(readBuiltInProviderRefusal(result)).toMatchObject({ providerBlock });
    expect(publicOutput).not.toContain(privateText);
    expect(publicOutput).not.toContain(prompt);
    expect(readdirSync(directory)).toEqual([]);
  });

  it.each([
    ["insufficient_quota", "Quota exhausted."],
    ["unsupported_value", "Unsupported size."],
    ["invalid_request_error", "Explain “content_filter” in the guide."],
  ])("keeps %s distinct from a refusal", async (code, message) => {
    const { result } = await run("openai", { error: { code, message } }, 400);
    expect(result).toMatchObject({ success: false, error: message });
    expect(readBuiltInProviderRefusal(result)).toBeUndefined();
    expect(result.providerStop).toBeUndefined();
  });
});
