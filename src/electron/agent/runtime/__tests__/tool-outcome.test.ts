import { describe, expect, it } from "vitest";
import { normalizeToolOutcome, projectToolResult, toToolEnvelopeStatus } from "../tool-outcome";

describe("background processes", () => {
  const running = { success: true, process_id: "bg-1", status: "running", running: true };

  it("confirms a start and a read without waiting for the exit", () => {
    expect(
      normalizeToolOutcome({ ...running, background: true }, undefined, {
        toolName: "run_command",
        effect: "unknown",
      }),
    ).toMatchObject({ status: "success", success: true, startedProcessId: "bg-1" });
    const read = normalizeToolOutcome(running, undefined, {
      toolName: "process_output",
      effect: "read",
    });
    expect(read).toMatchObject({ status: "success", success: true });
    expect(read.startedProcessId).toBeUndefined();
  });

  it("takes this from CoWork's own process tools only, and never over a failure", () => {
    const outcome = (value: object, toolName: string) =>
      normalizeToolOutcome(value, undefined, { toolName, effect: "unknown" }).success;
    expect(outcome({ ...running, background: true }, "mcp_ci_run_command")).toBe(false);
    expect(outcome({ ...running, background: true, error: "lost" }, "run_command")).toBe(false);
    expect(outcome(running, "run_command")).toBe(false);
  });
});

describe("wait_for_agent while the sub-agent works", () => {
  const running = {
    success: true,
    status: "running",
    task_id: "child-1",
    message: "Running; its result will arrive automatically.",
  };
  const context = { toolName: "wait_for_agent", effect: "read" } as const;

  it("is pending, neither a failure nor a success, and tells the model that it runs", () => {
    const outcome = normalizeToolOutcome(running, undefined, context);
    expect(outcome).toMatchObject({
      status: "unknown",
      success: false,
      retryable: false,
      pending: { state: "running", id: "child-1" },
    });
    const seen = projectToolResult(running, outcome) as Record<string, unknown>;
    expect(seen).toMatchObject({
      success: false,
      status: "running",
      pending: true,
      task_id: "child-1",
      message: running.message,
    });
    expect(seen.error).toBeUndefined();
    // A second look at the recorded answer comes to the same verdict.
    expect(normalizeToolOutcome(seen, undefined, context).pending).toEqual(outcome.pending);
  });

  it.each([
    ["mcp_crew_wait_for_agent", running],
    ["wait_for_agent", { ...running, error: "lost" }],
    ["wait_for_agent", { ...running, task_id: "" }],
    ["wait_for_agent", { ...running, status: "queued" }],
    [undefined, running],
  ])("does not take this from %s with %j", (toolName, value) => {
    const outcome = normalizeToolOutcome(value, undefined, { toolName, effect: "read" });
    expect(outcome.success).toBe(false);
    expect(outcome.pending).toBeUndefined();
  });

  it.each(["failed", "cancelled", "not_found"])(
    "still reports a sub-agent that is %s",
    (status) => {
      const ended = { success: false, status, task_id: "child-1", error: "It ended" };
      const outcome = normalizeToolOutcome(ended, undefined, context);
      expect(outcome).toMatchObject({ success: false, reason: "It ended" });
      expect(outcome.pending).toBeUndefined();
    },
  );

  it("still succeeds when the sub-agent is done", () => {
    const done = { ...running, status: "completed", result_summary: "Done." };
    expect(normalizeToolOutcome(done, undefined, context).success).toBe(true);
  });
});

