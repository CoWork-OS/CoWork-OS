import { describe, expect, it, vi } from "vitest";
import { draftModelConfig } from "../../../shared/draft-model";
import { CLAUDE_CODE_RUNTIME_CONFIG } from "../../../shared/claude-code-runtime";
import { TaskCreateSchema } from "../../utils/validation";
import {
  checkComparisonAgentOptions,
  checkDraftModel,
  draftComparisonCriteria,
} from "../draft-task-launch";

vi.mock("../../agent/llm/provider-factory", () => ({
  LLMProviderFactory: {
    getAvailableProviders: () => [
      { type: "openai", configured: true },
      { type: "azure", configured: false },
    ],
    loadSettings: () => ({ providerType: "azure" }),
    getProviderModelStatus: ({ providerType }: { providerType: string }) => ({
      models:
        providerType === "openai" ? [{ key: "chosen", reasoningEfforts: ["low", "high"] }] : [],
    }),
  },
}));

describe("desktop draft admission", () => {
  it("keeps an installed comparison check manual and refuses lost choices or missing checks", () => {
    const program = {
      compareGroupId: "group-1",
      compareVariant: 1,
      worktreeMode: "worktree" as const,
      worktreeBaseCommit: "a".repeat(40),
      compareCheckCommand: "node --version",
      externalRuntime: CLAUDE_CODE_RUNTIME_CONFIG,
    };
    expect(draftComparisonCriteria(program)).toEqual({});
    expect(() => draftComparisonCriteria({ ...program, compareCheckCommand: "" })).toThrow(
      "shared check",
    );
    expect(() =>
      draftComparisonCriteria({ ...program, compareCheckCommand: "node --version &" }),
    ).toThrow("foreground");
    expect(() => draftComparisonCriteria({ ...program, worktreeMode: "local" })).toThrow(
      "isolated",
    );
    expect(() => checkComparisonAgentOptions({ model: "mini" }, { model: "mini" })).not.toThrow();
    expect(() => checkComparisonAgentOptions({ model: "mini" }, undefined)).toThrow(
      "choices changed",
    );
    expect(() =>
      checkComparisonAgentOptions({ model: "mini", effort: "high" }, { model: "mini" }),
    ).toThrow("choices changed");
  });
  const config = draftModelConfig({
    providerType: "openai",
    modelKey: "chosen",
    reasoningEffort: "high",
  });
  it("admits a pinned model on another provider without a settings write", () => {
    const task = TaskCreateSchema.parse({
      title: "Test",
      prompt: "Check this",
      workspaceId: "00000000-0000-4000-8000-000000000001",
      agentConfig: config,
    });
    expect(task.agentConfig).toMatchObject(config);
    expect(() => checkDraftModel(task.agentConfig)).not.toThrow();
    expect(() => checkDraftModel(undefined)).not.toThrow();
  });

  it("refuses a missing provider, model or effort before another provider can receive the prompt", () => {
    expect(() => checkDraftModel({ ...config, providerType: "azure" })).toThrow(
      "provider is unavailable",
    );
    expect(() => checkDraftModel({ ...config, modelKey: "gone" })).toThrow(
      "model is no longer available",
    );
    expect(() => checkDraftModel({ ...config, modelOptions: { reasoningEffort: "max" } })).toThrow(
      "effort",
    );
    expect(() => checkDraftModel({ ...config, llmProfileForced: true })).toThrow("one model");
  });

  it("attaches one optional foreground criterion to a pinned branch only", () => {
    const isolated = {
      worktreeMode: "worktree" as const,
      worktreeBaseCommit: "a".repeat(40),
      worktreeCheckCommand: "  node --test  ",
    };
    const parsed = TaskCreateSchema.parse({
      title: "Fix CSV",
      prompt: "Test this change",
      workspaceId: "00000000-0000-4000-8000-000000000001",
      agentConfig: isolated,
    });
    expect(draftComparisonCriteria(parsed.agentConfig)).toEqual({
      successCriteria: { type: "shell_command", command: "node --test" },
    });
    expect(() => draftComparisonCriteria({ ...isolated, executionMode: "plan" })).toThrow(
      "Choose Do",
    );
    const installed = { ...isolated, externalRuntime: CLAUDE_CODE_RUNTIME_CONFIG };
    expect(draftComparisonCriteria(installed)).toEqual({});
    expect(installed.worktreeCheckCommand).toContain("node --test");
    expect(() =>
      draftComparisonCriteria({ ...installed, worktreeCheckCommand: "npm test &" }),
    ).toThrow("foreground");
    expect(() => draftComparisonCriteria({ ...isolated, worktreeMode: "local" })).toThrow(
      "single isolated",
    );
    expect(() => draftComparisonCriteria({ ...isolated, worktreeBaseCommit: undefined })).toThrow(
      "single isolated",
    );
    expect(() => draftComparisonCriteria({ ...isolated, compareGroupId: "another-group" })).toThrow(
      "single isolated",
    );
    for (const command of ["npm test &", "npm test\nnpm run lint", "a".repeat(501)]) {
      expect(() => draftComparisonCriteria({ ...isolated, worktreeCheckCommand: command })).toThrow(
        "foreground",
      );
    }
  });
  it("keeps the common check on each pinned worktree task only", () => {
    const task = {
      worktreeMode: "worktree" as const,
      compareGroupId: "test-compare",
      worktreeBaseCommit: "a".repeat(40),
      compareCheckCommand: "  npm test  ",
    };
    for (const compareVariant of [1, 2]) {
      expect(draftComparisonCriteria({ ...task, compareVariant })).toEqual({
        successCriteria: { type: "shell_command", command: "npm test" },
      });
    }
    expect(draftComparisonCriteria(config)).toEqual({});
    expect(() => draftComparisonCriteria(task)).toThrow("isolated variant");
    expect(() =>
      draftComparisonCriteria({ ...task, compareVariant: 1, worktreeMode: "local" }),
    ).toThrow("isolated variant");
  });
});
