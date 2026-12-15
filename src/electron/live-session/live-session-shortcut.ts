/**
 * The live session shortcut (default Control+Shift+L): a global toggle registered only while
 * Live session is turned on, and only on macOS.
 *
 * It shares the microphone and the bottom of the screen with dictation and voice tasks, so it
 * does nothing while either is under way; ending a running live session always works. Escape is
 * never registered globally: Esc twice is read by the live-watch helper without taking the key
 * from the app in front.
 */
import { globalShortcut } from "electron";
import { checkLiveSessionAccelerator } from "../../shared/live-session-accelerator";
import type { LiveShortcutStatus } from "../../shared/live-session-ipc";
import { createLogger } from "../utils/logger";

const logger = createLogger("LiveSessionShortcut");

export interface LiveSessionShortcutDeps {
  /** Starts a session with the app in front, or ends the running one. */
  toggle(): void;
  /** Dictation or a voice task is under way. */
  otherBusy(): boolean;
  /** A live session is running (it can always be ended). */
  isActive(): boolean;
  register?(accelerator: string, callback: () => void): boolean;
  unregister?(accelerator: string): void;
  platform?: NodeJS.Platform;
}

export class LiveSessionShortcut {
  private registeredAccelerator: string | null = null;
  private lastStatus: LiveShortcutStatus = { state: "off", accelerator: "" };

  constructor(private readonly deps: LiveSessionShortcutDeps) {}

  /** Whether the shortcut is registered now, for the readiness checklist. */
  get registered(): boolean {
    return this.registeredAccelerator !== null;
  }

  status(): LiveShortcutStatus {
    return { ...this.lastStatus };
  }

  /** Register, re-register or unregister to match the settings. */
  apply(settings: { enabled: boolean; shortcut: string }): LiveShortcutStatus {
    const platform = this.deps.platform ?? process.platform;
    const check = checkLiveSessionAccelerator(settings.shortcut);
    const accelerator = check.ok ? check.accelerator : String(settings.shortcut ?? "");
    if (platform !== "darwin") {
      this.release();
      return this.setStatus({
        state: "unsupported",
        accelerator,
        message: "Live session needs macOS.",
      });
    }
    if (!settings.enabled) {
      this.release();
      return this.setStatus({ state: "off", accelerator });
    }
    if (!check.ok) {
      this.release();
      return this.setStatus({ state: "invalid", accelerator, message: check.reason });
    }
    if (this.registeredAccelerator === check.accelerator) {
      return this.setStatus({ state: "registered", accelerator });
    }
    this.release();
    const register =
      this.deps.register ?? ((keys, callback) => globalShortcut.register(keys, callback));
    let ok = false;
    try {
      ok = register(check.accelerator, () => this.onPress());
    } catch (error) {
      logger.warn("Could not register the live session shortcut:", error);
    }
    if (!ok) {
      logger.warn(`${check.accelerator} is in use by another app`);
      return this.setStatus({
        state: "in_use",
        accelerator,
        message: "Another app uses this shortcut. Pick another one, or change that app's.",
      });
    }
    this.registeredAccelerator = check.accelerator;
    return this.setStatus({ state: "registered", accelerator });
  }

  dispose(): void {
    this.release();
    this.setStatus({ state: "off", accelerator: this.lastStatus.accelerator });
  }

  private onPress(): void {
    // Dictation and voice tasks use the same microphone and pill place: wait for them. A
    // running live session can always be ended.
    if (!this.deps.isActive() && this.deps.otherBusy()) return;
    this.deps.toggle();
  }

  private release(): void {
    const accelerator = this.registeredAccelerator;
    if (!accelerator) return;
    this.registeredAccelerator = null;
    const unregister = this.deps.unregister ?? ((keys) => globalShortcut.unregister(keys));
    try {
      unregister(accelerator);
    } catch {
      // The app is quitting or the shortcut is already gone.
    }
  }

  private setStatus(status: LiveShortcutStatus): LiveShortcutStatus {
    this.lastStatus = status;
    return { ...status };
  }
}
