/**
 * The live pill window: the LivePillBridge the live-session controller drives.
 *
 * Like the dictation pill it is a frameless, transparent, non-focusable floating panel at the
 * bottom centre of the display with the pointer, so the app in front keeps its focus. Its page
 * runs sandboxed with context isolation in its own in-memory session, which may use the
 * microphone (audio only) and nothing else, and has no network. Main and page talk over one
 * MessagePort (live-pill-protocol.ts): every message from the page is validated here, and the
 * page can send only microphone audio within a size cap, played-time reports for replies main
 * sent, and button ids.
 */
import * as path from "path";
import { BrowserWindow, MessageChannelMain, screen, session, type Session } from "electron";
import type {
  LiveAudioOut,
  LivePendingPrompt,
  LivePillAction,
  LiveScreenRect,
  LiveSessionViewState,
} from "../../../shared/live-session";
import { normalizeMicrophoneLabel } from "../../../shared/microphone-choice";
import { IPC_CHANNELS } from "../../../shared/types";
import { createLogger } from "../../utils/logger";
import type { LivePillBridge, Unsubscribe } from "../host";
import {
  LIVE_BLOCKED_URL_PATTERNS,
  LiveCursorWindow,
  LiveHighlightWindow,
  type Bounds,
  type LiveCursorLike,
  type LiveHighlightLike,
  type LiveHighlightStyle,
} from "./highlight-window";
import {
  LIVE_PILL_COMPACT_HEIGHT,
  LIVE_PILL_PROMPT_HEIGHT,
  LIVE_PILL_URL,
  LIVE_PILL_WIDTH,
  buildLivePillHtml,
} from "./live-pill-html";
import {
  LIVE_PILL_DEFAULT_PCM_RATE,
  LIVE_PILL_MAX_AUDIO_OUT_BYTES,
  LIVE_PILL_MAX_ITEM_ID_LENGTH,
  LIVE_PILL_SAMPLE_RATE,
  LIVE_PROMPT_CHOICES,
  parseLivePillMessage,
  toLivePillView,
  type LivePillButton,
  type LivePillCommand,
  type LivePillView,
} from "./live-pill-protocol";

const logger = createLogger("LivePill");

const PILL_PARTITION = "cowork-live-pill";
const BOTTOM_MARGIN = 64;
/** The first microphone use can wait on a macOS prompt. */
const DEFAULT_MIC_START_TIMEOUT_MS = 20_000;
/** Replies remembered for played-time reports. */
const KNOWN_ITEMS_MAX = 64;
/**
 * An answer this soon after main sent a card is refused: it was meant for whatever was there
 * before (a double click). The page keeps a new card's buttons inactive a little longer.
 */
export const LIVE_PROMPT_ANSWER_GUARD_MS = 500;

export interface LivePillPort {
  postMessage(message: LivePillCommand): void;
  onMessage(listener: (data: unknown) => void): void;
  onClose(listener: () => void): void;
  start(): void;
  close(): void;
}

/** The window behind the pill, as the bridge uses it. */
export interface LivePillSurface {
  port: LivePillPort;
  setBounds(bounds: Bounds): void;
  showInactive(): void;
  isVisible(): boolean;
  destroy(): void;
  /** Called once if the window or its page goes away other than through destroy(). */
  onGone(listener: () => void): void;
}

export interface LivePillAnchor {
  /** Horizontal centre and bottom edge of the pill, in screen points. */
  centerX: number;
  bottom: number;
}

export interface LivePillWindowOptions {
  /** The microphone picked in Settings > Voice, by name; undefined for the system default. */
  preferredMicrophone?: () => string | undefined;
  highlight?: LiveHighlightLike;
  cursor?: LiveCursorLike;
  createSurface?: () => Promise<LivePillSurface | null>;
  anchor?: () => LivePillAnchor;
  micStartTimeoutMs?: number;
  now?: () => number;
}

interface PromptState {
  id: string;
  kind: LivePendingPrompt["kind"];
  seq: number;
  answered: boolean;
  /** When main first sent this card to the page. */
  sentAt?: number;
}

interface MicRequest {
  id: number;
  resolve: (result: { ok: boolean; error?: string }) => void;
  timer: ReturnType<typeof setTimeout>;
}

/** A plain-language reason for a microphone that didn't start, from the page's error name. */
export function microphoneStartError(name: string | undefined): string {
  switch (name) {
    case "NotAllowedError":
    case "SecurityError":
      return "CoWork OS can't use the microphone. Allow it in System Settings > Privacy & Security > Microphone.";
    case "NotFoundError":
    case "OverconstrainedError":
      return "No microphone was found.";
    case "NotReadableError":
      return "The microphone is in use by another app.";
    case "Timeout":
      return "The microphone didn't start in time.";
    case "Closed":
    case "AbortError":
      return "The live session pill was closed.";
    default:
      return "The microphone couldn't start.";
  }
}

