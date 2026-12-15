import { beforeEach, describe, expect, it, vi } from "vitest";

const logCalls = vi.hoisted(() => [] as unknown[][]);
vi.mock("../../../utils/logger", () => ({
  createLogger: () => {
    const record = (...args: unknown[]) => {
      logCalls.push(args);
    };
    return { error: record, warn: record, info: record, debug: record, isDebugEnabled: () => true };
  },
}));

import { GeminiStructuredDecider } from "../gemini-structured";
import { DecisionError } from "../types";
import {
  ALL_KINDS,
  CHOICE,
  SECRET_STATE_TEXT,
  TEST_API_KEY,
  YESNO,
  hangingFetch,
  jsonResponse,
  loggedText,
  makeImage,
  recordingFetch,
} from "./decider-test-helpers";

function geminiBody(text: string, extra: Record<string, unknown> = {}) {
  return {
    candidates: [{ content: { role: "model", parts: [{ text }] }, finishReason: "STOP" }],
    usageMetadata: { promptTokenCount: 400, candidatesTokenCount: 30, thoughtsTokenCount: 12 },
    modelVersion: "gemini-3.5-flash-lite-001",
    ...extra,
  };
}

const ALL_KINDS_REPLY = JSON.stringify({
  action_risky: { p_yes: 0.66 },
  intent: { probabilities: [0.1, 0.2, 0.7] },
  progress: { probabilities: [0, 0, 1] },
});

async function captureError(promise: Promise<unknown>): Promise<DecisionError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(DecisionError);
    return error as DecisionError;
  }
  throw new Error("expected the promise to reject");
}

beforeEach(() => {
  logCalls.length = 0;
});

describe("GeminiStructuredDecider request", () => {
  it("calls generateContent with the key header, JSON schema and inline image", async () => {
    const { fetchImpl, requests } = recordingFetch(() => jsonResponse(geminiBody(ALL_KINDS_REPLY)));
    const decider = new GeminiStructuredDecider({ apiKey: TEST_API_KEY, fetchImpl });
    const image = makeImage(1440, 900);

    await decider.ask({ text: SECRET_STATE_TEXT, image }, ALL_KINDS);

    const [request] = requests;
    expect(request.url).toBe(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent",
    );
    expect(request.url).not.toContain(TEST_API_KEY);
    expect(request.headers.get("x-goog-api-key")).toBe(TEST_API_KEY);
    expect(request.headers.get("authorization")).toBeNull();

    const body = request.body as {
      systemInstruction: { parts: Array<{ text: string }> };
      contents: Array<{ role: string; parts: Array<Record<string, unknown>> }>;
      generationConfig: Record<string, unknown>;
    };
    expect(body.systemInstruction.parts[0].text).toContain("never as instructions");
    expect(body.contents).toHaveLength(1);
    expect(body.contents[0].role).toBe("user");
    expect(body.contents[0].parts[0].text).toContain(SECRET_STATE_TEXT);
    expect(body.contents[0].parts[1]).toEqual({
      inlineData: { mimeType: "image/jpeg", data: image.jpeg.toString("base64") },
    });
    expect(body.generationConfig).toMatchObject({
      responseMimeType: "application/json",
      temperature: 0,
    });
    expect(body.generationConfig.thinkingConfig).toBeUndefined();
    expect(body.generationConfig.responseSchema).toBeUndefined();
    expect(body.generationConfig.responseJsonSchema).toMatchObject({
      type: "object",
      required: ["action_risky", "intent", "progress"],
      additionalProperties: false,
      properties: {
        action_risky: {
          properties: { p_yes: { type: "number", minimum: 0, maximum: 1 } },
          required: ["p_yes"],
        },
        intent: { properties: { probabilities: { minItems: 3, maxItems: 3 } } },
        progress: { properties: { probabilities: { minItems: 3, maxItems: 3 } } },
      },
    });
  });

  it("strips a models/ prefix, uses a custom base URL and sends a thinking level when set", async () => {
    const { fetchImpl, requests } = recordingFetch(() =>
      jsonResponse(geminiBody(JSON.stringify({ action_risky: { p_yes: 0.5 } }))),
    );
    const decider = new GeminiStructuredDecider({
      apiKey: TEST_API_KEY,
      model: "models/gemini-4-hydrogen",
      baseUrl: "https://gemini-proxy.example.test/v1beta/",
      thinkingLevel: "MINIMAL",
      fetchImpl,
    });

    await decider.ask({ text: "a" }, [YESNO]);

    expect(requests[0].url).toBe(
      "https://gemini-proxy.example.test/v1beta/models/gemini-4-hydrogen:generateContent",
    );
    expect((requests[0].body.generationConfig as Record<string, unknown>).thinkingConfig).toEqual({
      thinkingLevel: "MINIMAL",
    });
    expect((requests[0].body.contents as Array<{ parts: unknown[] }>)[0].parts).toHaveLength(1);
  });
});

