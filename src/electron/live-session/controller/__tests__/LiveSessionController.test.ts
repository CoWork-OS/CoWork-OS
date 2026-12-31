import { afterEach, describe, expect, it, vi } from "vitest";
import type { AgentConfig } from "../../../../shared/types";
import { USER_SPOKEN_TASK_PROMPT } from "../../../agent/task-prompt-provenance";
import { LiveBudget } from "../../live-budget";
import {
  CLEANUP_STEP_MS,
  LiveSessionStartError,
  classifyNativeAppFailure,
} from "../LiveSessionController";
import { LiveFramePolicy } from "../frame-policy";
import { LiveSpendMeter } from "../spend-meter";
import { LiveTaskRegistry } from "../live-task-registry";
import type { LiveWatchHandle } from "../LiveSessionController";
import {
  FakeWatch,
  SNAPSHOT_1,
  SNAPSHOT_2,
  SNAPSHOT_3,
  TARGET,
  TOKEN_BOLD,
  TOKEN_FIELD,
  TOKEN_OTHER,
  TOKEN_SEND,
  deciderReply,
  expectReleased,
  harness,
  started,
  until,
  viewResult,
} from "./controller-fakes";

function helperError(code: string, reason?: string, message = `${code} failure`) {
  return Object.assign(new Error(message), { code, ...(reason ? { reason } : {}) });
}

afterEach(() => {
  vi.useRealTimers();
  LiveTaskRegistry.clearForTesting();
});

describe("starting a live session", () => {
  const refusals: Array<[string, Parameters<typeof harness>[0], RegExp]> = [
    ["turned off", { settings: { enabled: false } }, /Turn them on in Settings/],
    ["not macOS", { platform: "linux" }, /only available on macOS/],
    ["no microphone", { permissions: { microphone: "denied" } }, /microphone/i],
    ["no screen recording", { permissions: { screenRecording: false } }, /Screen Recording/],
    ["no accessibility", { permissions: { accessibility: false } }, /Accessibility/],
    ["no realtime key", { credentials: { openai: "" } }, /OpenAI API key/],
    [
      "unpriced model",
      { settings: { realtime: { provider: "openai", model: "gpt-unknown-live" } } },
      /no reviewed price/,
    ],
    ["CoWork OS in front (pid)", { frontmost: { pid: 1 } }, /can't run a live session on itself/],
    [
      "CoWork OS in front (bundle id)",
      { frontmost: { bundleId: "com.github.Electron" } },
      /can't run a live session on itself/,
    ],
    [
      "window off screen",
      {
        windows: [
          {
            windowId: TARGET.windowId,
            title: "x",
            framePoints: { x: 0, y: 0, w: 1, h: 1 },
            isMinimized: false,
            isOnscreen: false,
          },
        ],
      },
      /Bring the window onto this screen and try again/,
    ],
  ];

  it.each(refusals)("refuses plainly when %s, holding nothing", async (_name, options, message) => {
    const h = harness(options);
    const error = await h.controller.start().catch((caught) => caught);
    expect(error).toBeInstanceOf(LiveSessionStartError);
    expect(error.message).toMatch(message);
    expect(h.taskRepo.create).not.toHaveBeenCalled();
    expect(h.computer.acquire).not.toHaveBeenCalled();
    expect(h.controller.isActive()).toBe(false);
  });

  it("asks for the microphone once when it was never decided", async () => {
    const h = harness({ permissions: { microphone: "not-determined" } });
    await expect(h.controller.start()).rejects.toThrow(/microphone/i);
    expect(h.env.askMicrophone).toHaveBeenCalledTimes(1);
  });

  it("creates a spoken task it owns, binds the one watched window and connects", async () => {
    const h = await started();
    const task = h.taskRepo.create.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(task).toMatchObject({
      title: "Live · Notes",
      status: "executing",
      source: "manual",
      workspaceId: "ws-1",
      agentConfig: expect.objectContaining({ liveSession: true }),
      ...USER_SPOKEN_TASK_PROMPT,
    });
    expect(String(task.prompt)).not.toMatch(/hello/);
    expect(h.daemon.startTask).not.toHaveBeenCalled();
    expect(h.daemon.logEvent).toHaveBeenCalledWith("task-1", "task_created", expect.anything());
    expect(h.computer.acquire).toHaveBeenCalledWith("task-1");
    // Bound to the target window, and only through the registry the controller built.
    const { capability } = vi.mocked(h.env.createToolExecutor).mock.calls[0]?.[0] ?? {};
    expect(capability).toBeDefined();
    expect(LiveTaskRegistry.liveIdleMsFor("task-1", TARGET.pid, TARGET.windowId, capability)).toBe(
      800,
    );
    expect(
      LiveTaskRegistry.liveIdleMsFor("task-1", TARGET.pid, TARGET.windowId, undefined),
    ).toBeUndefined();
    expect(LiveTaskRegistry.isLiveTarget("task-1", TARGET.bundleId, capability)).toBe(true);
    expect(h.env.startWatch).toHaveBeenCalledWith(
      expect.objectContaining({ pid: TARGET.pid, windowId: TARGET.windowId, maxEdge: 1280 }),
    );
    expect(h.adapter.config).toMatchObject({
      model: "gpt-realtime-2.1",
      holdResponses: true,
      outputAudio: false,
    });
    expect(h.adapter.config?.tools.map((tool) => tool.name)).toEqual([
      "observe",
      "steps",
      "press",
      "set_text",
      "type_text",
      "key",
      "click",
      "drag",
      "scroll",
      "open_app",
      "start_task",
      "end_session",
    ]);
    expect(h.pill.startMic).toHaveBeenCalledWith(24_000);
    expect(h.controller.status()).toMatchObject({
      active: true,
      taskId: "task-1",
      phase: "listening",
    });
    await h.controller.stop("user_stop");
  });

  it("watches Gemini windows at 768 px and offers look only without image input", async () => {
    const gemini = await started({ provider: "gemini" });
    expect(gemini.env.startWatch).toHaveBeenCalledWith(expect.objectContaining({ maxEdge: 768 }));
    expect(gemini.adapter.config?.tools.some((tool) => tool.name === "look")).toBe(false);
    await gemini.controller.stop("user_stop");
    const xai = await started({ provider: "xai" });
    expect(xai.adapter.config?.tools.some((tool) => tool.name === "look")).toBe(true);
    await xai.controller.stop("user_stop");
  });

  it("refuses a second session and toggles the running one off", async () => {
    const h = await started();
    await expect(h.controller.start()).rejects.toThrow(/already running/);
    await h.controller.toggle();
    expect(h.controller.isActive()).toBe(false);
    expectReleased(h);
  });

  it("releases everything when the voice connection fails while starting", async () => {
    const h = harness();
    h.adapter.connect.mockRejectedValueOnce(new Error("socket refused"));
    await expect(h.controller.start()).rejects.toThrow(
      "The live session couldn't start. Try again.",
    );
    expectReleased(h);
    expect(h.daemon.failTask).toHaveBeenCalledWith("task-1", expect.any(String));
  });

  it("releases everything when stopped while the voice connection is still opening", async () => {
    const h = harness();
    let finishConnect!: () => void;
    h.adapter.connect.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishConnect = resolve;
        }),
    );
    h.adapter.close.mockImplementation(() => finishConnect());
    const starting = h.controller.start().catch((error) => error);
    await until(() => h.adapter.connect.mock.calls.length === 1);
    await h.controller.toggle();
    expect(await starting).toBeInstanceOf(LiveSessionStartError);
    expectReleased(h);
    expect(h.watch.stop).toHaveBeenCalled();
    expect(h.adapter.close).toHaveBeenCalledTimes(1);
  });

  it("refuses password managers, Keychain Access and System Settings as targets", async () => {
    for (const [bundleId, text] of [
      ["com.1password.1password", /password managers or Keychain Access/],
      ["com.apple.keychainaccess", /password managers or Keychain Access/],
      ["com.apple.systempreferences", /System Settings/],
    ] as const) {
      const h = harness({ frontmost: { bundleId, appName: "Sensitive" } });
      await expect(h.controller.start()).rejects.toThrow(text);
      expect(h.taskRepo.create).not.toHaveBeenCalled();
    }
  });

  it("finishes the record and releases everything even when a cleanup step throws", async () => {
    const h = await started();
    const close = vi.spyOn(LiveSpendMeter.prototype, "close").mockImplementation(() => {
      throw new Error("ledger gone");
    });
    const dispose = vi.spyOn(LiveFramePolicy.prototype, "dispose").mockImplementation(() => {
      throw new Error("frames gone");
    });
    h.cleanup.mockRejectedValueOnce(new Error("registry gone"));
    await h.controller.stop("user_stop");
    expect(close).toHaveBeenCalled();
    expect(dispose).toHaveBeenCalled();
    expect(h.daemon.completeTask).toHaveBeenCalledWith("task-1", expect.any(String));
    expectReleased(h);
    close.mockRestore();
    dispose.mockRestore();
  });

  it("moves past a cleanup step that never settles and still releases everything", async () => {
    const h = await started();
    vi.useFakeTimers();
    h.cleanup.mockImplementationOnce(() => new Promise<void>(() => {}));
    let stopped = false;
    const stopping = h.controller.stop("user_stop").then(() => {
      stopped = true;
    });
    await vi.advanceTimersByTimeAsync(CLEANUP_STEP_MS - 1);
    expect(stopped).toBe(false);
    await vi.advanceTimersByTimeAsync(2);
    vi.useRealTimers();
    await stopping;
    expect(h.daemon.completeTask).toHaveBeenCalledWith("task-1", expect.any(String));
    expectReleased(h);
  });

  it("says when another task has the computer, and releases what it took", async () => {
    const h = harness();
    h.computer.acquire.mockImplementation(() => {
      throw new Error("Computer use is already active for another task.");
    });
    await expect(h.controller.start()).rejects.toThrow(/Another task is using the computer/);
    expect(LiveTaskRegistry.has("task-1")).toBe(false);
    expect(h.computer.release).not.toHaveBeenCalled();
    expect(h.controller.isActive()).toBe(false);
  });

  it("turns an off-screen watch refusal into a plain message", async () => {
    const h = harness();
    h.watch.waitUntilReady.mockRejectedValueOnce(
      new Error("Live window watch failed (window_not_onscreen): The window is not on screen"),
    );
    await expect(h.controller.start()).rejects.toThrow(
      "Bring the window onto this screen and try again.",
    );
    expectReleased(h, "task-1", { connected: false });
    expect(h.env.createAdapter).not.toHaveBeenCalled();
  });
});

