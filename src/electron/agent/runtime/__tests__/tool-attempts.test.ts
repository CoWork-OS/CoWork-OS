import { testToolAttemptStore as memoryStore } from "../../__tests__/helpers/tool-attempt-store";
import { describe, expect, it, vi } from "vitest";
import { TOOL_GROUPS, type ToolAttempt } from "../../../../shared/types";
import {
  describeUnverifiedAttempts,
  isToolOutcomeUnknownError,
  ToolAttemptTracker,
  toolIdempotencyKey,
  unresolvedUnknownAttempts,
} from "../tool-attempts";
import { normalizeToolOutcome } from "../tool-outcome";
import { resolveToolEffect, toolCallTarget } from "../tool-effect";

vi.mock("../../../mcp/tool-policy", () => ({ getConfiguredMcpToolPolicy: () => undefined }));

describe("resolveToolEffect", () => {
  it("tracks all writes and destructive operations, including the separate save after a video poll", () => {
    for (const name of [...TOOL_GROUPS["group:write"], ...TOOL_GROUPS["group:destructive"]]) {
      // The poll observes the existing generate_video attempt. video-job-receipts.test
      // exercises its nested write_file and proves failed intent persistence blocks publication.
      expect(resolveToolEffect(name), name).toBe(
        name === "get_video_generation_job" ? "read" : "write",
      );
    }
  });

  it("classifies reads, and MCP tools by their read-only hint", () => {
    expect(resolveToolEffect("read_file")).toBe("read");
    expect(resolveToolEffect("mcp_jira_search", { mcpReadOnly: () => true })).toBe("read");
    expect(resolveToolEffect("mcp_jira_create_issue", { mcpReadOnly: () => false })).toBe(
      "unknown",
    );
    expect(resolveToolEffect("mcp_unannotated", { mcpReadOnly: () => undefined })).toBe("unknown");
  });

  it("finds the target a call acts on", () => {
    expect(toolCallTarget({ path: "report.md", content: "x" })).toBe("report.md");
    expect(toolCallTarget({ url: "https://example.com" })).toBe("https://example.com");
    expect(toolCallTarget({ query: "x" })).toBeUndefined();
    expect(toolCallTarget({ url: "https://user:pass@example.com/token?key=secret#id" })).toBe(
      "https://example.com",
    );
    expect(toolCallTarget({ url: "data:private" })).toBeUndefined();
  });

  it("keeps undeclared handlers and HTTP writes out of the read lane", () => {
    expect(resolveToolEffect("new_native_integration")).toBe("unknown");
    expect(resolveToolEffect("http_request", { input: { method: "GET" } })).toBe("read");
    expect(resolveToolEffect("http_request", { input: { method: "POST" } })).toBe("write");
  });
});

