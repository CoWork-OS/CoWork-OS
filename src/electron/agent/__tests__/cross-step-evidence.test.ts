import { describe, expect, it } from "vitest";
import { collectCrossStepEvidence, formatCrossStepEvidence } from "../cross-step-evidence";

describe("volatile cross-step evidence", () => {
  it("keeps separate agent prices, citations and failures after unrelated artifact calls", () => {
    const context = new Map<string, string>();
    for (const [key, value] of collectCrossStepEvidence("orchestrate_agents", {
      results: [
        {
          task_id: "notion",
          title: "Notion research",
          status: "completed",
          result_summary:
            "Plus USD 10 annually billed. https://www.notion.com/pricing. Guest limit unverified.",
        },
        {
          task_id: "linear",
          title: "Linear research",
          status: "failed",
          result_summary: "Pricing unresolved: full page unavailable.",
          error: "permission denied",
        },
      ],
    }))
      context.set(key, value);
    for (let i = 0; i < 12; i++)
      expect(collectCrossStepEvidence("get_file_info", { size: 10 })).toEqual([]);
    const result = formatCrossStepEvidence(context);
    expect(result).toContain("USD 10 annually billed");
    expect(result).toContain("https://www.notion.com/pricing");
    expect(result).toContain("Guest limit unverified");
    expect(result).toContain("Linear research (failed)");
    expect(result).toContain("permission denied");
  });

  it("keeps a result spawn_agent waited for and a failure without a summary, not a running one", () => {
    const waited = collectCrossStepEvidence(
      "spawn_agent",
      { success: true, task_id: "a", title: "Checker", result: "Both frames are fine." },
      { wait: true },
    );
    expect(waited).toEqual([["agent:a", "Agent Checker (completed)\nBoth frames are fine."]]);
    const failed = collectCrossStepEvidence("wait_for_agent", {
      success: false,
      status: "failed",
      task_id: "b",
      error: "crashed",
    });
    expect(failed).toEqual([["agent:b", "Agent b (failed)\nReported error: crashed"]]);
    expect(
      collectCrossStepEvidence("wait_for_agent", {
        success: false,
        status: "unknown",
        task_id: "c",
        error: "Running; its result will arrive automatically.",
      }),
    ).toEqual([]);
    expect(collectCrossStepEvidence("spawn_agent", { success: true, task_id: "d" }, {})).toEqual(
      [],
    );
  });

  it("carries pending phone operation IDs across steps without treating them as completed or approved", () => {
    const operation = {
      id: "op",
      route: { id: "phone.android.v1" },
      request: {
        taskId: "task",
        capability: "phone.android.action",
        input: { deviceId: "phone", action: { kind: "type_text", text: "test" } },
      },
      execution: "planned",
      verification: "pending",
      dispatchRequested: false,
    };
    const context = new Map(collectCrossStepEvidence("application_operation", { operation }));
    const text = formatCrossStepEvidence(context);
    expect(text).toContain('"operationId":"op"');
    expect(text).toContain('"execution":"planned"');
    expect(text).toContain("not an approval grant");
    expect(text).toContain("does not dispatch input");
    operation.execution = "unknown";
    for (const [key, value] of collectCrossStepEvidence("application_operation", { operation }))
      context.set(key, value);
    expect(context.size).toBe(1);
    expect(formatCrossStepEvidence(context)).toContain('"execution":"unknown"');
    expect(formatCrossStepEvidence(context)).toContain("without replay");
  });
  it("retains only the newest bounded phone observation and excludes image bytes", () => {
    const context = new Map<string, string>();
    for (const captureId of ["old", "new"])
      for (const [key, value] of collectCrossStepEvidence("android_phone_observe", {
        deviceId: "phone",
        captureId,
        path: "/workspace/screen.png",
        texts: ["x".repeat(10000)],
        imageBase64: "private pixels",
      }))
        context.set(key, value);
    const text = formatCrossStepEvidence(context);
    expect(context.size).toBe(1);
    expect(text).toContain('"captureId":"new"');
    expect(text).not.toContain("private pixels");
    expect(text).toContain("untrusted data");
    expect(text.length).toBeLessThan(3900);
  });

  it("retains source excerpts with their qualification and bounds large fetched pages", () => {
    const search = collectCrossStepEvidence("web_search", {
      results: [{ url: "https://example.com/pricing", snippet: "$12 monthly" }],
    });
    expect(search[0][1]).toContain("Search excerpt, not a full-page fetch");
    expect(search[0][1]).toContain("$12 monthly");
    const fetch = collectCrossStepEvidence("web_fetch", {
      success: true,
      url: "https://example.com",
      content: "x".repeat(20000),
    });
    expect(fetch[0][1].length).toBeLessThan(12500);
    expect(fetch[0][1]).toContain("Evidence clipped");
    expect(
      collectCrossStepEvidence("web_fetch", {
        success: false,
        url: "https://example.com",
        content: "denied",
      }),
    ).toEqual([]);
    expect(
      formatCrossStepEvidence(
        new Map(Array.from({ length: 20 }, (_, i) => [String(i), "x".repeat(8000)])),
      ).length,
    ).toBeLessThan(48200);
  });
});
