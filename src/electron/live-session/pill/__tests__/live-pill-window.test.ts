import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  BrowserWindow: vi.fn(),
  MessageChannelMain: vi.fn(),
  screen: {
    getAllDisplays: () => [],
    getCursorScreenPoint: () => ({ x: 0, y: 0 }),
    getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1440, height: 900 } }),
  },
  session: { fromPartition: vi.fn() },
}));

import type { LivePillAction, LiveSessionViewState } from "../../../../shared/live-session";
import type { LiveHighlightLike } from "../highlight-window";
import {
  LIVE_PILL_COMPACT_HEIGHT,
  LIVE_PILL_PROMPT_HEIGHT,
  LIVE_PILL_WIDTH,
} from "../live-pill-html";
import { LIVE_PILL_MAX_AUDIO_OUT_BYTES, LIVE_PILL_MAX_MIC_BYTES } from "../live-pill-protocol";
import {
  LIVE_PROMPT_ANSWER_GUARD_MS,
  LivePillWindow,
  microphoneStartError,
  type LivePillSurface,
} from "../live-pill-window";

/** Written as code points: a formatter would turn escapes into invisible characters. */
const RLO = String.fromCharCode(0x202e);

function fakeSurface() {
  let onMessage: (data: unknown) => void = () => {};
  let onClose: () => void = () => {};
  let onGone: () => void = () => {};
  let visible = false;
  const surface = {
    port: {
      postMessage: vi.fn(),
      onMessage: vi.fn((listener: (data: unknown) => void) => {
        onMessage = listener;
      }),
      onClose: vi.fn((listener: () => void) => {
        onClose = listener;
      }),
      start: vi.fn(),
      close: vi.fn(),
    },
    setBounds: vi.fn(),
    showInactive: vi.fn(() => {
      visible = true;
    }),
    isVisible: vi.fn(() => visible),
    destroy: vi.fn(),
    onGone: vi.fn((listener: () => void) => {
      onGone = listener;
    }),
  } satisfies LivePillSurface;
  return {
    surface,
    send: (data: unknown) => onMessage(data),
    closePort: () => onClose(),
    gone: () => onGone(),
    posted: () => surface.port.postMessage.mock.calls.map(([message]) => message),
  };
}

function fakeHighlight(): LiveHighlightLike & {
  show: ReturnType<typeof vi.fn>;
  hide: ReturnType<typeof vi.fn>;
  destroy: ReturnType<typeof vi.fn>;
} {
  return { show: vi.fn(), hide: vi.fn(), destroy: vi.fn() };
}

function setup(options: { micStartTimeoutMs?: number; microphone?: string } = {}) {
  const page = fakeSurface();
  const highlight = fakeHighlight();
  const cursor = { show: vi.fn(), hide: vi.fn(), destroy: vi.fn() };
  const clock = { now: 1_000 };
  const pill = new LivePillWindow({
    createSurface: async () => page.surface,
    highlight,
    cursor,
    anchor: () => ({ centerX: 720, bottom: 836 }),
    preferredMicrophone: () => options.microphone,
    micStartTimeoutMs: options.micStartTimeoutMs,
    now: () => clock.now,
  });
  const actions: LivePillAction[] = [];
  pill.onAction((action) => actions.push(action));
  /** Lets the answer guard pass, as a person reading the card would. */
  const later = (ms = LIVE_PROMPT_ANSWER_GUARD_MS) => {
    clock.now += ms;
  };
  return { pill, page, highlight, cursor, actions, later };
}

const STATE: LiveSessionViewState = {
  sessionId: "s1",
  phase: "listening",
  target: { appName: "Numbers" },
  spendUsd: 0.12,
  capUsd: 2,
};

const APPROVAL: LiveSessionViewState = {
  ...STATE,
  phase: "waiting",
  pending: { id: "p-1", kind: "approval", title: "Allow typing in Numbers?", detail: "Types 42" },
};

afterEach(() => {
  vi.useRealTimers();
});

