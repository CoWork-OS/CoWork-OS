import { describe, expect, it } from "vitest";
import { diagnoseError, failureReasonForDisplay, statusPageFor } from "../error-diagnosis";

describe("failures of the agent's own completion checks", () => {
  const unmet = "Task failed: mutation-required contract unmet - Fix the network timeout.";

  it("does not read the step's own words as the cause", () => {
    expect(diagnoseError({ message: unmet }).category).toBe("unfinished");
    expect(
      diagnoseError({ message: unmet, failureClass: "contract_unmet_write_required" }).category,
    ).toBe("unfinished");
    expect(
      diagnoseError({
        message: "Task failed: high-risk verification gate did not pass - Check the API key.",
        failureClass: "required_verification",
      }).category,
    ).toBe("unverified");
  });

  it("still names a provider failure when the class is only a consequence", () => {
    expect(
      diagnoseError({ message: "429 Too Many Requests", failureClass: "required_contract" })
        .category,
    ).toBe("rate_limited");
  });

  it("shows the unfinished steps instead of the internal wording", () => {
    expect(failureReasonForDisplay(unmet)).toBe("Not finished: Fix the network timeout.");
    expect(failureReasonForDisplay("Task failed: 2 step(s) failed - Write a.md; Write b.md")).toBe(
      "Not finished: Write a.md; Write b.md",
    );
    expect(
      failureReasonForDisplay("Task missing execution evidence: no plan step completed."),
    ).toBe("");
  });

  it("keeps a provider's own words", () => {
    const message = "ChatGPT usage limit reached. Resets at 15:00.";
    expect(failureReasonForDisplay(message)).toBe(message);
  });
});

describe("diagnoseError", () => {
  it("uses the provider's reason first", () => {
    expect(diagnoseError({ providerReason: "authentication", message: "x" })).toMatchObject({
      category: "authentication",
      steps: ["open_providers", "retry", "diagnostics"],
    });
    expect(diagnoseError({ providerReason: "overloaded" }).category).toBe("provider_outage");
    expect(diagnoseError({ providerReason: "connection" }).category).toBe("network");
    expect(diagnoseError({ providerReason: "context_overflow" }).category).toBe("context_overflow");
  });

  it("tells a missing model from other bad requests", () => {
    expect(diagnoseError({ providerReason: "invalid_request", providerStatus: 404 }).category).toBe(
      "model_not_found",
    );
    expect(
      diagnoseError({
        providerReason: "invalid_request",
        message: "The model `gpt-x` does not exist",
      }).category,
    ).toBe("model_not_found");
  });

  it("falls back to the error text for older events", () => {
    expect(diagnoseError({ message: "429 Too Many Requests" }).category).toBe("rate_limited");
    expect(diagnoseError({ message: "Incorrect API key provided" }).category).toBe(
      "authentication",
    );
    expect(diagnoseError({ message: "getaddrinfo ENOTFOUND api.example.com" }).category).toBe(
      "network",
    );
    expect(
      diagnoseError({ message: "This model's maximum context length is 8192 tokens" }).category,
    ).toBe("context_overflow");
    expect(diagnoseError({ message: "Tool blocked by policy" }).category).toBe("permission_denied");
    expect(diagnoseError({ failureClass: "budget_exhausted" }).category).toBe("budget_exhausted");
    expect(diagnoseError({ message: "weird" }).category).toBe("unknown");
  });

  it("tells a used-up plan from a request that came too fast", () => {
    const limit = diagnoseError({ providerReason: "usage_limit", providerStatus: 429 });
    expect(limit.category).toBe("usage_limit");
    expect(limit.steps[0]).toBe("switch_model");
    expect(
      diagnoseError({ message: "You have hit your ChatGPT usage limit (plus plan)." }).category,
    ).toBe("usage_limit");
  });

  it("offers the status page only for a provider that has one", () => {
    const withPage = diagnoseError({ providerReason: "server_error", providerType: "openai" });
    expect(withPage.statusUrl).toBe("https://status.openai.com");
    expect(withPage.steps).toContain("status_page");
    const without = diagnoseError({ providerReason: "server_error", providerType: "ollama" });
    expect(without.statusUrl).toBeUndefined();
    expect(without.steps).not.toContain("status_page");
    expect(statusPageFor("anthropic-bedrock")).toBe("https://status.anthropic.com");
    expect(statusPageFor("__proto__")).toBeUndefined();
  });
});
