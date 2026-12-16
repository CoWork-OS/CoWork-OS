/**
 * The highlight ring: a transparent, click-through window that rings the element a live
 * session is about to act on, and the element a confirmation is about. It never takes focus
 * or mouse events, runs no script and loads nothing but its own markup.
 */
import { BrowserWindow, screen, session, type Session } from "electron";
import type { LiveScreenRect } from "../../../shared/live-session";
import { createLogger } from "../../utils/logger";

const logger = createLogger("LiveHighlight");

const HIGHLIGHT_PARTITION = "cowork-live-highlight";
/** Room around the element for the ring. */
export const LIVE_HIGHLIGHT_PADDING = 6;
/** A tiny element still gets a ring this big. */
export const LIVE_HIGHLIGHT_MIN_SIZE = 18;
/** Larger rectangles are not an element. */
const MAX_RECT_EDGE = 20_000;

export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LiveHighlightLike {
  /** Rings the rectangle (screen points, top-left origin); null hides the ring. */
  show(rect: LiveScreenRect | null): void;
  hide(): void;
  destroy(): void;
}

function finite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/**
 * The window bounds for a ring around `rect`, clamped to the display the rectangle's centre is
 * on; null when the rectangle isn't usable or is on no display.
 */
export function highlightBoundsFor(
  rect: LiveScreenRect | null | undefined,
  displays: readonly Bounds[],
): Bounds | null {
  if (!rect || ![rect.x, rect.y, rect.width, rect.height].every(finite)) return null;
  if (rect.width <= 0 || rect.height <= 0) return null;
  if (rect.width > MAX_RECT_EDGE || rect.height > MAX_RECT_EDGE) return null;
  const centerX = rect.x + rect.width / 2;
  const centerY = rect.y + rect.height / 2;
  const display = displays.find(
    (bounds) =>
      centerX >= bounds.x &&
      centerX < bounds.x + bounds.width &&
      centerY >= bounds.y &&
      centerY < bounds.y + bounds.height,
  );
  if (!display) return null;
  const width = Math.max(rect.width, LIVE_HIGHLIGHT_MIN_SIZE) + 2 * LIVE_HIGHLIGHT_PADDING;
  const height = Math.max(rect.height, LIVE_HIGHLIGHT_MIN_SIZE) + 2 * LIVE_HIGHLIGHT_PADDING;
  let left = Math.floor(centerX - width / 2);
  let top = Math.floor(centerY - height / 2);
  let right = Math.ceil(centerX + width / 2);
  let bottom = Math.ceil(centerY + height / 2);
  left = Math.max(left, display.x);
  top = Math.max(top, display.y);
  right = Math.min(right, display.x + display.width);
  bottom = Math.min(bottom, display.y + display.height);
  if (right - left < 4 || bottom - top < 4) return null;
  return { x: left, y: top, width: right - left, height: bottom - top };
}

export function buildHighlightHtml(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';" />
<style>
  html, body { margin: 0; height: 100%; background: transparent; overflow: hidden; }
  .ring { position: fixed; inset: 2px; border: 3px solid #0a84ff; border-radius: 8px;
    box-shadow: 0 0 0 2px rgba(10, 132, 255, 0.3), inset 0 0 0 1px rgba(255, 255, 255, 0.5); }
</style>
</head>
<body><div class="ring"></div></body>
</html>
`;
}

let configuredSession: Session | null = null;

/** Network schemes no live window may reach (the CSP already blocks them; this is a second lock). */
export const LIVE_BLOCKED_URL_PATTERNS = ["http://*/*", "https://*/*", "ws://*/*", "wss://*/*"];

/** Its own session, with every permission refused and no network. */
function highlightSession(): Session {
  if (configuredSession) return configuredSession;
  const ses = session.fromPartition(HIGHLIGHT_PARTITION);
  ses.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  ses.setPermissionCheckHandler(() => false);
  ses.webRequest.onBeforeRequest({ urls: LIVE_BLOCKED_URL_PATTERNS }, (_details, callback) =>
    callback({ cancel: true }),
  );
  configuredSession = ses;
  return ses;
}

export class LiveHighlightWindow implements LiveHighlightLike {
  private window: BrowserWindow | null = null;
  private loading: Promise<void> | null = null;
  /** Latest request; applied when the page has loaded. */
  private wanted: Bounds | null = null;

  constructor(
    private readonly displays: () => Bounds[] = () =>
      screen.getAllDisplays().map((display) => display.bounds),
  ) {}

  show(rect: LiveScreenRect | null): void {
    const bounds = rect ? highlightBoundsFor(rect, this.displays()) : null;
    this.wanted = bounds;
    if (!bounds) {
      this.hide();
      return;
    }
    void this.apply();
  }

  hide(): void {
    this.wanted = null;
    const win = this.window;
    if (win && !win.isDestroyed() && win.isVisible()) win.hide();
  }

  destroy(): void {
    this.wanted = null;
    const win = this.window;
    this.window = null;
    this.loading = null;
    if (win && !win.isDestroyed()) win.destroy();
  }

  private async apply(): Promise<void> {
    const win = await this.ensureWindow();
    const bounds = this.wanted;
    if (!win || win.isDestroyed()) return;
    if (!bounds) {
      if (win.isVisible()) win.hide();
      return;
    }
    win.setBounds(bounds);
    if (!win.isVisible()) win.showInactive();
  }

  private async ensureWindow(): Promise<BrowserWindow | null> {
    if (this.window && !this.window.isDestroyed()) {
      await this.loading;
      return this.window;
    }
    const isMac = process.platform === "darwin";
    const win = new BrowserWindow({
      x: 0,
      y: 0,
      width: 40,
      height: 40,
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
        javascript: false,
        session: highlightSession(),
        spellcheck: false,
      },
    });
    this.window = win;
    // Clicks go to the app underneath: the ring only shows where CoWork will act.
    win.setIgnoreMouseEvents(true);
    win.setAlwaysOnTop(true, "floating");
    if (isMac) win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    win.webContents.on("will-navigate", (event) => event.preventDefault());
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.on("closed", () => {
      if (this.window === win) {
        this.window = null;
        this.loading = null;
      }
    });
    this.loading = win
      .loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(buildHighlightHtml())}`)
      .catch((error: unknown) => {
        logger.warn(
          `Could not load the highlight ring: ${error instanceof Error ? error.message : String(error)}`,
        );
        this.destroy();
      });
    await this.loading;
    return this.window && !this.window.isDestroyed() ? this.window : null;
  }
}
