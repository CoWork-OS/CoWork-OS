import { describe, expect, it } from "vitest";
import { diagnoseError, statusPageFor } from "../error-diagnosis";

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
