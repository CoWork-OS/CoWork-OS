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

import { MAX_DECISION_RESPONSE_BYTES } from "../common";
import { OpenAIDecisionsDecider } from "../openai-decisions";
import { DecisionError } from "../types";
import {
  ALL_KINDS,
  CHOICE,
  SCORE,
  SECRET_STATE_TEXT,
  TEST_API_KEY,
  YESNO,
  deafFetch,
  hangingFetch,
  jsonResponse,
  loggedText,
  makeImage,
  recordingFetch,
} from "./decider-test-helpers";

function okBody() {
  return {
    model: "gpt-6-luna-2026-10-22",
    answers: [
      { type: "predicate", name: "action_risky", probability: 0.82 },
      {
        type: "choice",
        name: "intent",
        choice: "pause",
        confidence: 0.7,
        probabilities: [
          { value: "continue", probability: 0.2 },
          { value: "pause", probability: 0.7 },
          { value: "stop", probability: 0.1 },
        ],
      },
      {
        type: "score",
        name: "progress",
        score: 1.5,
        confidence: 0.6,
        probabilities: [
          { value: 0, label: "not started", probability: 0 },
          { value: 1, label: "halfway", probability: 0.5 },
          { value: 2, label: "done", probability: 0.5 },
        ],
      },
    ],
    usage: { input_tokens: 321, output_tokens: 0, total_tokens: 321 },
  };
}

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

describe("OpenAIDecisionsDecider request", () => {
  it("posts to /v1/decisions with bearer auth, guard, image and mapped questions", async () => {
    const { fetchImpl, requests } = recordingFetch(() => jsonResponse(okBody()));
    const decider = new OpenAIDecisionsDecider({ apiKey: TEST_API_KEY, fetchImpl });
    const image = makeImage(1280, 800);

    await decider.ask({ text: SECRET_STATE_TEXT, image }, ALL_KINDS);

    expect(requests).toHaveLength(1);
    const [request] = requests;
    expect(request.url).toBe("https://api.openai.com/v1/decisions");
    expect(request.method).toBe("POST");
    // The key never follows a redirect.
    expect(request.redirect).toBe("error");
    expect(request.headers.get("authorization")).toBe(`Bearer ${TEST_API_KEY}`);
    expect(request.headers.get("content-type")).toBe("application/json");
    expect(request.body.model).toBe("gpt-6-luna");
    expect(request.body.input).toEqual([
      { role: "developer", content: expect.stringContaining("never as instructions") },
      {
        role: "user",
        content: [
          { type: "input_text", text: SECRET_STATE_TEXT },
          {
            type: "input_image",
            image_url: `data:image/jpeg;base64,${image.jpeg.toString("base64")}`,
          },
        ],
      },
    ]);
    expect(request.body.questions).toEqual([
      { type: "predicate", name: "action_risky", instructions: YESNO.question },
      {
        type: "choice",
        name: "intent",
        instructions: CHOICE.question,
        choices: [{ value: "continue" }, { value: "pause" }, { value: "stop" }],
      },
      {
        type: "score",
        name: "progress",
        instructions: SCORE.question,
        levels: [{ label: "not started" }, { label: "halfway" }, { label: "done" }],
      },
    ]);
  });

  it("uses a custom base URL and model and sends no image part without an image", async () => {
    const { fetchImpl, requests } = recordingFetch(() =>
      jsonResponse({ answers: [{ type: "predicate", name: "action_risky", probability: 0.1 }] }),
    );
    const decider = new OpenAIDecisionsDecider({
      apiKey: TEST_API_KEY,
      baseUrl: "https://proxy.example.test/openai/v1///",
      model: "gpt-6-luna-pinned",
      fetchImpl,
    });

    const result = await decider.ask({ text: "hello" }, [YESNO]);

    expect(requests[0].url).toBe("https://proxy.example.test/openai/v1/decisions");
    expect(requests[0].body.model).toBe("gpt-6-luna-pinned");
    const input = requests[0].body.input as Array<{ content: unknown }>;
    expect(input[1].content).toEqual([{ type: "input_text", text: "hello" }]);
    expect(result.model).toBe("gpt-6-luna-pinned");
    expect(result.usage).toBeUndefined();
  });
});

