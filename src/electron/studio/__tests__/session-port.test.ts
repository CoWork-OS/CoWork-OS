import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentConfig, Task } from "../../../shared/types";
import { ClaudeCodeTurnPermits } from "../../agent/claude-code/provenance";
import type { PersonTaskOrigin } from "../../ipc/start-person-task";
import { PersonPermit, ProjectPermit, type LocalRuntime } from "../contracts";
import {
  appRuntimeCatalog,
  describeToolStep,
  StudioSessions,
  type RuntimeCatalog,
} from "../session-port";
import { STUDIO_TOOL_NAMES } from "../tools";

const resolveModel = vi.hoisted(() =>
  vi.fn((config: AgentConfig) => ({
    providerType: config.providerType,
    modelSource: "explicit_override",
  })),
);
vi.mock("../../agent/llm/provider-factory", () => ({
  LLMProviderFactory: {
    loadSettings: () => ({}),
    isSubscriptionBilledRoute: () => false,
    resolveTaskModelSelection: resolveModel,
  },
}));
vi.mock("../../agent/connected-agents/settings", () => ({ ConnectedAgentsStore: {} }));

const WORKSPACE = "11111111-1111-4111-8111-111111111111";
const AGENT = "22222222-2222-4222-8222-222222222222";
const claude: LocalRuntime = { kind: "claude_code", model: "opus" };
const pin = { providerType: "zai", modelKey: "glm-5.3", modelPinned: true } as const;

const catalog: RuntimeCatalog = {
  ...appRuntimeCatalog,
  onPlan: () => false,
  modelName: (_provider, key) => (key === "glm-5.3" ? "GLM 5.3" : undefined),
  agent: (id) =>
    id === AGENT
      ? {
          name: "Codex ACP",
          program: "codex-acp",
          optionName: (option, value) =>
            option === "model" && value === "astra" ? "Astra" : undefined,
        }
      : undefined,
};

function setup(names: Partial<RuntimeCatalog> = {}) {
  const tasks = new Map<string, Task>();
  const runtime = {
    hasExecutor: false,
    executorRunning: false,
    queued: false,
    retryPending: false,
    waitingForUser: false,
    autoResumable: false,
  };
  const progress: Record<string, unknown> = {};
  const sendMessage = vi.fn(async (..._args: unknown[]): Promise<Record<string, unknown>> => ({
    queued: true,
    deliveryStatus: "queued",
  }));
  const daemon = Object.assign(new EventEmitter(), {
    getTask: (id: string) => tasks.get(id),
    getDurableTaskEvents: vi.fn((_id: string, _type: string): { payload: unknown }[] => []),
    getDurableTaskFollowUpReceipt: vi.fn(
      (_id: string, _messageId: string): { deliveryStatus: string } | null => null,
    ),
    getWatchdogTaskRuntime: () => runtime,
    getSessionProgress: () => progress,
    sendMessage,
    cancelTask: vi.fn(async () => undefined),
    cancelTaskRecord: vi.fn(),
    takeOnUntrustedSources: vi.fn(),
  });
  const startPersonTask = vi.fn(async (request: Partial<Task>, origin: PersonTaskOrigin) => {
    const created = { id: "task-1", agentConfig: request.agentConfig } as Task;
    tasks.set(created.id, created);
    await origin.onCreated?.(created);
    return created;
  });
  const assertAgentAccess = vi.fn(async () => undefined);
  const permits = new ClaudeCodeTurnPermits();
  const sessions = new StudioSessions({
    daemon: daemon as never,
    startPersonTask: startPersonTask as never,
    assertAgentAccess,
    permits,
    catalog: { ...catalog, ...names },
  });
  const task = (fields: Partial<Task> = {}) => {
    const next = {
      id: "task-1",
      status: "completed",
      updatedAt: 7,
      agentConfig: pin,
      ...fields,
    } as Task;
    tasks.set(next.id, next);
    return next;
  };
  return {
    sessions,
    daemon,
    sendMessage,
    startPersonTask,
    assertAgentAccess,
    permits,
    runtime,
    progress,
    task,
    tasks,
  };
}

