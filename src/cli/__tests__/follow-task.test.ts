import { afterEach, describe, expect, it, vi } from "vitest";
import { ControlPlaneClient, type ControlPlaneFrame } from "../control-plane-client";
import { once } from "node:events";
import { sanitizeTimelineEventForStorage } from "../../electron/agent/timeline-payload-sanitizer";
import { WebSocketServer } from "ws";
import { stoppedRunCases } from "../../shared/__tests__/run-outcome-cases";
import { main } from "../main";

const followArgs = ["tasks", "attach", "task-1", "--remote", "--token", "test-token", "--json"];

function setup() {
  let listener: ((frame: ControlPlaneFrame) => void) | undefined;
  const connect = vi.spyOn(ControlPlaneClient.prototype, "connect").mockResolvedValue();
  const request = vi.spyOn(ControlPlaneClient.prototype, "request");
  const off = vi.fn(() => {
    listener = undefined;
  });
  const on = vi.spyOn(ControlPlaneClient.prototype, "onEvent").mockImplementation((handler) => {
    listener = handler;
    return off;
  });
  const send = (payload: object) => listener?.({ type: "event", event: "task.event", payload });
  vi.spyOn(ControlPlaneClient.prototype, "close").mockImplementation(() => {});
  return { connect, request, on, off, send, output: capture() };
}

