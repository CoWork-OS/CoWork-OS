/**
 * The meeting recorder's window: a pill in the bottom right corner that never takes focus.
 *
 * The page lives in its own in-memory session, served from memory at one file: URL (a secure
 * context, which recording needs). That session may use the microphone and, for the
 * computer's sound, a screen capture, for that page only. The capture's picture is the
 * smallest the system allows and is never recorded.
 */
import { BrowserWindow, desktopCapturer, screen, session, type Session } from "electron";
import { createLogger } from "../../utils/logger";
import { normalizeMicrophoneLabel } from "../../../shared/microphone-choice";
import type { MeetingCallAudio } from "../../../shared/types";
import {
  RECORDER_HEIGHT,
  RECORDER_WIDTH,
  buildRecorderHtml,
  parseRecorderAction,
  type RecorderAction,
} from "./recorder-page";

const logger = createLogger("MeetingRecorder");

const PARTITION = "cowork-meeting-recorder";
/** Served from memory by the recorder's session; nothing is read from this path on disk. */
export const RECORDER_URL = "file:///cowork-recorder/recorder.html";
const MARGIN = 24;

export type RecorderPillState = "starting" | "recording" | "saving" | "done" | "error";

export interface RecorderView {
  state: RecorderPillState;
  message: string;
  sub?: string;
  buttons?: Array<"stop" | "notes" | "show" | "open" | "discard" | "close">;
}

export interface RecordedPart {
  index: number;
  bytes: Uint8Array;
}

export interface RecorderWindowLike {
  show(view: RecorderView): Promise<void>;
  start(options: { callAudio: boolean; partMs: number }): Promise<{
    ok: boolean;
    error?: string;
    callAudio?: MeetingCallAudio;
    startedAt?: number;
    /** The picked microphone wasn't available, so the system default is recording. */
    defaultMicrophone?: boolean;
  }>;
  take(): Promise<{
    parts: RecordedPart[];
    partial: RecordedPart | null;
    callAudio?: MeetingCallAudio;
  }>;
  stop(): Promise<{ parts: RecordedPart[]; callAudio?: MeetingCallAudio }>;
  cancel(): Promise<void>;
  hide(): void;
}

let configuredSession: Session | null = null;

function isRecorderPage(contents: Electron.WebContents | null | undefined): boolean {
  return Boolean(contents && !contents.isDestroyed() && contents.getURL() === RECORDER_URL);
}

function recorderSession(): Session {
  if (configuredSession) return configuredSession;
  const own = session.fromPartition(PARTITION);
  if (!own.protocol.isProtocolHandled("file")) {
    own.protocol.handle("file", (request) =>
      request.url === RECORDER_URL
        ? new Response(buildRecorderHtml(), {
            headers: { "content-type": "text/html; charset=utf-8" },
          })
        : new Response("Not found", { status: 404 }),
    );
  }
  // The microphone, and the screen capture that carries the computer's sound: nothing else.
  own.setPermissionRequestHandler((contents, permission, callback, details) => {
    const mediaTypes = (details as { mediaTypes?: string[] }).mediaTypes ?? [];
    const microphone =
      permission === "media" &&
      mediaTypes.length > 0 &&
      mediaTypes.every((type) => type === "audio");
    callback(isRecorderPage(contents) && (microphone || permission === "display-capture"));
  });
  own.setPermissionCheckHandler(
    (contents, permission, _origin, details) =>
      isRecorderPage(contents) &&
      ((permission === "media" && (details as { mediaType?: string }).mediaType === "audio") ||
        permission === "display-capture"),
  );
  // The system's sound comes with a capture of the main screen. No picker: the page only
  // asks for it when the person started a recording with the computer's sound turned on.
  own.setDisplayMediaRequestHandler(
    (request, callback) => {
      if (!isRecorderPage(request.frame ? webContentsOf(request.frame) : null)) {
        callback({});
        return;
      }
      desktopCapturer
        .getSources({ types: ["screen"], thumbnailSize: { width: 0, height: 0 } })
        .then((sources) => {
          const main = sources[0];
          if (!main) {
            callback({});
            return;
          }
          callback({ video: main, audio: "loopback" });
        })
        .catch((error) => {
          logger.warn(
            `The computer's sound isn't available: ${error instanceof Error ? error.message : String(error)}`,
          );
          callback({});
        });
    },
    { useSystemPicker: false },
  );
  configuredSession = own;
  return own;
}

function webContentsOf(frame: Electron.WebFrameMain): Electron.WebContents | null {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed() && win.webContents.mainFrame === frame) return win.webContents;
  }
  return null;
}

export class RecorderWindow implements RecorderWindowLike {
  private window: BrowserWindow | null = null;
  private loading: Promise<void> | null = null;

  constructor(
    private readonly onAction: (action: RecorderAction) => void,
    /** The page crashed or the window closed on its own: whatever it recorded has stopped. */
    private readonly onGone: () => void = () => undefined,
    /** The microphone picked in Settings > Voice, by name; undefined for the system default. */
    private readonly preferredMicrophone: () => string | undefined = () => undefined,
  ) {}

  async show(view: RecorderView): Promise<void> {
    const win = await this.ensureWindow();
    if (!win) return;
    await this.run(
      win,
      `window.__recorder.setState(${JSON.stringify(view.state)}, ${JSON.stringify(view.message)}, ${JSON.stringify(view.sub ?? "")}, ${JSON.stringify(view.buttons ?? [])})`,
    );
    if (!win.isVisible()) {
      win.setBounds(this.bounds());
      win.showInactive();
    }
  }