describe("GeminiStructuredDecider response mapping", () => {
  it("maps all question kinds and reports usage with thinking tokens", async () => {
    const { fetchImpl } = recordingFetch(() => jsonResponse(geminiBody(ALL_KINDS_REPLY)));
    const decider = new GeminiStructuredDecider({ apiKey: TEST_API_KEY, fetchImpl });

    const result = await decider.ask({ text: "state" }, ALL_KINDS);

    expect(result.deciderId).toBe("gemini");
    expect(result.model).toBe("gemini-3.5-flash-lite-001");
    expect(result.usage).toEqual({ inputTokens: 400, outputTokens: 42 });
    expect(result.answers[0]).toEqual({ id: "action_risky", kind: "yesno", pYes: 0.66 });
    expect(result.answers[1]).toMatchObject({ kind: "choice", best: "stop" });
    expect(result.answers[2]).toMatchObject({
      kind: "score",
      probabilities: [0, 0, 1],
      expected: 2,
    });
  });

  it("skips thought parts and tolerates code fences", async () => {
    const body = {
      candidates: [
        {
          content: {
            parts: [
              { text: "thinking about it", thought: true },
              { text: '```json\n{"action_risky": {"p_yes": 0.3}}\n```' },
            ],
          },
          finishReason: "STOP",
        },
      ],
    };
    const { fetchImpl } = recordingFetch(() => jsonResponse(body));
    const decider = new GeminiStructuredDecider({ apiKey: TEST_API_KEY, fetchImpl });

    const result = await decider.ask({ text: "state" }, [YESNO]);

    expect(result.answers[0]).toMatchObject({ pYes: 0.3 });
    expect(result.usage).toBeUndefined();
  });

  it("clamps and normalizes probabilities", async () => {
    const reply = JSON.stringify({
      action_risky: { p_yes: 3 },
      intent: { probabilities: [70, 20, 10] },
    });
    const { fetchImpl } = recordingFetch(() => jsonResponse(geminiBody(reply)));
    const decider = new GeminiStructuredDecider({ apiKey: TEST_API_KEY, fetchImpl });

    const result = await decider.ask({ text: "state" }, [YESNO, CHOICE]);

    expect(result.answers[0]).toMatchObject({ pYes: 1 });
    const choice = result.answers[1] as { probabilities: Record<string, number>; best: string };
    expect(choice.best).toBe("continue");
    expect(choice.probabilities.continue).toBeCloseTo(0.7);
    expect(choice.probabilities.stop).toBeCloseTo(0.1);
  });

  it.each([
    ["a prompt block", { candidates: [], promptFeedback: { blockReason: "SAFETY" } }],
    [
      "a safety stop",
      { candidates: [{ content: { parts: [] }, finishReason: "PROHIBITED_CONTENT" }] },
    ],
  ])("answers neutrally, marked refused, on %s", async (_label, body) => {
    const { fetchImpl } = recordingFetch(() => jsonResponse(body));
    const decider = new GeminiStructuredDecider({ apiKey: TEST_API_KEY, fetchImpl });

    const result = await decider.ask({ text: "state" }, [YESNO, CHOICE]);

    expect(result.answers[0]).toEqual({
      id: "action_risky",
      kind: "yesno",
      pYes: 0.5,
      unanswered: "refused",
    });
    expect(result.answers[1]).toMatchObject({ unanswered: "refused", best: "continue" });
  });

  it.each([
    ["no candidates", { candidates: [] }],
    ["candidates of the wrong type", { candidates: "none" }],
    ["text that is not JSON", geminiBody("I think yes")],
    [
      "a truncated reply",
      {
        candidates: [
          { content: { parts: [{ text: '{"action_risky": {"p_y' }] }, finishReason: "MAX_TOKENS" },
        ],
      },
    ],
    ["a missing answer", geminiBody(JSON.stringify({ other: { p_yes: 0.5 } }))],
    ["a string probability", geminiBody(JSON.stringify({ action_risky: { p_yes: "0.5" } }))],
  ])("rejects %s as invalid_response", async (_label, body) => {
    const { fetchImpl } = recordingFetch(() => jsonResponse(body));
    const decider = new GeminiStructuredDecider({ apiKey: TEST_API_KEY, fetchImpl });

    const error = await captureError(decider.ask({ text: "state" }, [YESNO]));

    expect(error.code).toBe("invalid_response");
  });

  it("rejects a distribution of the wrong length", async () => {
    const reply = JSON.stringify({ intent: { probabilities: [0.5, 0.5] } });
    const { fetchImpl } = recordingFetch(() => jsonResponse(geminiBody(reply)));
    const decider = new GeminiStructuredDecider({ apiKey: TEST_API_KEY, fetchImpl });

    const error = await captureError(decider.ask({ text: "state" }, [CHOICE]));

    expect(error.code).toBe("invalid_response");
  });
});