describe("ToolAttemptTracker", () => {
  it("keys calls by task, step, tool and canonical arguments", () => {
    const key = toolIdempotencyKey("t1", "s1", "write_file", { path: "a", content: "b" });
    expect(key).toMatch(/^[a-f0-9]{32}$/);
    expect(toolIdempotencyKey("t1", "s1", "write_file", { content: "b", path: "a" })).toBe(key);
    expect(toolIdempotencyKey("t1", "s2", "write_file", { path: "a", content: "b" })).not.toBe(key);
  });

  it("records writes only, and completes them", async () => {
    const store = memoryStore();
    const tracker = new ToolAttemptTracker(store, "t1");
    expect(await tracker.begin("read_file", { path: "a" }, "read")).toBeNull();
    const handle = await tracker.begin("write_file", { path: "a", content: "x" }, "write", "s1");
    expect(handle?.attempt).toMatchObject({ status: "started", target: "a", stepId: "s1" });
    await tracker.record(handle, normalizeToolOutcome({ success: true }));
    expect(store.rows.get(handle!.attempt.id)?.status).toBe("completed");
  });

  it("turns a timeout after dispatch into an unknown outcome with read-back guidance", async () => {
    const store = memoryStore();
    const tracker = new ToolAttemptTracker(store, "t1");
    const handle = await tracker.begin("write_file", { path: "report.md", content: "x" }, "write");
    const surfaced = await tracker.failed(
      handle,
      new Error("Tool write_file timed out after 30s"),
      false,
    );

    expect(isToolOutcomeUnknownError(surfaced)).toBe(true);
    const message = (surfaced as Error).message;
    expect(message).toContain("Outcome unknown: write_file may have completed");
    expect(message).toContain("Do not repeat it blindly");
    expect(message).toContain("read_file or list_directory on report.md");
    expect(message).toContain(handle!.attempt.idempotencyKey);
    expect(store.rows.get(handle!.attempt.id)?.status).toBe("unknown");

    const confirm = (store.confirmFile = vi.fn().mockResolvedValue(false));
    const file = {
      path: "report.md",
      content: "x",
      truncated: false,
      size: 1,
      window: { start: 0, end: 1, total: 1 },
    };
    for (const invalid of [
      undefined,
      { ...file, path: "other" },
      { ...file, truncated: true },
      { ...file, format: "docx" },
      { ...file, size: 2 },
    ]) {
      await tracker.readBack("read_file", { path: "report.md" }, invalid);
    }
    await tracker.readBack("list_directory", { path: "report.md" }, file);
    expect(confirm).not.toHaveBeenCalled();
    await tracker.readBack("read_file", { path: "report.md" }, file);
    expect(confirm).toHaveBeenCalledWith(
      "t1",
      "report.md",
      handle!.attempt.expectedHash,
      expect.any(Number),
      undefined,
    );
    expect(store.rows.get(handle!.attempt.id)?.status).toBe("unknown");
  });

  it("offers the approval barrier only to the write that owns the recorded intent", async () => {
    const holdForApproval = vi.fn().mockResolvedValue(true);
    const markDispatched = vi.fn().mockResolvedValue(false);
    const store = Object.assign(memoryStore(), { holdForApproval, markDispatched });
    const tracker = new ToolAttemptTracker(store, "t1", "run-1");
    const ref = async (name: string) => {
      const { attempt } = (await tracker.begin(name, { path: name }, "write"))!;
      return { attemptId: attempt.id, idempotencyKey: attempt.idempotencyKey };
    };
    const write = await ref("write_file");

    expect(tracker.reviewedWriteBarrier(undefined)).toBeUndefined();
    expect(tracker.reviewedWriteBarrier(await ref("application_operation"))).toBeUndefined();
    const barrier = tracker.reviewedWriteBarrier(write)!;
    await barrier.hold();
    expect(holdForApproval).toHaveBeenCalledWith(write.attemptId, "t1", "run-1");
    await expect(barrier.release()).rejects.toThrow("no longer active");
  });

  it("keeps a definite failure as an error", async () => {
    const store = memoryStore();
    const tracker = new ToolAttemptTracker(store, "t1");
    const handle = await tracker.begin("write_file", { path: "a" }, "write");
    const error = new Error("Path is outside the workspace");
    expect(await tracker.failed(handle, error, false)).toBe(error);
    expect(store.rows.get(handle!.attempt.id)?.status).toBe("failed");
  });

  it("blocks mutations before dispatch when the store fails and keeps reads available", async () => {
    const tracker = new ToolAttemptTracker(
      {
        begin: async () => {
          throw new Error("database unavailable");
        },
        finish: async () => undefined,
      },
      "t1",
    );
    const invoke = vi.fn().mockResolvedValue({ success: true });
    for (const target of [tracker, new ToolAttemptTracker(undefined, "t1")]) {
      await expect(
        target.dispatch("write_file", { path: "a" }, undefined, invoke, (v) => v),
      ).rejects.toThrow("was not dispatched");
      await expect(
        target.dispatch("mcp_email_send", {}, undefined, invoke, (v) => v),
      ).rejects.toThrow("was not dispatched");
    }
    expect(invoke).not.toHaveBeenCalled();
    await tracker.dispatch("read_file", { path: "a" }, undefined, invoke, (v) => v);
    expect(invoke).toHaveBeenCalledOnce();
  });

  it("uses a separate operation and attempt for each intentional send", async () => {
    const store = memoryStore();
    const tracker = new ToolAttemptTracker(store, "t1", "run1");
    const invoke = vi.fn().mockResolvedValue({ success: true });
    for (let i = 0; i < 2; i++)
      await tracker.dispatch("mcp_email_send", { to: "x" }, { stepId: "s1" }, invoke, (v) => v);
    const [first, second] = [...store.rows.values()];
    expect(first.operationId).not.toBe(second.operationId);
    expect(first.id).not.toBe(second.id);
    expect(first.idempotencyKey).not.toBe(second.idempotencyKey);
    expect(first.argsHash).toBe(second.argsHash);
    expect(first.operationId).not.toBe(first.id);
    expect(invoke.mock.calls[0][0].toolAttempt.attemptId).toBe(first.id);
  });

  it("leaves an open row if outcome persistence fails after dispatch", async () => {
    const store = memoryStore();
    store.finish = vi.fn().mockRejectedValue(new Error("disk full"));
    const tracker = new ToolAttemptTracker(store, "t1");
    const invoke = vi.fn().mockResolvedValue({ success: true });
    await expect(
      tracker.dispatch("write_file", {}, undefined, invoke, (v) => v),
    ).rejects.toMatchObject({ outcome: "unknown" });
    expect(invoke).toHaveBeenCalledOnce();
    expect(store.finish).toHaveBeenCalledOnce();
    expect([...store.rows.values()][0].status).toBe("started");
  });

  it.each([
    [undefined, "unknown"],
    [{ status: "accepted" }, "unknown"],
    [
      { status: "accepted", success: true, verdict: "proved", statementSha256: "a".repeat(64) },
      "unknown",
    ],
    [{ success: true, status: "timeout" }, "unknown"],
    [{ success: true, status: "failed" }, "failed"],
    [{ status: "denied" }, "failed"],
    [{ status: "cancelled" }, "cancelled"],
    [{ success: true }, "completed"],
  ] as const)("records the canonical verdict for %j", async (result, status) => {
    const store = memoryStore();
    const tracker = new ToolAttemptTracker(store, "t1");
    const run = tracker.dispatch(
      "write_file",
      {},
      undefined,
      async () => result,
      (v) => v,
    );
    if (status === "unknown") await expect(run).rejects.toMatchObject({ outcome: "unknown" });
    else if (status === "completed") await expect(run).resolves.toMatchObject({ success: true });
    else await expect(run).resolves.toMatchObject({ success: false });
    expect([...store.rows.values()][0].status).toBe(status);
  });

  it("keeps a job handle usable and records only the matched background exit", async () => {
    const store = memoryStore();
    const tracker = new ToolAttemptTracker(store, "t1");
    let exit: ReturnType<ToolAttemptTracker["backgroundExit"]>;
    const payload = await tracker.dispatch(
      "run_command",
      { background: true },
      {},
      async (runtime) => {
        exit = tracker.backgroundExit(runtime.toolAttempt as Any);
        return { process_id: "proc-4", status: "running", running: true, success: true };
      },
      (value) => value,
    );
    expect(payload).toMatchObject({
      success: false,
      status: "running",
      process_id: "proc-4",
      pending: true,
    });
    const attempt = [...store.rows.values()][0];
    expect(attempt).toMatchObject({ status: "unknown", reason: "awaiting_receipt" });
    expect(
      tracker.backgroundExit({ attemptId: attempt.id, idempotencyKey: "wrong" }),
    ).toBeUndefined();
    exit!(0, false);
    await Promise.resolve();
    expect(store.rows.get(attempt.id)).toMatchObject({
      status: "completed",
      reason: "late_receipt",
    });
  });

  it("confirms the start of a background command, whose exit may beat the acknowledgement", async () => {
    const running = {
      success: true,
      background: true,
      process_id: "bg-1",
      status: "running",
      running: true,
    };
    const store = memoryStore();
    const tracker = new ToolAttemptTracker(store, "t1");
    const start = (exitEarly: boolean) =>
      tracker.dispatch(
        "run_command",
        { command: "npm run dev", background: true },
        {},
        async (runtime) => {
          if (exitEarly) tracker.backgroundExit(runtime.toolAttempt as Any)!(1, false);
          return running;
        },
        (value) => value,
      );
    await expect(start(false)).resolves.toBe(running);
    await expect(start(true)).resolves.toBe(running);
    expect([...store.rows.values()]).toMatchObject([
      { status: "completed", reason: "background_started" },
      { status: "failed", reason: "late_receipt" },
    ]);
  });

  it("stops a cancellation that arrives while intent is being saved", async () => {
    const store = memoryStore();
    const tracker = new ToolAttemptTracker(store, "t1");
    const controller = new AbortController();
    const invoke = vi.fn();
    const run = tracker.dispatch("write_file", {}, { signal: controller.signal }, invoke, (v) => v);
    controller.abort();
    await expect(run).rejects.toThrow();
    expect(invoke).not.toHaveBeenCalled();
    expect([...store.rows.values()][0].status).toBe("cancelled");
  });
});