  async start(options: { callAudio: boolean; partMs: number }) {
    const win = await this.ensureWindow();
    if (!win) return { ok: false, error: "Error" };
    const preferred = normalizeMicrophoneLabel(this.preferredMicrophone());
    const result = (await this.run(
      win,
      `window.__recorder.start(${JSON.stringify({
        callAudio: options.callAudio === true,
        partMs: options.partMs,
        microphone: preferred ?? "",
      })})`,
    )) as {
      ok?: unknown;
      error?: unknown;
      callAudio?: unknown;
      startedAt?: unknown;
      microphone?: unknown;
    } | null;
    if (!result || result.ok !== true) {
      return { ok: false, error: typeof result?.error === "string" ? result.error : "Error" };
    }
    return {
      ok: true,
      callAudio: callAudioOf(result.callAudio),
      startedAt: typeof result.startedAt === "number" ? result.startedAt : Date.now(),
      // The picked microphone wasn't connected or was busy, so the system default is recording.
      ...(preferred && normalizeMicrophoneLabel(result.microphone) !== preferred
        ? { defaultMicrophone: true }
        : {}),
    };
  }

  async take() {
    const win = this.window;
    if (!win || win.isDestroyed()) return { parts: [], partial: null };
    const result = (await this.run(win, "window.__recorder.take()")) as {
      parts?: unknown;
      partial?: unknown;
      callAudio?: unknown;
    } | null;
    return {
      parts: partsOf(result?.parts),
      partial: partOf(result?.partial),
      callAudio: callAudioOf(result?.callAudio),
    };
  }

  async stop() {
    const win = this.window;
    if (!win || win.isDestroyed()) return { parts: [] };
    const result = (await this.run(win, "window.__recorder.stop()")) as {
      parts?: unknown;
      callAudio?: unknown;
    } | null;
    if (!result) {
      // The page didn't answer: close it, so it can't go on holding the microphone.
      this.destroy();
      return { parts: [] };
    }
    return { parts: partsOf(result.parts), callAudio: callAudioOf(result.callAudio) };
  }

  async cancel(): Promise<void> {
    const win = this.window;
    if (!win || win.isDestroyed()) return;
    await this.run(win, "window.__recorder.cancel()");
  }

  hide(): void {
    const win = this.window;
    if (win && !win.isDestroyed() && win.isVisible()) win.hide();
  }

  destroy(): void {
    const win = this.window;
    this.window = null;
    this.loading = null;
    if (win && !win.isDestroyed()) win.destroy();
  }

  private async run(win: BrowserWindow, script: string): Promise<unknown> {
    try {
      // userGesture: the screen capture for the computer's sound needs one.
      return await win.webContents.executeJavaScript(script, true);
    } catch (error) {
      logger.warn(
        `Recorder script failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      return null;
    }
  }

  /** Bottom right of the display the pointer is on, clear of the dictation pill. */
  private bounds(): Electron.Rectangle {
    const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const area = display.workArea;
    return {
      x: Math.round(area.x + area.width - RECORDER_WIDTH - MARGIN),
      y: Math.round(area.y + area.height - RECORDER_HEIGHT - MARGIN),
      width: RECORDER_WIDTH,
      height: RECORDER_HEIGHT,
    };
  }

  private async ensureWindow(): Promise<BrowserWindow | null> {
    if (this.window && !this.window.isDestroyed()) {
      await this.loading;
      return this.window;
    }
    const isMac = process.platform === "darwin";
    const win = new BrowserWindow({
      ...this.bounds(),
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
        session: recorderSession(),
        // Keeps recording while the app is in the background.
        backgroundThrottling: false,
        spellcheck: false,
      },
    });
    this.window = win;
    win.setAlwaysOnTop(true, "floating");
    if (isMac) win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    // Never captured in screen shares or recordings of the screen.
    win.setContentProtection(true);
    win.webContents.on("will-navigate", (event) => event.preventDefault());
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("console-message", (details) => {
      if (this.window !== win || !isRecorderPage(win.webContents)) return;
      const action = parseRecorderAction(details.message);
      if (action) this.onAction(action);
    });
    win.webContents.on("render-process-gone", () => {
      if (this.window !== win) return;
      this.destroy();
      this.onGone();
    });
    win.on("closed", () => {
      if (this.window === win) {
        this.window = null;
        this.loading = null;
        // Closed by something other than destroy(): recording has stopped with it.
        this.onGone();
      }
    });
    this.loading = win.loadURL(RECORDER_URL).catch((error) => {
      logger.warn(
        `Could not load the recorder: ${error instanceof Error ? error.message : String(error)}`,
      );
      this.destroy();
    });
    await this.loading;
    return this.window && !this.window.isDestroyed() ? this.window : null;
  }
}

function callAudioOf(value: unknown): MeetingCallAudio | undefined {
  return value === "on" || value === "off" || value === "unavailable" || value === "lost"
    ? value
    : undefined;
}

function partOf(value: unknown): RecordedPart | null {
  const part = value as { index?: unknown; bytes?: unknown } | null;
  if (!part || typeof part.index !== "number" || !Number.isInteger(part.index)) return null;
  if (part.index < 0 || part.index > 9_999 || !(part.bytes instanceof Uint8Array)) return null;
  return { index: part.index, bytes: part.bytes };
}

function partsOf(value: unknown): RecordedPart[] {
  if (!Array.isArray(value)) return [];
  return value.map(partOf).filter((part): part is RecordedPart => part !== null);
}
