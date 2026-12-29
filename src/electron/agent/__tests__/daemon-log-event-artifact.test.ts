import { describe, expect, it, vi } from "vitest";

import { AgentDaemon } from "../daemon";
import { normalizeLlmProviderType } from "../../../shared/llmProviderDisplay";
import { LLM_PROVIDER_TYPES } from "../../../shared/types";
import { sanitizeTimelineEventForStorage } from "../timeline-payload-sanitizer";

function createDaemonLike(taskOverrides: Record<string, unknown> = {}) {
  let seq = 0;
  return {
    logEvent: (AgentDaemon.prototype as Any).logEvent,
    logEventWithinTaskRowReadScope: (AgentDaemon.prototype as Any).logEventWithinTaskRowReadScope,
    taskRepo: {
      findById: vi.fn().mockReturnValue({
        id: "task-1",
        workspaceId: "workspace-1",
        agentConfig: {},
        ...taskOverrides,
      }),
    },
    workspaceRepo: {
      findById: vi.fn().mockReturnValue({
        id: "workspace-1",
        path: "/workspace",
      }),
    },
    timelineMetrics: {
      totalEvents: 0,
      droppedEvents: 0,
      orderViolations: 0,
      stepStateMismatches: 0,
      completionGateBlocks: 0,
      evidenceGateFails: 0,
    },
    getCurrentEventSeq: vi.fn().mockImplementation(() => seq),
    nextEventSeq: vi.fn().mockImplementation(() => {
      seq += 1;
      return seq;
    }),
    activeTimelineStageByTask: new Map(),
    transitionTimelineStage: vi.fn(),
    trackTimelineStepState: vi.fn(),
    trackEvidenceRefs: vi.fn(),
    persistTimelineEvent: vi.fn(),
    activeTasks: new Map(),
    mediaPreviewMessagesByTask: new Map(),
    lastKnownLlmProviderByTask: new Map(),
    normalizeProviderTypeValue: (AgentDaemon.prototype as Any).normalizeProviderTypeValue,
    getProviderTypeFromLogMessage: (AgentDaemon.prototype as Any).getProviderTypeFromLogMessage,
    getProviderTypeFromPayload: (AgentDaemon.prototype as Any).getProviderTypeFromPayload,
    getTaskAgentConfigProviderType: (AgentDaemon.prototype as Any).getTaskAgentConfigProviderType,
    getActiveExecutorProviderType: (AgentDaemon.prototype as Any).getActiveExecutorProviderType,
    rememberTaskLlmProviderType: (AgentDaemon.prototype as Any).rememberTaskLlmProviderType,
    resolveTaskLlmProviderType: (AgentDaemon.prototype as Any).resolveTaskLlmProviderType,
    maybeEnrichLlmTelemetryPayload: (AgentDaemon.prototype as Any).maybeEnrichLlmTelemetryPayload,
    normalizeArtifactEventPayload: (AgentDaemon.prototype as Any).normalizeArtifactEventPayload,
    maybeEmitAssistantMediaPreview: (AgentDaemon.prototype as Any).maybeEmitAssistantMediaPreview,
    shouldEmitInlineHtmlFramePreview: (AgentDaemon.prototype as Any)
      .shouldEmitInlineHtmlFramePreview,
  } as Any;
}