describe("unresolved unknown attempts", () => {
  const attempt = (overrides: Partial<ToolAttempt>): ToolAttempt => ({
    id: "a",
    taskId: "t1",
    toolName: "write_file",
    argsHash: "h",
    idempotencyKey: "k1",
    effect: "write",
    status: "unknown",
    startedAt: 1,
    ...overrides,
  });

  it("stay open regardless of other completed attempts, even with the same key", () => {
    expect(unresolvedUnknownAttempts([attempt({})])).toHaveLength(1);
    expect(unresolvedUnknownAttempts([attempt({ status: "checked" })])).toHaveLength(0);
    expect(
      unresolvedUnknownAttempts([attempt({}), attempt({ id: "b", status: "completed" })]),
    ).toHaveLength(1);
    expect(
      unresolvedUnknownAttempts([attempt({ id: "b", status: "completed" }), attempt({})]),
    ).toHaveLength(1);
    expect(unresolvedUnknownAttempts([attempt({ status: "started" })])).toHaveLength(1);
    expect(
      unresolvedUnknownAttempts([
        attempt({}),
        attempt({ id: "b", status: "completed", idempotencyKey: "k2" }),
      ]),
    ).toHaveLength(1);
  });

  it("are named in the completion note", () => {
    expect(describeUnverifiedAttempts([attempt({ target: "report.md" })])).toMatch(
      /^Not verified: write_file on report\.md\. This call may or may not have taken effect/,
    );
  });
});
