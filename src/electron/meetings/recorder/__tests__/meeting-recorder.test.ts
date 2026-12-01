import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MeetingArtifactSummary, MeetingCallAudio } from "../../../../shared/types";
import {
  KEEP_UNWRITTEN_MS,
  MAX_RECORDING_MS,
  MeetingRecorder,
  RECORDER_MESSAGES,
  SAVE_EVERY_MS,
  type MeetingRecorderDeps,
} from "../meeting-recorder";
import { RecordingFiles } from "../recording-files";
import type { RecordedPart, RecorderView } from "../recorder-window";

const IDS = ["0b8f6a52-6f0e-4c4f-9a59-1d2a3b4c5d6e", "9c1e2d3f-4a5b-4c6d-8e7f-0a1b2c3d4e5f"];
const audio = (seed: number) => new Uint8Array(2000).fill(seed);

let root: string;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "meeting-recorder-"));
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

function setup(
  options: {
    callAudio?: MeetingCallAudio;
    wantsCallAudio?: boolean;
    overrides?: Partial<MeetingRecorderDeps>;
  } = {},
) {
  const views: RecorderView[] = [];
  const timers: Array<{ callback: () => void; ms: number; cleared: boolean }> = [];
  const saved: Array<Parameters<MeetingRecorderDeps["saveMeeting"]>[0]> = [];
  const artifacts = new Map<string, MeetingArtifactSummary>();
  let pending: RecordedPart[] = [];
  let partial: RecordedPart | null = null;
  let finalParts: RecordedPart[] = [];
  let liveCallAudio: MeetingCallAudio | undefined = options.callAudio ?? "on";
  const window = {
    show: vi.fn(async (view: RecorderView) => {
      views.push(view);
    }),
    start: vi.fn(async () => ({
      ok: true,
      callAudio: options.callAudio ?? "on",
      startedAt: 1_000,
    })),
    take: vi.fn(async () => {
      const parts = pending;
      pending = [];
      return { parts, partial, callAudio: liveCallAudio };
    }),
    stop: vi.fn(async () => ({ parts: finalParts, callAudio: liveCallAudio })),
    cancel: vi.fn(async () => {}),
    hide: vi.fn(),
  };
  const files = new RecordingFiles(root);
  let ids = 0;
  let clock = 1_000;
  const deps: MeetingRecorderDeps = {
    window,
    files,
    microphoneAccess: vi.fn(async () => "granted" as const),
    microphoneStatus: () => "granted",
    transcriptionReady: () => true,
    transcribe: vi.fn(async (buffer: Buffer) => `Part with byte ${buffer[0]}.`),
    wantsCallAudio: () => options.wantsCallAudio ?? true,
    saveMeeting: vi.fn((input) => {
      saved.push(input);
      const artifact: MeetingArtifactSummary = {
        id: `local:${input.sessionId.replace(/-/g, "").slice(0, 16)}`,
        provider: "local",
        title: input.title,
        startTime: new Date(input.startedAt).toISOString(),
        endTime: new Date(input.endedAt).toISOString(),
        retrievedAt: "2026-11-30T00:00:00.000Z",
        markdownPath: "/data/meeting.md",
        cueCount: input.parts.length,
        recordings: [],
        sourceRef: {},
      };
      artifacts.set(artifact.id, artifact);
      return artifact;
    }),
    startNotes: vi.fn(async () => ({ taskId: "notes-task" })),
    getArtifact: (id) => artifacts.get(id) ?? null,
    openTask: vi.fn(),
    revealArtifact: vi.fn(),
    newId: () => IDS[ids++ % IDS.length],
    now: () => clock,
    schedule: (callback, ms) => {
      const timer = { callback, ms, cleared: false };
      timers.push(timer);
      return () => {
        timer.cleared = true;
      };
    },
    emit: vi.fn(),
    partMs: 60_000,
    ...options.overrides,
  };
  const recorder = new MeetingRecorder(deps);
  const fire = async (ms: number) => {
    for (const timer of timers.filter((t) => t.ms === ms && !t.cleared)) {
      timer.cleared = true;
      timer.callback();
    }
    await vi.waitFor(() => undefined);
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  return {
    recorder,
    deps,
    window,
    views,
    saved,
    fire,
    files,
    setClock: (ms: number) => (clock = ms),
    record: (parts: RecordedPart[], next: RecordedPart | null = null) => {
      pending.push(...parts);
      partial = next;
    },
    finishWith: (parts: RecordedPart[]) => (finalParts = parts),
    loseCallAudio: () => (liveCallAudio = "lost"),
  };
}

describe("MeetingRecorder", () => {
  it("records, writes parts down as it goes, and saves the meeting on stop", async () => {
    const t = setup();
    await t.recorder.start();
    expect(t.recorder.status()).toMatchObject({
      state: "recording",
      startedAt: 1_000,
      callAudio: "on",
    });
    expect(t.window.start).toHaveBeenCalledWith({ callAudio: true, partMs: 60_000 });
    expect(t.views.at(-1)).toEqual({
      state: "recording",
      message: RECORDER_MESSAGES.recording,
      sub: RECORDER_MESSAGES.callAudio,
      buttons: ["stop", "discard"],
    });

    // A part finishes while recording: saved, then written down in the background.
    t.record([{ index: 0, bytes: audio(1) }], { index: 1, bytes: audio(2) });
    await t.fire(SAVE_EVERY_MS);
    await vi.waitFor(() => expect(t.deps.transcribe).toHaveBeenCalledTimes(1));
    await vi.waitFor(() =>
      expect(t.files.parts(IDS[0]).find((part) => part.index === 0)).toEqual({
        index: 0,
        text: "Part with byte 1.",
      }),
    );
    expect(t.files.parts(IDS[0]).find((part) => part.index === 1)?.partial).toBe(true);

    t.finishWith([{ index: 1, bytes: audio(3) }]);
    t.setClock(1_000 + 90_000);
    const status = await t.recorder.stop();
    expect(status.state).toBe("idle");
    expect(t.saved).toHaveLength(1);
    expect(t.saved[0]).toMatchObject({
      sessionId: IDS[0],
      title: expect.stringMatching(/^Meeting recording, /),
      startedAt: 1_000,
      endedAt: 91_000,
      callAudio: "on",
      partMs: 60_000,
      parts: [
        { index: 0, text: "Part with byte 1." },
        { index: 1, text: "Part with byte 3." },
      ],
    });
    // Nothing is left on disk once saved.
    expect(fs.readdirSync(root)).toEqual([]);
    expect(t.views.at(-1)).toMatchObject({
      state: "done",
      message: RECORDER_MESSAGES.saved,
      buttons: ["notes", "show", "close"],
    });
    expect(status.lastArtifactId).toMatch(/^local:/);
  });

  it("says when the computer's sound isn't available, or records the microphone only", async () => {
    const unavailable = setup({ callAudio: "unavailable" });
    await unavailable.recorder.start();
    expect(unavailable.views.at(-1)?.sub).toBe(RECORDER_MESSAGES.callAudioUnavailable);

    const off = setup({ wantsCallAudio: false, callAudio: "off" });
    await off.recorder.start();
    expect(off.window.start).toHaveBeenCalledWith({ callAudio: false, partMs: 60_000 });
    expect(off.recorder.status().callAudio).toBe("off");
    expect(off.views.at(-1)?.sub).toBe(RECORDER_MESSAGES.micOnly);
  });

  it("says when the picked microphone isn't available and the default is recording", async () => {
    const t = setup();
    t.window.start.mockResolvedValueOnce({
      ok: true,
      callAudio: "on",
      startedAt: 1,
      defaultMicrophone: true,
    } as never);
    await t.recorder.start();
    expect(t.recorder.status().state).toBe("recording");
    expect(t.views.at(-1)?.sub).toBe(RECORDER_MESSAGES.defaultMicrophone);
  });

  it("notes when the computer's sound stops part way", async () => {
    const t = setup();
    await t.recorder.start();
    t.loseCallAudio();
    await t.fire(SAVE_EVERY_MS);
    expect(t.recorder.status().callAudio).toBe("lost");
    await vi.waitFor(() => expect(t.views.at(-1)?.sub).toBe(RECORDER_MESSAGES.callAudioLost));
  });

  it("asks for a provider and the microphone before recording", async () => {
    const noProvider = setup({ overrides: { transcriptionReady: () => false } });
    const status = await noProvider.recorder.start();
    expect(noProvider.window.start).not.toHaveBeenCalled();
    expect(status).toMatchObject({ state: "idle", lastError: RECORDER_MESSAGES.noProvider });

    const denied = setup({
      overrides: { microphoneAccess: vi.fn(async () => "denied" as const) },
    });
    expect((await denied.recorder.start()).lastError).toBe(RECORDER_MESSAGES.microphoneBlocked);

    const missing = setup();
    missing.window.start.mockResolvedValueOnce({ ok: false, error: "NotFoundError" } as never);
    expect((await missing.recorder.start()).lastError).toBe(RECORDER_MESSAGES.noMicrophone);
    expect(fs.readdirSync(root)).toEqual([]);
  });

  it("discards only on a second click, and removes what was recorded", async () => {
    const t = setup();
    await t.recorder.start();
    t.record([{ index: 0, bytes: audio(1) }]);
    await t.fire(SAVE_EVERY_MS);
    await t.recorder.onAction("discard");
    expect(t.views.at(-1)?.message).toBe(RECORDER_MESSAGES.discardConfirm);
    expect(t.recorder.status().state).toBe("recording");
    await t.recorder.onAction("discard");
    expect(t.window.cancel).toHaveBeenCalled();
    expect(t.recorder.status().state).toBe("idle");
    expect(fs.existsSync(path.join(root, IDS[0]))).toBe(false);
    expect(t.saved).toHaveLength(0);
  });

  it("goes back to recording when the discard question isn't answered", async () => {
    const t = setup();
    await t.recorder.start();
    await t.recorder.onAction("discard");
    await t.fire(4_000);
    expect(t.views.at(-1)?.message).toBe(RECORDER_MESSAGES.recording);
    await t.recorder.onAction("discard");
    expect(t.recorder.status().state).toBe("recording");
  });

  it("marks a part that can't be written down as a gap, and keeps no audio", async () => {
    const transcribe = vi.fn(async (buffer: Buffer) => {
      if (buffer[0] === 2) throw new Error("provider down");
      return "Fine.";
    });
    const t = setup({ overrides: { transcribe } });
    await t.recorder.start();
    t.finishWith([
      { index: 0, bytes: audio(1) },
      { index: 1, bytes: audio(2) },
    ]);
    await t.recorder.stop();
    expect(transcribe).toHaveBeenCalledTimes(3);
    expect(t.saved[0].parts).toEqual([{ index: 0, text: "Fine." }, { index: 1 }]);
    expect(fs.readdirSync(root)).toEqual([]);
    expect(t.views.at(-1)?.message).toBe(RECORDER_MESSAGES.savedWithGaps);
  });

  it("keeps a recording none of which could be written down, for the next start", async () => {
    const down = vi.fn(async () => {
      throw new Error("provider down");
    });
    const t = setup({ overrides: { transcribe: down } });
    await t.recorder.start();
    t.finishWith([{ index: 0, bytes: audio(1) }]);
    const status = await t.recorder.stop();
    expect(status.lastError).toBe(RECORDER_MESSAGES.nothingWritten);
    expect(t.saved).toHaveLength(0);
    expect(t.files.parts(IDS[0])).toHaveLength(1);

    // Next start, the provider is back: it is saved as recovered.
    const next = setup();
    await next.recorder.recoverLeftovers();
    expect(next.saved).toHaveLength(1);
    expect(next.saved[0].parts).toEqual([{ index: 0, text: "Part with byte 1." }]);
  });

  it("drops a recording that still can't be written down after a week", async () => {
    const t = setup({
      overrides: { transcribe: vi.fn(async () => Promise.reject(new Error("x"))) },
    });
    await t.recorder.start();
    t.finishWith([{ index: 0, bytes: audio(1) }]);
    await t.recorder.stop();

    const soon = setup({
      overrides: { transcribe: vi.fn(async () => Promise.reject(new Error("x"))) },
    });
    await soon.recorder.recoverLeftovers();
    expect(fs.existsSync(path.join(root, IDS[0]))).toBe(true);

    const later = setup({
      overrides: {
        transcribe: vi.fn(async () => Promise.reject(new Error("x"))),
        now: () => 1_000 + KEEP_UNWRITTEN_MS + 1,
      },
    });
    await later.recorder.recoverLeftovers();
    expect(fs.existsSync(path.join(root, IDS[0]))).toBe(false);
    expect(later.saved).toHaveLength(0);
  });

  it("saves what was recorded when the pill's page goes away", async () => {
    const t = setup();
    await t.recorder.start();
    t.record([{ index: 0, bytes: audio(1) }], { index: 1, bytes: audio(2) });
    await t.fire(SAVE_EVERY_MS);
    await t.recorder.windowGone();
    expect(t.recorder.status().state).toBe("idle");
    expect(t.saved[0].parts).toEqual([
      { index: 0, text: "Part with byte 1." },
      { index: 1, text: "Part with byte 2." },
    ]);
  });

  it("writes down the last part from its snapshot when the recorder couldn't finish it", async () => {
    const t = setup();
    await t.recorder.start();
    t.record([], { index: 0, bytes: audio(4) });
    await t.fire(SAVE_EVERY_MS);
    t.finishWith([]);
    await t.recorder.stop();
    expect(t.saved[0].parts).toEqual([{ index: 0, text: "Part with byte 4." }]);
  });

  it("says when nothing was recorded", async () => {
    const t = setup();
    await t.recorder.start();
    t.finishWith([]);
    const status = await t.recorder.stop();
    expect(status.lastError).toBe(RECORDER_MESSAGES.nothingRecorded);
    expect(t.saved).toHaveLength(0);
    expect(fs.readdirSync(root)).toEqual([]);
  });

  it("stops by itself after the longest recording", async () => {
    const t = setup();
    await t.recorder.start();
    t.finishWith([{ index: 0, bytes: audio(1) }]);
    await t.fire(MAX_RECORDING_MS);
    await vi.waitFor(() => expect(t.saved).toHaveLength(1));
  });

  it("writes notes from the pill, then opens that session", async () => {
    const t = setup();
    await t.recorder.start();
    t.finishWith([{ index: 0, bytes: audio(1) }]);
    await t.recorder.stop();
    await t.recorder.onAction("notes");
    expect(t.deps.startNotes).toHaveBeenCalledWith(expect.objectContaining({ provider: "local" }));
    expect(t.views.at(-1)).toMatchObject({
      message: RECORDER_MESSAGES.notesStarted,
      buttons: ["open", "close"],
    });
    await t.recorder.onAction("open");
    expect(t.deps.openTask).toHaveBeenCalledWith("notes-task");
    await t.recorder.onAction("show");
    expect(t.deps.revealArtifact).toHaveBeenCalled();
  });

  it("writes notes only for a meeting recorded on this computer", async () => {
    const t = setup({
      overrides: {
        getArtifact: () =>
          ({ id: "teams:abcdefghijkl", provider: "teams" }) as MeetingArtifactSummary,
      },
    });
    expect(await t.recorder.writeNotes("teams:abcdefghijkl")).toBeNull();
    expect(t.deps.startNotes).not.toHaveBeenCalled();
  });

  it("saves a recording left by an earlier run as recovered", async () => {
    const first = setup();
    await first.recorder.start();
    first.record([{ index: 0, bytes: audio(1) }], { index: 1, bytes: audio(5) });
    await first.fire(SAVE_EVERY_MS);
    await vi.waitFor(() => expect(first.files.parts(IDS[0])[0].text).toBeDefined());
    // The app quits here: nothing more happens to the first recorder.

    const next = setup();
    await next.recorder.recoverLeftovers();
    expect(next.saved).toHaveLength(1);
    expect(next.saved[0]).toMatchObject({
      sessionId: IDS[0],
      title: expect.stringMatching(/^Recovered meeting recording, /),
      parts: [
        { index: 0, text: "Part with byte 1." },
        { index: 1, text: "Part with byte 5." },
      ],
    });
    expect(next.saved[0].endedAt).toBe(1_000 + 2 * 60_000);
    expect(fs.readdirSync(root)).toEqual([]);
  });

  it("leaves recordings for later without a speech-to-text provider", async () => {
    const first = setup();
    await first.recorder.start();
    first.record([], { index: 0, bytes: audio(1) });
    await first.fire(SAVE_EVERY_MS);
    const next = setup({ overrides: { transcriptionReady: () => false } });
    await next.recorder.recoverLeftovers();
    expect(next.saved).toHaveLength(0);
    expect(fs.existsSync(path.join(root, IDS[0]))).toBe(true);
  });
});