let configuredSession: Session | null = null;

function isPillPage(contents: Electron.WebContents | null | undefined): boolean {
  return Boolean(contents && !contents.isDestroyed() && contents.getURL() === LIVE_PILL_URL);
}

/** The pill's session: its one page from memory, the microphone (audio only), no network. */
function livePillSession(): Session {
  if (configuredSession) return configuredSession;
  const ses = session.fromPartition(PILL_PARTITION);
  if (!ses.protocol.isProtocolHandled("file")) {
    ses.protocol.handle("file", (request) =>
      request.url === LIVE_PILL_URL
        ? new Response(buildLivePillHtml(), {
            headers: { "content-type": "text/html; charset=utf-8" },
          })
        : new Response("Not found", { status: 404 }),
    );
  }
  ses.setPermissionRequestHandler((contents, permission, callback, details) => {
    const mediaTypes = (details as { mediaTypes?: string[] }).mediaTypes ?? [];
    callback(
      permission === "media" &&
        isPillPage(contents) &&
        mediaTypes.length > 0 &&
        mediaTypes.every((type) => type === "audio"),
    );
  });
  ses.setPermissionCheckHandler(
    (contents, permission, _origin, details) =>
      permission === "media" &&
      isPillPage(contents) &&
      (details as { mediaType?: string }).mediaType === "audio",
  );
  ses.webRequest.onBeforeRequest({ urls: LIVE_BLOCKED_URL_PATTERNS }, (_details, callback) =>
    callback({ cancel: true }),
  );
  configuredSession = ses;
  return ses;
}

/** Opens the pill window, loads its page and hands the page its port. */
async function createElectronPillSurface(): Promise<LivePillSurface | null> {
  const isMac = process.platform === "darwin";
  const win = new BrowserWindow({
    width: LIVE_PILL_WIDTH,
    height: LIVE_PILL_COMPACT_HEIGHT,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    hasShadow: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    focusable: false,
    alwaysOnTop: true,
    ...(isMac ? { type: "panel" as const } : {}),
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      session: livePillSession(),
      preload: path.join(__dirname, "live-pill-preload.js"),
      // Keeps capture and playback running while another app is in front.
      backgroundThrottling: false,
      // Replies play without a click in the pill.
      autoplayPolicy: "no-user-gesture-required",
      spellcheck: false,
      webviewTag: false,
      navigateOnDragDrop: false,
    },
  });
  win.setAlwaysOnTop(true, "floating");
  if (isMac) win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.webContents.on("will-navigate", (event) => event.preventDefault());
  win.webContents.on("will-attach-webview", (event) => event.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));

  let gone = false;
  const goneListeners: Array<() => void> = [];
  const markGone = () => {
    if (gone) return;
    gone = true;
    for (const listener of goneListeners) listener();
  };
  win.on("closed", markGone);
  win.webContents.on("render-process-gone", markGone);

  try {
    await win.loadURL(LIVE_PILL_URL);
  } catch (error) {
    logger.warn(
      `Could not load the live pill: ${error instanceof Error ? error.message : String(error)}`,
    );
    gone = true;
    if (!win.isDestroyed()) win.destroy();
    return null;
  }
  if (win.isDestroyed()) return null;

  const { port1, port2 } = new MessageChannelMain();
  win.webContents.postMessage(IPC_CHANNELS.LIVE_PILL_PORT, null, [port2]);
  return {
    port: {
      postMessage: (message) => port1.postMessage(message),
      onMessage: (listener) => port1.on("message", (event) => listener(event.data)),
      onClose: (listener) => port1.on("close", listener),
      start: () => port1.start(),
      close: () => port1.close(),
    },
    setBounds: (bounds) => {
      if (!win.isDestroyed()) win.setBounds(bounds);
    },
    showInactive: () => {
      // showInactive: the app in front stays active and keeps its keyboard focus.
      if (!win.isDestroyed()) win.showInactive();
    },
    isVisible: () => !win.isDestroyed() && win.isVisible(),
    destroy: () => {
      gone = true;
      if (!win.isDestroyed()) win.destroy();
    },
    onGone: (listener) => {
      goneListeners.push(listener);
    },
  };
}

/** Bottom centre of the display the pointer is on, above the Dock. */
function anchorAtPointer(): LivePillAnchor {
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const area = display.workArea;
  return { centerX: area.x + area.width / 2, bottom: area.y + area.height - BOTTOM_MARGIN };
}