describe("AgentDaemon.logEvent artifact normalization", () => {
  it("persists completion in sequence and closes the DELIVER stage for follow-ups", () => {
    const daemonLike = createDaemonLike();
    daemonLike.activeTimelineStageByTask.set("task-1", "BUILD");
    daemonLike.transitionTimelineStage = (AgentDaemon.prototype as Any).transitionTimelineStage;

    AgentDaemon.prototype.logEvent.call(daemonLike, "task-1", "task_completed", {
      message: "Task completed successfully",
      resultSummary: "Final answer",
      terminalStatus: "ok",
    });

    const persistedEvents = (daemonLike.persistTimelineEvent as Any).mock.calls.map(
      ([event]: [Any]) => event,
    );
    expect(persistedEvents.map((event: Any) => event.payload.legacyType)).toEqual([
      "step_completed",
      "step_started",
      "task_completed",
      "step_completed",
    ]);
    expect(persistedEvents.map((event: Any) => event.seq)).toEqual([2, 3, 4, 5]);
    expect(persistedEvents.at(-1).payload).toMatchObject({
      groupId: "stage:deliver",
      status: "completed",
    });
    expect(daemonLike.activeTimelineStageByTask.has("task-1")).toBe(false);
  });

  it("records the files of a session for the Library when its turn ends", () => {
    const daemonLike = createDaemonLike({ status: "completed" });
    const recordSoon = vi.fn();
    daemonLike.getSessionOutputs = () => ({ recordSoon });
    const log = (type: string, payload: object) =>
      AgentDaemon.prototype.logEvent.call(daemonLike, "task-1", type, payload);
    log("file_created", { path: "report.docx" });
    log("task_status", { status: "executing" });
    expect(recordSoon).not.toHaveBeenCalled();
    log("task_completed", { message: "Done" });
    expect(recordSoon).toHaveBeenCalledWith("task-1");
  });

  it("closes delivery when the follow-up has already persisted its completed status", () => {
    const daemonLike = createDaemonLike({ status: "completed" });
    daemonLike.activeTimelineStageByTask.set("task-1", "DELIVER");
    AgentDaemon.prototype.logEvent.call(daemonLike, "task-1", "task_completed", {
      message: "Follow-up completed (chat reply)",
    });
    expect(
      daemonLike.persistTimelineEvent.mock.calls.map(([event]: [Any]) => event.payload.legacyType),
    ).toEqual(["task_completed", "step_completed"]);
    expect(daemonLike.activeTimelineStageByTask.has("task-1")).toBe(false);
  });

  it.each(["failed", "cancelled"])(
    "closes the active stage on %s and ignores late tool events",
    (status) => {
      const daemonLike = createDaemonLike({ status });
      daemonLike.activeTimelineStageByTask.set("task-1", "FIX");
      AgentDaemon.prototype.logEvent.call(daemonLike, "task-1", "task_status", { status });
      const events = daemonLike.persistTimelineEvent.mock.calls.map(([event]: [Any]) => event);
      expect(events.at(-1)).toMatchObject({
        type: "timeline_group_finished",
        payload: {
          groupId: "stage:fix",
          status,
          message: `${status === "failed" ? "Failed" : "Cancelled"} FIX`,
        },
      });
      expect(daemonLike.activeTimelineStageByTask.has("task-1")).toBe(false);
      AgentDaemon.prototype.logEvent.call(daemonLike, "task-1", "tool_error", {
        tool: "run_command",
      });
      if (status === "cancelled") {
        AgentDaemon.prototype.logEvent.call(daemonLike, "task-1", "task_cancelled", {});
      }
      expect(daemonLike.transitionTimelineStage).not.toHaveBeenCalled();
      expect(
        daemonLike.persistTimelineEvent.mock.calls.filter(
          ([event]: [Any]) => event.type === "timeline_group_finished",
        ),
      ).toHaveLength(1);
    },
  );

  it("does not reopen a timeline stage for events that arrive after cancellation", () => {
    const daemonLike = createDaemonLike({
      status: "cancelled",
      completedAt: 2_000,
    });

    AgentDaemon.prototype.logEvent.call(daemonLike, "task-1", "tool_result", {
      tool: "run_command",
      result: {
        terminationReason: "user_stopped",
      },
    });

    expect(daemonLike.transitionTimelineStage).not.toHaveBeenCalled();
    expect((daemonLike.persistTimelineEvent as Any).mock.calls).toHaveLength(1);
  });

  it("normalizes relative artifact paths to absolute workspace paths and assigns stable label", () => {
    const daemonLike = createDaemonLike();

    AgentDaemon.prototype.logEvent.call(daemonLike, "task-1", "artifact_created", {
      path: "reports/final.pdf",
    });

    const [timelineEvent, options] = (daemonLike.persistTimelineEvent as Any).mock.calls[0];
    expect(timelineEvent.type).toBe("timeline_artifact_emitted");
    expect(timelineEvent.payload.path).toBe("/workspace/reports/final.pdf");
    expect(timelineEvent.payload.label).toBe("final.pdf");
    expect(options.legacyType).toBe("artifact_created");
    expect(options.legacyPayload.path).toBe("/workspace/reports/final.pdf");
  });

  it("keeps URL artifacts and defaults label to the URL when missing", () => {
    const daemonLike = createDaemonLike();

    AgentDaemon.prototype.logEvent.call(daemonLike, "task-1", "timeline_artifact_emitted", {
      path: "https://example.com/report.pdf",
    });

    const [timelineEvent] = (daemonLike.persistTimelineEvent as Any).mock.calls[0];
    expect(timelineEvent.payload.path).toBe("https://example.com/report.pdf");
    expect(timelineEvent.payload.label).toBe("https://example.com/report.pdf");
  });

  it("emits an internal assistant video preview bubble once for previewable video files", () => {
    const daemonLike = createDaemonLike();

    AgentDaemon.prototype.logEvent.call(daemonLike, "task-1", "file_created", {
      path: "artifacts/hyperframes-demo.mp4",
      type: "video",
      mimeType: "video/mp4",
    });

    expect((daemonLike.persistTimelineEvent as Any).mock.calls).toHaveLength(2);

    const [fileEvent, fileOptions] = (daemonLike.persistTimelineEvent as Any).mock.calls[0];
    expect(fileEvent.type).toBe("timeline_artifact_emitted");
    expect(fileOptions.legacyType).toBe("file_created");

    const [assistantEvent, assistantOptions] = (daemonLike.persistTimelineEvent as Any).mock
      .calls[1];
    expect(assistantEvent.type).toBe("timeline_step_updated");
    expect(assistantEvent.payload.legacyType).toBe("assistant_message");
    expect(assistantEvent.payload.internal).toBe(true);
    expect(String(assistantEvent.payload.message)).toContain("::video{");
    expect(String(assistantEvent.payload.message)).toContain(
      'path="artifacts/hyperframes-demo.mp4"',
    );
    expect(assistantOptions.legacyType).toBe("assistant_message");

    AgentDaemon.prototype.logEvent.call(daemonLike, "task-1", "artifact_created", {
      path: "/workspace/artifacts/hyperframes-demo.mp4",
      mimeType: "video/mp4",
    });

    expect((daemonLike.persistTimelineEvent as Any).mock.calls).toHaveLength(3);
  });

  it("previews the same video again when a later run makes it again", () => {
    const daemonLike = createDaemonLike();
    const make = (runId: string) => {
      daemonLike.taskRepo.findById.mockReturnValue({
        id: "task-1",
        workspaceId: "workspace-1",
        runId,
      });
      for (let i = 0; i < 2; i += 1) {
        AgentDaemon.prototype.logEvent.call(daemonLike, "task-1", "file_created", {
          path: "out/film.mp4",
        });
      }
    };
    const previews = () =>
      (daemonLike.persistTimelineEvent as Any).mock.calls.filter(
        ([, options]: Any[]) => options.legacyType === "assistant_message",
      ).length;
    make("run-1");
    expect(previews()).toBe(1);
    make("run-2");
    expect(previews()).toBe(2);
  });

  it("emits an internal assistant frame preview for HTML outputs that fit inline surfaces", () => {
    const daemonLike = createDaemonLike({
      title: "Show an investment performance chart",
      prompt: "Create a compact investment performance card with a chart.",
    });

    AgentDaemon.prototype.logEvent.call(daemonLike, "task-1", "file_created", {
      path: "artifacts/investment-performance.html",
      mimeType: "text/html",
      label: "Investment performance",
    });

    expect((daemonLike.persistTimelineEvent as Any).mock.calls).toHaveLength(2);

    const [assistantEvent, assistantOptions] = (daemonLike.persistTimelineEvent as Any).mock
      .calls[1];
    expect(assistantEvent.type).toBe("timeline_step_updated");
    expect(assistantEvent.payload.legacyType).toBe("assistant_message");
    expect(assistantEvent.payload.internal).toBe(true);
    expect(String(assistantEvent.payload.message)).toContain("::frame{");
    expect(String(assistantEvent.payload.message)).toContain(
      'path="artifacts/investment-performance.html"',
    );
    expect(String(assistantEvent.payload.message)).toContain('kind="preview"');
    expect(assistantOptions.legacyType).toBe("assistant_message");
  });

  it("does not emit inline frame previews for full website or landing page HTML artifacts", () => {
    const daemonLike = createDaemonLike({
      title: "Create a landing page design",
      prompt: "Build a landing page HTML for a finance app.",
    });

    AgentDaemon.prototype.logEvent.call(daemonLike, "task-1", "file_created", {
      path: "artifacts/landing-page.html",
      mimeType: "text/html",
      label: "Landing page",
    });

    expect((daemonLike.persistTimelineEvent as Any).mock.calls).toHaveLength(1);
    const [fileEvent] = (daemonLike.persistTimelineEvent as Any).mock.calls[0];
    expect(fileEvent.type).toBe("timeline_artifact_emitted");
  });

  it("backfills llm_usage providerType from route logs for every registered provider", () => {
    for (const providerType of LLM_PROVIDER_TYPES) {
      const daemonLike = createDaemonLike();

      AgentDaemon.prototype.logEvent.call(daemonLike, "task-1", "log", {
        message: `LLM route selected: provider=${providerType}, profile=cheap, source=profile_model, model=gpt-5.4-mini`,
      });
      AgentDaemon.prototype.logEvent.call(daemonLike, "task-1", "llm_usage", {
        modelId: "gpt-5.4-mini",
        modelKey: "gpt-5.4-mini",
        delta: { inputTokens: 10, outputTokens: 2, cost: 0 },
      });

      const [timelineEvent, options] = (daemonLike.persistTimelineEvent as Any).mock.calls.at(-1);
      const normalizedProviderType = normalizeLlmProviderType(providerType);

      expect(timelineEvent.payload.providerType).toBe(normalizedProviderType);
      expect(options.legacyPayload.providerType).toBe(normalizedProviderType);
    }
  });

  it("falls back to the active executor provider when llm_usage arrives without structured provider metadata", () => {
    const daemonLike = createDaemonLike();
    daemonLike.activeTasks.set("task-1", {
      executor: { provider: { type: "openrouter" } },
      lastAccessed: Date.now(),
      status: "active",
    });

    AgentDaemon.prototype.logEvent.call(daemonLike, "task-1", "llm_usage", {
      modelId: "gpt-5.4",
      modelKey: "gpt-5.4",
      delta: { inputTokens: 10, outputTokens: 2, cost: 0 },
    });

    const [timelineEvent, options] = (daemonLike.persistTimelineEvent as Any).mock.calls.at(-1);
    expect(timelineEvent.payload.providerType).toBe("openrouter");
    expect(options.legacyPayload.providerType).toBe("openrouter");
  });
});