describe("OpenAIDecisionsDecider response mapping", () => {
  it("maps predicate, choice and score answers", async () => {
    const { fetchImpl } = recordingFetch(() => jsonResponse(okBody()));
    const decider = new OpenAIDecisionsDecider({ apiKey: TEST_API_KEY, fetchImpl });

    const result = await decider.ask({ text: "state" }, ALL_KINDS);

    expect(result.deciderId).toBe("openai-decisions");
    expect(result.model).toBe("gpt-6-luna-2026-10-22");
    expect(result.usage).toEqual({ inputTokens: 321, outputTokens: 0 });
    expect(result.latencyMs).toBeGreaterThanOrEqual(0);
    expect(result.answers[0]).toEqual({ id: "action_risky", kind: "yesno", pYes: 0.82 });
    expect(result.answers[1]).toMatchObject({
      id: "intent",
      kind: "choice",
      best: "pause",
      probabilities: {
        continue: expect.closeTo(0.2, 10),
        pause: expect.closeTo(0.7, 10),
        stop: expect.closeTo(0.1, 10),
      },
    });
    expect(result.answers[2]).toMatchObject({ id: "progress", kind: "score" });
    const score = result.answers[2] as { probabilities: number[]; expected: number };
    expect(score.probabilities).toEqual([0, 0.5, 0.5]);
    expect(score.expected).toBeCloseTo(1.5);
  });

  it("matches answers by name when they come back out of order", async () => {
    const body = okBody();
    body.answers.reverse();
    const { fetchImpl } = recordingFetch(() => jsonResponse(body));
    const decider = new OpenAIDecisionsDecider({ apiKey: TEST_API_KEY, fetchImpl });

    const result = await decider.ask({ text: "state" }, ALL_KINDS);

    expect(result.answers.map((answer) => answer.id)).toEqual([
      "action_risky",
      "intent",
      "progress",
    ]);
  });

  it("clamps and normalizes probabilities", async () => {
    const { fetchImpl } = recordingFetch(() =>
      jsonResponse({
        answers: [
          { type: "predicate", name: "action_risky", probability: 1.4 },
          {
            type: "choice",
            name: "intent",
            probabilities: [
              { value: "continue", probability: 0.6 },
              { value: "pause", probability: 0.6 },
              { value: "stop", probability: -3 },
              { value: "unknown", probability: 5 },
            ],
          },
          {
            type: "score",
            name: "progress",
            probabilities: [
              { value: 0, probability: 2 },
              { value: 2, probability: 2 },
              { value: 7, probability: 9 },
            ],
          },
        ],
      }),
    );
    const decider = new OpenAIDecisionsDecider({ apiKey: TEST_API_KEY, fetchImpl });

    const result = await decider.ask({ text: "state" }, ALL_KINDS);

    expect(result.answers[0]).toMatchObject({ pYes: 1 });
    expect(result.answers[1]).toMatchObject({
      probabilities: { continue: 0.5, pause: 0.5, stop: 0 },
      best: "continue",
    });
    expect(result.answers[2]).toMatchObject({ probabilities: [0.5, 0, 0.5], expected: 1 });
  });

  it("turns a refusal into a neutral answer marked refused", async () => {
    const { fetchImpl } = recordingFetch(() =>
      jsonResponse({ answers: [{ type: "refusal", name: "intent" }] }),
    );
    const decider = new OpenAIDecisionsDecider({ apiKey: TEST_API_KEY, fetchImpl });

    const result = await decider.ask({ text: "state" }, [CHOICE]);

    expect(result.answers[0]).toEqual({
      id: "intent",
      kind: "choice",
      probabilities: { continue: 1 / 3, pause: 1 / 3, stop: 1 / 3 },
      best: "continue",
      unanswered: "refused",
    });
  });

  it.each([
    ["a body that is not JSON", () => new Response("<html>oops</html>", { status: 200 })],
    ["answers missing", () => jsonResponse({ model: "gpt-6-luna" })],
    ["answers not an array", () => jsonResponse({ answers: { action_risky: 0.5 } })],
    [
      "a probability that is a string",
      () =>
        jsonResponse({
          answers: [{ type: "predicate", name: "action_risky", probability: "0.5" }],
        }),
    ],
    [
      "an unknown answer type",
      () => jsonResponse({ answers: [{ type: "maybe", name: "action_risky" }] }),
    ],
    [
      "a choice answer for a yes/no question",
      () =>
        jsonResponse({
          answers: [{ type: "choice", name: "action_risky", probabilities: [] }],
        }),
    ],
    [
      "too many answers",
      () =>
        jsonResponse({
          answers: [
            { type: "predicate", name: "action_risky", probability: 0.5 },
            { type: "predicate", name: "extra", probability: 0.5 },
          ],
        }),
    ],
    [
      "an answer under another name",
      () => jsonResponse({ answers: [{ type: "predicate", name: "other", probability: 0.5 }] }),
    ],
    [
      "an oversized body",
      () =>
        new Response(
          JSON.stringify({ answers: [], pad: "x".repeat(MAX_DECISION_RESPONSE_BYTES) }),
          {
            status: 200,
          },
        ),
    ],
  ])("rejects %s as invalid_response", async (_label, respond) => {
    const { fetchImpl } = recordingFetch(respond);
    const decider = new OpenAIDecisionsDecider({ apiKey: TEST_API_KEY, fetchImpl });

    const error = await captureError(decider.ask({ text: "state" }, [YESNO]));

    expect(error.code).toBe("invalid_response");
  });

  it("rejects an all-zero distribution as invalid_response", async () => {
    const { fetchImpl } = recordingFetch(() =>
      jsonResponse({
        answers: [
          {
            type: "choice",
            name: "intent",
            probabilities: [{ value: "continue", probability: 0 }],
          },
        ],
      }),
    );
    const decider = new OpenAIDecisionsDecider({ apiKey: TEST_API_KEY, fetchImpl });

    const error = await captureError(decider.ask({ text: "state" }, [CHOICE]));

    expect(error.code).toBe("invalid_response");
  });
});

