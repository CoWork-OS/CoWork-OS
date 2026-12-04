import { describe, expect, it, vi } from "vitest";
import {
  DICTATION_MESSAGES,
  MAX_DICTATION_MS,
  RETRY_VISIBLE_MS,
  type DictationView,
} from "../../dictation/dictation-controller";
import {
  VOICE_TASK_CONFIRM_MS,
  VOICE_TASK_MESSAGES,
  VoiceTaskController,
  voiceTaskReadyMessage,
  voiceTaskSentMessage,
  voiceTaskStartedMessage,
  type VoiceTaskDeps,
  type VoiceTaskTarget,
} from "../voice-task-controller";

const SPEECH = new Uint8Array(4_000);
const WORKING: VoiceTaskTarget[] = [
  { taskId: "task-a", title: "Fix the login bug" },
  { taskId: "task-b", title: "Weekly report" },
];

function setup(overrides: Partial<VoiceTaskDeps> = {}) {
  const views: DictationView[] = [];
  const timers: Array<{ callback: () => void; ms: number; cleared: boolean }> = [];
  const cancelKey: boolean[] = [];
  const overlay = {
    show: vi.fn(async (view: DictationView) => {
      views.push(view);
    }),
    start: vi.fn(async () => ({ ok: true })),
    stop: vi.fn(async (): Promise<Uint8Array | null> => SPEECH),
    cancel: vi.fn(async () => {}),
    hide: vi.fn(),
  };
  const deps: VoiceTaskDeps = {
    overlay,
    microphoneAccess: vi.fn(async () => "granted" as const),
    transcriptionReady: () => true,
    transcribe: vi.fn(async () => "  Summarise the\nsales call notes.  "),
    listTargets: vi.fn(async () => WORKING),
    startTask: vi.fn(async () => ({ taskId: "new-1", title: "Summarise the sales call notes." })),
    steerTask: vi.fn(async () => {}),
    openTask: vi.fn(),
    setCancelKey: (active) => cancelKey.push(active),
    schedule: (callback, ms) => {
      const timer = { callback, ms, cleared: false };
      timers.push(timer);
      return () => {
        timer.cleared = true;
      };
    },
    ...overrides,
  };
  const controller = new VoiceTaskController(deps);
  const fire = (ms: number) => {
    for (const timer of timers.filter((t) => t.ms === ms && !t.cleared)) timer.callback();
  };
  /** Lets the confirmation run out, then waits for the send to finish. */
  const waitOut = async () => {
    fire(VOICE_TASK_CONFIRM_MS);
    await vi.waitFor(() => expect(controller.currentPhase).toBe("showing"));
  };
  return { controller, deps, overlay, views, timers, cancelKey, fire, waitOut };
}

