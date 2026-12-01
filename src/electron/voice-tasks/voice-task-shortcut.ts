/**
 * Registers the voice task shortcut while it is turned on (macOS only) and wires the
 * controller to Electron: the dictation pill, the microphone permission and the speech-to-text
 * provider from Settings > Voice. Starting and steering sessions is handed in by the tray,
 * which owns the task store and the agent.
 */
import { globalShortcut } from "electron";
import { microphoneAccess, preferredMicrophone } from "../dictation/dictation-shortcut";
import { DictationOverlay } from "../dictation/dictation-overlay";
import { VOICE_TASK_OVERLAY_WIDTH } from "../dictation/dictation-overlay-html";
import { createLogger } from "../utils/logger";
import { getVoiceService } from "../voice/VoiceService";
import {
  VoiceTaskController,
  type VoiceTaskDeps,
  type VoiceTaskTarget,
} from "./voice-task-controller";

const logger = createLogger("VoiceTask");

/** Control+Shift+Return: free in macOS itself, and apart from dictation's Control+Shift+Space. */
export const VOICE_TASK_ACCELERATOR = "Control+Shift+Return";
const CANCEL_ACCELERATOR = "Escape";

export interface VoiceTaskSessions {
  /** Dictation is under way: the shortcut waits until it is done. */
  otherBusy(): boolean;
  listTargets(): Promise<VoiceTaskTarget[]>;
  startTask(text: string): Promise<VoiceTaskTarget>;
  steerTask(taskId: string, text: string): Promise<void>;
  openTask(taskId: string): void;
}

export class VoiceTaskShortcut {
  private registered = false;
  private cancelKeyRegistered = false;
  private overlay: DictationOverlay | null = null;
  private controller: VoiceTaskController | null = null;

  constructor(private readonly sessions: VoiceTaskSessions) {}

  get shortcutRegistered(): boolean {
    return this.registered;
  }

  get busy(): boolean {
    return this.controller?.busy ?? false;
  }

  /** Register or unregister to match the setting. */
  apply(enabled: boolean): void {
    if (process.platform !== "darwin") return;
    if (enabled && !this.registered) {
      try {
        this.registered = globalShortcut.register(VOICE_TASK_ACCELERATOR, () => {
          if (this.sessions.otherBusy()) return;
          void this.getController().toggle();
        });
        if (!this.registered) logger.warn(`${VOICE_TASK_ACCELERATOR} is in use by another app`);
      } catch (error) {
        logger.warn("Could not register the voice task shortcut:", error);
      }
    } else if (!enabled && this.registered) {
      this.dispose();
    }
  }

  dispose(): void {
    void this.controller?.cancel();
    this.setCancelKey(false);
    if (this.registered) {
      try {
        globalShortcut.unregister(VOICE_TASK_ACCELERATOR);
      } catch {
        // The app is quitting or the shortcut is already gone.
      }
      this.registered = false;
    }
    this.overlay?.destroy();
    this.overlay = null;
    this.controller = null;
  }

  private getController(): VoiceTaskController {
    if (this.controller) return this.controller;
    const overlay = new DictationOverlay(
      (action) => {
        const controller = this.controller;
        if (!controller) return;
        if (action === "finish") void controller.finish();
        else if (action === "retry") void controller.retry();
        else if (action === "target") void controller.changeTarget();
        else if (action === "open") controller.open();
        else if (action === "cancel") void controller.cancel();
      },
      VOICE_TASK_OVERLAY_WIDTH,
      preferredMicrophone,
    );
    const deps: VoiceTaskDeps = {
      overlay,
      microphoneAccess,
      transcriptionReady: () => getVoiceService().isTranscriptionAvailable(),
      // force: the shortcut is its own consent to speech-to-text, whether or not voice mode
      // is on. quiet: the words reach a session only through startTask or steerTask.
      transcribe: (audio) => getVoiceService().transcribe(audio, { force: true, quiet: true }),
      listTargets: () => this.sessions.listTargets(),
      startTask: (text) => this.sessions.startTask(text),
      steerTask: (taskId, text) => this.sessions.steerTask(taskId, text),
      openTask: (taskId) => this.sessions.openTask(taskId),
      setCancelKey: (active) => this.setCancelKey(active),
      schedule: (callback, ms) => {
        const timer = setTimeout(callback, ms);
        return () => clearTimeout(timer);
      },
      log: (message) => logger.info(message),
    };
    this.overlay = overlay;
    this.controller = new VoiceTaskController(deps);
    return this.controller;
  }

  /** Escape belongs to the app in front except while a voice task is being heard. */
  private setCancelKey(active: boolean): void {
    if (active && !this.cancelKeyRegistered) {
      try {
        this.cancelKeyRegistered = globalShortcut.register(CANCEL_ACCELERATOR, () => {
          void this.controller?.cancel();
        });
      } catch (error) {
        logger.warn("Could not register Escape for voice tasks:", error);
      }
    } else if (!active && this.cancelKeyRegistered) {
      try {
        globalShortcut.unregister(CANCEL_ACCELERATOR);
      } catch {
        // Already gone.
      }
      this.cancelKeyRegistered = false;
    }
  }
}