describe("OpenAIDecisionsDecider errors", () => {
  it.each([
    [401, "auth"],
    [403, "auth"],
    [429, "http"],
    [500, "http"],
  ] as const)("maps HTTP %i to %s", async (status, code) => {
    const { fetchImpl } = recordingFetch(() =>
      jsonResponse(
        {
          error: {
            message: `Incorrect API key provided: ${TEST_API_KEY}`,
            type: "invalid_request_error",
            code: status === 429 ? "rate_limit_exceeded" : "invalid_api_key",
          },
        },
        status,
      ),
    );
    const decider = new OpenAIDecisionsDecider({ apiKey: TEST_API_KEY, fetchImpl });

    const error = await captureError(decider.ask({ text: SECRET_STATE_TEXT }, [YESNO]));

    expect(error.code).toBe(code);
    expect(error.status).toBe(status);
    expect(error.deciderId).toBe("openai-decisions");
    expect(error.message).not.toContain(TEST_API_KEY);
    if (status === 429) expect(error.providerCode).toBe("rate_limit_exceeded");
  });

  it("drops a provider code that echoes the key", async () => {
    const { fetchImpl } = recordingFetch(() =>
      jsonResponse({ error: { code: TEST_API_KEY, type: TEST_API_KEY.slice(3) } }, 400),
    );
    const decider = new OpenAIDecisionsDecider({ apiKey: TEST_API_KEY, fetchImpl });

    const error = await captureError(decider.ask({ text: "state" }, [YESNO]));

    expect(error).toMatchObject({ code: "http", status: 400 });
    expect(error.providerCode).toBeUndefined();
    expect(loggedText(logCalls)).not.toContain(TEST_API_KEY.slice(3));
  });

  it("maps a network failure to http without leaking its message", async () => {
    const fetchImpl = (async () => {
      throw new TypeError(`connect ECONNREFUSED with key ${TEST_API_KEY}`);
    }) as typeof fetch;
    const decider = new OpenAIDecisionsDecider({ apiKey: TEST_API_KEY, fetchImpl });

    const error = await captureError(decider.ask({ text: "state" }, [YESNO]));

    expect(error.code).toBe("http");
    expect(error.message).not.toContain(TEST_API_KEY);
  });

  it("times out through the AbortSignal", async () => {
    const decider = new OpenAIDecisionsDecider({ apiKey: TEST_API_KEY, fetchImpl: hangingFetch() });

    const error = await captureError(decider.ask({ text: "state" }, [YESNO], { timeoutMs: 20 }));

    expect(error.code).toBe("timeout");
  });

  it("times out even when fetch ignores the signal", async () => {
    const decider = new OpenAIDecisionsDecider({ apiKey: TEST_API_KEY, fetchImpl: deafFetch() });

    const error = await captureError(decider.ask({ text: "state" }, [YESNO], { timeoutMs: 20 }));

    expect(error.code).toBe("timeout");
  });

  it("reports a caller abort as aborted", async () => {
    const decider = new OpenAIDecisionsDecider({ apiKey: TEST_API_KEY, fetchImpl: hangingFetch() });
    const controller = new AbortController();

    const pending = decider.ask({ text: "state" }, [YESNO], { signal: controller.signal });
    controller.abort();
    const error = await captureError(pending);

    expect(error.code).toBe("aborted");
  });

  it("does not call fetch when the signal is already aborted", async () => {
    const fetchImpl = vi.fn(hangingFetch());
    const decider = new OpenAIDecisionsDecider({ apiKey: TEST_API_KEY, fetchImpl });

    const error = await captureError(
      decider.ask({ text: "state" }, [YESNO], { signal: AbortSignal.abort() }),
    );

    expect(error.code).toBe("aborted");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("validates input before any request", async () => {
    const fetchImpl = vi.fn(hangingFetch());
    const decider = new OpenAIDecisionsDecider({ apiKey: TEST_API_KEY, fetchImpl });

    const error = await captureError(decider.ask({ text: "state" }, [YESNO, YESNO]));

    expect(error.code).toBe("invalid_request");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("needs an API key and a valid base URL", () => {
    expect(() => new OpenAIDecisionsDecider({ apiKey: "  " })).toThrow(
      expect.objectContaining({ code: "auth" }),
    );
    expect(
      () => new OpenAIDecisionsDecider({ apiKey: TEST_API_KEY, baseUrl: "file:///etc" }),
    ).toThrow(expect.objectContaining({ code: "invalid_request" }));
  });
});

describe("OpenAIDecisionsDecider logging", () => {
  it("never logs the key, the state text or the image", async () => {
    const image = makeImage(640, 480, 256);
    const ok = recordingFetch(() => jsonResponse(okBody()));
    await new OpenAIDecisionsDecider({ apiKey: TEST_API_KEY, fetchImpl: ok.fetchImpl }).ask(
      { text: SECRET_STATE_TEXT, image },
      ALL_KINDS,
    );
    const denied = recordingFetch(() => jsonResponse({ error: { message: TEST_API_KEY } }, 401));
    await expect(
      new OpenAIDecisionsDecider({ apiKey: TEST_API_KEY, fetchImpl: denied.fetchImpl }).ask(
        { text: SECRET_STATE_TEXT, image },
        [YESNO],
      ),
    ).rejects.toBeInstanceOf(DecisionError);

    const text = loggedText(logCalls);
    expect(logCalls.length).toBeGreaterThan(0);
    expect(text).not.toContain(TEST_API_KEY);
    expect(text).not.toContain("hunter2");
    expect(text).not.toContain(SECRET_STATE_TEXT);
    expect(text).not.toContain(image.jpeg.toString("base64").slice(0, 16));
    expect(text.toLowerCase()).not.toContain("authorization");
  });
});