describe("AgentDaemon.emitTaskEvent legacy alias bridge", () => {
  it("emits both timeline and legacy alias events for local subscribers", () => {
    const emit = vi.fn();
    const daemonLike = {
      emit,
      resolveLegacyTaskEventAlias: (AgentDaemon.prototype as Any).resolveLegacyTaskEventAlias,
    } as Any;

    (AgentDaemon.prototype as Any).emitTaskEvent.call(daemonLike, {
      id: "event-1",
      taskId: "task-1",
      timestamp: Date.now(),
      type: "timeline_step_updated",
      payload: {
        message: "Hello from assistant",
        legacyType: "assistant_message",
      },
      schemaVersion: 2,
      legacyType: "assistant_message",
    } as Any);

    expect(emit).toHaveBeenCalledWith(
      "timeline_step_updated",
      expect.objectContaining({
        taskId: "task-1",
        type: "timeline_step_updated",
      }),
    );
    expect(emit).toHaveBeenCalledWith(
      "assistant_message",
      expect.objectContaining({
        taskId: "task-1",
        message: "Hello from assistant",
      }),
    );
  });

  it("skips legacy error aliases when no error listener is registered", () => {
    const emit = vi.fn();
    const daemonLike = {
      emit,
      listenerCount: vi.fn().mockReturnValue(0),
      resolveLegacyTaskEventAlias: (AgentDaemon.prototype as Any).resolveLegacyTaskEventAlias,
    } as Any;

    (AgentDaemon.prototype as Any).emitTaskEvent.call(daemonLike, {
      id: "event-2",
      taskId: "task-1",
      timestamp: Date.now(),
      type: "timeline_task_status",
      payload: {
        message: "Task failed before execution started",
        legacyType: "error",
      },
      schemaVersion: 2,
      legacyType: "error",
    } as Any);

    expect(emit).toHaveBeenCalledTimes(1);
    expect(emit).toHaveBeenCalledWith(
      "timeline_task_status",
      expect.objectContaining({
        taskId: "task-1",
        type: "timeline_task_status",
      }),
    );
  });
});