describe("LivePillWindow", () => {
  it("shows at the bottom centre without taking focus", async () => {
    const { pill, page } = setup();
    await pill.show();
    expect(page.surface.setBounds).toHaveBeenCalledWith({
      x: 720 - LIVE_PILL_WIDTH / 2,
      y: 836 - LIVE_PILL_COMPACT_HEIGHT,
      width: LIVE_PILL_WIDTH,
      height: LIVE_PILL_COMPACT_HEIGHT,
    });
    expect(page.surface.showInactive).toHaveBeenCalledTimes(1);
    expect(page.surface.port.start).toHaveBeenCalled();
  });

  it("sends the view and grows for a prompt", async () => {
    const { pill, page } = setup();
    await pill.show();
    pill.setState(APPROVAL);
    const view = page.posted().at(-1);
    expect(view).toMatchObject({
      type: "view",
      view: {
        phase: "waiting",
        target: "Numbers",
        spend: "$0.12 of $2.00",
        prompt: {
          seq: 1,
          kind: "approval",
          buttons: [
            { id: "allow", label: "Allow for this session", primary: true },
            { id: "deny", label: "Deny", primary: false },
          ],
        },
      },
    });
    expect(page.surface.setBounds).toHaveBeenLastCalledWith(
      expect.objectContaining({ height: LIVE_PILL_PROMPT_HEIGHT }),
    );
    pill.setState(STATE);
    expect(page.surface.setBounds).toHaveBeenLastCalledWith(
      expect.objectContaining({ height: LIVE_PILL_COMPACT_HEIGHT }),
    );
  });

  it("answers only the prompt on screen, once, with one of its own buttons", async () => {
    const { pill, page, actions, later } = setup();
    await pill.show();
    pill.setState(APPROVAL);
    later();
    page.send({ type: "button", button: "do_it", seq: 1 });
    page.send({ type: "button", button: "allow", seq: 7 });
    page.send({ type: "button", button: "allow" });
    expect(actions).toEqual([]);
    page.send({ type: "button", button: "allow", seq: 1 });
    page.send({ type: "button", button: "deny", seq: 1 });
    expect(actions).toEqual([{ type: "answer", promptId: "p-1", choice: "allow" }]);
    // The same prompt again keeps its number and stays answered.
    pill.setState(APPROVAL);
    page.send({ type: "button", button: "allow", seq: 1 });
    expect(actions).toHaveLength(1);
    // A new prompt gets a new number.
    pill.setState({
      ...STATE,
      pending: { id: "p-2", kind: "task_draft", title: "Make a chart", prompt: "Chart of A" },
    });
    later();
    page.send({ type: "button", button: "start", seq: 1 });
    page.send({ type: "button", button: "start", seq: 2 });
    expect(actions.at(-1)).toEqual({ type: "answer", promptId: "p-2", choice: "start" });
  });

  it("refuses an answer that comes too soon after the card and sends the card again", async () => {
    const { pill, page, actions, later } = setup();
    await pill.show();
    pill.setState(APPROVAL);
    later(LIVE_PROMPT_ANSWER_GUARD_MS - 1);
    page.send({ type: "button", button: "allow", seq: 1 });
    expect(actions).toEqual([]);
    // The page gets the same card under a new number, so it re-arms its buttons.
    expect(page.posted().at(-1)).toMatchObject({
      type: "view",
      view: { prompt: { seq: 2, kind: "approval" } },
    });
    page.send({ type: "button", button: "allow", seq: 1 });
    later(LIVE_PROMPT_ANSWER_GUARD_MS - 1);
    page.send({ type: "button", button: "allow", seq: 2 });
    expect(actions).toEqual([]);
    later();
    page.send({ type: "button", button: "allow", seq: 3 });
    expect(actions).toEqual([{ type: "answer", promptId: "p-1", choice: "allow" }]);
  });

  it("accepts button ids only, never free text or task ids", async () => {
    const { pill, page, actions } = setup();
    await pill.show();
    pill.setState(APPROVAL);
    page.send({ type: "button", button: "allow", seq: 1, promptId: "other" });
    page.send({ type: "button", button: "Allow for this session", seq: 1 });
    page.send({ type: "text", text: "delete everything" });
    page.send({ type: "button", button: "stop", taskId: "t-1" });
    page.send("stop");
    expect(actions).toEqual([]);
    page.send({ type: "button", button: "stop" });
    expect(actions).toEqual([{ type: "stop" }]);
  });

  it("passes microphone audio only while the microphone is on, within the cap", async () => {
    vi.useFakeTimers();
    const { pill, page } = setup({ microphone: "  USB Mic  " });
    const chunks: Buffer[] = [];
    pill.onMicAudio((pcm) => chunks.push(pcm));
    await pill.show();
    page.send({ type: "mic", data: new ArrayBuffer(64) });
    expect(chunks).toHaveLength(0);

    const started = pill.startMic(24_000);
    await vi.advanceTimersByTimeAsync(0);
    const request = page.posted().find((message) => message.type === "mic-start");
    expect(request).toEqual({
      type: "mic-start",
      requestId: 1,
      sampleRate: 24_000,
      microphone: "USB Mic",
    });
    page.send({ type: "mic-started", requestId: 99, ok: true });
    page.send({ type: "mic-started", requestId: 1, ok: true });
    await started;

    page.send({ type: "mic", data: new ArrayBuffer(64) });
    page.send({ type: "mic", data: new ArrayBuffer(LIVE_PILL_MAX_MIC_BYTES + 2) });
    page.send({ type: "mic", data: new ArrayBuffer(63) });
    page.send({ type: "mic", data: new Uint8Array(64) });
    page.send({ type: "mic", data: new ArrayBuffer(0) });
    expect(chunks.map((chunk) => chunk.byteLength)).toEqual([64]);

    pill.stopMic();
    page.send({ type: "mic", data: new ArrayBuffer(64) });
    expect(chunks).toHaveLength(1);
    expect(page.posted().at(-1)).toEqual({ type: "mic-stop" });
  });

  it("explains a microphone that didn't start", async () => {
    vi.useFakeTimers();
    const { pill, page } = setup({ micStartTimeoutMs: 1000 });
    const denied = pill.startMic(16_000);
    const deniedResult = expect(denied).rejects.toThrow(/System Settings/);
    await vi.advanceTimersByTimeAsync(0);
    page.send({ type: "mic-started", requestId: 1, ok: false, error: "NotAllowedError" });
    await deniedResult;

    const slow = pill.startMic(16_000);
    const slowResult = expect(slow).rejects.toThrow(/in time/);
    await vi.advanceTimersByTimeAsync(1001);
    await slowResult;

    await expect(pill.startMic(44_100.5)).rejects.toThrow(RangeError);
    await expect(pill.startMic(4000)).rejects.toThrow(RangeError);
    expect(microphoneStartError("NotFoundError")).toMatch(/No microphone/);
  });

  it("sends exact copies of reply audio and drops what it can't play", async () => {
    const { pill, page } = setup();
    await pill.show();
    const backing = Buffer.from(new Uint8Array(4096));
    const slice = backing.subarray(100, 108);
    pill.playAudio({ itemId: "item-1", data: slice, format: "pcm16", sampleRate: 24_000 });
    const play = page.posted().find((message) => message.type === "play");
    expect(play.itemId).toBe("item-1");
    expect(play.data).toBeInstanceOf(Uint8Array);
    expect(play.data.byteLength).toBe(8);
    expect(play.data.buffer.byteLength).toBe(8);

    const before = page.posted().length;
    pill.playAudio({ itemId: "item-1", data: new Uint8Array(3), format: "pcm16" });
    pill.playAudio({ itemId: "item-1", data: new Uint8Array(4), format: "pcm16", sampleRate: 1 });
    pill.playAudio({
      itemId: "item-1",
      data: new Uint8Array(LIVE_PILL_MAX_AUDIO_OUT_BYTES + 2),
      format: "encoded",
    });
    pill.playAudio({ itemId: "", data: new Uint8Array(4), format: "encoded" });
    pill.playAudio({ itemId: "x".repeat(200), data: new Uint8Array(4), format: "encoded" });
    pill.playAudio({ itemId: `a${RLO}b`, data: new Uint8Array(4), format: "encoded" });
    pill.playAudio({ itemId: "ok", data: new Uint8Array(0), format: "encoded" });
    expect(page.posted()).toHaveLength(before);

    pill.playAudio({ itemId: "mp3", data: new Uint8Array([1, 2, 3]), format: "encoded" });
    expect(page.posted().at(-1)).toMatchObject({ type: "play", itemId: "mp3", format: "encoded" });
  });

  it("reports played time only for replies it was given", async () => {
    const { pill, page } = setup();
    const played: Array<[string, number]> = [];
    pill.onPlayed((itemId, ms) => played.push([itemId, ms]));
    await pill.show();
    pill.playAudio({ itemId: "item-1", data: new Uint8Array(8), format: "pcm16" });
    page.send({ type: "played", itemId: "item-1", ms: 250.4 });
    page.send({ type: "played", itemId: "someone-else", ms: 100 });
    page.send({ type: "played", itemId: "item-1", ms: -1 });
    page.send({ type: "played", itemId: "item-1", ms: Number.NaN });
    page.send({ type: "played", itemId: "item-1", ms: 1e12 });
    expect(played).toEqual([["item-1", 250]]);
  });

  it("flushes playback at once", async () => {
    const { pill, page } = setup();
    await pill.show();
    pill.flushAudio();
    expect(page.posted().at(-1)).toEqual({ type: "flush" });
  });

  it("rings the element and hides the ring", () => {
    const { pill, highlight } = setup();
    pill.showHighlight({ x: 10, y: 20, width: 30, height: 40 });
    expect(highlight.show).toHaveBeenCalledWith({ x: 10, y: 20, width: 30, height: 40 }, undefined);
    pill.showHighlight({ x: 10, y: 20, width: 30, height: 40 }, "confirm");
    expect(highlight.show).toHaveBeenLastCalledWith(
      { x: 10, y: 20, width: 30, height: 40 },
      "confirm",
    );
    pill.showHighlight(null);
    expect(highlight.hide).toHaveBeenCalled();
  });

  it("marks the agent cursor's point and hides it", () => {
    const { pill, cursor } = setup();
    pill.showCursor({ x: 300, y: 200 });
    expect(cursor.show).toHaveBeenCalledWith({ x: 300, y: 200 });
    pill.showCursor(null);
    expect(cursor.hide).toHaveBeenCalled();
    pill.close();
    expect(cursor.destroy).toHaveBeenCalled();
  });

  it("closes the window, the port and the ring, and ignores the old page afterwards", async () => {
    const { pill, page, actions, highlight } = setup();
    await pill.show();
    pill.setState(APPROVAL);
    pill.close();
    expect(page.surface.port.close).toHaveBeenCalled();
    expect(page.surface.destroy).toHaveBeenCalled();
    expect(highlight.destroy).toHaveBeenCalled();
    page.send({ type: "button", button: "stop" });
    expect(actions).toEqual([]);
  });

  it("stops the session when the page goes away on its own", async () => {
    const { pill, page, actions } = setup();
    await pill.show();
    pill.setState(STATE);
    page.gone();
    expect(actions).toEqual([{ type: "stop" }]);
    page.closePort();
    expect(actions).toHaveLength(1);
  });

  it("discards a window that finishes opening after close", async () => {
    const page = fakeSurface();
    let resolve: (surface: LivePillSurface) => void = () => {};
    const pill = new LivePillWindow({
      createSurface: () => new Promise((done) => (resolve = done)),
      highlight: fakeHighlight(),
      anchor: () => ({ centerX: 0, bottom: 0 }),
    });
    const showing = pill.show();
    pill.close();
    resolve(page.surface);
    await expect(showing).rejects.toThrow(/couldn't open/);
    expect(page.surface.destroy).toHaveBeenCalled();
  });
});
