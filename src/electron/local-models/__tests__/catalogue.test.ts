import { describe, expect, it } from "vitest";
import { LOCAL_MODEL_ID_PATTERN } from "../../../shared/local-models";
import {
  engineBuildFor,
  ENGINE_VERSION,
  LOCAL_MODEL_CATALOGUE,
  modelsThatPassed,
  type ToolUseResult,
} from "../catalogue";
import { MIN_CONTEXT_TOKENS } from "../fit";
import { ENGINE_BUILDS, REVIEWED_MODELS, type ReviewedModel } from "../reviewed-models";
import results from "../tool-use-results.json";

const recorded = results as Record<string, ToolUseResult>;
const isPinned = (file: { url: string; sizeBytes: number; sha256: string }) => {
  expect(file.url).toMatch(/^https:\/\//);
  expect(file.sizeBytes).toBeGreaterThan(1_000_000);
  expect(file.sha256).toMatch(/^[0-9a-f]{64}$/);
};

describe("the catalogue of local models", () => {
  it("names exact files", () => {
    for (const build of Object.values(ENGINE_BUILDS)) {
      isPinned(build!);
      expect(build!.url).toContain(
        `https://github.com/ggml-org/llama.cpp/releases/download/${ENGINE_VERSION}/`,
      );
    }
    for (const model of REVIEWED_MODELS) {
      isPinned(model);
      // A commit, not a branch that can change.
      expect(model.url).toMatch(
        /^https:\/\/huggingface\.co\/[^/]+\/[^/]+\/resolve\/[0-9a-f]{40}\//,
      );
      expect(model.id).toMatch(LOCAL_MODEL_ID_PATTERN);
      expect(model.maxContextTokens).toBeGreaterThanOrEqual(MIN_CONTEXT_TOKENS);
    }
    expect(new Set(REVIEWED_MODELS.map((model) => model.id)).size).toBe(REVIEWED_MODELS.length);
  });

  it("offers only models with a recorded pass for this file and this engine", () => {
    for (const { id, sha256, test } of LOCAL_MODEL_CATALOGUE) {
      expect(recorded[id]).toEqual(test);
      expect(test).toMatchObject({ engine: ENGINE_VERSION, sha256, isPass: true });
    }
  });

  it("does not offer a model without a result, with a failed one or with one for another file", () => {
    const models = ["none", "failed", "other-file", "other-engine", "passed"].map(
      (id) => ({ id, sha256: "a" }) as ReviewedModel,
    );
    const result = { engine: "b1", sha256: "a", isPass: true } as ToolUseResult;
    const offered = modelsThatPassed(
      models,
      {
        failed: { ...result, isPass: false },
        "other-file": { ...result, sha256: "b" },
        "other-engine": { ...result, engine: "b2" },
        passed: result,
      },
      "b1",
    );
    expect(offered.map((model) => model.id)).toEqual(["passed"]);
  });

  it("has no engine for a computer it was not tested on", () => {
    expect(engineBuildFor({ platform: "darwin", arch: "arm64" })).not.toBeNull();
    for (const [platform, arch] of [
      ["darwin", "x64"],
      ["win32", "x64"],
      ["linux", "x64"],
    ] as const) {
      expect(engineBuildFor({ platform, arch })).toBeNull();
    }
  });
});