function capture() {
  const output: Record<string, unknown>[] = [];
  vi.spyOn(process.stdout, "write").mockImplementation((chunk: string | Uint8Array) => {
    output.push(JSON.parse(String(chunk)));
    return true;
  });
  return output;
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("following a remote run", () => {
  it.each([false, true])(
    "recovers a long remote answer and retains bounded JSON frames (json=%s)",
    async (json) => {
      const { request } = setup();
      const output = vi.mocked(process.stdout.write).mockReturnValue(true);
      const resultSummary = "a".repeat(90_000) + " İzmir ✓";
      const events = [
        sanitizeTimelineEventForStorage({
          id: "a",
          schemaVersion: 2,
          timestamp: 1,
          taskId: "task-1",
          type: "timeline_step_updated",
          legacyType: "assistant_message",
          payload: { message: resultSummary, taskRunId: "r" },
        }),
        sanitizeTimelineEventForStorage({
          id: "b",
          schemaVersion: 2,
          timestamp: 2,
          taskId: "task-1",
          type: "task_completed",
          payload: { resultSummary, taskRunId: "r" },
        }),
      ];
      request.mockResolvedValueOnce({ events }).mockResolvedValueOnce({
        task: {
          id: "task-1",
          runId: "r",
          status: "completed",
          terminalStatus: "ok",
          resultSummary,
        },
      });
      expect(await main(json ? followArgs : followArgs.slice(0, -1))).toBe(0);
      const lines = output.mock.calls.map(([chunk]) => String(chunk).trim());
      if (json) {
        const rows = lines.map((line) => JSON.parse(line));
        expect(rows.map((row) => row.type)).toEqual([
          "timeline_step_updated",
          "task_completed",
          "result_summary",
          "task_outcome",
        ]);
        expect(rows[2].message === resultSummary).toBe(true);
      } else {
        expect(lines).toHaveLength(2);
        expect(lines[0] === resultSummary).toBe(true);
        expect(lines[1]).toBe("Completed");
      }
    },
  );
  it.each([
    ["echo", "run-1", "Yes.", ["Yes."]],
    ["different result", "run-1", "No, the job is pending.", ["Yes.", "No, the job is pending."]],
    ["another run", "run-2", "Yes.", ["Yes.", "Yes."]],
  ] as const)(
    "keeps remote answers scoped to the current run (%s)",
    async (_, runId, resultSummary, expected) => {
      const { request, send } = setup();
      const output = vi.mocked(process.stdout.write).mockReturnValue(true);
      request
        .mockImplementationOnce(async () => {
          send({
            eventId: "terminal",
            taskId: "task-1",
            type: "timeline_group_finished",
            payload: { legacyType: "task_completed", runId, resultSummary },
          });
          return {
            events: [
              {
                id: "reply",
                taskId: "task-1",
                type: "timeline_step_updated",
                payload: { legacyType: "assistant_message", taskRunId: "run-1", message: "Yes." },
              },
            ],
          };
        })
        .mockResolvedValueOnce({
          task: {
            id: "task-1",
            status: "completed",
            terminalStatus: "ok",
            runId,
            resultSummary,
          },
        });
      expect(await main(followArgs.slice(0, -1))).toBe(0);
      expect(output.mock.calls.map(([chunk]) => String(chunk).trim())).toEqual([
        ...expected.map((answer) => "task.event task-1: " + answer),
        "Completed",
      ]);
    },
  );

  it("uses the durable remote result if the final answer never arrived in event history", async () => {
    const { request } = setup();
    const output = vi.mocked(process.stdout.write).mockReturnValue(true);
    request.mockResolvedValueOnce({ events: [] }).mockResolvedValueOnce({
      task: { id: "task-1", status: "completed", terminalStatus: "ok", resultSummary: "Saved." },
    });
    expect(await main(followArgs.slice(0, -1))).toBe(0);
    expect(output.mock.calls.map(([chunk]) => String(chunk).trim())).toEqual([
      "Saved.",
      "Completed",
    ]);
  });

  it("retains separate answer and completion frames and exactly one JSON outcome", async () => {
    const { request, output } = setup();
    const events = [
      { taskId: "task-1", id: "reply", type: "assistant_message", payload: { message: "Yes." } },
      { taskId: "task-1", id: "done", type: "task_completed", payload: { resultSummary: "Yes." } },
    ];
    request.mockResolvedValueOnce({ events }).mockResolvedValueOnce({
      task: { id: "task-1", status: "completed", terminalStatus: "ok", resultSummary: "Yes." },
    });
    expect(await main(followArgs)).toBe(0);
    expect(output).toEqual([
      ...events,
      expect.objectContaining({ type: "task_outcome", outcome: "verified" }),
    ]);
  });

  it.each(stoppedRunCases)(
    "reconciles $label against the persisted task",
    async ({ snapshot, kind, exitCode }) => {
      const { request, output, on, off } = setup();
      request
        .mockResolvedValueOnce({
          events: [{ id: "old", taskId: "task-1", type: "task_status", status: "completed" }],
        })
        .mockResolvedValueOnce({ task: { id: "task-1", ...snapshot } });

      expect(await main(followArgs)).toBe(exitCode);
      expect(on.mock.invocationCallOrder[0]).toBeLessThan(request.mock.invocationCallOrder[0]);
      expect(request).toHaveBeenLastCalledWith("task.get", { taskId: "task-1" });
      expect(off).toHaveBeenCalledOnce();
      expect(output.at(-1)).toMatchObject({
        type: "task_outcome",
        taskId: "task-1",
        outcome: kind,
        exitCode,
      });
    },
  );
  it("de-duplicates live/history overlap and discards a stale terminal snapshot during a resume", async () => {
    const { request, output, send } = setup();
    const event = { taskId: "task-1", eventId: "same", type: "task_completed" };
    request
      .mockImplementationOnce(async () => {
        send(event);
        send({ taskId: "another", type: "task_cancelled" });
        return { events: [{ ...event, id: "stored-row" }] };
      })
      .mockImplementationOnce(async () => {
        send({
          taskId: "task-1",
          type: "timeline_step_updated",
          payload: { legacyType: "task_status", status: "executing" },
        });
        return { task: { id: "task-1", runId: "old", status: "completed", terminalStatus: "ok" } };
      })
      .mockImplementationOnce(async () => {
        send({
          taskId: "task-1",
          type: "timeline_step_finished",
          status: "completed",
          stepId: "step",
        });
        return {
          task: {
            id: "task-1",
            runId: "new",
            status: "completed",
            terminalStatus: "partial_success",
          },
        };
      });
    expect(await main(followArgs)).toBe(1);
    expect(output).toHaveLength(4);
    expect(output.at(-1)).toMatchObject({ type: "task_outcome", outcome: "partial", runId: "new" });
    expect(request).toHaveBeenCalledTimes(3);
  });

  it("keeps polling for automatic verification even with --exit-on-input", async () => {
    vi.useFakeTimers();
    const { request, output } = setup();
    request
      .mockResolvedValueOnce({ events: [] })
      .mockResolvedValueOnce({
        task: { id: "task-1", status: "blocked", terminalStatus: "awaiting_verification" },
      })
      .mockResolvedValueOnce({
        task: {
          id: "task-1",
          status: "paused",
          terminalStatus: "needs_user_action",
          awaitingUserInputReasonCode: "skill_parameters",
        },
      });
    const result = main([...followArgs, "--exit-on-input"]);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await result).toBe(3);
    expect(output.at(-1)).toMatchObject({
      outcome: "needs_action",
      nextAction: "respond",
      reason: "skill_parameters",
    });
  });

  it("does not mistake a malformed snapshot or another task for a successful run", async () => {
    const { request, output } = setup();
    vi.spyOn(process.stderr, "write").mockReturnValue(true);
    request.mockResolvedValueOnce({ events: [] }).mockResolvedValueOnce({
      task: { id: "another", status: "completed", terminalStatus: "ok" },
    });
    expect(await main(followArgs)).toBe(1);
    expect(output.some((row) => row.successful === true)).toBe(false);
  });

  it.each(["tool_outcome_unknown", "ledger_unavailable"])(
    "requires reconciliation for %s even with --exit-on-input",
    async (outcomeReason) => {
      const { request, output } = setup();
      request.mockResolvedValueOnce({ events: [] }).mockResolvedValueOnce({
        task: {
          id: "task-1",
          status: "paused",
          terminalStatus: "needs_user_action",
          outcomeReason,
        },
      });
      expect(await main([...followArgs, "--exit-on-input"])).toBe(3);
      expect(output.at(-1)).toMatchObject({
        outcome: "needs_action",
        nextAction: "reconcile",
        reason: outcomeReason,
      });
    },
  );

  it("filters remote JSON lists by current activity", async () => {
    const { request, output } = setup();
    const active = {
      id: "verifying",
      status: "completed",
      terminalStatus: "awaiting_verification",
    };
    request.mockResolvedValueOnce({
      tasks: [active, { id: "old", status: "completed" }, { id: "stopped", status: "interrupted" }],
    });
    expect(
      await main(["tasks", "list", "--active", "--json", "--remote", "--token", "fixture"]),
    ).toBe(0);
    expect(output).toEqual([{ tasks: [active] }]);
  });

  it("keeps remote run --json submission-only", async () => {
    const { request, output, on } = setup();
    request.mockResolvedValueOnce({ taskId: "created" });
    expect(
      await main([
        "run",
        "Write a draft",
        "--workspace-id",
        "fixture",
        "--remote",
        "--token",
        "mock",
        "--json",
      ]),
    ).toBe(0);
    expect(request).toHaveBeenCalledOnce();
    expect(on).not.toHaveBeenCalled();
    expect(output).toEqual([{ taskId: "created" }]);
  });

  it("reconnects a real loopback socket with read requests and deduplicates replayed history", async () => {
    const output = capture();
    const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
    const calls: string[] = [];
    let connections = 0;
    try {
      await once(server, "listening");
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("Missing test socket");
      const event = { eventId: "e1", taskId: "task-1", type: "task_completed" };
      server.on("connection", (ws) => {
        connections++;
        ws.on("message", (data) => {
          const { id, method } = JSON.parse(String(data));
          calls.push(method);
          const reply = (payload: unknown) =>
            ws.send(JSON.stringify({ type: "res", id, ok: true, payload }));
          if (method === "connect") reply({});
          else if (method === "task.events") {
            ws.send(JSON.stringify({ type: "event", event: "task.event", payload: event }));
            reply({ events: [event] });
          } else if (method === "task.get" && connections === 1) ws.close();
          else
            reply({
              task: {
                id: "task-1",
                status: "completed",
                terminalStatus: "needs_user_action",
                outcomeReason: "tool_outcome_unknown",
              },
            });
        });
      });
      const result = await main([...followArgs, "--url", `ws://127.0.0.1:${address.port}`]);
      expect(result).toBe(3);
      expect(calls).toEqual([
        "connect",
        "task.events",
        "task.get",
        "connect",
        "task.events",
        "task.get",
      ]);
      expect(output).toHaveLength(2);
      expect(output.at(-1)).toMatchObject({
        type: "task_outcome",
        outcome: "needs_action",
        nextAction: "reconcile",
      });
    } finally {
      for (const ws of server.clients) ws.terminate();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
