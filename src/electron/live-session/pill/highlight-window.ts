/**
 * The live session's overlays: transparent, click-through windows that never take focus or
 * mouse events, run no script and load nothing but their own markup.
 *
 * - The highlight ring rings the element a live session is about to act on, and (amber, with
 *   "Waiting for you") the element a confirmation card is about.
 * - The agent cursor marks the point CoWork is about to click, scroll or drag from with the
 *   person's pointer, so they can follow it.
 *
 * Both register their window numbers (LiveOverlayWindows) so the helper doesn't count them as
 * covering the point the person's pointer acts on.
 */
import { BrowserWindow, screen, session, type Session } from "electron";
import type { LiveScreenRect } from "../../../shared/live-session";
import { createLogger } from "../../utils/logger";
import { LiveOverlayWindows, windowNumberFromMediaSourceId } from "../overlay-ids";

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

/** "act": where CoWork acts; "confirm": what a confirmation card waiting on the person is about. */
export type LiveHighlightStyle = "act" | "confirm";

export interface LiveHighlightLike {
  /** Rings the rectangle (screen points, top-left origin); null hides the ring. */
  show(rect: LiveScreenRect | null, style?: LiveHighlightStyle): void;
  hide(): void;
  destroy(): void;
}

export interface LiveCursorLike {
  /** Marks a screen point (top-left origin) CoWork is about to act at; null hides it. */
  show(point: { x: number; y: number } | null): void;
  hide(): void;
  destroy(): void;
}

/** Height added above a confirmation ring for its "Waiting for you" label. */
export const LIVE_CONFIRM_LABEL_HEIGHT = 22;
/** Narrowest confirmation window, so its label is never cut off on a small element. */
export const LIVE_CONFIRM_MIN_WIDTH = 112;
/** The agent cursor window's edge, in points. */
export const LIVE_CURSOR_SIZE = 44;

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
  extraTop = 0,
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
  let top = Math.floor(centerY - height / 2) - extraTop;
  let right = Math.ceil(centerX + width / 2);
  let bottom = Math.ceil(centerY + height / 2);
  left = Math.max(left, display.x);
  top = Math.max(top, display.y);
  right = Math.min(right, display.x + display.width);
  bottom = Math.min(bottom, display.y + display.height);
  if (right - left < 4 || bottom - top < 4) return null;
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** The window for the agent cursor at a point, kept on the point's display; null if none. */
export function cursorBoundsFor(
  point: { x: number; y: number } | null | undefined,
  displays: readonly Bounds[],
): Bounds | null {
  if (!point || !finite(point.x) || !finite(point.y)) return null;
  const display = displays.find(
    (bounds) =>
      point.x >= bounds.x &&
      point.x < bounds.x + bounds.width &&
      point.y >= bounds.y &&
      point.y < bounds.y + bounds.height,
  );
  if (!display) return null;
  const half = LIVE_CURSOR_SIZE / 2;
  return {
    x: Math.round(point.x - half),
    y: Math.round(point.y - half),
    width: LIVE_CURSOR_SIZE,
    height: LIVE_CURSOR_SIZE,
  };
}

const OVERLAY_HEAD = `<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';" />`;

/**
 * A confirmation window at least as wide as its label: it grows to the right of the ring, or to
 * the left at a display's right edge. `ringLeft` and `ringWidth` place the ring inside it.
 */
export function confirmLayoutFor(
  ring: Bounds,
  displays: readonly Bounds[],
): { bounds: Bounds; ringLeft: number; ringWidth: number } {
  const centerX = ring.x + ring.width / 2;
  const centerY = ring.y + ring.height / 2;
  const display = displays.find(
    (bounds) =>
      centerX >= bounds.x &&
      centerX < bounds.x + bounds.width &&
      centerY >= bounds.y &&
      centerY < bounds.y + bounds.height,
  );
  const width = Math.max(ring.width, LIVE_CONFIRM_MIN_WIDTH);
  if (!display || width === ring.width) return { bounds: ring, ringLeft: 0, ringWidth: ring.width };
  const displayRight = display.x + display.width;
  const left = ring.x + width > displayRight ? Math.max(display.x, displayRight - width) : ring.x;
  const bounds = { ...ring, x: left, width: Math.min(width, displayRight - left) };
  return { bounds, ringLeft: ring.x - left, ringWidth: ring.width };
}