describe("VoiceTaskController", () => {
  it("starts a new session from the words by default, after showing them", async () => {
    const { controller, deps, views, cancelKey, waitOut } = setup();
    await controller.toggle();
    expect(controller.currentPhase).toBe("recording");
    expect(views.at(-1)).toEqual({
      state: "listening",
      message: VOICE_TASK_MESSAGES.listening,
      target: "To: New session",
      canChangeTarget: true,
    });
    expect(cancelKey.at(-1)).toBe(true);

    await controller.toggle();
    expect(deps.transcribe).toHaveBeenCalledWith(Buffer.from(SPEECH));
    expect(controller.currentPhase).toBe("confirming");
    expect(views.at(-1)).toEqual({
      state: "ready",
      message: voiceTaskReadyMessage("Summarise the sales call notes."),
      target: "To: New session",
      canChangeTarget: true,
      finishLabel: VOICE_TASK_MESSAGES.sendNow,
    });
    // Escape still cancels while the words are shown.
    expect(cancelKey.at(-1)).toBe(true);
    expect(deps.startTask).not.toHaveBeenCalled();

    await waitOut();
    expect(deps.startTask).toHaveBeenCalledWith("Summarise the sales call notes.");
    expect(deps.steerTask).not.toHaveBeenCalled();
    expect(views.at(-1)).toEqual({
      state: "done",
      message: voiceTaskStartedMessage("Summarise the sales call notes."),
      open: true,
    });
    expect(cancelKey.at(-1)).toBe(false);
  });

  it("sends the words to a working session picked with the chip", async () => {
    const { controller, deps, views } = setup();
    await controller.toggle();
    await controller.changeTarget();
    expect(views.at(-1)?.target).toBe("To: Fix the login bug");
    await controller.changeTarget();
    expect(views.at(-1)?.target).toBe("To: Weekly report");

    await controller.toggle();
    // The shortcut again (or "Send now") sends without waiting.
    await controller.toggle();
    expect(deps.steerTask).toHaveBeenCalledWith("task-b", "Summarise the sales call notes.");
    expect(deps.startTask).not.toHaveBeenCalled();
    expect(views.at(-1)).toEqual({
      state: "done",
      message: voiceTaskSentMessage("Weekly report"),
      open: true,
    });
  });

  it("goes back to a new session after the last working one", async () => {
    const { controller, views } = setup();
    await controller.toggle();
    await controller.changeTarget();
    await controller.changeTarget();
    await controller.changeTarget();
    expect(views.at(-1)?.target).toBe("To: New session");
  });

  it("can't change where it goes when nothing else is working", async () => {
    const { controller, views } = setup({ listTargets: vi.fn(async () => []) });
    await controller.toggle();
    expect(views.at(-1)?.canChangeTarget).toBe(false);
    const shown = views.length;
    await controller.changeTarget();
    expect(views).toHaveLength(shown);
  });

  it("still listens when the working sessions can't be read", async () => {
    const { controller, deps } = setup({
      listTargets: vi.fn(async () => {
        throw new Error("db");
      }),
    });
    await controller.toggle();
    expect(controller.currentPhase).toBe("recording");
    await controller.toggle();
    await controller.toggle();
    expect(deps.startTask).toHaveBeenCalled();
  });

  it("offers at most three working sessions", async () => {
    const many = Array.from({ length: 5 }, (_, index) => ({
      taskId: `t-${index}`,
      title: `Session ${index}`,
    }));
    const { controller, views } = setup({ listTargets: vi.fn(async () => many) });
    await controller.toggle();
    for (let index = 0; index < 4; index += 1) await controller.changeTarget();
    expect(views.at(-1)?.target).toBe("To: New session");
  });

  it("can still change where it goes while the words are shown, with the full time again", async () => {
    const { controller, deps, views, timers, waitOut } = setup();
    await controller.toggle();
    await controller.toggle();
    await controller.changeTarget();
    expect(views.at(-1)).toMatchObject({ state: "ready", target: "To: Fix the login bug" });
    const confirms = timers.filter((t) => t.ms === VOICE_TASK_CONFIRM_MS);
    expect(confirms).toHaveLength(2);
    expect(confirms[0].cleared).toBe(true);
    await waitOut();
    expect(deps.steerTask).toHaveBeenCalledWith("task-a", "Summarise the sales call notes.");
    expect(deps.startTask).not.toHaveBeenCalled();
  });

  it("ignores the chip once the words were sent", async () => {
    const { controller, deps, waitOut } = setup();
    await controller.toggle();
    await controller.toggle();
    await waitOut();
    await controller.changeTarget();
    expect(deps.steerTask).not.toHaveBeenCalled();
  });

  it("sends nothing when cancelled while the words are shown", async () => {
    const { controller, deps, overlay, cancelKey, fire } = setup();
    await controller.toggle();
    await controller.toggle();
    await controller.cancel();
    fire(VOICE_TASK_CONFIRM_MS);
    await Promise.resolve();
    expect(deps.startTask).not.toHaveBeenCalled();
    expect(overlay.hide).toHaveBeenCalled();
    expect(cancelKey.at(-1)).toBe(false);
    expect(controller.currentPhase).toBe("idle");
  });

  it("is busy from listening until the words are sent", async () => {
    const { controller, waitOut } = setup();
    expect(controller.busy).toBe(false);
    await controller.toggle();
    expect(controller.busy).toBe(true);
    await controller.toggle();
    expect(controller.busy).toBe(true);
    await waitOut();
    expect(controller.busy).toBe(false);
  });

  it("opens the session the words went to and hides the pill", async () => {
    const { controller, deps, overlay, waitOut } = setup();
    await controller.toggle();
    await controller.toggle();
    await waitOut();
    controller.open();
    expect(deps.openTask).toHaveBeenCalledWith("new-1");
    expect(overlay.hide).toHaveBeenCalled();
    expect(controller.currentPhase).toBe("idle");
    controller.open();
    expect(deps.openTask).toHaveBeenCalledTimes(1);
  });

  it("hides the pill after a while", async () => {
    const { controller, overlay, fire, waitOut } = setup();
    await controller.toggle();
    await controller.toggle();
    await waitOut();
    fire(6_000);
    expect(overlay.hide).toHaveBeenCalled();
    expect(controller.currentPhase).toBe("idle");
  });

  it("asks for a provider before touching the microphone", async () => {
    const { controller, deps, overlay, views } = setup({ transcriptionReady: () => false });
    await controller.toggle();
    expect(deps.microphoneAccess).not.toHaveBeenCalled();
    expect(overlay.start).not.toHaveBeenCalled();
    expect(views).toEqual([{ state: "error", message: DICTATION_MESSAGES.noProvider }]);
  });

  it("explains a blocked or missing microphone", async () => {
    const denied = setup({ microphoneAccess: vi.fn(async () => "denied" as const) });
    await denied.controller.toggle();
    expect(denied.overlay.start).not.toHaveBeenCalled();
    expect(denied.views.at(-1)?.message).toBe(DICTATION_MESSAGES.microphoneBlocked);

    const missing = setup();
    missing.overlay.start.mockResolvedValueOnce({ ok: false, error: "NotFoundError" } as never);
    await missing.controller.toggle();
    expect(missing.views.at(-1)?.message).toBe(DICTATION_MESSAGES.noMicrophone);
    expect(missing.cancelKey.at(-1)).toBe(false);
  });

  it("starts nothing when nothing was heard", async () => {
    const quiet = setup({ transcribe: vi.fn(async () => "   ") });
    await quiet.controller.toggle();
    await quiet.controller.toggle();
    expect(quiet.deps.startTask).not.toHaveBeenCalled();
    expect(quiet.views.at(-1)?.message).toBe(DICTATION_MESSAGES.nothingHeard);

    const click = setup();
    click.overlay.stop.mockResolvedValueOnce(new Uint8Array(10));
    await click.controller.toggle();
    await click.controller.toggle();
    expect(click.deps.transcribe).not.toHaveBeenCalled();
  });

  it("keeps the recording when speech-to-text fails, and Try again sends it once more", async () => {
    const transcribe = vi
      .fn<(audio: Buffer) => Promise<string>>()
      .mockRejectedValueOnce(new Error("network"))
      .mockResolvedValueOnce("Book the venue");
    const { controller, deps, views, waitOut } = setup({ transcribe });
    await controller.toggle();
    await controller.toggle();
    expect(views.at(-1)).toEqual({
      state: "error",
      message: DICTATION_MESSAGES.transcribeFailed,
      retry: true,
    });

    await controller.retry();
    expect(transcribe).toHaveBeenCalledTimes(2);
    expect(views.at(-1)?.state).toBe("ready");
    await waitOut();
    expect(deps.startTask).toHaveBeenCalledWith("Book the venue");

    // Gone once the pill closes.
    const second = setup({ transcribe: vi.fn(async () => Promise.reject(new Error("x"))) });
    await second.controller.toggle();
    await second.controller.toggle();
    second.fire(RETRY_VISIBLE_MS);
    await second.controller.retry();
    expect(second.deps.transcribe).toHaveBeenCalledTimes(1);
  });

  it("keeps the words when the session can't be started, without hearing them again", async () => {
    const startTask = vi
      .fn<(text: string) => Promise<VoiceTaskTarget>>()
      .mockRejectedValueOnce(new Error("busy"))
      .mockResolvedValueOnce({ taskId: "new-2", title: "Book the venue" });
    const { controller, deps, views, waitOut } = setup({
      startTask,
      transcribe: vi.fn(async () => "Book the venue"),
    });
    await controller.toggle();
    await controller.toggle();
    await waitOut();
    expect(views.at(-1)).toEqual({
      state: "error",
      message: VOICE_TASK_MESSAGES.startFailed,
      retry: true,
    });
    // Words already shown once are sent straight away.
    await controller.retry();
    expect(deps.transcribe).toHaveBeenCalledTimes(1);
    expect(startTask).toHaveBeenLastCalledWith("Book the venue");
    expect(views.at(-1)?.message).toBe(voiceTaskStartedMessage("Book the venue"));
  });

  it("says when a working session couldn't take the words", async () => {
    const { controller, views } = setup({
      steerTask: vi.fn(async () => {
        throw new Error("gone");
      }),
    });
    await controller.toggle();
    await controller.changeTarget();
    await controller.toggle();
    await controller.toggle();
    expect(views.at(-1)).toEqual({
      state: "error",
      message: VOICE_TASK_MESSAGES.sendFailed,
      retry: true,
    });
  });

  it("sends nothing after Escape while it writes the words down", async () => {
    let resolve!: (text: string) => void;
    const transcribe = vi.fn(() => new Promise<string>((done) => (resolve = done)));
    const { controller, deps, overlay, cancelKey } = setup({ transcribe });
    await controller.toggle();
    const finishing = controller.toggle();
    await vi.waitFor(() => expect(transcribe).toHaveBeenCalled());
    await controller.cancel();
    resolve("Delete everything");
    await finishing;
    expect(deps.startTask).not.toHaveBeenCalled();
    expect(overlay.cancel).toHaveBeenCalled();
    expect(cancelKey.at(-1)).toBe(false);
    expect(controller.currentPhase).toBe("idle");
  });

  it("stops listening by itself after the longest recording", async () => {
    const { controller, deps, fire } = setup();
    await controller.toggle();
    fire(MAX_DICTATION_MS);
    await vi.waitFor(() => expect(controller.currentPhase).toBe("confirming"));
    fire(VOICE_TASK_CONFIRM_MS);
    await vi.waitFor(() => expect(deps.startTask).toHaveBeenCalled());
  });
});
