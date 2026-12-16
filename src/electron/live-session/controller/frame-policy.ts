/**
 * Which frames of the watched window reach the realtime model, and when.
 *
 * - Gemini (image stream): at most one frame a second while the person speaks or an action
 *   runs; none while idle.
 * - OpenAI protocol (image items): one frame when speech starts and one after each action,
 *   each only when the window changed since the last frame sent. The adapter prunes old
 *   image items.
 * - Voice pipeline: the latest frame is handed over as it arrives; the pipeline attaches it
 *   to the next turn.
 * - No image input: nothing is sent; the `look` tool answers from the latest frame.
 *
 * Frames live in memory only (the latest one); they are never written anywhere.
 */
import type { DecisionImage, DecisionImageLimits } from "../deciders";
import type { LiveFrame, LiveProviderId } from "../adapters/types";
import type { LiveWatchFrame, LiveWatchWindowFrame } from "../live-watch";
import type { LiveScreenRect } from "../../../shared/live-session";

export type LiveImageInput = "stream" | "items" | "none";

export interface LiveWatchSettings {
  maxEdge: number;
  minIntervalMs: number;
}

/** Gemini Live takes frames up to 768 px; the others get 1280 px. */
export function watchSettingsFor(
  provider: LiveProviderId,
  imageInput: LiveImageInput,
): LiveWatchSettings {
  if (provider === "gemini") return { maxEdge: 768, minIntervalMs: 1000 };
  return { maxEdge: 1280, minIntervalMs: imageInput === "none" ? 1000 : 500 };
}

export const STREAM_FRAME_INTERVAL_MS = 1000;

export interface ReceivedFrame extends LiveWatchFrame {
  /** Controller clock when the frame arrived. */
  receivedAt: number;
}

export function toLiveFrame(frame: LiveWatchFrame, reason: LiveFrame["reason"]): LiveFrame {
  return {
    jpeg: frame.jpeg,
    width: frame.width,
    height: frame.height,
    capturedAt: frame.ts,
    reason,
  };
}

export class LiveFramePolicy {
  private latestFrame?: ReceivedFrame;
  private lastSent?: ReceivedFrame;
  private lastSentAt = Number.NEGATIVE_INFINITY;
  private speaking = false;
  private acting = 0;
  private waiters: Array<{ after: number; resolve: (frame?: ReceivedFrame) => void }> = [];

  constructor(
    private readonly options: {
      provider: LiveProviderId;
      imageInput: LiveImageInput;
      /** Sends a frame to the model outside a tool result. */
      send: (frame: LiveFrame) => void;
      now?: () => number;
    },
  ) {}

  private now(): number {
    return (this.options.now ?? Date.now)();
  }

  private get mode(): "stream" | "items" | "pipeline" | "none" {
    if (this.options.imageInput === "none") return "none";
    if (this.options.provider === "voice-pipeline") return "pipeline";
    return this.options.imageInput;
  }

  latest(): ReceivedFrame | undefined {
    return this.latestFrame;
  }

  /** The frame the model saw last (for mapping click points); else the latest one. */
  modelFrame(): ReceivedFrame | undefined {
    return this.lastSent ?? this.latestFrame;
  }

  onFrame(frame: LiveWatchFrame): void {
    const received: ReceivedFrame = { ...frame, receivedAt: this.now() };
    this.latestFrame = received;
    const waiting = this.waiters.filter((waiter) => received.receivedAt >= waiter.after);
    this.waiters = this.waiters.filter((waiter) => received.receivedAt < waiter.after);
    for (const waiter of waiting) waiter.resolve(received);
    switch (this.mode) {
      case "pipeline":
        this.sendNow(received, "change");
        return;
      case "stream":
        if ((this.speaking || this.acting > 0) && this.streamDue())
          this.sendNow(received, this.acting > 0 ? "action" : "speech");
        return;
      default:
        return;
    }
  }

  speechStarted(): void {
    this.speaking = true;
    const latest = this.latestFrame;
    if (!latest) return;
    if (this.mode === "items" && latest !== this.lastSent) this.sendNow(latest, "speech");
    if (this.mode === "stream" && this.streamDue()) this.sendNow(latest, "speech");
  }

  speechStopped(): void {
    this.speaking = false;
  }

  actionStarted(): void {
    this.acting += 1;
  }

  actionEnded(): void {
    this.acting = Math.max(0, this.acting - 1);
  }

