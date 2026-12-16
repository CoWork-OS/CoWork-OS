import { describe, expect, it, vi } from "vitest";

vi.mock("../../../utils/logger", () => ({
  createLogger: () => ({
    error: vi.fn(),
    warn: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
    isDebugEnabled: () => false,
  }),
}));

import {
  DECIDERS,
  GeminiStructuredDecider,
  LIVE_DECISION_QUESTIONS,
  LocalRulesDecider,
  OpenAIDecisionsDecider,
  StructuredDecider,
  TypeSafeJevDecider,
  createDecider,
  type DeciderId,
} from "../index";
import { TEST_API_KEY } from "./decider-test-helpers";

const ALL_IDS: DeciderId[] = ["openai-decisions", "typesafe-jev", "gemini", "structured", "local"];

describe("DECIDERS", () => {
  it("describes every decider under its own id", () => {
    expect(Object.keys(DECIDERS).sort()).toEqual([...ALL_IDS].sort());
    for (const id of ALL_IDS) {
      expect(DECIDERS[id].id).toBe(id);
      expect(DECIDERS[id].displayName.length).toBeGreaterThan(0);
      expect(DECIDERS[id].credentials.length).toBeGreaterThan(0);
    }
  });

  it("records models, images and credentials", () => {
    expect(DECIDERS["openai-decisions"]).toMatchObject({
      defaultModel: "gpt-6-luna",
      supportsImages: true,
      credentials: ["openai"],
    });
    expect(DECIDERS["typesafe-jev"]).toMatchObject({
      defaultModel: "jev-latest",
      defaultModelByCredential: { typesafe: "jev-latest", openrouter: "~typesafe/jev-latest" },
      credentials: ["typesafe", "openrouter"],
    });
    expect(DECIDERS.gemini).toMatchObject({
      defaultModel: "gemini-3.5-flash-lite",
      credentials: ["gemini"],
    });
    expect(DECIDERS.structured).toMatchObject({ defaultModel: null, credentials: ["cowork-llm"] });
    expect(DECIDERS.local).toMatchObject({
      defaultModel: null,
      supportsImages: false,
      credentials: ["none"],
      network: false,
    });
  });
});

describe("createDecider", () => {
  it("builds each decider", () => {
    const complete = async () => ({ text: "{}" });
    expect(createDecider("openai-decisions", { apiKey: TEST_API_KEY })).toBeInstanceOf(
      OpenAIDecisionsDecider,
    );
    expect(
      createDecider("typesafe-jev", { apiKey: TEST_API_KEY, route: "openrouter" }),
    ).toBeInstanceOf(TypeSafeJevDecider);
    expect(
      createDecider("gemini", { apiKey: TEST_API_KEY, model: "gemini-4-hydrogen" }),
    ).toBeInstanceOf(GeminiStructuredDecider);
    expect(createDecider("structured", { complete })).toBeInstanceOf(StructuredDecider);
    expect(createDecider("local")).toBeInstanceOf(LocalRulesDecider);
  });

  it("reports the configured model on the instance", () => {
    expect(createDecider("openai-decisions", { apiKey: TEST_API_KEY }).model).toBe("gpt-6-luna");
    expect(createDecider("typesafe-jev", { apiKey: TEST_API_KEY, route: "typesafe" }).model).toBe(
      "jev-latest",
    );
  });

  it("fails clearly on missing deps or keys", () => {
    expect(() => createDecider("openai-decisions", { apiKey: "" })).toThrow(
      expect.objectContaining({ code: "auth" }),
    );
    expect(() => createDecider("gemini", undefined as never)).toThrow(
      expect.objectContaining({ code: "invalid_request" }),
    );
    const untypedCreate = createDecider as unknown as (id: string, deps: unknown) => unknown;
    expect(() => untypedCreate("nope", {})).toThrow(
      expect.objectContaining({ code: "unsupported" }),
    );
  });

  it("keeps the well-known question ids", () => {
    expect(LIVE_DECISION_QUESTIONS).toEqual({
      addressed: "addressed_to_agent",
      stepDone: "step_done",
      risky: "action_risky",
    });
  });
});