function notify<A extends unknown[]>(listeners: Set<(...args: A) => void>, ...args: A): void {
  for (const listener of listeners) {
    try {
      listener(...args);
    } catch (error) {
      logger.warn("A live pill listener failed:", error);
    }
  }
}

export class LivePillWindow implements LivePillBridge {
  private surface: LivePillSurface | null = null;
  private opening: Promise<LivePillSurface | null> | null = null;
  /** Bumped by close(), so a window that finishes opening afterwards is discarded. */
  private generation = 0;
  private anchor: LivePillAnchor | null = null;
  private height = LIVE_PILL_COMPACT_HEIGHT;
  private view: LivePillView | null = null;
  private prompt: PromptState | null = null;
  private promptSeq = 0;
  private micActive = false;
  private micRequest: MicRequest | null = null;
  private requestSeq = 0;
  private dropped = 0;
  private readonly knownItems = new Set<string>();
  private readonly micListeners = new Set<(pcm16: Buffer) => void>();
  private readonly playedListeners = new Set<(itemId: string, playedMs: number) => void>();
  private readonly actionListeners = new Set<(action: LivePillAction) => void>();
  private readonly highlight: LiveHighlightLike;
  private readonly cursor: LiveCursorLike;

  constructor(private readonly options: LivePillWindowOptions = {}) {
    this.highlight = options.highlight ?? new LiveHighlightWindow();
    this.cursor = options.cursor ?? new LiveCursorWindow();
  }

  async show(): Promise<void> {
    const surface = await this.ensureSurface();
    if (!surface) throw new Error("The live session pill couldn't open.");
    this.anchor = (this.options.anchor ?? anchorAtPointer)();
    this.height = this.view?.prompt ? LIVE_PILL_PROMPT_HEIGHT : LIVE_PILL_COMPACT_HEIGHT;
    surface.setBounds(this.bounds());
    if (this.view) this.postView(surface, this.view);
    if (!surface.isVisible()) surface.showInactive();
  }

  close(): void {
    this.generation += 1;
    this.micActive = false;
    this.finishMicRequest({ ok: false, error: "Closed" });
    this.prompt = null;
    this.view = null;
    this.anchor = null;
    this.knownItems.clear();
    this.highlight.destroy();
    this.cursor.destroy();
    const surface = this.surface;
    this.surface = null;
    this.opening = null;
    if (!surface) return;
    try {
      surface.port.postMessage({ type: "reset" });
      surface.port.close();
    } catch {
      // The page is already gone.
    }
    // Destroying the page also ends its microphone capture.
    surface.destroy();
  }

  setState(state: LiveSessionViewState): void {
    this.updatePrompt(state.pending);
    const view = toLivePillView(state, this.prompt?.seq ?? 0);
    // A prompt without a usable id can't be answered, so it isn't shown.
    if (!this.prompt) delete view.prompt;
    this.view = view;
    const surface = this.surface;
    if (!surface) return;
    this.postView(surface, view);
    const height = view.prompt ? LIVE_PILL_PROMPT_HEIGHT : LIVE_PILL_COMPACT_HEIGHT;
    if (height !== this.height && this.anchor) {
      this.height = height;
      surface.setBounds(this.bounds());
    }
  }

  async startMic(sampleRate: number): Promise<void> {
    if (
      !Number.isInteger(sampleRate) ||
      sampleRate < LIVE_PILL_SAMPLE_RATE.min ||
      sampleRate > LIVE_PILL_SAMPLE_RATE.max
    ) {
      throw new RangeError("The microphone sample rate must be a whole number of Hz, 8000–48000.");
    }
    const surface = await this.ensureSurface();
    if (!surface) throw new Error("The live session pill couldn't open.");
    this.micActive = false;
    this.finishMicRequest({ ok: false, error: "AbortError" });
    const id = ++this.requestSeq;
    const microphone = normalizeMicrophoneLabel(this.options.preferredMicrophone?.()) ?? "";
    const result = await new Promise<{ ok: boolean; error?: string }>((resolve) => {
      const timer = setTimeout(
        () => this.finishMicRequest({ ok: false, error: "Timeout" }, id),
        this.options.micStartTimeoutMs ?? DEFAULT_MIC_START_TIMEOUT_MS,
      );
      this.micRequest = { id, resolve, timer };
      surface.port.postMessage({ type: "mic-start", requestId: id, sampleRate, microphone });
    });
    if (!result.ok) {
      if (this.surface === surface) surface.port.postMessage({ type: "mic-stop" });
      throw new Error(microphoneStartError(result.error));
    }
    this.micActive = true;
  }