describe("normalizeToolOutcome", () => {
  it("normalizes successful envelopes and nested results", () => {
    expect(
      normalizeToolOutcome({
        envelope: { status: "success", structuredData: { value: 42 } },
      }),
    ).toMatchObject({ status: "success", success: true, blocked: false });
  });

  it("treats explicit error signals as errors even when a result is present", () => {
    expect(
      normalizeToolOutcome({
        result: { success: true },
        is_error: true,
        error: "transport failed",
      }),
    ).toMatchObject({ status: "error", success: false, error: "transport failed" });
    expect(toToolEnvelopeStatus("unknown")).toBe("unknown");
  });

  it("recognizes legacy ok:false failure envelopes", () => {
    expect(normalizeToolOutcome({ ok: false, message: "request failed" })).toMatchObject({
      status: "error",
      success: false,
    });
  });

  it("keeps blocked and cancelled outcomes distinct from ordinary errors", () => {
    expect(normalizeToolOutcome({ status: "denied", reason: "policy" })).toMatchObject({
      status: "blocked",
      blocked: true,
      success: false,
    });
    expect(normalizeToolOutcome({ status: "aborted", retryable: true })).toMatchObject({
      status: "cancelled",
      blocked: false,
      success: false,
      retryable: true,
    });
    expect(normalizeToolOutcome({ status: "forbidden" })).toMatchObject({
      status: "blocked",
      blocked: true,
      success: false,
    });
  });

  it("does not treat queued or running envelopes as completed", () => {
    expect(normalizeToolOutcome({ status: "queued", result: { value: 1 } })).toMatchObject({
      status: "unknown",
      success: false,
    });
    expect(
      normalizeToolOutcome({
        envelope: { status: "success" },
        is_error: true,
        error: "late transport failure",
      }),
    ).toMatchObject({ status: "error", success: false });
  });

  it.each([
    { success: true, pending: true, jobId: "job-1", provider: "gemini" },
    { result: { success: true, pending: true, jobId: "job-1" } },
    { success: true, status: "completed", pending: true, jobId: "job-1" },
  ])("holds a pending job open even without a status: %j", (result) => {
    expect(
      normalizeToolOutcome(result, undefined, { effect: "write", toolName: "generate_video" }),
    ).toMatchObject({
      success: false,
      status: "unknown",
      retryable: false,
      pending: { id: "job-1", state: "queued" },
    });
    expect(normalizeToolOutcome(result).success).toBe(false);
  });

  it("does not promote a pending acknowledgement missing its job id", () => {
    expect(
      normalizeToolOutcome({ success: true, pending: true }, undefined, { effect: "write" }),
    ).toMatchObject({
      status: "unknown",
      success: false,
      retryable: false,
    });
  });

  it("does not turn a missing result into a success", () => {
    expect(normalizeToolOutcome(undefined)).toMatchObject({
      status: "unknown",
      success: false,
    });
    expect(normalizeToolOutcome({ tool: "write_file", toolUseId: "call-1" })).toMatchObject({
      status: "unknown",
      success: false,
    });
    expect(normalizeToolOutcome(null, new Error("boom"))).toMatchObject({
      status: "error",
      success: false,
    });
  });

  it.each([
    undefined,
    null,
    { success: true, timedOut: true },
    { result: { ok: true, timed_out: true } },
    { tool: "read_file", toolUseId: "call-1" },
  ])("treats a missing or timed-out read as a failed read %j", (value) => {
    expect(normalizeToolOutcome(value, undefined, { effect: "read" })).toMatchObject({
      status: "error",
      success: false,
    });
    expect(normalizeToolOutcome(value, undefined, { effect: "write" })).toMatchObject({
      status: "unknown",
      success: false,
    });
  });

  it.each(["partial", "unverified", "needs_decision"])(
    "withholds write success for a %s receipt",
    (status) => {
      expect(
        normalizeToolOutcome({ success: true, status }, undefined, { effect: "write" }),
      ).toMatchObject({ status: "unknown", success: false });
    },
  );

  it("reports a timed-out or disconnected write as an unknown outcome, not an error", () => {
    for (const message of [
      "Tool write_file timed out after 30s",
      "socket hang up",
      "MCP transport closed",
    ]) {
      expect(
        normalizeToolOutcome(undefined, new Error(message), { effect: "write" }),
      ).toMatchObject({
        status: "unknown",
        retryable: false,
        reason: expect.stringMatching(/^outcome_unknown/),
      });
    }
    expect(
      normalizeToolOutcome(undefined, new Error("stopped"), { effect: "unknown", aborted: true }),
    ).toMatchObject({ status: "unknown" });
    expect(
      normalizeToolOutcome({ status: "timeout" }, undefined, { effect: "write" }),
    ).toMatchObject({ status: "unknown" });
  });

  it.each([
    [{ status: "failed", error: "connection reset" }, "unknown"],
    [{ success: true, timedOut: true }, "unknown"],
    [{ status: "failed", error: "timed out", dispatched: false }, "error"],
    [{ status: "blocked", error: "approval timed out" }, "blocked"],
    [{ isError: true, structuredContent: { status: "unknown" } }, "unknown"],
    [{ success: true, structuredContent: { success: false } }, "error"],
    [{ success: true, envelope: { status: "ok", structuredData: { isError: true } } }, "error"],
    [{ result: { ok: true, is_error: true } }, "error"],
    [{ result: { success: true, error: false } }, "success"],
  ] as const)("makes the same effect-aware decision on wrapped results %j", (input, status) => {
    expect(normalizeToolOutcome(input, undefined, { effect: "write" }).status).toBe(status);
  });

  it("treats a connector's write statuses as success, and its unknown as unknown", () => {
    for (const status of ["created", "already_exists"]) {
      expect(normalizeToolOutcome({ status, data: { id: "1" } })).toMatchObject({
        status: "success",
        success: true,
      });
    }
    expect(
      normalizeToolOutcome(
        undefined,
        new Error("MCP tool 'jira.create_issue' failed: Outcome unknown: No response from the API"),
        { effect: "unknown" },
      ),
    ).toMatchObject({ status: "unknown" });
  });

  it("keeps the old handling for reads and for definite write failures", () => {
    expect(
      normalizeToolOutcome(undefined, new Error("Tool read_file timed out after 30s"), {
        effect: "read",
      }),
    ).toMatchObject({ status: "error" });
    expect(
      normalizeToolOutcome(undefined, new Error("Path is outside the workspace"), {
        effect: "write",
      }),
    ).toMatchObject({ status: "error" });
    expect(normalizeToolOutcome({ status: "timeout" })).toMatchObject({ status: "error" });
  });
});

