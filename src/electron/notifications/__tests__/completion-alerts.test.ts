import { stoppedRunCases } from "../../../shared/__tests__/run-outcome-cases";
import { EventEmitter } from "events";
import { describe, expect, it, vi } from "vitest";
import type { CompletionNotificationMode, Task } from "../../../shared/types";
import {
  attachCompletionAlerts,
  completionAlertContent,
  createCompletionAlertDeduper,
  isCompletionAlertCandidate,
  wantsCompletionAlert,
} from "../completion-alerts";

function task(overrides: Partial<Task> = {}): Task {
  return {
    id: "task-1",
    title: "Draft the report",
    workspaceId: "ws-1",
    status: "completed",
    terminalStatus: "ok",
    promptProvenance: "user_typed",
    source: "manual",
    ...overrides,
  } as Task;
}

describe("isCompletionAlertCandidate", () => {
  it("accepts a task the person typed and one started from a suggestion", () => {
    expect(isCompletionAlertCandidate(task())).toBe(true);
    expect(
      isCompletionAlertCandidate(task({ promptProvenance: undefined, source: "suggested_task" })),
    ).toBe(true);
  });

  it("skips a temporary session, which is deleted once you leave it", () => {
    expect(
      isCompletionAlertCandidate(task({ agentConfig: { temporary: true } as Task["agentConfig"] })),
    ).toBe(false);
  });

  it("accepts a task started by voice", () => {
    expect(isCompletionAlertCandidate(task({ promptProvenance: "user_spoken" }))).toBe(true);
  });

  it.each([
    ["a sub-agent", { parentTaskId: "parent" }],
    ["a parallel agent", { agentType: "parallel" as const }],
    ["a scheduled task", { source: "cron" as const }],
    ["a task nobody typed", { promptProvenance: undefined }],
    ["a bot conversation", { agentConfig: { botConversation: true } }],
    ["a channel task", { agentConfig: { originChannel: "whatsapp" } }],
    ["a group chat task", { agentConfig: { gatewayContext: "group" } }],
    ["a speculative fix worker", { agentConfig: { speculative: true } }],
  ])("skips %s", (_label, overrides) => {
    expect(isCompletionAlertCandidate(task(overrides as Partial<Task>))).toBe(false);
  });

  it("skips a missing task", () => {
    expect(isCompletionAlertCandidate(undefined)).toBe(false);
  });
});

describe("wantsCompletionAlert", () => {
  it.each<[CompletionNotificationMode, boolean, boolean]>([
    ["never", false, false],
    ["never", true, false],
    ["unfocused", false, true],
    ["unfocused", true, false],
    ["always", false, true],
    ["always", true, true],
  ])("mode %s with focus %s is %s", (mode, focused, expected) => {
    expect(wantsCompletionAlert(mode, focused)).toBe(expected);
  });
});

describe("completionAlertContent", () => {
  it("uses the result summary for a finished task", () => {
    expect(
      completionAlertContent(task(), "completed", { resultSummary: " Report saved. " }),
    ).toEqual({
      type: "task_completed",
      title: "Finished · Draft the report",
      message: "Report saved.",
    });
  });

  it("uses the error for a failed task and a plain line when there is none", () => {
    expect(
      completionAlertContent(task({ status: "failed" }), "failed", { error: "Rate limited" }),
    ).toMatchObject({
      type: "task_failed",
      title: "Failed · Draft the report",
      message: "Review the task for details. Rate limited",
    });
    expect(completionAlertContent(task({ status: "failed" }), "failed", {}).message).toBe(
      "Review the task for details.",
    );
  });

  it("shortens a long summary", () => {
    const content = completionAlertContent(task(), "completed", { resultSummary: "x".repeat(900) });
    expect(content.message.length).toBeLessThanOrEqual(240);
    expect(content.message.endsWith("…")).toBe(true);
  });
});

describe("createCompletionAlertDeduper", () => {
  it("drops a repeat for the same task inside the window only", () => {
    let time = 0;
    const first = createCompletionAlertDeduper(3_000, () => time);
    expect(first("a")).toBe(true);
    expect(first("a")).toBe(false);
    expect(first("b")).toBe(true);
    time = 3_000;
    expect(first("a")).toBe(true);
  });
});