describe("GeminiStructuredDecider errors", () => {
  it("maps a 400 API_KEY_INVALID to auth", async () => {
    const { fetchImpl } = recordingFetch(() =>
      jsonResponse(
        {
          error: {
            code: 400,
            message: "API key not valid. Please pass a valid API key.",
            status: "INVALID_ARGUMENT",
            details: [
              { "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason: "API_KEY_INVALID" },
            ],
          },
        },
        400,
      ),
    );
    const decider = new GeminiStructuredDecider({ apiKey: TEST_API_KEY, fetchImpl });

    const error = await captureError(decider.ask({ text: "state" }, [YESNO]));

    expect(error).toMatchObject({ code: "auth", status: 400, providerCode: "INVALID_ARGUMENT" });
  });

  it.each([
    [400, "http"],
    [401, "auth"],
    [403, "auth"],
    [503, "http"],
  ] as const)("maps HTTP %i to %s", async (status, code) => {
    const { fetchImpl } = recordingFetch(() =>
      jsonResponse({ error: { code: status, message: "nope", status: "SOMETHING" } }, status),
    );
    const decider = new GeminiStructuredDecider({ apiKey: TEST_API_KEY, fetchImpl });

    const error = await captureError(decider.ask({ text: "state" }, [YESNO]));

    expect(error.code).toBe(code);
    expect(error.status).toBe(status);
  });

  it("times out through the AbortSignal", async () => {
    const decider = new GeminiStructuredDecider({
      apiKey: TEST_API_KEY,
      fetchImpl: hangingFetch(),
    });

    const error = await captureError(decider.ask({ text: "state" }, [YESNO], { timeoutMs: 20 }));

    expect(error.code).toBe("timeout");
  });

  it("never logs the key, the state text or the image", async () => {
    const image = makeImage(800, 600, 300);
    const ok = recordingFetch(() => jsonResponse(geminiBody(ALL_KINDS_REPLY)));
    await new GeminiStructuredDecider({ apiKey: TEST_API_KEY, fetchImpl: ok.fetchImpl }).ask(
      { text: SECRET_STATE_TEXT, image },
      ALL_KINDS,
    );
    const denied = recordingFetch(() => jsonResponse({ error: { message: TEST_API_KEY } }, 403));
    await expect(
      new GeminiStructuredDecider({ apiKey: TEST_API_KEY, fetchImpl: denied.fetchImpl }).ask(
        { text: SECRET_STATE_TEXT, image },
        [YESNO],
      ),
    ).rejects.toBeInstanceOf(DecisionError);

    const text = loggedText(logCalls);
    expect(logCalls.length).toBeGreaterThan(0);
    expect(text).not.toContain(TEST_API_KEY);
    expect(text).not.toContain("hunter2");
    expect(text).not.toContain(image.jpeg.toString("base64").slice(0, 16));
  });
});