describe("model tools", () => {
  it("map onto native_app through the task's tool registry", async () => {
    // Background routes only: the person's mouse is never asked for.
    const h = await started({ settings: { askToUseMouse: false } });
    const observed = await h.adapter.call("observe", {});
    expect(h.executeNativeApp).toHaveBeenLastCalledWith({
      action: "observe",
      pid: TARGET.pid,
      windowId: TARGET.windowId,
      screenshot: false,
    });
    expect(observed).toMatchObject({ ok: true, view: 1 });
    expect(observed.elements).toEqual(
      expect.arrayContaining([expect.stringMatching(/^1\.2 button "Bold"$/)]),
    );
    expect(JSON.stringify(observed)).not.toContain(SNAPSHOT_1);
    expect(JSON.stringify(observed)).not.toContain(TOKEN_BOLD);

    const pressed = await h.adapter.call("press", { token: "1.2" });
    expect(pressed).toMatchObject({ ok: true });
    expect(h.executeNativeApp).toHaveBeenLastCalledWith({
      action: "press",
      pid: TARGET.pid,
      windowId: TARGET.windowId,
      snapshotId: SNAPSHOT_1,
      token: TOKEN_BOLD,
    });

    // The post-action view is view 2; set_text uses the observed value.
    await h.adapter.call("set_text", { token: "2.3", text: "new title" });
    expect(h.executeNativeApp).toHaveBeenLastCalledWith(
      expect.objectContaining({
        action: "set_value",
        snapshotId: SNAPSHOT_2,
        token: TOKEN_FIELD,
        expectedValue: "old title",
        value: "new title",
      }),
    );

    await h.adapter.call("key", { name: "b", modifiers: ["command"] });
    expect(h.executeNativeApp).toHaveBeenLastCalledWith(
      expect.objectContaining({ action: "keypress", keyCode: 11, modifiers: ["command"] }),
    );

    await h.adapter.call("type_text", { text: "hello" });
    expect(h.executeNativeApp).toHaveBeenLastCalledWith(
      expect.objectContaining({ action: "type_text", text: "hello" }),
    );

    // Frame pixels (1000x500) map to window points (500x250).
    await h.adapter.call("click", { x: 300, y: 120 });
    expect(h.executeNativeApp).toHaveBeenLastCalledWith(
      expect.objectContaining({ action: "click", x: 150, y: 60 }),
    );

    await h.adapter.call("scroll", { x: 10, y: 10, dx: 0, dy: 3 });
    expect(h.executeNativeApp).toHaveBeenLastCalledWith(
      expect.objectContaining({ action: "scroll", x: 5, y: 5, scrollX: -0, scrollY: -3 }),
    );
    expect(h.logs("live_action_timing").length).toBeGreaterThanOrEqual(6);
    expect(h.logs("live_action_timing")[0]).toEqual(
      expect.objectContaining({
        observeMs: expect.any(Number),
        decideMs: expect.any(Number),
        dispatchMs: expect.any(Number),
        readbackMs: expect.any(Number),
      }),
    );
    await h.controller.stop("user_stop");
  });

  it("refuses bad arguments, unknown tools and stale ids without calling native_app", async () => {
    const h = await started();
    expect(await h.adapter.call("press", { token: "nope" })).toMatchObject({ ok: false });
    expect(await h.adapter.call("shell", { command: "ls" })).toMatchObject({ ok: false });
    expect(await h.adapter.call("look", { question: "what?" })).toMatchObject({ ok: false });
    expect(await h.adapter.call("click", { x: 5000, y: 1 })).toMatchObject({ ok: false });
    expect(h.executeNativeApp).toHaveBeenCalledTimes(1); // the click looked first, then refused
    await h.adapter.call("observe", {});
    expect(await h.adapter.call("press", { token: "1.2" })).toMatchObject({
      ok: false,
      error: expect.stringMatching(/older view/),
    });
    await h.controller.stop("user_stop");
  });

  it("surfaces a policy denial to the model", async () => {
    const h = await started();
    await h.adapter.call("observe", {});
    h.executeNativeApp.mockRejectedValueOnce(new Error("Tool native_app is blocked by policy"));
    expect(await h.adapter.call("press", { token: "1.2" })).toMatchObject({
      ok: false,
      error: expect.stringMatching(/blocked by policy/),
    });
    await h.controller.stop("user_stop");
  });

  it("stops on outcome_unknown and never replays", async () => {
    const h = await started();
    await h.adapter.call("observe", {});
    h.executeNativeApp.mockRejectedValueOnce(helperError("outcome_unknown"));
    const result = await h.adapter.call("press", { token: "1.2" });
    expect(result).toMatchObject({ ok: false, outcomeUnknown: true });
    expect(String(result.error)).toMatch(/do not repeat/);
    expect(
      h.executeNativeApp.mock.calls.filter(([input]) => input.action === "press"),
    ).toHaveLength(1);
    await h.controller.stop("user_stop");
  });

  it("after a bare pointer move, looks again and retries when the element is in place", async () => {
    const h = await started();
    await h.adapter.call("observe", {});
    h.executeNativeApp
      .mockRejectedValueOnce(helperError("stale_snapshot", "pointer_moved"))
      .mockResolvedValueOnce(viewResult(SNAPSHOT_3)); // the second look
    const result = await h.adapter.call("press", { token: "1.2" });
    expect(result).toMatchObject({ ok: true });
    const presses = h.executeNativeApp.mock.calls.filter(([input]) => input.action === "press");
    expect(presses).toHaveLength(2);
    expect(presses[1]?.[0]).toMatchObject({ snapshotId: SNAPSHOT_3, token: TOKEN_BOLD });
    await h.controller.stop("user_stop");
  });

  it("waits while the person keeps moving the pointer, then gives up", async () => {
    const h = await started({ settings: { liveIdleMs: 300 } });
    await h.adapter.call("observe", {});
    h.executeNativeApp.mockImplementation(async (input: Record<string, unknown>) => {
      if (input.action === "press") throw helperError("stale_snapshot", "pointer_moved");
      return viewResult(SNAPSHOT_3);
    });
    const result = await h.adapter.call("press", { token: "1.2" });
    expect(result).toMatchObject({ ok: false, changed: true });
    expect(h.pill.states.some((state) => state.phase === "paused")).toBe(true);
    // The first try, then one per wait for quiet, each after a fresh look.
    expect(h.executeNativeApp.mock.calls.filter(([input]) => input.action === "press").length).toBe(
      1 + 3,
    );
    h.executeNativeApp.mockReset();
    await h.controller.stop("user_stop");
  }, 15_000);

  it("gives the fresh view back after other input since the model looked", async () => {
    const h = await started({ settings: { liveIdleMs: 300 } });
    await h.adapter.call("observe", {});
    h.executeNativeApp
      .mockRejectedValueOnce(helperError("stale_snapshot", "user_input_since_observe"))
      .mockResolvedValueOnce(viewResult(SNAPSHOT_3)); // the second look
    const result = await h.adapter.call("press", { token: "1.2" });
    // A click may have changed what the button acts on: the model decides again.
    expect(result).toMatchObject({ ok: false, changed: true, view: 2 });
    expect(String(result.error)).toMatch(/used the app/);
    expect(
      h.executeNativeApp.mock.calls.filter(([input]) => input.action === "press"),
    ).toHaveLength(1);
    await h.controller.stop("user_stop");
  });

  it("does not retry after a pointer move when the element moved", async () => {
    const h = await started();
    await h.adapter.call("observe", {});
    const moved = viewResult(SNAPSHOT_3);
    moved.elements = moved.elements.map((element) =>
      element.token === TOKEN_BOLD && element.frame
        ? { ...element, frame: { ...element.frame, y: element.frame.y + 40 } }
        : element,
    );
    h.executeNativeApp
      .mockRejectedValueOnce(helperError("stale_snapshot", "pointer_moved"))
      .mockResolvedValueOnce(moved);
    const result = await h.adapter.call("press", { token: "1.2" });
    expect(result).toMatchObject({ ok: false, changed: true });
    expect(
      h.executeNativeApp.mock.calls.filter(([input]) => input.action === "press"),
    ).toHaveLength(1);
    await h.controller.stop("user_stop");
  });

  it("does not retry when the element changed, and returns the fresh view", async () => {
    const h = await started();
    await h.adapter.call("observe", {});
    const changed = viewResult(SNAPSHOT_3);
    changed.elements = [
      {
        token: TOKEN_OTHER,
        role: "AXButton",
        title: "Italic",
        frame: { x: 160, y: 210, w: 40, h: 20 },
      },
    ];
    h.executeNativeApp
      .mockRejectedValueOnce(helperError("stale_snapshot", "focus_changed"))
      .mockResolvedValueOnce(changed);
    const result = await h.adapter.call("press", { token: "1.2" });
    expect(result).toMatchObject({ ok: false, changed: true, view: 2 });
    expect(String(result.error)).toMatch(/window changed/);
    expect(
      h.executeNativeApp.mock.calls.filter(([input]) => input.action === "press"),
    ).toHaveLength(1);
    await h.controller.stop("user_stop");
  });

  it("never retries typing after the window changed", async () => {
    const h = await started();
    await h.adapter.call("observe", {});
    h.executeNativeApp.mockRejectedValueOnce(helperError("stale_snapshot", "focus_changed"));
    const result = await h.adapter.call("type_text", { text: "hi" });
    expect(result).toMatchObject({ ok: false, changed: true });
    expect(
      h.executeNativeApp.mock.calls.filter(([input]) => input.action === "type_text"),
    ).toHaveLength(1);
    await h.controller.stop("user_stop");
  });

  it("waits out held input, then gives up after a few tries", async () => {
    const h = await started({ settings: { liveIdleMs: 300 } });
    await h.adapter.call("observe", {});
    h.executeNativeApp.mockRejectedValueOnce(helperError("user_conflict", "held_input"));
    expect(await h.adapter.call("press", { token: "1.2" })).toMatchObject({ ok: true });
    expect(h.pill.states.some((state) => state.phase === "paused")).toBe(true);

    await h.adapter.call("observe", {});
    h.executeNativeApp.mockRejectedValue(helperError("user_conflict", "held_input"));
    const result = await h.adapter.call("press", { token: "3.2" });
    expect(result).toMatchObject({ ok: false, error: expect.stringMatching(/using the app/) });
    expect(h.executeNativeApp.mock.calls.filter(([input]) => input.action === "press").length).toBe(
      2 + 4,
    );
    h.executeNativeApp.mockReset();
    await h.controller.stop("user_stop");
  }, 15_000);

  it("suggests tasks on the session record, to be read and started in CoWork", async () => {
    const h = await started();
    // The task must be written out, not a fragment.
    expect(
      await h.adapter.call("start_task", { title: "Draft report", prompt: "Write it" }),
    ).toMatchObject({ ok: false, error: expect.stringMatching(/Write the task out/) });
    const brief =
      "Draft the quarterly report from the Notes file Q3, with a summary, three charts and a list of open questions.";
    const result = await h.adapter.call("start_task", { title: "Draft report", prompt: brief });
    expect(result).toMatchObject({ ok: true, status: "suggested" });
    expect(h.env.proposeTask).toHaveBeenCalledWith("task-1", {
      title: "Draft report",
      summary: expect.stringMatching(/live session in Notes/),
      brief,
    });
    // Nothing is created or started from the pill: only the session's own record exists.
    expect(h.taskRepo.create).toHaveBeenCalledTimes(1);
    expect(h.daemon.startTask).not.toHaveBeenCalled();
    const draft = await h.pill.waitForPrompt("task_draft");
    expect(draft).toMatchObject({ title: "Suggested task: Draft report" });
    h.pill.act({ type: "answer", promptId: draft.id, choice: "start" });
    await until(() => vi.mocked(h.deps.openTaskInMainWindow!).mock.calls.length === 1);
    expect(h.deps.openTaskInMainWindow).toHaveBeenCalledWith("task-1");

    await h.adapter.call("start_task", { title: "Second", prompt: brief });
    const second = await h.pill.waitForPrompt("task_draft");
    h.pill.act({ type: "answer", promptId: second.id, choice: "dismiss" });
    await until(() => vi.mocked(h.env.dismissTaskProposal).mock.calls.length === 1);
    expect(h.env.dismissTaskProposal).toHaveBeenCalledWith("prop-2");
    expect(h.daemon.startTask).not.toHaveBeenCalled();
    await h.controller.stop("user_stop");
  });

  it("marks the session record as having read the app window, so suggestions inherit it", async () => {
    const h = await started();
    const created = h.taskRepo.create.mock.calls[0]?.[0] as { agentConfig?: AgentConfig };
    expect(created.agentConfig).toMatchObject({
      liveSession: true,
      initialUntrustedSources: [
        expect.objectContaining({
          path: `app-window://${TARGET.bundleId}`,
          trustLevel: "untrusted",
        }),
      ],
    });
    await h.controller.stop("user_stop");
  });

  it("passes a refused suggestion back to the model", async () => {
    const h = await started();
    vi.mocked(h.env.proposeTask).mockResolvedValueOnce({
      ok: false,
      error: "10 proposed tasks are already waiting on the user.",
    });
    expect(
      await h.adapter.call("start_task", {
        title: "More",
        prompt: "x".repeat(100),
      }),
    ).toMatchObject({ ok: false, error: expect.stringMatching(/already waiting/) });
    await h.controller.stop("user_stop");
  });

  it("answers look from the latest frame with a vision chat model, or says it can't", async () => {
    const h = await started({ provider: "xai" });
    h.chat.mockResolvedValueOnce({ text: "A note titled Groceries.", toolCalls: [] });
    expect(await h.adapter.call("look", { question: "What is open?" })).toMatchObject({
      ok: true,
      seen: "A note titled Groceries.",
    });
    const request = h.chat.mock.calls[0]?.[0] as { messages: Array<{ content: unknown }> };
    expect(JSON.stringify(request.messages)).toContain("jpegBase64");
    await h.controller.stop("user_stop");

    const blind = await started({ provider: "xai", chatModel: { supportsImages: false } });
    expect(await blind.adapter.call("look", { question: "What is open?" })).toMatchObject({
      ok: false,
      error: expect.stringMatching(/can't look/),
    });
    await blind.controller.stop("user_stop");
  });
});

describe("confirmations", () => {
  it("rings the element and needs Do it for a risky press; Cancel stops it", async () => {
    const h = await started();
    await h.adapter.call("observe", {});
    const pending = h.adapter.call("press", { token: "1.1" }); // Send
    const prompt = await h.pill.waitForPrompt("confirm");
    // Amber, with "Waiting for you", while the card waits.
    expect(h.pill.showHighlight).toHaveBeenCalledWith(
      { x: 107, y: 207, width: 46, height: 26 },
      "confirm",
    );
    expect(h.controller.status().phase).toBe("waiting");
    // Speech does not confirm; a wrong button is ignored.
    h.adapter.emit({
      type: "transcript",
      role: "user",
      text: "yes do it",
      final: true,
      itemId: "u1",
    });
    h.pill.act({ type: "answer", promptId: prompt.id, choice: "allow" });
    expect(h.executeNativeApp.mock.calls.some(([input]) => input.action === "press")).toBe(false);
    h.pill.act({ type: "answer", promptId: prompt.id, choice: "cancel" });
    expect(await pending).toMatchObject({ ok: false, cancelled: true });
    expect(h.executeNativeApp.mock.calls.some(([input]) => input.action === "press")).toBe(false);
    expect(h.logs("live_confirmation")[0]).toMatchObject({ answer: "cancel" });

    // Asking again at once is refused without another card.
    await h.adapter.call("observe", {});
    const shown = () => h.pill.states.filter((state) => state.pending?.kind === "confirm").length;
    const cardsBefore = shown();
    expect(await h.adapter.call("press", { token: "2.1" })).toMatchObject({
      ok: false,
      cancelled: true,
      error: expect.stringMatching(/already declined/),
    });
    expect(shown()).toBe(cardsBefore);

    // Once the person speaks again, the card comes back.
    h.adapter.emit({ type: "user_turn_ended", itemId: "u2" });
    const again = h.adapter.call("press", { label: "Send" });
    const second = await h.pill.waitForPrompt("confirm");
    h.pill.act({ type: "answer", promptId: second.id, choice: "do_it" });
    expect(await again).toMatchObject({ ok: true });
    expect(h.executeNativeApp).toHaveBeenLastCalledWith(
      expect.objectContaining({ action: "press", token: TOKEN_SEND }),
    );
    await h.controller.stop("user_stop");
  });

  it("lets the quick check add a confirmation but never remove one", async () => {
    const h = await started({
      settings: {
        decider: { id: "structured", structuredModel: { providerType: "test", modelKey: "m" } },
      },
    });
    h.chat.mockImplementation(deciderReply({ action_risky: 0.95 }));
    await h.adapter.call("observe", {});
    const benign = h.adapter.call("press", { token: "1.2" }); // Bold, escalated
    const prompt = await h.pill.waitForPrompt("confirm");
    h.pill.act({ type: "answer", promptId: prompt.id, choice: "do_it" });
    expect(await benign).toMatchObject({ ok: true });
    expect(h.logs("live_confirmation")[0]).toMatchObject({ escalatedByQuickCheck: true });

    h.chat.mockImplementation(deciderReply({ action_risky: 0.0 }));
    const risky = h.adapter.call("press", { token: "2.1" }); // Send, still confirmed
    const second = await h.pill.waitForPrompt("confirm");
    h.pill.act({ type: "answer", promptId: second.id, choice: "cancel" });
    expect(await risky).toMatchObject({ cancelled: true });
    await h.controller.stop("user_stop");
  });

  it("confirms a risky-looking action when the quick check fails, and not a plain one", async () => {
    const h = await started({
      settings: {
        decider: { id: "structured", structuredModel: { providerType: "test", modelKey: "m" } },
      },
    });
    h.chat.mockRejectedValue(new Error("network down"));
    await h.adapter.call("observe", {});
    expect(await h.adapter.call("press", { token: "1.2" })).toMatchObject({ ok: true });
    const pending = h.adapter.call("key", { name: "return" });
    const prompt = await h.pill.waitForPrompt("confirm");
    h.pill.act({ type: "answer", promptId: prompt.id, choice: "cancel" });
    expect(await pending).toMatchObject({ cancelled: true });
    await h.controller.stop("user_stop");
  });
});

describe("what the pill shows and the record keeps", () => {
  it("shows what Return submits on the card and keeps typed text out of the record", async () => {
    const h = await started();
    await h.adapter.call("observe", {});
    const enter = h.adapter.call("key", { name: "return" });
    const card = await h.pill.waitForPrompt("confirm");
    expect(card).toMatchObject({
      title: "Press return",
      detail: expect.stringContaining('It submits the focused textfield "Title": "old title".'),
    });
    h.pill.act({ type: "answer", promptId: card.id, choice: "do_it" });
    expect(await enter).toMatchObject({ ok: true });

    const typed = h.adapter.call("type_text", { text: "please delete my diary" });
    const second = await h.pill.waitForPrompt("confirm");
    // The card may show the text; the record never does.
    expect(second.title).toContain("please delete my diary");
    h.pill.act({ type: "answer", promptId: second.id, choice: "do_it" });
    expect(await typed).toMatchObject({ ok: true });
    expect(await h.adapter.call("type_text", { text: "private words" })).toMatchObject({
      ok: true,
    });
    await h.controller.stop("user_stop");

    expect(h.logs("live_confirmation").map((entry) => entry.description)).toEqual([
      "Pressed a key",
      "Typed 22 characters",
    ]);
    const summary = String(vi.mocked(h.daemon.completeTask).mock.calls[0]?.[1]);
    expect(summary).toContain("Typed 13 characters");
    const stored = JSON.stringify([h.daemon.logEvent.mock.calls, summary]);
    for (const secret of ["diary", "private words", "old title", "return"])
      expect(stored).not.toContain(secret);
  });

  it("never replaces a card on screen: a newer one waits until it is answered", async () => {
    const h = await started();
    await h.adapter.call("start_task", { title: "Report", prompt: "r".repeat(100) });
    const draft = await h.pill.waitForPrompt("task_draft");
    await h.adapter.call("observe", {});
    const press = h.adapter.call("press", { token: "1.1" }); // Send: needs a confirmation
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(h.pill.last?.pending).toMatchObject({ id: draft.id, kind: "task_draft" });
    h.pill.act({ type: "answer", promptId: draft.id, choice: "dismiss" });
    const confirm = await h.pill.waitForPrompt("confirm");
    h.pill.act({ type: "answer", promptId: confirm.id, choice: "do_it" });
    expect(await press).toMatchObject({ ok: true });
    await h.controller.stop("user_stop");
  });
});

describe("approvals in the pill", () => {
  function approvalRequest(id = "req-1") {
    return {
      id,
      taskId: "task-1",
      status: "pending",
      requestedAt: 1,
      questions: [
        {
          id: "approval_decision",
          header: "Approval",
          question: "Control Notes during this live session.",
          options: [{ label: "Allow for this task" }, { label: "Always allow" }, { label: "Deny" }],
        },
      ],
    };
  }

  async function withApproval(choice: "allow" | "deny") {
    const h = await started();
    let release!: () => void;
    h.executeNativeApp.mockImplementationOnce(async () => {
      const end = h.raiseApproval(approvalRequest());
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      end();
      return viewResult();
    });
    const call = h.adapter.call("observe", {});
    const prompt = await h.pill.waitForPrompt("approval");
    expect(prompt).toMatchObject({ id: "req-1", kind: "approval" });
    h.pill.act({ type: "answer", promptId: "req-1", choice });
    await until(() => h.daemon.respondToInputRequest.mock.calls.length === 1);
    release();
    await call;
    return h;
  }

  it("allows for this task only, never always", async () => {
    const h = await withApproval("allow");
    expect(h.daemon.respondToInputRequest).toHaveBeenCalledWith({
      requestId: "req-1",
      status: "submitted",
      answers: { approval_decision: { optionLabel: "Allow for this task" } },
      origin: "desktop",
    });
    expect(h.daemon.updateTaskStatus).toHaveBeenCalledWith("task-1", "executing");
    await h.controller.stop("user_stop");
  });

  it("denies through the same path", async () => {
    const h = await withApproval("deny");
    expect(h.daemon.respondToInputRequest).toHaveBeenCalledWith(
      expect.objectContaining({ answers: { approval_decision: { optionLabel: "Deny" } } }),
    );
    await h.controller.stop("user_stop");
  });

  it("shows only approvals its own native_app call is waiting on", async () => {
    const h = await started();
    // Raised on the task by something else (before, or without, a wait of the session's own).
    h.pending.push(approvalRequest("foreign-1"));
    let release!: () => void;
    h.executeNativeApp.mockImplementationOnce(async () => {
      h.pending.push({ ...approvalRequest("foreign-2"), requestedAt: Date.now() });
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return viewResult();
    });
    const call = h.adapter.call("observe", {});
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(h.pill.states.some((state) => state.pending?.kind === "approval")).toBe(false);
    release();
    await call;

    // Approvals older than the session's own wait are still not its own.
    let shown: unknown;
    h.executeNativeApp.mockImplementationOnce(async () => {
      const end = h.raiseApproval(approvalRequest("own-1"));
      shown = await h.pill.waitForPrompt("approval");
      end();
      return viewResult();
    });
    await h.adapter.call("observe", {});
    expect(shown).toMatchObject({ id: "own-1" });
    const ids = h.pill.states.map((state) => state.pending?.id).filter(Boolean);
    expect(ids).not.toContain("foreign-1");
    expect(ids).not.toContain("foreign-2");
    await h.controller.stop("user_stop");
  });

  it("clears the pill when the main window answered", async () => {
    const h = await started();
    let release!: () => void;
    h.executeNativeApp.mockImplementationOnce(async () => {
      h.raiseApproval(approvalRequest());
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return viewResult();
    });
    const call = h.adapter.call("observe", {});
    await h.pill.waitForPrompt("approval");
    h.pending.splice(0); // answered elsewhere
    await until(() => h.pill.last?.pending === undefined);
    release();
    await call;
    expect(h.daemon.respondToInputRequest).not.toHaveBeenCalled();
    await h.controller.stop("user_stop");
  });

  it("dismisses a pending approval when the session ends", async () => {
    const h = await started();
    h.executeNativeApp.mockImplementationOnce(async () => {
      h.raiseApproval(approvalRequest());
      await new Promise(() => {});
    });
    void h.adapter.call("observe", {});
    await h.pill.waitForPrompt("approval");
    await h.controller.stop("user_stop");
    expect(h.daemon.respondToInputRequest).toHaveBeenCalledWith(
      expect.objectContaining({ requestId: "req-1", status: "dismissed" }),
    );
    expectReleased(h);
  });
});

describe("the person's input wins", () => {
  it("acts at once without input, pauses on input in the target, and tells the model nothing", async () => {
    const h = await started({ settings: { liveIdleMs: 400 } });
    await h.adapter.call("observe", {});
    const modelCalls = () =>
      h.adapter.sendToolResult.mock.calls.length + h.adapter.sendFrame.mock.calls.length;
    const before = modelCalls();
    const startedAt = Date.now();
    expect(await h.adapter.call("press", { token: "1.2" })).toMatchObject({ ok: true });
    expect(Date.now() - startedAt).toBeLessThan(400);
    expect(modelCalls()).toBe(before + 1);

    // The helper reports activity only while the watched app is in front.
    h.watch.emit("user_activity", { kind: "mouse", ts: Date.now() });
    const pausedAt = Date.now();
    const pending = h.adapter.call("press", { token: "2.2" });
    await until(() => h.controller.status().phase === "paused");
    expect(await pending).toMatchObject({ ok: true });
    expect(Date.now() - pausedAt).toBeGreaterThanOrEqual(380);
    await h.controller.stop("user_stop");
  });

  it("ends on Escape twice and releases everything", async () => {
    const h = await started();
    h.watch.emit("escape_twice", { firstTs: 1, ts: 2 });
    await until(() => !h.controller.isActive());
    await until(() => h.pill.close.mock.calls.length === 1);
    expectReleased(h);
    expect(h.daemon.completeTask).toHaveBeenCalledWith(
      "task-1",
      expect.stringMatching(/Escape twice/),
    );
  });

  it("ends when the window goes away", async () => {
    const h = await started();
    h.watch.emit("window_gone");
    await until(() => h.pill.close.mock.calls.length === 1);
    expectReleased(h);
    expect(h.daemon.completeTask).toHaveBeenCalledWith(
      "task-1",
      expect.stringMatching(/window closed/),
    );
  });

  it("fails the task with a plain reason on a fatal model error", async () => {
    const h = await started();
    h.adapter.emit({ type: "error", code: "x", message: "boom", fatal: true });
    await until(() => h.pill.close.mock.calls.length === 1);
    expectReleased(h);
    expect(h.daemon.failTask).toHaveBeenCalledWith("task-1", "The voice connection failed.");
  });

  it("ends when the provider closes, and on dispose", async () => {
    const h = await started();
    h.adapter.emit({ type: "closed", reason: "server" });
    await until(() => h.pill.close.mock.calls.length === 1);
    expectReleased(h);

    const q = await started();
    await q.controller.dispose();
    expectReleased(q);
    expect(q.daemon.completeTask).toHaveBeenCalledWith(
      "task-1",
      expect.stringMatching(/CoWork OS quit/),
    );
  });
});

describe("timeouts and limits", () => {
  it("ends after the idle timeout", async () => {
    vi.useFakeTimers({
      toFake: ["setTimeout", "setInterval", "clearTimeout", "clearInterval", "Date"],
    });
    const h = harness({ settings: { idleTimeoutSec: 30 } });
    await h.controller.start();
    await vi.advanceTimersByTimeAsync(29_000);
    expect(h.controller.isActive()).toBe(true);
    await vi.advanceTimersByTimeAsync(2_000);
    vi.useRealTimers();
    await until(() => h.pill.close.mock.calls.length === 1);
    expectReleased(h);
  });

  it("ends a per-minute session at its spending cap", async () => {
    vi.useFakeTimers({
      toFake: ["setTimeout", "setInterval", "clearTimeout", "clearInterval", "Date"],
    });
    const h = harness({ provider: "xai", settings: { sessionCapUsd: 0.1, idleTimeoutSec: 900 } });
    await h.controller.start();
    for (let i = 0; i < 20 && h.controller.isActive(); i += 1)
      await vi.advanceTimersByTimeAsync(5_000);
    vi.useRealTimers();
    await until(() => h.pill.close.mock.calls.length === 1);
    expectReleased(h);
    expect(h.daemon.completeTask).toHaveBeenCalledWith("task-1", expect.stringMatching(/cap/));
  });

  it("reserves before releasing a held turn and reconciles with usage", async () => {
    const h = await started();
    h.adapter.emit({ type: "user_turn_ended", itemId: "u1" });
    await until(() => h.adapter.releaseResponse.mock.calls.length === 1);
    h.adapter.emit({ type: "response_started", responseId: "resp_1" });
    h.adapter.emit({
      type: "response_done",
      responseId: "resp_1",
      usage: {
        inputTextTokens: 1000,
        inputAudioTokens: 0,
        inputImageTokens: 0,
        cachedInputTokens: 0,
        outputTextTokens: 100,
        outputAudioTokens: 0,
      },
    });
    await h.controller.stop("user_stop");
    const status = await new LiveBudget(
      h.budgetPath.replace(/budget\.json$/, "live-session-budget.json"),
    ).status();
    // 1000 * $4/M + 100 * $24/M = $0.0064
    expect(status.lifetimeAccountedUsd).toBeCloseTo(0.0064, 6);
    expect(h.logs("live_cost")[0]).toMatchObject({ spendTracked: true });
  });

  it("refuses to start when the lifetime limit is used up", async () => {
    const h = harness({ settings: { lifetimeCapUsd: 0 } });
    await expect(h.controller.start()).rejects.toThrow(/spending limit/);
    expect(h.taskRepo.create).not.toHaveBeenCalled();
  });
});

describe("speech meant for someone else", () => {
  const settings = {
    ignoreSpeechNotForCoWork: true,
    decider: {
      id: "structured" as const,
      structuredModel: { providerType: "test", modelKey: "m" },
    },
  };

  it("discards a held turn the quick check says was not for CoWork", async () => {
    const h = await started({ settings });
    h.chat.mockImplementation(deciderReply({ addressed_to_agent: 0.05 }));
    h.adapter.emit({
      type: "transcript",
      role: "user",
      text: "Honey, dinner?",
      final: true,
      itemId: "u1",
    });
    h.adapter.emit({ type: "user_turn_ended", itemId: "u1" });
    await until(() => h.adapter.discardTurn.mock.calls.length === 1);
    expect(h.adapter.releaseResponse).not.toHaveBeenCalled();
    await h.controller.stop("user_stop");
  });

  it("releases a turn for CoWork, and releases when the check fails", async () => {
    const h = await started({ settings });
    h.chat.mockImplementation(deciderReply({ addressed_to_agent: 0.9 }));
    h.adapter.emit({
      type: "transcript",
      role: "user",
      text: "Make it bold",
      final: true,
      itemId: "u1",
    });
    h.adapter.emit({ type: "user_turn_ended", itemId: "u1" });
    await until(() => h.adapter.releaseResponse.mock.calls.length === 1);
    h.chat.mockRejectedValue(new Error("down"));
    h.adapter.emit({
      type: "transcript",
      role: "user",
      text: "And italic",
      final: true,
      itemId: "u2",
    });
    h.adapter.emit({ type: "user_turn_ended", itemId: "u2" });
    await until(() => h.adapter.releaseResponse.mock.calls.length === 2);
    expect(h.adapter.discardTurn).not.toHaveBeenCalled();
    await h.controller.stop("user_stop");
  });
});

describe("audio and audit", () => {
  it("plays replies, stops them on barge-in and logs final lines only", async () => {
    const h = await started({ settings: { spokenReplies: true } });
    expect(h.adapter.config?.outputAudio).toBe(true);
    h.adapter.emit({ type: "audio", itemId: "a1", data: Buffer.from([1, 2]), format: "pcm16" });
    expect(h.pill.playAudio).toHaveBeenCalledWith(expect.objectContaining({ itemId: "a1" }));
    expect(h.controller.status().phase).toBe("speaking");
    h.adapter.emit({ type: "speech_started" });
    expect(h.pill.flushAudio).toHaveBeenCalled();
    expect(h.adapter.interrupt).toHaveBeenCalled();
    h.adapter.emit({ type: "transcript", role: "agent", text: "Done", final: false, itemId: "a1" });
    h.adapter.emit({ type: "transcript", role: "agent", text: "Done.", final: true, itemId: "a1" });
    expect(h.logs("live_transcript")).toEqual([
      { kind: "live_transcript", role: "agent", text: "Done." },
    ]);
    await h.controller.stop("user_stop");
    expect(h.daemon.completeTask).toHaveBeenCalledWith(
      "task-1",
      expect.stringMatching(/Last reply: "Done\."/),
    );
    const logged = JSON.stringify(h.daemon.logEvent.mock.calls);
    expect(logged).not.toContain("sk-test");
    expect(logged).not.toContain("jpeg");
  });
});

describe("readiness", () => {
  const jev = { decider: { id: "typesafe-jev" as const, jevRoute: "typesafe" as const } };

  it("reports what is missing without returning secrets", async () => {
    const h = harness({
      settings: { lifetimeCapUsd: 20 },
      permissions: { screenRecording: false },
      credentials: { openai: "" },
    });
    const readiness = await h.controller.readiness();
    expect(readiness).toMatchObject({
      enabled: true,
      platformSupported: true,
      microphone: { ok: true },
      screenRecording: { ok: false },
      accessibility: { ok: true },
      realtimeKey: { ok: false, hint: expect.stringMatching(/OpenAI API key/) },
      deciderKey: { ok: true },
      shortcutRegistered: { ok: true },
      budget: { lifetimeCapUsd: 20, blocked: false },
    });
    expect(JSON.stringify(readiness)).not.toContain("sk-test");
  });

  it("resolves a vault reference for the TypeSafe key and treats a broken one as missing", async () => {
    const resolved = harness({ settings: jev, typesafeKey: "op://vault/typesafe/key" });
    expect((await resolved.controller.readiness()).deciderKey).toEqual({ ok: true });
    expect(resolved.env.resolveSecret).toHaveBeenCalledWith("op://vault/typesafe/key");
    expect(JSON.stringify(await resolved.controller.readiness())).not.toContain("ts-resolved");

    const broken = harness({ settings: jev, typesafeKey: "op://vault/missing/key" });
    expect((await broken.controller.readiness()).deciderKey).toMatchObject({
      ok: false,
      hint: expect.stringMatching(/TypeSafe API key/),
    });
  });
});

describe("classifyNativeAppFailure", () => {
  it("treats only outcome_unknown as stop", () => {
    expect(classifyNativeAppFailure(helperError("outcome_unknown")).kind).toBe("outcome_unknown");
    expect(
      classifyNativeAppFailure(new Error("outcome_unknown: a previous native action")).kind,
    ).toBe("outcome_unknown");
    expect(classifyNativeAppFailure(helperError("stale_snapshot", "focus_changed"))).toEqual({
      kind: "changed",
      code: "stale_snapshot",
      reason: "focus_changed",
    });
    expect(classifyNativeAppFailure(helperError("user_conflict", "held_input")).kind).toBe("held");
    expect(classifyNativeAppFailure(new Error("denied")).kind).toBe("other");
  });
});

describe("using the person's mouse", () => {
  const actions = (h: Awaited<ReturnType<typeof started>>) =>
    h.executeNativeApp.mock.calls
      .map(([input]) => input as Record<string, unknown>)
      .filter((input) => input.action !== "observe");

  it("clicks, scrolls and drags with the real pointer at screen points", async () => {
    const h = await started();
    await h.adapter.call("observe", {});
    // Frame pixels (1000x500) map to window points (500x250); the window is at (100, 200).
    expect(await h.adapter.call("click", { x: 300, y: 120 })).toMatchObject({ ok: true });
    await h.adapter.call("scroll", { x: 10, y: 10, dx: 0, dy: 3 });
    await h.adapter.call("drag", {
      path: [
        { x: 0, y: 0 },
        { x: 200, y: 100 },
      ],
    });
    expect(actions(h)).toEqual([
      { action: "pointer_click", x: 250, y: 260 },
      { action: "pointer_scroll", x: 105, y: 205, scrollX: -0, scrollY: -3 },
      {
        action: "pointer_drag",
        path: [
          { x: 100, y: 200 },
          { x: 200, y: 250 },
        ],
      },
    ]);
    // Each pointer action looks at the window again; the record says which route it took.
    expect(h.logs("live_action_timing").map((row) => row.route)).toEqual([
      "pointer",
      "pointer",
      "pointer",
    ]);
    await h.controller.stop("user_stop");
  });

  it("stays in the background for the rest of the session after Not now", async () => {
    const h = await started();
    await h.adapter.call("observe", {});
    h.executeNativeApp.mockImplementation(async (input: Record<string, unknown>) => {
      if (String(input.action).startsWith("pointer_")) throw helperError("takeover_declined");
      return viewResult(SNAPSHOT_2);
    });
    expect(await h.adapter.call("click", { x: 300, y: 120 })).toMatchObject({ ok: true });
    await h.adapter.call("click", { x: 300, y: 120 });
    expect(actions(h).map((input) => input.action)).toEqual(["pointer_click", "click", "click"]);
    expect(h.logs("live_takeover")).toEqual([expect.objectContaining({ answer: "declined" })]);
    await h.controller.stop("user_stop");
  });

  it("presses a control with no background route by clicking its centre", async () => {
    const h = await started();
    await h.adapter.call("observe", {});
    h.executeNativeApp.mockImplementation(async (input: Record<string, unknown>) => {
      if (input.action === "press") throw helperError("background_unavailable");
      return viewResult(SNAPSHOT_2);
    });
    expect(await h.adapter.call("press", { label: "Bold" })).toMatchObject({ ok: true });
    expect(actions(h)).toEqual([
      expect.objectContaining({ action: "press", token: TOKEN_BOLD }),
      { action: "pointer_click", x: 180, y: 220 },
    ]);
    await h.controller.stop("user_stop");
  });

  it("never asks when the setting is off: drags stay in the background", async () => {
    const h = await started({ settings: { askToUseMouse: false } });
    await h.adapter.call("observe", {});
    h.executeNativeApp.mockImplementation(async (input: Record<string, unknown>) => {
      if (input.action === "press") throw helperError("background_unavailable");
      return viewResult(SNAPSHOT_2);
    });
    await h.adapter.call("drag", {
      path: [
        { x: 0, y: 0 },
        { x: 200, y: 100 },
      ],
    });
    expect(await h.adapter.call("press", { label: "Bold" })).toMatchObject({ ok: false });
    expect(actions(h).map((input) => input.action)).toEqual(["drag", "press"]);
    expect(actions(h)[0]).toMatchObject({
      path: [
        { x: 0, y: 0 },
        { x: 100, y: 50 },
      ],
    });
    await h.controller.stop("user_stop");
  });

  it("pauses while the person uses the computer, then carries on", async () => {
    const h = await started({ settings: { liveIdleMs: 300 } });
    await h.adapter.call("observe", {});
    let refusals = 2;
    h.executeNativeApp.mockImplementation(async (input: Record<string, unknown>) => {
      if (input.action === "pointer_click" && refusals-- > 0)
        throw helperError("stale_snapshot", "person_input");
      return viewResult(SNAPSHOT_2);
    });
    expect(await h.adapter.call("click", { x: 300, y: 120 })).toMatchObject({ ok: true });
    expect(h.pill.states.some((state) => state.phase === "paused")).toBe(true);
    expect(actions(h).filter((input) => input.action === "pointer_click")).toHaveLength(3);
    await h.controller.stop("user_stop");
  }, 15_000);

  it("titles the session's approval as the mouse ask on the pill", async () => {
    const h = await started();
    await h.adapter.call("observe", {});
    let release!: () => void;
    h.executeNativeApp.mockImplementationOnce(async () => {
      const end = h.raiseApproval({
        id: "req-mouse",
        taskId: "task-1",
        status: "pending",
        requestedAt: 1,
        questions: [
          {
            id: "approval_decision",
            header: "Approval",
            question: "Let CoWork OS use your mouse and keyboard for this live session?",
            options: [{ label: "Deny" }, { label: "Allow once" }],
          },
        ],
      });
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      end();
      return viewResult(SNAPSHOT_2);
    });
    const call = h.adapter.call("click", { x: 300, y: 120 });
    const prompt = await h.pill.waitForPrompt("approval");
    expect(prompt).toMatchObject({
      id: "req-mouse",
      title: "Let CoWork OS use your mouse and keyboard for this session?",
    });
    h.pill.act({ type: "answer", promptId: "req-mouse", choice: "allow" });
    await until(() => h.daemon.respondToInputRequest.mock.calls.length === 1);
    release();
    expect(await call).toMatchObject({ ok: true });
    await h.controller.stop("user_stop");
  });

  it("opens another app with the person's mouse and moves the session to its window", async () => {
    const h = await started();
    await h.adapter.call("observe", {});
    const next = new FakeWatch();
    vi.mocked(h.env.startWatch).mockImplementationOnce(
      async () => next as unknown as LiveWatchHandle,
    );
    h.executeNativeApp.mockImplementation(async (input: Record<string, unknown>) => {
      if (input.action === "pointer_open_app")
        return {
          action: "pointer_open_app",
          moved: true,
          appName: "Reminders",
          bundleId: "com.apple.reminders",
          pid: 77,
          windowId: 880,
          windowTitle: "Groceries",
        };
      return viewResult(SNAPSHOT_2);
    });
    expect(await h.adapter.call("open_app", { name: "Reminders" })).toMatchObject({
      ok: true,
      done: "Now working in Reminders.",
    });
    expect(h.executeNativeApp).toHaveBeenCalledWith({
      action: "pointer_open_app",
      appName: "Reminders",
    });
    // The old window's watch stops; the new one is for the new app's window.
    expect(h.watch.stop).toHaveBeenCalled();
    expect(h.env.startWatch).toHaveBeenLastCalledWith(
      expect.objectContaining({ pid: 77, windowId: 880 }),
    );
    // The view is read from the new window, and the old watch no longer ends the session.
    expect(h.executeNativeApp).toHaveBeenLastCalledWith(
      expect.objectContaining({ action: "observe", pid: 77, windowId: 880 }),
    );
    h.watch.emit("window_gone");
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(h.controller.isActive()).toBe(true);
    expect(h.logs("live_app_switched")).toEqual([
      expect.objectContaining({ from: TARGET.bundleId, to: "com.apple.reminders" }),
    ]);
    await h.controller.stop("user_stop");
    expect(next.stop).toHaveBeenCalled();
  });

  it("still ends on Esc twice while it moves to another app", async () => {
    const h = await started();
    await h.adapter.call("observe", {});
    const next = new FakeWatch();
    let ready!: () => void;
    next.waitUntilReady = vi.fn(() => new Promise<void>((resolve) => (ready = resolve)));
    // A stopped watch stops waiting, as the real one does when its process ends.
    next.stop = vi.fn(async () => {
      ready();
      return { code: 0, signal: null };
    });
    vi.mocked(h.env.startWatch).mockImplementationOnce(
      async () => next as unknown as LiveWatchHandle,
    );
    h.executeNativeApp.mockImplementation(async (input: Record<string, unknown>) =>
      input.action === "pointer_open_app"
        ? {
            moved: true,
            appName: "Reminders",
            bundleId: "com.apple.reminders",
            pid: 77,
            windowId: 880,
          }
        : viewResult(SNAPSHOT_2),
    );
    const pending = h.adapter.call("open_app", { name: "Reminders" });
    await until(() => vi.mocked(h.env.startWatch).mock.calls.length === 2, 1000);
    h.watch.emit("escape_twice");
    await until(() => !h.controller.isActive(), 1000);
    // An ended session sends no tool result; both watches are stopped.
    void pending;
    await until(() => next.stop.mock.calls.length > 0, 1000);
    expect(h.watch.stop).toHaveBeenCalled();
  });

  it("says why it can't open an app: declined, refused, missing or no window", async () => {
    const h = await started();
    await h.adapter.call("observe", {});
    h.executeNativeApp.mockImplementation(async (input: Record<string, unknown>) => {
      if (input.action !== "pointer_open_app") return viewResult(SNAPSHOT_2);
      if (input.appName === "Terminal") throw helperError("refused_target");
      if (input.appName === "Nope") throw helperError("app_not_found");
      return {
        action: "pointer_open_app",
        moved: false,
        appName: "Notes",
        bundleId: "com.apple.Notes",
        pid: 9,
      };
    });
    expect(await h.adapter.call("open_app", { name: "Terminal" })).toMatchObject({
      ok: false,
      error: "CoWork OS doesn't work in Terminal.",
    });
    expect(await h.adapter.call("open_app", { name: "Nope" })).toMatchObject({
      ok: false,
      error: "No app called Nope is installed.",
    });
    expect(await h.adapter.call("open_app", { name: "Notes" })).toMatchObject({
      ok: false,
      error: expect.stringContaining("has no window"),
    });
    expect(h.env.startWatch).toHaveBeenCalledTimes(1);
    h.executeNativeApp.mockImplementation(async (input: Record<string, unknown>) => {
      if (input.action === "pointer_open_app") throw helperError("takeover_declined");
      return viewResult(SNAPSHOT_2);
    });
    expect(await h.adapter.call("open_app", { name: "Reminders" })).toMatchObject({
      ok: false,
      error: expect.stringContaining("didn't allow"),
    });
    // Declined: the rest of the session never asks again.
    const calls = h.executeNativeApp.mock.calls.length;
    expect(await h.adapter.call("open_app", { name: "Reminders" })).toMatchObject({ ok: false });
    expect(h.executeNativeApp.mock.calls.length).toBe(calls);
    await h.controller.stop("user_stop");
  });

  it("doesn't offer open_app when asking for the mouse is off", async () => {
    const h = await started({ settings: { askToUseMouse: false } });
    expect(h.adapter.config?.tools.map((tool) => tool.name)).not.toContain("open_app");
    expect(h.adapter.config?.instructions).toContain("one app");
    await h.controller.stop("user_stop");
  });

  it("marks the pointer's point with the agent cursor", async () => {
    const h = await started();
    await h.adapter.call("observe", {});
    await h.adapter.call("click", { x: 300, y: 120 });
    expect(h.pill.showCursor).toHaveBeenCalledWith({ x: 250, y: 260 });
    await h.controller.stop("user_stop");
    expect(h.pill.showCursor).toHaveBeenLastCalledWith(null);
  });

  it("stops when the person takes over part way and gives the model a fresh view", async () => {
    const h = await started({ settings: { liveIdleMs: 300 } });
    await h.adapter.call("observe", {});
    h.executeNativeApp.mockImplementation(async (input: Record<string, unknown>) => {
      if (input.action === "pointer_drag") throw helperError("interrupted", "person_input");
      return viewResult(SNAPSHOT_3);
    });
    const result = await h.adapter.call("drag", {
      path: [
        { x: 0, y: 0 },
        { x: 200, y: 100 },
      ],
    });
    expect(result).toMatchObject({ ok: false, interrupted: true });
    expect(result.outcomeUnknown).toBeUndefined();
    expect(result.elements).toBeDefined();
    // Never replayed.
    expect(actions(h).filter((input) => input.action === "pointer_drag")).toHaveLength(1);
    await h.controller.stop("user_stop");
  }, 15_000);
});