describe("attachCompletionAlerts", () => {
  function setup(options: {
    mode?: CompletionNotificationMode;
    focused?: boolean;
    showNotifications?: boolean;
    tasks?: Record<string, Task>;
    routedElsewhere?: boolean;
  }) {
    const emitter = new EventEmitter();
    const notify = vi.fn(async () => undefined);
    const tasks = options.tasks ?? { "task-1": task() };
    attachCompletionAlerts({
      daemon: {
        on: (event, listener) => emitter.on(event, listener),
        getTask: (taskId) => tasks[taskId],
      },
      getSettings: () => ({
        showNotifications: options.showNotifications ?? true,
        completionNotifications: options.mode ?? "unfocused",
      }),
      isAppFocused: () => options.focused ?? false,
      isRoutedElsewhere: () => options.routedElsewhere ?? false,
      notify,
    });
    const settle = () => new Promise<void>((resolve) => setImmediate(resolve));
    return { emitter, notify, settle };
  }

  it.each(stoppedRunCases)(
    "never announces an unverified outcome as finished ($label)",
    async ({ snapshot, kind, label }) => {
      const row = task({ terminalStatus: undefined, ...snapshot });
      const { emitter, notify, settle } = setup({ tasks: { "task-1": row } });
      emitter.emit(row.status === "failed" ? "task_status" : "task_completed", {
        taskId: row.id,
        status: row.status,
        resultSummary: "Saved draft",
        semanticSummary: "internal",
      });
      await settle();
      if (row.status === "cancelled" || row.status === "interrupted") {
        expect(notify).not.toHaveBeenCalled();
        return;
      }
      expect(notify).toHaveBeenCalledOnce();
      expect(notify).toHaveBeenCalledWith(
        expect.objectContaining({
          type:
            kind === "verified"
              ? "task_completed"
              : kind === "failed" || kind === "verification_failed"
                ? "task_failed"
                : "warning",
          title: expect.stringContaining(kind === "verified" ? "Finished" : label),
          message: expect.not.stringContaining("internal"),
        }),
      );
    },
  );

  it("drops completions from a different run and those invalidated while routing", async () => {
    const tasks = { "task-1": task({ runId: "current" }) };
    const { emitter, settle, notify } = setup({ tasks });
    emitter.emit("task_completed", { taskId: "task-1", runId: "old" });
    await settle();
    emitter.emit("task_completed", { taskId: "task-1", runId: "current" });
    tasks["task-1"] = task({ status: "cancelled", runId: "current" });
    await settle();
    expect(notify).not.toHaveBeenCalled();
  });

  it("alerts when a task finishes while the app is in the background", async () => {
    const { emitter, notify, settle } = setup({});
    emitter.emit("task_completed", { taskId: "task-1", resultSummary: "Done and saved." });
    await settle();
    expect(notify).toHaveBeenCalledWith({
      type: "task_completed",
      title: "Finished · Draft the report",
      message: "Done and saved.",
      taskId: "task-1",
      workspaceId: "ws-1",
    });
  });

  it("stays quiet while the app has focus, unless set to always", async () => {
    const quiet = setup({ focused: true });
    quiet.emitter.emit("task_completed", { taskId: "task-1" });
    await quiet.settle();
    expect(quiet.notify).not.toHaveBeenCalled();

    const loud = setup({ focused: true, mode: "always" });
    loud.emitter.emit("follow_up_completed", { taskId: "task-1" });
    await loud.settle();
    expect(loud.notify).toHaveBeenCalledOnce();
  });

  it.each([
    ["the mode is never", { mode: "never" as const }],
    ["desktop alerts are off", { showNotifications: false }],
    ["a bot route delivers it", { routedElsewhere: true }],
    ["the task is a sub-agent", { tasks: { "task-1": task({ parentTaskId: "p" }) } }],
    ["the task is unknown", { tasks: {} }],
  ])("stays quiet when %s", async (_label, options) => {
    const { emitter, notify, settle } = setup(options);
    emitter.emit("task_completed", { taskId: "task-1" });
    await settle();
    expect(notify).not.toHaveBeenCalled();
  });

  it("alerts once when one completion arrives under two event names", async () => {
    const { emitter, notify, settle } = setup({});
    emitter.emit("task_completed", { taskId: "task-1" });
    emitter.emit("follow_up_completed", { taskId: "task-1" });
    await settle();
    expect(notify).toHaveBeenCalledOnce();
  });

  it("reports a failure from a failed follow-up or a failed status", async () => {
    const followUp = setup({ tasks: { "task-1": task({ status: "failed" }) } });
    followUp.emitter.emit("follow_up_failed", { taskId: "task-1", error: "Model unavailable" });
    await followUp.settle();
    expect(followUp.notify).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "task_failed",
        message: expect.stringContaining("Model unavailable"),
      }),
    );

    const status = setup({ tasks: { "task-1": task({ status: "failed" }) } });
    status.emitter.emit("task_status", { taskId: "task-1", status: "executing" });
    status.emitter.emit("task_status", { taskId: "task-1", payload: { status: "failed" } });
    await status.settle();
    expect(status.notify).toHaveBeenCalledOnce();
    expect(status.notify).toHaveBeenCalledWith(expect.objectContaining({ type: "task_failed" }));
  });
});