const create = (runtime: LocalRuntime, permit = new PersonPermit("seat-1")) => ({
  workspaceId: WORKSPACE,
  title: "@light · Fetih",
  prompt: "Fix the gap in s3",
  runtime,
  accessProfileId: "full_access",
  seatId: "seat-1",
  permit,
});
const message = (permit = new PersonPermit("seat-1")) => ({
  taskId: "task-1",
  text: "Two messages for you",
  messageId: "m-1",
  seatId: "seat-1",
  permit,
});

describe("sessions of a film's agents", () => {
  it.each(["task_created", "task_queued"])(
    "requires the original run's %s receipt even for a busy session",
    async (type) => {
      const { sessions, task, daemon } = setup();
      task({ status: "pending" });
      expect((await sessions.state("task-1"))?.state).toBe("working");
      expect(sessions.acceptedOpening("task-1")).toBe(false);
      daemon.getDurableTaskEvents.mockReturnValue([{ payload: { runId: "another-run" } }]);
      expect(sessions.acceptedOpening("task-1")).toBe(false);
      daemon.getDurableTaskEvents.mockImplementation((id, event) =>
        id === "task-1" && event === type ? [{ payload: { runId: "task-1" } }] : [],
      );
      expect(sessions.acceptedOpening("task-1")).toBe(true);
    },
  );

  it("only credits a retry accepted under that follow-up id", () => {
    const { sessions, daemon } = setup();
    daemon.getDurableTaskEvents.mockReturnValue([{ payload: { runId: "task-1" } }]);
    expect(sessions.acceptedOpening("task-1", "m-1")).toBe(false);
    for (const deliveryStatus of ["started", "failed", "quarantined"]) {
      daemon.getDurableTaskFollowUpReceipt.mockReturnValue({ deliveryStatus });
      expect(sessions.acceptedOpening("task-1", "m-1")).toBe(false);
    }
    for (const deliveryStatus of ["queued", "accepted", "delivered"]) {
      daemon.getDurableTaskFollowUpReceipt.mockReturnValue({ deliveryStatus });
      expect(sessions.acceptedOpening("task-1", "m-1")).toBe(true);
    }
    expect(daemon.getDurableTaskFollowUpReceipt).toHaveBeenCalledWith("task-1", "m-1");
    expect(daemon.getDurableTaskEvents).not.toHaveBeenCalled();
  });

  it("creates them like the window does, without calling the prompt the person's typed words", async () => {
    const { sessions, startPersonTask } = setup();
    const permit = new PersonPermit("seat-1");
    await expect(sessions.create(create(claude, permit))).resolves.toEqual({ taskId: "task-1" });
    expect(startPersonTask).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: WORKSPACE,
        agentConfig: {
          externalRuntime: expect.objectContaining({ agent: "claude", model: "opus" }),
          accessProfileId: "full_access",
          worktreeMode: "local",
        },
      }),
      expect.objectContaining({ fromMainWindow: true, provenance: {} }),
    );
    // The same click can't start a second session.
    await expect(sessions.create(create(claude, permit))).rejects.toThrow("Only you can start");
    expect(startPersonTask).toHaveBeenCalledOnce();
  });

  it("keeps every agent in the film's own folder, whatever Settings say about worktrees", async () => {
    const { sessions, startPersonTask } = setup();
    for (const runtime of [
      claude,
      { kind: "provider", providerType: "zai", modelKey: "glm-5.3" },
      { kind: "agent", agentId: AGENT },
    ] as LocalRuntime[]) {
      await sessions.create(create(runtime));
      expect(startPersonTask.mock.lastCall![0]).toMatchObject({
        agentConfig: { worktreeMode: "local" },
      });
    }
  });

  it("starts only a model on an API key without the person's click", async () => {
    const { sessions, startPersonTask } = setup();
    const own = { kind: "provider", providerType: "zai", modelKey: "glm-5.3" } as const;
    await sessions.create({ ...create(own), permit: null });
    expect(startPersonTask.mock.calls[0][1]).toMatchObject({ fromMainWindow: false });
    expect(startPersonTask.mock.calls[0][0].agentConfig?.studioInitialTurn).toBe("automatic");
    for (const runtime of [claude, { kind: "agent", agentId: AGENT } as LocalRuntime]) {
      await expect(sessions.create({ ...create(runtime), permit: null })).rejects.toThrow(
        "Only you can start",
      );
    }
    expect(startPersonTask).toHaveBeenCalledOnce();
  });

  it("starts a personal program for a message only with the project's permit, once", async () => {
    const { sessions, startPersonTask, permits } = setup();
    for (const runtime of [claude, { kind: "agent", agentId: AGENT } as LocalRuntime]) {
      const input = { ...create(runtime), permit: new ProjectPermit("seat-1", "film-1") };
      await sessions.create(input);
      // Not the person's own task: it can't hand on a brief, and only this start is allowed.
      expect(startPersonTask.mock.lastCall![1]).toMatchObject({ fromMainWindow: false });
      expect(permits.isPersonStarted("task-1")).toBe(false);
      expect(permits.takeProjectTask("task-1")).toBe(true);
      expect(permits.takeProjectTask("task-1")).toBe(false);
      await expect(sessions.create(input)).rejects.toThrow("Only you can start");
    }
  });

  it("allows exactly the message that the project's permit was for", async () => {
    const { sessions, sendMessage, permits, task } = setup();
    task({ agentConfig: { externalRuntime: { kind: "agent", agentId: AGENT } } });
    const wake = (permit: ProjectPermit | null) =>
      sessions.wake({ taskId: "task-1", text: "Hi", messageId: "w-1", seatId: "seat-1", permit });
    await expect(wake(null)).rejects.toThrow("Only you can start");
    await expect(wake(new ProjectPermit("seat-2", "film-1"))).rejects.toThrow("Only you can start");
    expect(sendMessage).not.toHaveBeenCalled();

    await wake(new ProjectPermit("seat-1", "film-1"));
    expect(sendMessage.mock.lastCall![4]).toMatchObject({
      messageSource: "agent",
      notificationKind: "studio",
      messageId: "w-1",
    });
    expect(permits.takeProjectMessage("task-1", "w-2")).toBe(false);
    expect(permits.takeProjectMessage("task-1", "w-1")).toBe(true);

    // A message that was not taken leaves no permit behind.
    sendMessage.mockRejectedValueOnce(new Error("The session is stopping."));
    await expect(wake(new ProjectPermit("seat-1", "film-1"))).rejects.toThrow("stopping");
    expect(permits.takeProjectMessage("task-1", "w-1")).toBe(false);
  });

  it("takes back what still waits to start when the person switches the project off", async () => {
    const { sessions, sendMessage, permits, task } = setup();
    const provider = { kind: "provider", providerType: "zai", modelKey: "glm-5.3" } as const;
    for (const runtime of [claude, provider]) {
      await sessions.create({ ...create(runtime), permit: new ProjectPermit("seat-1", "film-1") });
      sessions.revokeProjectStarts("film-2");
      expect(permits.hasProjectTask("task-1")).toBe(true);
      sessions.revokeProjectStarts("film-1");
      expect(permits.hasProjectTask("task-1")).toBe(false);
    }
    task({ agentConfig: { externalRuntime: { kind: "agent", agentId: AGENT } } });
    const wake = (withdrawn = () => false) =>
      sessions.wake({
        taskId: "task-1",
        text: "Hi",
        messageId: "w-1",
        seatId: "seat-1",
        permit: new ProjectPermit("seat-1", "film-1", withdrawn),
      });
    await wake();
    sessions.revokeProjectStarts("film-1");
    expect(permits.takeProjectMessage("task-1", "w-1")).toBe(false);

    // Switched off while the session answers the first try: no second one under a new permit.
    sendMessage.mockClear();
    let off = false;
    sendMessage.mockImplementationOnce(async () => {
      off = true;
      return { duplicate: true, deliveryStatus: "failed" };
    });
    await expect(wake(() => off)).rejects.toThrow("Only you can start");
    expect(sendMessage).toHaveBeenCalledOnce();
  });

  it("hands the briefing over beside the request, not as a part of it", async () => {
    const { sessions, startPersonTask } = setup();
    await sessions.create({ ...create(claude), briefing: "Check the frames. Review the shot." });
    expect(startPersonTask.mock.calls[0][0]).toMatchObject({
      prompt: "Fix the gap in s3",
      agentConfig: { startNote: "Check the frames. Review the shot." },
    });
  });

  it("marks a session that is given other agents' words, before its turn begins", async () => {
    const { sessions, daemon, sendMessage, task } = setup();
    const mark = ["task-1", [expect.objectContaining({ trustLevel: "untrusted" })]];
    const onCreated = vi.fn(async () => {
      expect(daemon.takeOnUntrustedSources).toHaveBeenCalledWith(...mark);
    });
    await sessions.create({ ...create(claude), fromAgents: true, onCreated });
    expect(onCreated).toHaveBeenCalledWith("task-1");

    task();
    const wake = {
      taskId: "task-1",
      text: "A message",
      messageId: "w-1",
      seatId: "seat-1",
      permit: null,
    };
    for (const send of [
      (fromAgents: boolean) => sessions.sendAsPerson({ ...message(), fromAgents }),
      (fromAgents: boolean) => sessions.wake({ ...wake, fromAgents }),
    ]) {
      daemon.takeOnUntrustedSources.mockClear();
      await send(false);
      expect(daemon.takeOnUntrustedSources).not.toHaveBeenCalled();
      sendMessage.mockImplementationOnce(async () => {
        expect(daemon.takeOnUntrustedSources).toHaveBeenCalledWith(...mark);
        return { deliveryStatus: "queued" };
      });
      await send(true);
    }
  });

  it("pins a provider's model, so another provider never answers for this agent", async () => {
    const { sessions, startPersonTask } = setup();
    await sessions.create(create({ kind: "provider", providerType: "zai", modelKey: "glm-5.3" }));
    expect(startPersonTask.mock.calls[0][0]).toMatchObject({
      agentConfig: {
        providerType: "zai",
        modelKey: "glm-5.3",
        modelPinned: true,
        studioInitialTurn: "person",
      },
    });
  });

  it("keeps the person's click when the form or the agent's access was wrong", async () => {
    const { sessions, startPersonTask, assertAgentAccess } = setup();
    const permit = new PersonPermit("seat-1");
    const agent: LocalRuntime = { kind: "agent", agentId: AGENT };
    assertAgentAccess.mockRejectedValueOnce(new Error("works only with Full access"));
    await expect(sessions.create(create(agent, permit))).rejects.toThrow("Full access");
    await expect(
      sessions.create(create({ kind: "claude_code", model: "made-up" }, permit)),
    ).rejects.toThrow("Invalid session");
    expect(startPersonTask).not.toHaveBeenCalled();
    await sessions.create(create(agent, permit));
    expect(startPersonTask).toHaveBeenCalledOnce();
  });

  it("lets a personal program take exactly the turn the person asked for", async () => {
    const { sessions, sendMessage, permits, task } = setup();
    task({ agentConfig: { externalRuntime: { kind: "agent", agentId: AGENT } } });
    let allowed = false;
    sendMessage.mockImplementationOnce(async () => {
      allowed = permits.takeMessage("task-1", "Two messages for you", "m-1");
      return { queued: false, deliveryStatus: "accepted" };
    });
    await sessions.sendAsPerson(message());
    expect(allowed).toBe(true);
    expect(sendMessage.mock.calls[0][4]).toEqual({
      messageSource: "user",
      admissionGuard: expect.any(Function),
      messageId: "m-1",
      deliveryMode: "follow_up",
      returnOnAccepted: true,
    });
    await expect(sessions.sendAsPerson(message(new PersonPermit("seat-2")))).rejects.toThrow(
      "Only you can start",
    );
    expect(sendMessage).toHaveBeenCalledOnce();
    expect(permits.hasMessage("task-1", "Two messages for you", "m-1")).toBe(false);
  });

  it("sends again what the session only began to take", async () => {
    const { sessions, sendMessage, permits, task } = setup();
    task();
    const wake = {
      taskId: "task-1",
      text: "A message",
      messageId: "w-1",
      seatId: "seat-1",
      permit: null,
    };
    for (const send of [() => sessions.sendAsPerson(message()), () => sessions.wake(wake)]) {
      sendMessage.mockClear();
      sendMessage.mockResolvedValueOnce({ duplicate: true, deliveryStatus: "started" });
      await send();
      const ids = sendMessage.mock.calls.map(
        (call) => (call[4] as { messageId: string }).messageId,
      );
      expect(ids).toHaveLength(2);
      expect(ids[1]).not.toBe(ids[0]);
    }
    // One click, one permit: that of the first try is gone.
    expect(permits.takeMessage("task-1", "Two messages for you")).toBe(true);
    expect(permits.hasMessage("task-1", "Two messages for you")).toBe(false);

    sendMessage.mockClear();
    sendMessage.mockResolvedValueOnce({ duplicate: true, deliveryStatus: "delivered" });
    await sessions.sendAsPerson(message());
    expect(sendMessage).toHaveBeenCalledOnce();
  });

  it("records each manual admission id before sending, including a replacement for a refused id", async () => {
    const { sessions, sendMessage, task } = setup();
    task();
    const saved: string[] = [];
    sendMessage.mockImplementation(async (...args) => {
      expect((args[4] as { messageId: string }).messageId).toBe(saved.at(-1));
      return saved.length === 1
        ? { duplicate: true, deliveryStatus: "failed" }
        : { deliveryStatus: "accepted" };
    });
    await sessions.sendAsPerson({
      ...message(),
      beforeSend: async (id) => void saved.push(id),
    });
    expect(saved).toEqual(["m-1", expect.any(String)]);
    expect(saved[1]).not.toBe("m-1");
    expect(sendMessage).toHaveBeenCalledTimes(2);
    await expect(
      sessions.sendAsPerson({
        ...message(),
        beforeSend: async () => {
          throw new Error("Cannot save the admission id");
        },
      }),
    ).rejects.toThrow("Cannot save the admission id");
    expect(sendMessage).toHaveBeenCalledTimes(2);
  });

  it("never wakes a model that runs on the person's plan", async () => {
    const { sessions, sendMessage, task } = setup({ onPlan: (type) => type === "openai" });
    task({ agentConfig: { ...pin, providerType: "openai" } });
    const wake = {
      taskId: "task-1",
      text: "A message",
      messageId: "w-1",
      seatId: "seat-1",
      permit: null,
    };
    await expect(sessions.wake(wake)).rejects.toThrow("Only you can start");
    expect(sendMessage).not.toHaveBeenCalled();
    expect(sessions.planProviders()).toEqual(["openai"]);
    expect(setup().sessions.planProviders()).toEqual([]);
  });

  it("keeps a mixture's first task and follow-ups for the person, even with no plan selected globally", async () => {
    const { sessions, startPersonTask, sendMessage, task } = setup(appRuntimeCatalog);
    const runtime = { kind: "provider", providerType: "moa", modelKey: "film" } as const;
    expect(sessions.planProviders()).toContain("moa");
    await expect(sessions.create({ ...create(runtime), permit: null })).rejects.toThrow(
      "Only you can start",
    );
    expect(startPersonTask).not.toHaveBeenCalled();
    await sessions.create(create(runtime));
    task({ agentConfig: { providerType: "moa", modelKey: "film", modelPinned: true } });
    await expect(sessions.wake(message())).rejects.toThrow("Only you can start");
    expect(sendMessage).not.toHaveBeenCalled();
    await sessions.sendAsPerson(message());
    expect(sendMessage).toHaveBeenCalledOnce();
  });

  it("never substitutes a global provider or its default model for an unavailable pin", async () => {
    const { sessions, sendMessage, task } = setup({ onPlan: (type) => type === "openai" });
    task();
    for (const route of [
      { providerType: "openai", modelSource: "provider_default" },
      { providerType: "zai", modelSource: "provider_default" },
      { providerType: "gemini", modelSource: "explicit_override" },
    ] as const) {
      resolveModel.mockReturnValueOnce(route);
      await expect(sessions.wake(message())).rejects.toThrow("Reconnect its provider");
      expect(resolveModel).toHaveBeenLastCalledWith(pin);
      resolveModel.mockReturnValueOnce(route);
      await expect(sessions.sendAsPerson(message())).rejects.toThrow("Reconnect its provider");
    }
    expect(sendMessage).not.toHaveBeenCalled();
    await sessions.wake(message());
    expect(sendMessage).toHaveBeenCalledOnce();
  });

  it("requires a pin and checks it on every attempt to deliver a message", async () => {
    const { sessions, sendMessage, task } = setup();
    task({ agentConfig: { ...pin, modelPinned: false } });
    await expect(sessions.wake(message())).rejects.toThrow("Reconnect its provider");
    task({ agentConfig: undefined });
    await expect(sessions.wake(message())).rejects.toThrow("Reconnect its provider");
    expect(sendMessage).not.toHaveBeenCalled();

    task();
    sendMessage.mockImplementationOnce(async () => {
      resolveModel.mockReturnValueOnce({ providerType: "openai", modelSource: "provider_default" });
      return { duplicate: true, deliveryStatus: "started" };
    });
    await expect(sessions.wake(message())).rejects.toThrow("Reconnect its provider");
    expect(sendMessage).toHaveBeenCalledOnce();
  });

  it("rechecks the sign-in after the new task is saved and during follow-up admission", async () => {
    let onPlan = false;
    const { sessions, sendMessage } = setup({ onPlan: () => onPlan });
    const runtime = { kind: "provider", providerType: "openai", modelKey: "m" } as const;
    await expect(
      sessions.create({
        ...create(runtime),
        permit: null,
        onCreated: async () => {
          onPlan = true;
        },
      }),
    ).rejects.toThrow("Only you can start");

    onPlan = false;
    sendMessage.mockImplementationOnce(async (...args) => {
      onPlan = true;
      (args[4] as { admissionGuard: () => void }).admissionGuard();
      return { deliveryStatus: "accepted" };
    });
    await expect(sessions.wake(message())).rejects.toThrow("Only you can start");
  });

  it("hears of what the person writes in the app's window, and of nothing else", async () => {
    const { sessions, daemon, permits, sendMessage, task } = setup();
    const wrote = vi.fn();
    sessions.onPersonWrote(wrote);
    const arrives = (fields: Record<string, unknown>) => {
      const payload = { message: "Go on", messageSource: "user", ...fields };
      // As a timeline event and in the older, flat form.
      daemon.emit("user_message", { taskId: "task-1", payload });
      daemon.emit("user_message", { taskId: "task-1", ...payload });
    };
    // A channel, a schedule or a handoff also calls itself the user.
    arrives({ messageId: "c-1" });
    permits.permitMessage("task-1", "Go on", "w-1");
    arrives({ messageId: "x-1", message: "Other words" });
    arrives({ messageId: "w-1", messageSource: "agent" });
    arrives({ messageId: "w-1", surfaceOrigin: { kind: "device" } });
    expect(wrote).not.toHaveBeenCalled();
    arrives({ messageId: "w-1" });
    // The session says it again when the message is delivered.
    arrives({ messageId: "w-1", deliveryStatus: "delivered" });
    expect(wrote.mock.calls).toEqual([["task-1", false]]);

    permits.permitMessage("task-1", "Go on", "w-2");
    arrives({ messageId: "w-2", waitForTurn: true });
    expect(wrote.mock.calls.at(-1)).toEqual(["task-1", true]);

    // What the Studio sends for a click has a permit as well.
    task();
    sendMessage.mockImplementationOnce(async () => {
      arrives({ messageId: "m-1", message: "Two messages for you" });
      return { deliveryStatus: "accepted" };
    });
    await sessions.sendAsPerson(message());
    expect(sendMessage).toHaveBeenCalledOnce();
    expect(wrote).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["the session refused it", async () => ({ deliveryStatus: "failed" })],
    [
      "sending failed",
      async () => {
        throw new Error("shutting down");
      },
    ],
  ])("leaves no permit behind when %s", async (_label, answer) => {
    const { sessions, sendMessage, permits, task } = setup();
    task();
    sendMessage.mockImplementationOnce(answer as never);
    await expect(sessions.sendAsPerson(message())).rejects.toThrow();
    expect(permits.hasMessage("task-1", "Two messages for you", "m-1")).toBe(false);
  });

  it("wakes only sessions on a provider's key, as a notice and without a permit", async () => {
    const { sessions, sendMessage, permits, task } = setup();
    const wake = { taskId: "task-1", text: "A message from @opus", messageId: "w-1" };
    for (const externalRuntime of [
      { kind: "agent", agentId: AGENT },
      { kind: "acpx", agent: "claude" },
      { kind: "acpx", agent: "codex" },
    ]) {
      task({ agentConfig: { externalRuntime } as never });
      await expect(sessions.wake(wake)).rejects.toThrow("Only you can start");
    }
    expect(sendMessage).not.toHaveBeenCalled();
    task();
    await sessions.wake(wake);
    expect(sendMessage).toHaveBeenCalledWith("task-1", wake.text, undefined, undefined, {
      messageSource: "agent",
      admissionGuard: expect.any(Function),
      notificationKind: "studio",
      waitForTurn: true,
      senderLabel: "Studio",
      messageId: "w-1",
      deliveryMode: "follow_up",
      returnOnAccepted: true,
    });
    expect(permits.hasMessage("task-1", wake.text, "w-1")).toBe(false);
  });

  it("shows what the session really does", async () => {
    const { sessions, runtime, progress, task, tasks } = setup();
    await expect(sessions.state("task-1")).resolves.toBeNull();
    task({ status: "completed" });
    await expect(sessions.state("task-1")).resolves.toEqual({ state: "idle", lastActiveAt: 7 });

    runtime.executorRunning = true;
    progress.currentStep = { id: "1", description: "Light the bridge", status: "in_progress" };
    await expect(sessions.state("task-1")).resolves.toMatchObject({
      state: "working",
      detail: "Light the bridge",
    });

    runtime.waitingForUser = true;
    progress.waiting = { kind: "approval", reason: "Run ffmpeg" };
    await expect(sessions.state("task-1")).resolves.toMatchObject({
      state: "needs_you",
      detail: "Run ffmpeg",
    });
    runtime.waitingForUser = false;
    runtime.executorRunning = false;

    for (const [status, state] of [
      ["failed", "failed"],
      ["cancelled", "stopped"],
      ["interrupted", "stopped"],
      ["paused", "needs_you"],
      ["executing", "working"],
    ] as const) {
      task({ status });
      const reading = await sessions.state("task-1");
      expect(reading, status).toMatchObject({ state });
      expect(reading?.interrupted, status).toBe(status === "interrupted" ? true : undefined);
    }
    task({ sessionArchived: true });
    await expect(sessions.state("task-1")).resolves.toMatchObject({ state: "stopped" });
    tasks.clear();
    await expect(sessions.state("task-1")).resolves.toBeNull();
  });

  it("distinguishes a ChatGPT plan from the API even for the same model", async () => {
    let plan = false;
    const { sessions } = setup({ onPlan: () => plan });
    const runtime = { kind: "provider", providerType: "openai", modelKey: "gpt-6-astra" } as const;
    expect((await sessions.describe(runtime)).label).toBe("OpenAI API · gpt-6-astra");
    plan = true;
    expect((await sessions.describe(runtime)).label).toBe("ChatGPT plan · gpt-6-astra");
  });

  it("names programs and models as the app's menus do", async () => {
    const { sessions } = setup();
    const describe = (runtime: LocalRuntime) => sessions.describe(runtime);
    await expect(
      describe({ kind: "provider", providerType: "zai", modelKey: "glm-5.3" }),
    ).resolves.toEqual({ label: "GLM 5.3", icon: "zai" });
    await expect(
      describe({ kind: "provider", providerType: "zai", modelKey: "own-model" }),
    ).resolves.toEqual({ label: "own-model", icon: "zai" });
    await expect(describe(claude)).resolves.toEqual({
      label: "Claude Code · Opus 5.6",
      icon: "claude-code",
    });
    await expect(
      describe({ kind: "agent", agentId: AGENT, options: { model: "astra" } }),
    ).resolves.toEqual({ label: "Codex ACP · Astra", icon: "codex-acp" });
    await expect(describe({ kind: "agent", agentId: WORKSPACE })).resolves.toMatchObject({
      label: "Removed agent",
    });
  });

  it("says what an agent does with each Studio tool, without the tool's name", () => {
    expect(describeToolStep("studio_send", { to: ["light"], body: "s07 is up" })).toBe(
      "Writes a message",
    );
    for (const tool of STUDIO_TOOL_NAMES) {
      expect(describeToolStep(tool, {}), tool).not.toMatch(/^Uses |studio|_/i);
    }
  });

  it("keeps secrets of a command out of the step it shows", () => {
    const step = describeToolStep("run_command", {
      command: "curl -H 'Authorization: Bearer abcdefghijklmnopqrstuvwxyz0123456789' example.com",
    });
    expect(step).toContain("curl");
    expect(step).not.toContain("abcdefghijklmnopqrstuvwxyz0123456789");
  });
});

describe("changes of a session", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("reports many events of one session once, and nothing after closing", async () => {
    const { sessions, daemon, runtime, task } = setup();
    const changed = vi.fn();
    sessions.onChanged(changed);
    daemon.emit("tool_call", {
      taskId: "task-1",
      payload: { tool: "edit_file", input: { file_path: "/films/a/src/scene.py" } },
    });
    daemon.emit("task_status", { taskId: "task-1" });
    daemon.emit("task_status", { taskId: "task-2" });
    vi.advanceTimersByTime(1_000);
    expect(changed.mock.calls).toEqual([["task-1"], ["task-2"]]);

    task({ status: "executing" });
    runtime.executorRunning = true;
    await expect(sessions.state("task-1")).resolves.toMatchObject({ detail: "Changes scene.py" });
    daemon.emit("follow_up_completed", { taskId: "task-1" });
    expect((await sessions.state("task-1"))?.detail).toBeUndefined();

    sessions.close();
    daemon.emit("task_status", { taskId: "task-1" });
    vi.advanceTimersByTime(1_000);
    expect(changed).toHaveBeenCalledTimes(2);
    expect(daemon.eventNames()).toEqual([]);
  });
});
