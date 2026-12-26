import { describe, expect, it } from "vitest";

import {
  ANTHROPIC_SUBSCRIPTION_TOKEN_REFUSED,
  ANTHROPIC_SUBSCRIPTION_TOKEN_REMOVED,
} from "../../../shared/anthropic-subscription-token";
import {
  buildClaudeCredentialInput,
  claudeKeyNotice,
  resolveOpenAIReasoningEffort,
  resolveOpenAITextVerbosity,
  selectClaudeModelKey,
} from "../settings-llm-helpers";

describe("settings-llm-helpers", () => {
  it("sends only the Claude API key to refresh models", () => {
    expect(buildClaudeCredentialInput({ apiKey: " sk-ant-api-key " })).toEqual({
      apiKey: "sk-ant-api-key",
    });
    expect(buildClaudeCredentialInput({ apiKey: " " })).toBeUndefined();
    expect(buildClaudeCredentialInput(undefined)).toBeUndefined();
  });

  it("explains a subscription token in the key field, and one removed from saved settings", () => {
    expect(claudeKeyNotice("sk-ant-oat01-fixture", false)).toBe(
      ANTHROPIC_SUBSCRIPTION_TOKEN_REFUSED,
    );
    expect(claudeKeyNotice("", true)).toBe(ANTHROPIC_SUBSCRIPTION_TOKEN_REMOVED);
    expect(claudeKeyNotice("sk-ant-api-key", true)).toBeNull();
    expect(claudeKeyNotice("", false)).toBeNull();
  });

  it("keeps the persisted Claude model when the refreshed list still includes it", () => {
    expect(selectClaudeModelKey([{ key: "sonnet-4-6" }, { key: "opus-4-6" }], "opus-4-6")).toBe(
      "opus-4-6",
    );
  });

  it("loads OpenAI GPT-5.5 control defaults and saved values", () => {
    expect(resolveOpenAIReasoningEffort()).toBe("medium");
    expect(resolveOpenAIReasoningEffort({ model: "gpt-6.1-terra", reasoningEffort: "none" })).toBe(
      "none",
    );
    expect(resolveOpenAITextVerbosity()).toBe("medium");
    expect(
      resolveOpenAIReasoningEffort({
        model: "gpt-5.5",
        reasoningEffort: "xhigh",
      }),
    ).toBe("xhigh");
    expect(
      resolveOpenAIReasoningEffort({
        model: "gpt-5.6-sol",
        reasoningEffort: "max",
      }),
    ).toBe("max");
    expect(
      resolveOpenAIReasoningEffort({
        model: "gpt-5.6-terra",
        reasoningEffort: "ultra",
      }),
    ).toBe("ultra");
    expect(
      resolveOpenAITextVerbosity({
        model: "gpt-5.5",
        textVerbosity: "low",
      }),
    ).toBe("low");
  });
});
