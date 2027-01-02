import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { TaskEvent } from "../../../../shared/types";
import {
  draftCapacity,
  planCapacity,
  providerAccess,
  taskCapacity,
  CapacityDetails,
  backupSource,
} from "../ProviderCapacity";
import { ModelDropdown } from "../ModelDropdown";

describe("Provider access and budget cues", () => {
  it("only offers a configured backup source and waits for review", () => {
    const disconnected = { type: "openai" as const, name: "OpenAI", configured: false };
    const local = { type: "ollama" as const, name: "Ollama", configured: true };
    const model = { key: "local", displayName: "Review A", description: "Synthetic" };
    expect(backupSource([disconnected, local], "ollama", model, false)).toBeUndefined();
    expect(backupSource([disconnected, local], "openai", undefined, false)?.type).toBe("ollama");
    const backup = backupSource([disconnected, local], "ollama", model, true)!;
    expect(backup.label).toContain("Ollama · Review A");
    const open = vi.fn();
    const markup = renderToStaticMarkup(
      <CapacityDetails
        capacity={{ summary: "Plan limit", detail: "Account", warning: true }}
        onBackup={vi.fn()}
        backup={{ label: backup.label, open }}
      />,
    );
    expect(markup).toContain("Review backup · Ollama · Review A");
    expect(open).not.toHaveBeenCalled();
  });
  it("distinguishes accounts, paid API calls and local costs without inferring quota", () => {
    expect(providerAccess("openai", { openaiAuthMethod: "oauth" }).label).toBe("Account");
    expect(providerAccess("openai", { openaiAuthMethod: "api_key" }).label).toBe("Paid API");
    expect(providerAccess("openai").label).toBe("Account or API");
    expect(providerAccess("openrouter", { key: "openrouter/free" }).label).toBe("Free model");
    expect(providerAccess("openrouter", { key: "nvidia/nemotron-3:free" }).label).toBe(
      "Free model",
    );
    const freePlanner = { key: "openrouter/free" };
    expect(providerAccess("openrouter", freePlanner, "vendor/paid").label).toBe("Paid API");
    expect(providerAccess("openrouter", freePlanner, "vendor/small:free").label).toBe("Free model");
    expect(providerAccess("openrouter", { key: "vendor/free-model" }).label).toBe("Paid API");
    expect(providerAccess("ollama").detail).toContain("Hardware");
    expect(providerAccess("openai-compatible").label).toBe("Gateway");
    expect(draftCapacity(undefined, null)).toEqual({
      summary: "Budget unavailable",
      detail: "No reliable cost estimate yet.",
      warning: false,
    });
    expect(
      draftCapacity(
        { costBudgetEnabled: true, maxCostPerTask: 10 },
        { sampleSize: 9, medianCost: 9 },
      ),
    ).toMatchObject({
      warning: true,
      summary: "$10.00 task budget",
      detail: expect.stringContaining("9 recent tasks"),
    });
  });
  it("uses the current task's latest estimate and preserves unknown pricing", () => {
    const event = (taskId: string, cost: number, costKnown = true) =>
      ({
        taskId,
        type: "llm_usage",
        timestamp: 120,
        payload: { totals: { cost, costKnown, costLimit: 10, inputTokens: 3, outputTokens: 2 } },
      }) as TaskEvent;
    expect(taskCapacity([event("old", 9)], "new")).toBeUndefined();
    expect(taskCapacity([event("new", 0, false)], "new")?.summary).toContain("Cost unknown");
    const result = taskCapacity(
      [event("new", 1), event("new", 8.5, false), event("old", 10)],
      "new",
    );
    expect(result).toMatchObject({
      warning: true,
      updatedAt: 120,
      summary: "At least $8.50 of $10.00 budget",
    });
    expect(result?.detail).toContain("5 task tokens");
  });

  it("reports the last actual route using only catalog labels, even if the next choice is different", () => {
    const catalog = {
      selected: "ollama" as const,
      providers: [{ type: "ollama" as const, name: "Ollama", configured: true }],
      models: [{ key: "local", displayName: "Local Review", description: "" }],
    };
    const event = {
      taskId: "new",
      type: "llm_usage",
      timestamp: 120,
      payload: { providerType: "ollama", modelKey: "local", totals: { inputTokens: 10 } },
    } as TaskEvent;
    expect(taskCapacity([event], "new", catalog)?.lastCall).toBe("Ollama · Local Review");
    expect(taskCapacity([event], "new", { ...catalog, selected: "openai" })?.lastCall).toBe(
      "Ollama",
    );
    expect(
      taskCapacity([{ ...event, payload: { providerType: "unknown-source" } }], "new", catalog)
        ?.lastCall,
    ).toBeUndefined();
  });
  it("shows a real warning, freshness and a manual backup choice while dropping an expired plan window", () => {
    const now = Date.now();
    const window = {
      kind: "session" as const,
      percent: 89,
      severity: "warning" as const,
      resetsAt: now + 1000,
    };
    const limits = { state: "available" as const, windows: [window], checkedAt: now - 120000 };
    const capacity = planCapacity(limits, now)!;
    expect(capacity.summary).toContain("89% used");
    expect(capacity.detail).toContain("Resets");
    expect(capacity.detail).toContain("Claude Code plan");
    expect(planCapacity(limits, now, "Codex")?.detail).toContain("Codex plan");
    expect(planCapacity(limits, now + 1001)).toBeUndefined();
    const onBackup = vi.fn();
    const markup = renderToStaticMarkup(
      <CapacityDetails capacity={capacity} onBackup={onBackup} />,
    );
    expect(markup).toContain("Updated 2 minutes ago");
    expect(markup).toContain("Choose a backup model");
    expect(onBackup).not.toHaveBeenCalled();
    const notice = planCapacity(
      {
        state: "unchecked",
        windows: [],
        notice: { status: "allowed_warning", usingExtraUsage: false, observedAt: now },
      },
      now,
    );
    expect(notice?.summary).toContain("almost reached");
    expect(notice?.summary).not.toContain("%");
  });
  it("offers a real connection action on an unconfigured draft instead of a default model", () => {
    const markup = renderToStaticMarkup(
      <ModelDropdown
        scopeLabel="This draft"
        selectedProvider="openai"
        models={[]}
        selectedModel="hidden-model"
        providers={[{ type: "openai", name: "OpenAI", configured: false }]}
        onModelChange={vi.fn()}
        onOpenSettings={vi.fn()}
      />,
    );
    expect(markup).toContain('aria-label="Connect AI"');
    expect(markup).not.toContain("hidden-model");
  });

  it("names both models of profile-based routing", () => {
    const button = (stepModel?: string) =>
      renderToStaticMarkup(
        <ModelDropdown
          models={[{ key: "strong", displayName: "Strong", description: "" }]}
          selectedModel="strong"
          stepModel={stepModel}
          selectedProvider="openai"
          onModelChange={vi.fn()}
        />,
      );
    expect(button("cheap")).toContain("Strong + cheap");
    expect(button()).not.toContain("Strong +");
  });
});