  /** Resolves with the first frame received at or after `after`, or undefined on timeout. */
  waitForFrame(after: number, timeoutMs: number): Promise<ReceivedFrame | undefined> {
    const latest = this.latestFrame;
    if (latest && latest.receivedAt >= after) return Promise.resolve(latest);
    return new Promise((resolve) => {
      const waiter = {
        after,
        resolve: (frame?: ReceivedFrame) => {
          clearTimeout(timer);
          resolve(frame);
        },
      };
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((entry) => entry !== waiter);
        resolve(undefined);
      }, timeoutMs);
      this.waiters.push(waiter);
    });
  }

  /**
   * The frame to attach to a tool result: for image items and the pipeline, the given frame
   * when it is not the one the model already has. Marks it as sent.
   */
  frameForToolResult(frame: ReceivedFrame | undefined): LiveFrame | undefined {
    if (!frame) return undefined;
    if (this.mode !== "items" && this.mode !== "pipeline") return undefined;
    if (frame === this.lastSent) return undefined;
    this.markSent(frame);
    return toLiveFrame(frame, "action");
  }

  /** Forgets the frames of a window the session no longer works in (it moved to another app). */
  forgetWindow(): void {
    this.latestFrame = undefined;
    this.lastSent = undefined;
    this.lastSentAt = Number.NEGATIVE_INFINITY;
  }

  /** Drops pending waiters (session end). */
  dispose(): void {
    const waiters = this.waiters;
    this.waiters = [];
    this.latestFrame = undefined;
    this.lastSent = undefined;
    for (const waiter of waiters) waiter.resolve(undefined);
  }

  private streamDue(): boolean {
    return this.now() - this.lastSentAt >= STREAM_FRAME_INTERVAL_MS;
  }

  private markSent(frame: ReceivedFrame): void {
    this.lastSent = frame;
    this.lastSentAt = this.now();
  }

  private sendNow(frame: ReceivedFrame, reason: LiveFrame["reason"]): void {
    this.markSent(frame);
    this.options.send(toLiveFrame(frame, reason));
  }
}

/**
 * Maps a point in frame pixels to window-relative points, as `native_app` expects for
 * click and scroll. Undefined when the point is outside the frame.
 */
export function framePointToWindowPoint(
  frame: { width: number; height: number; windowFrame: LiveWatchWindowFrame },
  x: number,
  y: number,
): { x: number; y: number } | undefined {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return undefined;
  if (x < 0 || y < 0 || x >= frame.width || y >= frame.height) return undefined;
  const { w, h } = frame.windowFrame;
  const px = (x * w) / frame.width;
  const py = (y * h) / frame.height;
  // The helper requires points strictly inside the window.
  return {
    x: Math.min(Math.max(0, px), Math.max(0, w - 0.5)),
    y: Math.min(Math.max(0, py), Math.max(0, h - 0.5)),
  };
}

/** A small ring around a window point, in screen points. */
export function windowPointToScreenRect(
  windowFrame: LiveWatchWindowFrame,
  point: { x: number; y: number },
  size = 28,
): LiveScreenRect {
  return {
    x: windowFrame.x + point.x - size / 2,
    y: windowFrame.y + point.y - size / 2,
    width: size,
    height: size,
  };
}

/** The largest size within the limits, never upscaled; undefined when none fits. */
export function fitDecisionImageSize(
  width: number,
  height: number,
  limits: DecisionImageLimits | undefined,
): { width: number; height: number } | undefined {
  if (!(width > 0) || !(height > 0)) return undefined;
  let scale = 1;
  if (limits?.maxSide) scale = Math.min(scale, limits.maxSide / Math.max(width, height));
  if (limits?.maxPixels) scale = Math.min(scale, Math.sqrt(limits.maxPixels / (width * height)));
  const fitted = {
    width: Math.max(1, Math.floor(width * scale)),
    height: Math.max(1, Math.floor(height * scale)),
  };
  if (limits?.minSide && Math.min(fitted.width, fitted.height) < limits.minSide) return undefined;
  if (limits?.minPixels && fitted.width * fitted.height < limits.minPixels) return undefined;
  return fitted;
}

/** Scales a JPEG to the given size and re-encodes it; null when it can't. */
export type JpegResizer = (jpeg: Buffer, width: number, height: number) => Buffer | null;

/**
 * The latest frame as a decider image within the decider's limits, or undefined when the
 * decider takes no images or the frame can't be made to fit.
 */
export function prepareDecisionImage(
  frame: LiveWatchFrame | undefined,
  decider: { supportsImages: boolean; imageLimits?: DecisionImageLimits } | undefined,
  resize: JpegResizer,
): DecisionImage | undefined {
  if (!frame || !decider?.supportsImages) return undefined;
  const size = fitDecisionImageSize(frame.width, frame.height, decider.imageLimits);
  if (!size) return undefined;
  let jpeg: Buffer | null = frame.jpeg;
  if (size.width !== frame.width || size.height !== frame.height) {
    try {
      jpeg = resize(frame.jpeg, size.width, size.height);
    } catch {
      jpeg = null;
    }
  }
  if (!jpeg) return undefined;
  if (decider.imageLimits?.maxBytes && jpeg.length > decider.imageLimits.maxBytes) return undefined;
  return { jpeg, width: size.width, height: size.height };
}
