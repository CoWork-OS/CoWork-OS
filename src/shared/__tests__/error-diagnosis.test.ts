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

describe("time limits that CoWork set itself", () => {
  const unfinishedCheck =
    "Independent verification did not complete: the verifier timed out after 120s. The result is unverified. Retry the check to verify this work.";

  it("says that the final check ran out of time, not the provider", () => {
    const diagnosis = diagnoseError({
      message: unfinishedCheck,
      failureClass: "required_verification",
      providerType: "openai",
    });
    expect(diagnosis).toMatchObject({
      category: "check_timeout",
      title: "The final check ran out of time",
      steps: ["check_again", "diagnostics"],
    });
    expect(diagnosis.statusUrl).toBeUndefined();
    expect(failureReasonForDisplay(unfinishedCheck)).toBe("");
  });

  it.each([
    "Failed to meet success criteria: Verification failed (exit code null): Command timed out after 120s.",
    "Failed to meet success criteria after 3 attempts: Verification command error: Tool run_command timed out after 300s",
  ])("knows a success check that was cut off: %s", (message) => {
    expect(diagnoseError({ message, failureClass: "required_verification" }).category).toBe(
      "check_timeout",
    );
  });

  // Each text is what the code named beside it produces.
  it.each([
    ["Task timed out - exceeded maximum allowed execution time", "task_timeout"], // daemon
    ["Tool grep timed out after 30s", "step_timeout"], // executor-helpers withTimeout
    ["Tool native_app timed out after 500s", "step_timeout"],
    ["Command timed out after 120s", "step_timeout"], // shell-tools
    ["Step timed out after 900s", "step_timeout"], // executor
    ["Step soft-deadline reached after 810s", "step_timeout"],
    [
      "Tool mcp_js failed: MCP tool 'js' failed: Request timeout for method: tools/call",
      "step_timeout",
    ],
    [
      "MCP tool 'js' failed: Tool js failed: Request timeout for method: tools/call",
      "step_timeout",
    ],
    ["Notion API request timed out", "step_timeout"], // notion-api
    ["Google Drive upload request timed out", "step_timeout"],
    ["Remote agent request timed out after 60000ms", "step_timeout"], // remote-invoker
    ["Timeout waiting for remote ACP agent (300s)", "step_timeout"], // registry
    ["Timeout waiting for agent worker-1 (300s)", "step_timeout"],
    ["Timeout waiting for delegated work worker-1 (15s)", "step_timeout"],
    ["The job reached its time limit (max_hours) and was ended.", "step_timeout"], // gpu tools
    [
      "The command was ended because it ran out of time or memory. Use gpu_job_start for long work.",
      "step_timeout",
    ],
    [
      "Could not reach render-box (timed out). Check that it is running and that its address is still the same.",
      "machine_unreachable",
    ],
    [
      "Could not reach render-box (connection refused). Check that it is running and that its address is still the same.",
      "machine_unreachable",
    ],
    ["Approval request timed out", "approval_timeout"], // daemon
    ["Global turn limit exceeded: 500/500 turns. Task stopped.", "budget_exhausted"], // executor
    ["Iteration limit exceeded: 429/429 iterations.", "budget_exhausted"],
    [
      "Outcome unknown: gpu_run_command may have completed (outcome_unknown: Could not reach render-box (timed out).). Do not repeat it blindly.",
      "outcome_unknown",
    ],
  ])("%s", (message, category) => {
    expect(diagnoseError({ message }).category).toBe(category);
    // The main process reads "timed out" in the text as a provider reason too.
    expect(diagnoseError({ message, providerReason: "timeout" }).category).toBe(category);
    // A class left over from an earlier problem doesn't change what the text says.
    expect(diagnoseError({ message, failureClass: "provider_quota" }).category).toBe(category);
  });

  it("offers nothing about the provider or the model for them", () => {
    for (const message of [
      unfinishedCheck,
      "Task timed out - exceeded maximum allowed execution time",
      "Tool grep timed out after 30s",
      "Approval request timed out",
      "Could not reach render-box (timed out). Check that it is running and that its address is still the same.",
    ]) {
      const { title, detail, steps } = diagnoseError({ message, providerType: "openai" });
      expect(`${title} ${detail}`).not.toMatch(/provider|model/i);
      expect(steps).not.toContain("switch_model");
      expect(steps).not.toContain("status_page");
    }
  });

  it.each([
    "LLM execution step timed out after 240s",
    "LLM message processing timed out after 240s",
    "Plan creation timed out after 120s",
    "Request timed out.",
    "Ollama request timed out after 5 minutes. The model may be too slow or not responding.",
    "connect ETIMEDOUT 10.0.0.1:443",
  ])("still blames the provider when it was the one: %s", (message) => {
    expect(diagnoseError({ message }).category).toBe("timeout");
  });
});

describe("a check that finished and failed", () => {
  it("does not read the report's own words as the cause", () => {
    const report =
      "VERDICT: FAIL\nThe page shows a network timeout and a 429 from the provider's API key check.";
    expect(
      diagnoseError({
        message: report,
        failureClass: "required_verification",
        verificationReport: report,
      }).category,
    ).toBe("unverified");
    expect(
      diagnoseError({
        message:
          "Failed to meet success criteria: Verification failed (exit code 1): 2 tests timed out",
        failureClass: "required_verification",
      }).category,
    ).toBe("unverified");
  });

  it("does not hide a provider error behind an older report", () => {
    expect(
      diagnoseError({ message: "429 Too Many Requests", verificationReport: "VERDICT: FAIL" })
        .category,
    ).toBe("rate_limited");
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