describe("projectToolResult", () => {
  const project = (value: object) => projectToolResult(value, normalizeToolOutcome(value));

  it("names the exit code of a command that ran and failed", () => {
    expect(
      project({ success: false, exitCode: 1, terminationReason: "normal", stdout: "1 failing" }),
    ).toMatchObject({ error: "Command exited with code 1", exitCode: 1, stdout: "1 failing" });
  });

  it("does not describe a stopped command as a normal exit", () => {
    expect(
      project({ success: false, exitCode: 143, terminationReason: "user_stopped" }),
    ).toMatchObject({ error: "error" });
  });
});

describe("sub-agent results", () => {
  const context = { toolName: "spawn_agent", effect: "write" } as const;

  it("does not doubt a start because the wait for the agent timed out", () => {
    const outcome = normalizeToolOutcome(
      { success: false, task_id: "child", message: "Timeout waiting", error: "TIMEOUT" },
      undefined,
      context,
    );
    expect(outcome).toMatchObject({ status: "error", agentRunning: true });
  });

  it("does not doubt a start because the agent's own work timed out", () => {
    const value = { success: false, task_id: "child", message: "x", error: "Request timed out" };
    const outcome = normalizeToolOutcome(value, undefined, context);
    expect(outcome.status).toBe("error");
    expect(outcome.agentRunning).toBeUndefined();
    // Another tool cannot claim this with the same fields.
    expect(
      normalizeToolOutcome(value, undefined, { ...context, toolName: "mcp_x_send" }).status,
    ).toBe("unknown");
  });

  it("keeps a failed hand-over without an agent uncertain", () => {
    expect(
      normalizeToolOutcome({ success: false, error: "ECONNRESET" }, undefined, context).status,
    ).toBe("unknown");
  });
});