describe("AgentDaemon.persistTimelineEvent", () => {
  it("emits the sanitized stored event to live listeners and renderer IPC", () => {
    const rawImage = "c".repeat(1_000_000);
    const emitTaskEvent = vi.fn();
    const daemonLike = {
      eventRepo: {
        create: vi.fn((event) => sanitizeTimelineEventForStorage(event)),
      },
      taskRepo: {
        findById: vi.fn().mockReturnValue(null),
      },
      logActivityForEvent: vi.fn(),
      emitTaskEvent,
      maybeEmitTeamThought: vi.fn(),
      maybeMaterializeMailComposeInlineFrame: vi.fn(),
      captureToMemory: vi.fn().mockResolvedValue(undefined),
    } as Any;

    (AgentDaemon.prototype as Any).persistTimelineEvent.call(
      daemonLike,
      {
        id: "event-1",
        taskId: "task-1",
        timestamp: Date.now(),
        type: "timeline_step_updated",
        schemaVersion: 2,
        payload: {
          legacyType: "tool_result",
          result: {
            screenshotBase64: rawImage,
          },
        },
        legacyType: "tool_result",
      },
      {
        legacyType: "tool_result",
        legacyPayload: {
          result: {
            screenshotBase64: rawImage,
          },
        },
      },
    );

    const emittedEvent = emitTaskEvent.mock.calls[0]?.[0];
    expect(emittedEvent.payload.result.screenshotBase64).toBeUndefined();
    expect(emittedEvent.payload.result.screenshotBase64Omitted).toBe(true);
    expect(daemonLike.logActivityForEvent).toHaveBeenCalledWith(
      "task-1",
      "tool_result",
      expect.objectContaining({
        result: expect.objectContaining({
          screenshotBase64Omitted: true,
        }),
      }),
    );
  });
});