  stopMic(): void {
    this.micActive = false;
    this.finishMicRequest({ ok: false, error: "AbortError" });
    this.surface?.port.postMessage({ type: "mic-stop" });
  }

  onMicAudio(listener: (pcm16: Buffer) => void): Unsubscribe {
    this.micListeners.add(listener);
    return () => this.micListeners.delete(listener);
  }

  playAudio(chunk: LiveAudioOut): void {
    const surface = this.surface;
    if (!surface) return;
    const itemId = typeof chunk?.itemId === "string" ? chunk.itemId : "";
    const data: unknown = chunk?.data;
    if (
      !itemId ||
      itemId.length > LIVE_PILL_MAX_ITEM_ID_LENGTH ||
      /[\p{Cc}\p{Cf}]/u.test(itemId) ||
      !(data instanceof Uint8Array) ||
      data.byteLength === 0 ||
      data.byteLength > LIVE_PILL_MAX_AUDIO_OUT_BYTES ||
      (chunk.format !== "pcm16" && chunk.format !== "encoded")
    ) {
      logger.warn("Dropped an audio chunk the live pill can't play.");
      return;
    }
    let sampleRate = LIVE_PILL_DEFAULT_PCM_RATE;
    if (chunk.format === "pcm16") {
      const rate = chunk.sampleRate ?? LIVE_PILL_DEFAULT_PCM_RATE;
      if (
        data.byteLength % 2 !== 0 ||
        !Number.isInteger(rate) ||
        rate < LIVE_PILL_SAMPLE_RATE.min ||
        rate > LIVE_PILL_SAMPLE_RATE.max
      ) {
        logger.warn("Dropped a PCM16 chunk with a bad length or sample rate.");
        return;
      }
      sampleRate = rate;
    }
    this.rememberItem(itemId);
    // A copy of exactly these bytes: a pooled Buffer's backing store holds other data, and the
    // whole store would otherwise be cloned into the page.
    surface.port.postMessage({
      type: "play",
      itemId,
      format: chunk.format,
      sampleRate,
      data: new Uint8Array(data),
    });
  }

  flushAudio(): void {
    this.surface?.port.postMessage({ type: "flush" });
  }

  onPlayed(listener: (itemId: string, playedMs: number) => void): Unsubscribe {
    this.playedListeners.add(listener);
    return () => this.playedListeners.delete(listener);
  }

  onAction(listener: (action: LivePillAction) => void): Unsubscribe {
    this.actionListeners.add(listener);
    return () => this.actionListeners.delete(listener);
  }

  showHighlight(rect: LiveScreenRect | null, style?: LiveHighlightStyle): void {
    if (rect) this.highlight.show(rect, style);
    else this.highlight.hide();
  }

  showCursor(point: { x: number; y: number } | null): void {
    if (point) this.cursor.show(point);
    else this.cursor.hide();
  }

  private bounds(): Bounds {
    const anchor = this.anchor ?? { centerX: LIVE_PILL_WIDTH / 2, bottom: this.height };
    return {
      x: Math.round(anchor.centerX - LIVE_PILL_WIDTH / 2),
      y: Math.round(anchor.bottom - this.height),
      width: LIVE_PILL_WIDTH,
      height: this.height,
    };
  }

  private now(): number {
    return (this.options.now ?? Date.now)();
  }

  private postView(surface: LivePillSurface, view: LivePillView): void {
    surface.port.postMessage({ type: "view", view });
    if (view.prompt && this.prompt && this.prompt.sentAt === undefined)
      this.prompt.sentAt = this.now();
  }

  /** A new prompt (by id) gets a new sequence number; the same one keeps its number. */
  private updatePrompt(pending: LivePendingPrompt | undefined): void {
    if (
      !pending ||
      typeof pending.id !== "string" ||
      !pending.id ||
      !Object.prototype.hasOwnProperty.call(LIVE_PROMPT_CHOICES, pending.kind)
    ) {
      this.prompt = null;
      return;
    }
    if (this.prompt?.id === pending.id && this.prompt.kind === pending.kind) return;
    this.prompt = { id: pending.id, kind: pending.kind, seq: ++this.promptSeq, answered: false };
  }

  private rememberItem(itemId: string): void {
    this.knownItems.delete(itemId);
    this.knownItems.add(itemId);
    while (this.knownItems.size > KNOWN_ITEMS_MAX) {
      const oldest = this.knownItems.values().next().value;
      if (oldest === undefined) break;
      this.knownItems.delete(oldest);
    }
  }