export function buildHighlightHtml(
  style: LiveHighlightStyle = "act",
  ring?: { left: number; width: number },
): string {
  if (style === "confirm")
    return `<!DOCTYPE html>
<html lang="en">
<head>
${OVERLAY_HEAD}
<style>
  html, body { margin: 0; height: 100%; background: transparent; overflow: hidden;
    font: 600 11px -apple-system, BlinkMacSystemFont, sans-serif; }
  .label { position: fixed; top: 0; left: 2px; height: ${LIVE_CONFIRM_LABEL_HEIGHT - 4}px; padding: 0 7px;
    display: flex; align-items: center; border-radius: 5px; color: #1d1d1f; background: #ffb340;
    white-space: nowrap; }
  .ring { position: fixed; top: ${LIVE_CONFIRM_LABEL_HEIGHT + 2}px; bottom: 2px; box-sizing: border-box;
    ${ring ? `left: ${Math.round(ring.left) + 2}px; width: ${Math.max(Math.round(ring.width) - 4, 4)}px;` : "left: 2px; right: 2px;"}
    border: 3px solid #ff9f0a; border-radius: 8px;
    box-shadow: 0 0 0 2px rgba(255, 159, 10, 0.3), inset 0 0 0 1px rgba(255, 255, 255, 0.5); }
</style>
</head>
<body><div class="label">Waiting for you</div><div class="ring"></div></body>
</html>
`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
${OVERLAY_HEAD}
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

/** A blue dot in a soft halo: the point CoWork is about to act at. CSS animation only. */
export function buildCursorHtml(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
${OVERLAY_HEAD}
<style>
  html, body { margin: 0; height: 100%; background: transparent; overflow: hidden; }
  .halo { position: fixed; inset: 4px; border-radius: 50%; background: rgba(10, 132, 255, 0.22);
    animation: pulse 900ms ease-out infinite; }
  .dot { position: fixed; left: 50%; top: 50%; width: 12px; height: 12px; margin: -6px 0 0 -6px;
    border-radius: 50%; background: #0a84ff; box-shadow: 0 0 0 2px #fff, 0 1px 4px rgba(0, 0, 0, 0.35); }
  @keyframes pulse { from { transform: scale(0.45); opacity: 1; } to { transform: scale(1); opacity: 0; } }
  @media (prefers-reduced-motion: reduce) { .halo { animation: none; } }
</style>
</head>
<body><div class="halo"></div><div class="dot"></div></body>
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

/** One click-through overlay window: placed at bounds, with markup that may change. */
class OverlayWindow {
  private window: BrowserWindow | null = null;
  private loading: Promise<void> | null = null;
  private loadedHtml: string | null = null;
  private windowNumber: number | undefined;
  /** Latest request; applied when the page has loaded. */
  private wanted: { bounds: Bounds; html: string } | null = null;

  constructor(private readonly name: string) {}

  place(bounds: Bounds | null, html: string): void {
    this.wanted = bounds ? { bounds, html } : null;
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
    this.loadedHtml = null;
    if (this.windowNumber !== undefined) LiveOverlayWindows.remove(this.windowNumber);
    this.windowNumber = undefined;
    if (win && !win.isDestroyed()) win.destroy();
  }

  private async apply(): Promise<void> {
    const wanted = this.wanted;
    if (!wanted) return;
    const win = await this.ensureWindow();
    if (!win || win.isDestroyed()) return;
    if (this.loadedHtml !== wanted.html) {
      this.loadedHtml = wanted.html;
      await this.load(win, wanted.html);
    }
    const now = this.wanted;
    if (!now || win.isDestroyed()) {
      if (!win.isDestroyed() && win.isVisible()) win.hide();
      return;
    }
    win.setBounds(now.bounds);
    if (!win.isVisible()) win.showInactive();
  }

  private load(win: BrowserWindow, html: string): Promise<void> {
    this.loading = win
      .loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
      .catch((error: unknown) => {
        logger.warn(
          `Could not load the ${this.name}: ${error instanceof Error ? error.message : String(error)}`,
        );
        this.destroy();
      });
    return this.loading;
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
    this.loadedHtml = null;
    // Clicks go to the app underneath: the overlay only shows where CoWork will act.
    win.setIgnoreMouseEvents(true);
    win.setAlwaysOnTop(true, "floating");
    if (isMac) win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    win.webContents.on("will-navigate", (event) => event.preventDefault());
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    try {
      this.windowNumber = windowNumberFromMediaSourceId(win.getMediaSourceId());
      if (this.windowNumber !== undefined) LiveOverlayWindows.add(this.windowNumber);
    } catch {
      this.windowNumber = undefined;
    }
    win.on("closed", () => {
      if (this.window === win) {
        this.window = null;
        this.loading = null;
        this.loadedHtml = null;
        if (this.windowNumber !== undefined) LiveOverlayWindows.remove(this.windowNumber);
        this.windowNumber = undefined;
      }
    });
    return win;
  }
}

const defaultDisplays = (): Bounds[] => screen.getAllDisplays().map((display) => display.bounds);

export class LiveHighlightWindow implements LiveHighlightLike {
  private readonly overlay = new OverlayWindow("highlight ring");

  constructor(private readonly displays: () => Bounds[] = defaultDisplays) {}

  show(rect: LiveScreenRect | null, style: LiveHighlightStyle = "act"): void {
    const extraTop = style === "confirm" ? LIVE_CONFIRM_LABEL_HEIGHT : 0;
    const displays = this.displays();
    const bounds = rect ? highlightBoundsFor(rect, displays, extraTop) : null;
    if (style === "confirm" && bounds) {
      const layout = confirmLayoutFor(bounds, displays);
      this.overlay.place(
        layout.bounds,
        buildHighlightHtml(style, { left: layout.ringLeft, width: layout.ringWidth }),
      );
      return;
    }
    this.overlay.place(bounds, buildHighlightHtml(style));
  }

  hide(): void {
    this.overlay.hide();
  }

  destroy(): void {
    this.overlay.destroy();
  }
}

export class LiveCursorWindow implements LiveCursorLike {
  private readonly overlay = new OverlayWindow("agent cursor");

  constructor(private readonly displays: () => Bounds[] = defaultDisplays) {}

  show(point: { x: number; y: number } | null): void {
    this.overlay.place(point ? cursorBoundsFor(point, this.displays()) : null, buildCursorHtml());
  }

  hide(): void {
    this.overlay.hide();
  }

  destroy(): void {
    this.overlay.destroy();
  }
}
