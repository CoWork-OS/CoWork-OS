import { createRequire } from "node:module";
/**
 * ShortcutGuard — blocks dangerous system shortcuts during CUA sessions.
 *
 * Registers Electron globalShortcut intercepts for key combos that could
 * disrupt a computer use session. The guard is enabled when the CUA session
 * starts and disabled when the session ends.
 *
 * Limitation: Electron's globalShortcut cannot intercept all macOS system
 * shortcuts (e.g. Cmd+Tab, Cmd+Space are handled by the OS before Electron
 * sees them). For those, the ComputerUseTools blocklist in keypress
 * provides a secondary safety net.
 */

import type { GlobalShortcut } from "electron";

function getGlobalShortcut(): GlobalShortcut | null {
  try {
    const electron = createRequire(__filename)("electron") as { globalShortcut?: GlobalShortcut };
    return electron.globalShortcut ?? null;
  } catch {
    return null;
  }
}

/**
 * Accelerators that Electron *can* register on macOS.
 * Cmd+Tab and Cmd+Space are OS-level and cannot be intercepted.
 */
const INTERCEPTABLE_SHORTCUTS = [
  "CommandOrControl+Q", // Quit foreground app
  "CommandOrControl+H", // Hide foreground app
  "CommandOrControl+M", // Minimize
  "CommandOrControl+W", // Close window
  "CommandOrControl+Option+Escape", // Force Quit dialog
];

/**
 * On Linux a registered key is taken from every app, and from the agent's own key presses too,
 * so only Escape is registered there. The key rules (linux/key-combos.ts) refuse the rest.
 */
function interceptableShortcuts(): string[] {
  return process.platform === "linux" ? [] : INTERCEPTABLE_SHORTCUTS;
}

/** Time for the desktop to take note that Escape is no longer, or again, reserved. */
const ESCAPE_SETTLE_MS = 60;

export class ShortcutGuard {
  private registeredAccelerators: string[] = [];
  private _active = false;
  private onEscapePress: (() => void) | null = null;

  constructor(private readonly shortcuts: () => GlobalShortcut | null = getGlobalShortcut) {}

  get isActive(): boolean {
    return this._active;
  }

  /**
   * Start intercepting dangerous shortcuts.
   * Intercepted shortcuts are silently swallowed (no-op handler).
   * @param onEscape - Called when Escape is pressed (abort computer use).
   */
  enable(onEscape?: () => void): void {
    if (this._active) return;
    this._active = true;
    this.onEscapePress = onEscape ?? null;
    const globalShortcut = this.shortcuts();
    if (!globalShortcut) return;

    for (const accelerator of interceptableShortcuts()) {
      try {
        const registered = globalShortcut.register(accelerator, () => {
          // Intentionally swallowed — prevents accidental app actions during CUA
        });
        if (registered) {
          this.registeredAccelerators.push(accelerator);
        }
      } catch {
        // Some accelerators may not be registerable on certain OS versions — skip
      }
    }

    if (this.onEscapePress) {
      try {
        const ok = globalShortcut.register("Escape", () => {
          this.onEscapePress?.();
        });
        if (ok) {
          this.registeredAccelerators.push("Escape");
        }
      } catch {
        // Escape may fail to register if another app reserved it
      }
    }
  }

  /** Runs `run` with Escape released, so a key press sent by the agent doesn't end its session. */
  async withoutEscape<T>(run: () => Promise<T>): Promise<T> {
    const globalShortcut = this.shortcuts();
    const at = this.registeredAccelerators.indexOf("Escape");
    if (!globalShortcut || at < 0) return await run();
    this.registeredAccelerators.splice(at, 1);
    globalShortcut.unregister("Escape");
    const settle = () => new Promise((resolve) => setTimeout(resolve, ESCAPE_SETTLE_MS));
    await settle();
    try {
      return await run();
    } finally {
      await settle();
      const onEscape = this.onEscapePress;
      if (this._active && onEscape && globalShortcut.register("Escape", () => onEscape())) {
        this.registeredAccelerators.push("Escape");
      }
    }
  }

  /**
   * Stop intercepting shortcuts and restore normal behavior.
   */
  disable(): void {
    if (!this._active) return;
    this._active = false;
    this.onEscapePress = null;
    const globalShortcut = this.shortcuts();
    if (!globalShortcut) {
      this.registeredAccelerators = [];
      return;
    }

    for (const accelerator of this.registeredAccelerators) {
      try {
        globalShortcut.unregister(accelerator);
      } catch {
        // Best-effort cleanup
      }
    }
    this.registeredAccelerators = [];
  }
}