describe("completion alert content (es-ES)", () => {
  it("titles a finished task in Spanish, keeping the task title literal", () => {
    const content = completionAlertContent(
      task({ title: "Draft $& {report}" }),
      "completed",
      null,
      "es-ES",
    );
    expect(content.type).toBe("task_completed");
    expect(content.title).toBe("Finalizada · Draft $& {report}");
  });

  it("uses the Spanish done fallback when there is no summary", () => {
    const content = completionAlertContent(task(), "completed", null, "es-ES");
    expect(content.message).toBe("La tarea ha terminado.");
  });

  it("keeps an external result summary literal", () => {
    const content = completionAlertContent(
      task(),
      "completed",
      { resultSummary: "Guardado $& {borrador}" },
      "es-ES",
    );
    expect(content.message).toBe("Guardado $& {borrador}");
  });

  it("localizes the outcome label and guidance on failure, keeping the error literal", () => {
    const content = completionAlertContent(
      task({
        title: "Informe $&",
        status: "failed",
        terminalStatus: "failed",
        error: "boom ${x}",
      }),
      "failed",
      null,
      "es-ES",
    );
    expect(content.type).toBe("task_failed");
    expect(content.title).toBe("Fallida · Informe $&");
    expect(content.message).toBe("Revisa la tarea para ver los detalles. boom ${x}");
  });

  it("matches the default English output when the language is English", () => {
    const row = task({ title: "Draft $& {report}" });
    expect(completionAlertContent(row, "completed", null, "en")).toEqual(
      completionAlertContent(row, "completed", null),
    );
    const failed = task({ status: "failed", terminalStatus: "failed", error: "boom" });
    expect(completionAlertContent(failed, "failed", null, "en")).toEqual(
      completionAlertContent(failed, "failed", null),
    );
  });
});

describe("attachCompletionAlerts language", () => {
  function setupEs() {
    const emitter = new EventEmitter();
    const notify = vi.fn(async () => undefined);
    attachCompletionAlerts({
      daemon: {
        on: (event, listener) => emitter.on(event, listener),
        getTask: () => task({ title: "Informe $&" }),
      },
      getSettings: () => ({ showNotifications: true, completionNotifications: "always" }),
      isAppFocused: () => false,
      getLanguage: () => "es-ES" as const,
      notify,
    });
    const settle = () => new Promise<void>((resolve) => setImmediate(resolve));
    return { emitter, notify, settle };
  }

  it("raises the alert in the language resolved at event time", async () => {
    const { emitter, notify, settle } = setupEs();
    emitter.emit("task_completed", { taskId: "task-1" });
    await settle();
    expect(notify).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Finalizada · Informe $&" }),
    );
  });
});
