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

import { TypeSafeJevDecider, type TypeSafeJevDeciderDeps } from "../typesafe-jev";
import { DecisionError, type DecisionQuestion } from "../types";
import {
  ALL_KINDS,
  CHOICE,
  SCORE,
  SECRET_STATE_TEXT,
  TEST_API_KEY,
  YESNO,
  hangingFetch,
  jsonResponse,
  loggedText,
  makeImage,
  recordingFetch,
} from "./decider-test-helpers";

function okBody() {
  return {
    model: "jev-1.14.0",
    answers: {
      action_risky: { type: "noul", noul: 0.93 },
      intent: {
        type: "choice",
        choice: "stop",
        confidence: 0.8,
        probabilities: { continue: 0.1, pause: 0.1, stop: 0.8 },
      },
      progress: {
        type: "score",
        score: 0.25,
        confidence: 0.75,
        legend: { "0": "not started", "1": "halfway", "2": "done" },
        probabilities: { "0": 0.75, "1": 0.25, "2": 0 },
      },
    },
    usage: { input_tokens: 512, output_tokens: 3, cost: 0.00005 },
  };
}

function makeDecider(
  deps: Partial<TypeSafeJevDeciderDeps> & Pick<TypeSafeJevDeciderDeps, "route">,
) {
  return new TypeSafeJevDecider({ apiKey: TEST_API_KEY, ...deps });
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

describe("TypeSafeJevDecider requests", () => {
  it("typesafe route: posts to /v1/systemone with a question map", async () => {
    const { fetchImpl, requests } = recordingFetch(() => jsonResponse(okBody()));
    const decider = makeDecider({ route: "typesafe", fetchImpl });

    await decider.ask({ text: SECRET_STATE_TEXT }, ALL_KINDS);

    const [request] = requests;
    expect(request.url).toBe("https://api.typesafe.ai/v1/systemone");
    expect(request.method).toBe("POST");
    expect(request.headers.get("authorization")).toBe(`Bearer ${TEST_API_KEY}`);
    expect(request.headers.get("typesafe-danger-zone-images")).toBeNull();
    expect(request.headers.get("http-referer")).toBeNull();
    expect(request.body).toEqual({
      model: "jev-latest",
      state: SECRET_STATE_TEXT,
      questions: {
        action_risky: { type: "noul", instructions: YESNO.question },
        intent: {
          type: "choice",
          instructions: CHOICE.question,
          criteria: { continue: "continue", pause: "pause", stop: "stop" },
        },
        progress: {
          type: "score",
          instructions: SCORE.question,
          criteria: ["not started", "halfway", "done"],
        },
      },
    });
  });

  it("typesafe route: sends the image as a referenced asset with the images header", async () => {
    const { fetchImpl, requests } = recordingFetch(() =>
      jsonResponse({ answers: { action_risky: { type: "noul", noul: 0.2 } } }),
    );
    const decider = makeDecider({
      route: "typesafe",
      fetchImpl,
      newAssetReference: () => "screenshot-fixed-ref",
    });
    const image = makeImage(1280, 800);

    await decider.ask({ text: "window", image }, [YESNO]);

    const [request] = requests;
    expect(request.headers.get("typesafe-danger-zone-images")).toBe("true");
    expect(request.body.state).toEqual(["window", "screenshot-fixed-ref"]);
    expect(request.body.assets).toEqual({
      "screenshot-fixed-ref": {
        type: "image",
        format: "jpg",
        data_base64: image.jpeg.toString("base64"),
      },
    });
  });

  it("typesafe route: uses a fresh unguessable reference by default", async () => {
    const { fetchImpl, requests } = recordingFetch(() =>
      jsonResponse({ answers: { action_risky: { type: "noul", noul: 0.2 } } }),
    );
    const decider = makeDecider({ route: "typesafe", fetchImpl });

    await decider.ask({ text: "a", image: makeImage() }, [YESNO]);
    await decider.ask({ text: "a", image: makeImage() }, [YESNO]);

    const refs = requests.map((request) => (request.body.state as string[])[1]);
    expect(refs[0]).toMatch(/^screenshot-[0-9a-f-]{36}$/);
    expect(refs[0]).not.toBe(refs[1]);
    expect(Object.keys(requests[0].body.assets as object)).toEqual([refs[0]]);
  });

  it("openrouter route: posts to /api/v1/decisions with attribution and an inline image part", async () => {
    const { fetchImpl, requests } = recordingFetch(() => jsonResponse(okBody()));
    const decider = makeDecider({ route: "openrouter", fetchImpl });
    const image = makeImage(1024, 768);

    await decider.ask({ text: "window", image }, ALL_KINDS);

    const [request] = requests;
    expect(request.url).toBe("https://openrouter.ai/api/v1/decisions");
    expect(request.headers.get("authorization")).toBe(`Bearer ${TEST_API_KEY}`);
    expect(request.headers.get("http-referer")).toBeTruthy();
    expect(request.headers.get("typesafe-danger-zone-images")).toBeNull();
    expect(request.body.model).toBe("~typesafe/jev-latest");
    expect(request.body.assets).toBeUndefined();
    expect(request.body.state).toEqual([
      "window",
      {
        type: "image_url",
        image_url: { url: `data:image/jpeg;base64,${image.jpeg.toString("base64")}` },
      },
    ]);
    expect(Object.keys(request.body.questions as object)).toEqual([
      "action_risky",
      "intent",
      "progress",
    ]);
  });

  it("honours a custom base URL and model", async () => {
    const { fetchImpl, requests } = recordingFetch(() =>
      jsonResponse({ answers: { action_risky: { type: "noul", noul: 0.2 } } }),
    );
    const decider = makeDecider({
      route: "openrouter",
      baseUrl: "https://gateway.example.test/api/v1/",
      model: "typesafe/jev-1.14",
      fetchImpl,
    });

    const result = await decider.ask({ text: "a" }, [YESNO]);

    expect(requests[0].url).toBe("https://gateway.example.test/api/v1/decisions");
    expect(requests[0].body.model).toBe("typesafe/jev-1.14");
    expect(result.model).toBe("typesafe/jev-1.14");
  });

  it.each([
    ["too small", 200, 200],
    ["too wide", 2_000, 1_000],
    ["too tall", 1_000, 1_600],
  ])("rejects an image that is %s as unsupported before sending", async (_label, width, height) => {
    const fetchImpl = vi.fn(hangingFetch());
    const decider = makeDecider({ route: "typesafe", fetchImpl });

    const error = await captureError(
      decider.ask({ text: "a", image: makeImage(width, height) }, [YESNO]),
    );

    expect(error.code).toBe("unsupported");
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(decider.imageLimits).toMatchObject({ minSide: 280, maxSide: 1_568 });
  });
});

describe("TypeSafeJevDecider response mapping", () => {
  it.each(["typesafe", "openrouter"] as const)(
    "maps noul, choice and score (%s)",
    async (route) => {
      const { fetchImpl } = recordingFetch(() => jsonResponse(okBody()));
      const decider = makeDecider({ route, fetchImpl });

      const result = await decider.ask({ text: "state" }, ALL_KINDS);

      expect(result.deciderId).toBe("typesafe-jev");
      expect(result.model).toBe("jev-1.14.0");
      expect(result.usage).toEqual({ inputTokens: 512, outputTokens: 3 });
      expect(result.answers[0]).toEqual({ id: "action_risky", kind: "yesno", pYes: 0.93 });
      expect(result.answers[1]).toMatchObject({ kind: "choice", best: "stop" });
      const choice = result.answers[1] as { probabilities: Record<string, number> };
      expect(choice.probabilities.stop).toBeCloseTo(0.8);
      expect(result.answers[2]).toMatchObject({ kind: "score", probabilities: [0.75, 0.25, 0] });
      expect((result.answers[2] as { expected: number }).expected).toBeCloseTo(0.25);
    },
  );

  it("clamps and normalizes probabilities", async () => {
    const { fetchImpl } = recordingFetch(() =>
      jsonResponse({
        answers: {
          action_risky: { type: "noul", noul: -0.4 },
          intent: { type: "choice", probabilities: { continue: 3, pause: 1, other: 50 } },
          progress: { type: "score", probabilities: { "0": 1, "2": 3, "9": 4 } },
        },
      }),
    );
    const decider = makeDecider({ route: "typesafe", fetchImpl });

    const result = await decider.ask({ text: "state" }, ALL_KINDS);

    expect(result.answers[0]).toMatchObject({ pYes: 0 });
    expect(result.answers[1]).toMatchObject({
      probabilities: { continue: 0.75, pause: 0.25, stop: 0 },
      best: "continue",
    });
    expect(result.answers[2]).toMatchObject({ probabilities: [0.25, 0, 0.75], expected: 1.5 });
  });

  it("turns a refusal into a neutral answer marked refused", async () => {
    const { fetchImpl } = recordingFetch(() =>
      jsonResponse({ answers: { progress: { type: "refusal" } } }),
    );
    const decider = makeDecider({ route: "openrouter", fetchImpl });

    const result = await decider.ask({ text: "state" }, [SCORE]);

    expect(result.answers[0]).toEqual({
      id: "progress",
      kind: "score",
      probabilities: [1 / 3, 1 / 3, 1 / 3],
      expected: 1,
      unanswered: "refused",
    });
  });

  const constructorQuestion: DecisionQuestion = {
    id: "constructor",
    kind: "yesno",
    question: "Inherited keys must not count as answers?",
  };

  it.each([
    ["a missing answer", () => jsonResponse({ answers: {} }), [YESNO]],
    ["an inherited key", () => jsonResponse({ answers: {} }), [constructorQuestion]],
    ["answers as an array", () => jsonResponse({ answers: [] }), [YESNO]],
    [
      "a wrong answer type",
      () => jsonResponse({ answers: { action_risky: { type: "score", probabilities: {} } } }),
      [YESNO],
    ],
    [
      "a noul without a number",
      () => jsonResponse({ answers: { action_risky: { type: "noul", noul: "high" } } }),
      [YESNO],
    ],
    [
      "probabilities as an array",
      () => jsonResponse({ answers: { intent: { type: "choice", probabilities: [0.5, 0.5] } } }),
      [CHOICE],
    ],
    ["a non-JSON body", () => new Response("not json", { status: 200 }), [YESNO]],
  ] as const)("rejects %s as invalid_response", async (_label, respond, questions) => {
    const { fetchImpl } = recordingFetch(respond);
    const decider = makeDecider({ route: "typesafe", fetchImpl });

    const error = await captureError(decider.ask({ text: "state" }, [...questions]));

    expect(error.code).toBe("invalid_response");
  });
});

describe("TypeSafeJevDecider errors", () => {
  it.each([
    [401, "auth"],
    [422, "http"],
    [529, "http"],
  ] as const)("maps HTTP %i to %s", async (status, code) => {
    const { fetchImpl } = recordingFetch(() =>
      jsonResponse({ detail: `bad key ${TEST_API_KEY}` }, status),
    );
    const decider = makeDecider({ route: "typesafe", fetchImpl });

    const error = await captureError(decider.ask({ text: "state" }, [YESNO]));

    expect(error.code).toBe(code);
    expect(error.status).toBe(status);
    expect(error.message).not.toContain(TEST_API_KEY);
    expect(error.providerCode).toBeUndefined();
  });

  it("keeps a safe provider code from the error body", async () => {
    const { fetchImpl } = recordingFetch(() =>
      jsonResponse({ detail: { code: "max_tokens_exceeded", message: "too long" } }, 400),
    );
    const decider = makeDecider({ route: "typesafe", fetchImpl });

    const error = await captureError(decider.ask({ text: "state" }, [YESNO]));

    expect(error).toMatchObject({ code: "http", status: 400, providerCode: "max_tokens_exceeded" });
  });

  it("times out through the AbortSignal", async () => {
    const decider = makeDecider({ route: "openrouter", fetchImpl: hangingFetch() });

    const error = await captureError(decider.ask({ text: "state" }, [YESNO], { timeoutMs: 20 }));

    expect(error.code).toBe("timeout");
  });

  it("rejects a bad route and a missing key", () => {
    expect(() => makeDecider({ route: "elsewhere" as never })).toThrow(
      expect.objectContaining({ code: "invalid_request" }),
    );
    expect(() => new TypeSafeJevDecider({ apiKey: "", route: "typesafe" })).toThrow(
      expect.objectContaining({ code: "auth" }),
    );
  });

  it("never logs the key, the state text or the image", async () => {
    const image = makeImage(800, 600, 300);
    const ok = recordingFetch(() => jsonResponse(okBody()));
    await makeDecider({ route: "typesafe", fetchImpl: ok.fetchImpl }).ask(
      { text: SECRET_STATE_TEXT, image },
      ALL_KINDS,
    );
    const denied = recordingFetch(() => jsonResponse({ detail: TEST_API_KEY }, 401));
    await expect(
      makeDecider({ route: "openrouter", fetchImpl: denied.fetchImpl }).ask(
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