  private finishMicRequest(result: { ok: boolean; error?: string }, id?: number): void {
    const request = this.micRequest;
    if (!request || (id !== undefined && request.id !== id)) return;
    this.micRequest = null;
    clearTimeout(request.timer);
    request.resolve(result);
  }

  private async ensureSurface(): Promise<LivePillSurface | null> {
    if (this.surface) return this.surface;
    if (!this.opening) {
      const generation = this.generation;
      const create = this.options.createSurface ?? createElectronPillSurface;
      this.opening = create()
        .catch((error: unknown) => {
          logger.warn(
            `Could not open the live pill: ${error instanceof Error ? error.message : String(error)}`,
          );
          return null;
        })
        .then((surface) => {
          if (!surface) return null;
          if (generation !== this.generation) {
            // Closed while it was opening.
            surface.destroy();
            return null;
          }
          this.attach(surface);
          return surface;
        })
        .finally(() => {
          if (generation === this.generation) this.opening = null;
        });
    }
    return this.opening;
  }

  private attach(surface: LivePillSurface): void {
    this.surface = surface;
    this.height = LIVE_PILL_COMPACT_HEIGHT;
    surface.port.onMessage((data) => this.onPageMessage(surface, data));
    surface.port.onClose(() => this.onSurfaceGone(surface));
    surface.onGone(() => this.onSurfaceGone(surface));
    surface.port.start();
  }

  /** The window or its page went away on its own: the session can't be seen or stopped here. */
  private onSurfaceGone(surface: LivePillSurface): void {
    if (this.surface !== surface) return;
    this.surface = null;
    const wasRunning = this.view?.running === true;
    this.micActive = false;
    this.finishMicRequest({ ok: false, error: "Closed" });
    this.highlight.hide();
    this.cursor.hide();
    logger.warn("The live pill closed unexpectedly.");
    if (wasRunning) notify(this.actionListeners, { type: "stop" });
  }

  private onPageMessage(surface: LivePillSurface, raw: unknown): void {
    if (surface !== this.surface) return;
    const message = parseLivePillMessage(raw);
    if (!message) {
      this.dropped += 1;
      if (this.dropped === 1 || this.dropped % 100 === 0) {
        logger.warn(
          `Dropped ${this.dropped} message(s) from the live pill that weren't valid (last: ${describePillMessageShape(raw)}).`,
        );
      }
      return;
    }
    switch (message.type) {
      case "mic":
        if (this.micActive) notify(this.micListeners, Buffer.from(message.data));
        return;
      case "mic-started":
        this.finishMicRequest({ ok: message.ok, error: message.error }, message.requestId);
        return;
      case "played":
        if (this.knownItems.has(message.itemId)) {
          notify(this.playedListeners, message.itemId, Math.round(message.ms));
        }
        return;
      case "button":
        this.onButton(message.button, message.seq);
        return;
    }
  }

  private onButton(button: LivePillButton, seq: number | undefined): void {
    if (button === "stop") {
      notify(this.actionListeners, { type: "stop" });
      return;
    }
    const prompt = this.prompt;
    // Only the prompt on screen, only once, and only with one of its own two answers.
    if (!prompt || prompt.answered || seq !== prompt.seq) return;
    if (!(LIVE_PROMPT_CHOICES[prompt.kind] as readonly string[]).includes(button)) return;
    if (prompt.sentAt === undefined || this.now() - prompt.sentAt < LIVE_PROMPT_ANSWER_GUARD_MS) {
      // Too soon to be an answer to this card. Send it again as a new card, so the page
      // re-arms its buttons instead of waiting on an answer main refused.
      prompt.seq = ++this.promptSeq;
      prompt.sentAt = undefined;
      const surface = this.surface;
      if (surface && this.view?.prompt) {
        this.view = { ...this.view, prompt: { ...this.view.prompt, seq: prompt.seq } };
        this.postView(surface, this.view);
      }
      return;
    }
    prompt.answered = true;
    notify(this.actionListeners, { type: "answer", promptId: prompt.id, choice: button });
  }
}

/** The shape of a page message for a log line: its type and the kind and size of its data. */
function describePillMessageShape(raw: unknown): string {
  if (!raw || typeof raw !== "object") return typeof raw;
  const record = raw as Record<string, unknown>;
  const type = typeof record.type === "string" ? record.type.slice(0, 24) : "?";
  const data = record.data;
  if (data === undefined) return `type=${type}`;
  const tag = Object.prototype.toString.call(data).slice(8, -1);
  const bytes =
    data && typeof (data as { byteLength?: unknown }).byteLength === "number"
      ? (data as { byteLength: number }).byteLength
      : "?";
  return `type=${type} data=${tag} bytes=${bytes}`;
}
