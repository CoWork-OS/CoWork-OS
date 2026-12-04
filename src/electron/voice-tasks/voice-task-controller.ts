/**
 * Voice tasks: one shortcut starts listening and the same shortcut stops. What you said is
 * written down by the speech-to-text provider from Settings > Voice and then either starts a
 * new session in the background or goes to a session that is working, as a message that
 * steers it. The pill shows where it goes; clicking that chip changes it.
 *
 * The words are shown for a few seconds before they are sent ("Send now" sends at once), so
 * something misheard, or audio playing nearby, can be stopped. Escape cancels until then.
 *
 * Nothing here touches Electron, the network or the task store directly; all of it is
 * injected, so the flow is tested without a microphone.
 */
import {
  DICTATION_MESSAGES,
  MAX_DICTATION_BYTES,
  MAX_DICTATION_MS,
  RETRY_VISIBLE_MS,
  tidyTranscript,
  type DictationOverlayLike,
  type DictationView,
  type DictationViewState,
} from "../dictation/dictation-controller";

/** A session that is working, which the words can be sent to instead of a new session. */
export interface VoiceTaskTarget {
  taskId: string;
  title: string;
}

export interface VoiceTaskDeps {
  overlay: DictationOverlayLike;
  microphoneAccess(): Promise<"granted" | "denied">;
  transcriptionReady(): boolean;
  transcribe(audio: Buffer): Promise<string>;
  /** Sessions of yours that are working now, most recent first. */
  listTargets(): Promise<VoiceTaskTarget[]>;
  /** Starts a new session from the words; returns it. */
  startTask(text: string): Promise<VoiceTaskTarget>;
  /** Sends the words to a working session as a message. */
  steerTask(taskId: string, text: string): Promise<void>;
  /** Brings CoWork forward on this session. */
  openTask(taskId: string): void;
  setCancelKey(active: boolean): void;
  schedule(callback: () => void, ms: number): () => void;
  log?(message: string): void;
}

type Phase = "idle" | "starting" | "recording" | "confirming" | "working" | "showing";

/** Working sessions offered besides a new one. */
export const MAX_VOICE_TASK_TARGETS = 3;
const MIN_AUDIO_BYTES = 1_000;
const DONE_VISIBLE_MS = 6_000;
const MESSAGE_VISIBLE_MS = 3_500;
const TITLE_IN_PILL = 60;
const WORDS_IN_PILL = 90;
/** How long the words are shown before they are sent. */
export const VOICE_TASK_CONFIRM_MS = 3_000;

export const VOICE_TASK_MESSAGES = {
  // Short: the chip and Done share the pill. The shortcut is in Settings and the shortcut list.
  listening: "Listening…",
  working: "Writing it down…",
  sending: "Sending…",
  sendNow: "Send now",
  newTask: "New session",
  startFailed: "Couldn't start the session. Try again to send it once more.",
  sendFailed: "Couldn't send it to that session. Try again to send it once more.",
} as const;

/** What was heard, shown before it is sent. */
export function voiceTaskReadyMessage(text: string): string {
  const words =
    text.length > WORDS_IN_PILL ? `${text.slice(0, WORDS_IN_PILL - 1).trimEnd()}…` : text;
  return `Sending in 3 seconds: “${words}”`;
}

export function voiceTaskStartedMessage(title: string): string {
  return `Started “${shorten(title)}”`;
}

export function voiceTaskSentMessage(title: string): string {
  return `Sent to “${shorten(title)}”`;
}

function shorten(title: string): string {
  const clean = title.replace(/\s+/g, " ").trim() || "Untitled session";
  return clean.length > TITLE_IN_PILL ? `${clean.slice(0, TITLE_IN_PILL - 1).trimEnd()}…` : clean;
}

function targetChip(target: VoiceTaskTarget | null): string {
  return target ? `To: ${shorten(target.title)}` : `To: ${VOICE_TASK_MESSAGES.newTask}`;
}

function microphoneMessage(error?: string): string {
  if (error === "NotFoundError" || error === "DevicesNotFoundError") {
    return DICTATION_MESSAGES.noMicrophone;
  }
  return DICTATION_MESSAGES.microphoneBlocked;
}

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : "Error";
}

/** What "Try again" sends once more: the recording, or the words once they were written down. */
type Pending = { audio: Buffer } | { text: string };

export class VoiceTaskController {
  private phase: Phase = "idle";
  /** Bumped by every start and cancel, so a stale step stops when it resumes. */
  private run = 0;
  private targets: VoiceTaskTarget[] = [];
  /** -1 is a new session; otherwise an index into `targets`. */
  private targetIndex = -1;
  /** Where the words went, for "Open". */
  private sentTo: string | null = null;
  private pending: Pending | null = null;
  /** The words waiting out the confirmation. */
  private heard: string | null = null;
  private cancelConfirmTimer: (() => void) | null = null;
  private cancelMaxTimer: (() => void) | null = null;
  private cancelHideTimer: (() => void) | null = null;

  constructor(private readonly deps: VoiceTaskDeps) {}

  get currentPhase(): Phase {
    return this.phase;
  }

  /** Busy listening, writing down or sending: another voice shortcut should wait. */
  get busy(): boolean {
    return this.phase !== "idle" && this.phase !== "showing";
  }

  /** The shortcut: start when idle, finish while listening, send now while ready. */
  async toggle(): Promise<void> {
    if (this.phase === "idle" || this.phase === "showing") {
      await this.start();
    } else if (this.phase === "recording" || this.phase === "confirming") {
      await this.finish();
    }
  }

  async start(): Promise<void> {
    const run = ++this.run;
    this.clearHideTimer();
    this.clearConfirmTimer();
    this.pending = null;
    this.heard = null;
    this.sentTo = null;
    this.targets = [];
    this.targetIndex = -1;
    this.phase = "starting";

    if (!this.deps.transcriptionReady()) {
      await this.showMessage(run, "error", DICTATION_MESSAGES.noProvider);
      return;
    }
    if ((await this.deps.microphoneAccess()) !== "granted") {
      if (run !== this.run) return;
      await this.showMessage(run, "error", DICTATION_MESSAGES.microphoneBlocked);
      return;
    }
    if (run !== this.run) return;

    const targets = await this.deps.listTargets().catch(() => []);
    if (run !== this.run) return;
    this.targets = targets.slice(0, MAX_VOICE_TASK_TARGETS);
    this.deps.setCancelKey(true);
    let started: { ok: boolean; error?: string };
    try {
      await this.deps.overlay.show(this.listeningView());
      started = await this.deps.overlay.start();
    } catch (error) {
      // Never leave Escape taken when the overlay fails.
      this.deps.log?.(`Voice task could not start (${errorName(error)})`);
      this.deps.setCancelKey(false);
      this.phase = "idle";
      this.deps.overlay.hide();
      return;
    }
    if (run !== this.run) {
      await this.deps.overlay.cancel();
      return;
    }
    if (!started.ok) {
      this.deps.setCancelKey(false);
      await this.showMessage(run, "error", microphoneMessage(started.error));
      return;
    }
    this.phase = "recording";
    this.cancelMaxTimer = this.deps.schedule(() => void this.finish(), MAX_DICTATION_MS);
  }

  /** The chip: a new session, then each working session, then a new session again. */
  async changeTarget(): Promise<void> {
    if ((this.phase !== "recording" && this.phase !== "confirming") || this.targets.length === 0) {
      return;
    }
    this.targetIndex = this.targetIndex + 1 >= this.targets.length ? -1 : this.targetIndex + 1;
    if (this.phase === "recording") {
      await this.deps.overlay.show(this.listeningView());
    } else {
      // A new choice gets the full time to read it again.
      await this.confirm(this.run);
    }
  }

  /** The shortcut or Done while listening; the shortcut or "Send now" while ready. */
  async finish(): Promise<void> {
    if (this.phase === "confirming") {
      await this.send(this.run);
      return;
    }
    if (this.phase !== "recording") return;
    const run = this.run;
    this.phase = "working";
    this.clearMaxTimer();
    await this.deps.overlay.show(this.workingView(VOICE_TASK_MESSAGES.working));

    const audio = await this.deps.overlay.stop();
    if (run !== this.run) return;
    if (!audio || audio.byteLength < MIN_AUDIO_BYTES) {
      await this.end(run, "error", DICTATION_MESSAGES.nothingHeard);
      return;
    }
    if (audio.byteLength > MAX_DICTATION_BYTES) {
      await this.end(run, "error", DICTATION_MESSAGES.tooLong);
      return;
    }
    await this.transcribe(run, Buffer.from(audio));
  }

  /** "Try again": sends the kept recording, or the words written down, once more. */
  async retry(): Promise<void> {
    const pending = this.pending;
    if (this.phase !== "showing" || !pending) return;
    const run = ++this.run;
    this.clearHideTimer();
    this.pending = null;
    this.phase = "working";
    this.deps.setCancelKey(true);
    if ("audio" in pending) {
      await this.deps.overlay.show(this.workingView(VOICE_TASK_MESSAGES.working));
      if (run !== this.run) return;
      await this.transcribe(run, pending.audio);
    } else {
      // These words were already shown and sent once.
      this.heard = pending.text;
      await this.send(run);
    }
  }

  /** "Open" on the pill after the words were sent. */
  open(): void {
    const taskId = this.sentTo;
    if (this.phase !== "showing" || !taskId) return;
    this.run += 1;
    this.phase = "idle";
    this.sentTo = null;
    this.clearHideTimer();
    this.deps.overlay.hide();
    this.deps.openTask(taskId);
  }

  /** Escape, the pill's cancel button, or the setting turned off. */
  async cancel(): Promise<void> {
    if (this.phase === "idle") return;
    const wasActive =
      this.phase === "starting" ||
      this.phase === "recording" ||
      this.phase === "confirming" ||
      this.phase === "working";
    this.run += 1;
    this.phase = "idle";
    this.pending = null;
    this.heard = null;
    this.sentTo = null;
    this.clearMaxTimer();
    this.clearConfirmTimer();
    this.clearHideTimer();
    this.deps.setCancelKey(false);
    if (wasActive) await this.deps.overlay.cancel();
    this.deps.overlay.hide();
  }

  private async transcribe(run: number, audio: Buffer): Promise<void> {
    let text: string;
    try {
      text = tidyTranscript(await this.deps.transcribe(audio));
    } catch (error) {
      // The provider's message can carry request details, so only the error's kind is logged.
      this.deps.log?.(`Voice task transcription failed (${errorName(error)})`);
      if (run !== this.run) return;
      // Keep the recording (in memory only) so the words aren't lost to a network blip.
      this.pending = { audio };
      await this.end(run, "error", DICTATION_MESSAGES.transcribeFailed, RETRY_VISIBLE_MS);
      return;
    }
    if (run !== this.run) return;
    if (!text) {
      await this.end(run, "error", DICTATION_MESSAGES.nothingHeard);
      return;
    }
    this.heard = text;
    await this.confirm(run);
  }

  /** Shows the words for a moment before sending them; Escape still cancels. */
  private async confirm(run: number): Promise<void> {
    const text = this.heard;
    if (run !== this.run || text === null) return;
    this.phase = "confirming";
    this.clearConfirmTimer();
    await this.deps.overlay.show({
      state: "ready",
      message: voiceTaskReadyMessage(text),
      target: targetChip(this.currentTarget()),
      canChangeTarget: this.targets.length > 0,
      finishLabel: VOICE_TASK_MESSAGES.sendNow,
    });
    if (run !== this.run || this.phase !== "confirming") return;
    this.cancelConfirmTimer = this.deps.schedule(() => {
      if (run === this.run && this.phase === "confirming") void this.send(run);
    }, VOICE_TASK_CONFIRM_MS);
  }

  private async send(run: number): Promise<void> {
    const text = this.heard;
    if (run !== this.run || text === null) return;
    this.heard = null;
    this.clearConfirmTimer();
    this.phase = "working";
    // Past this point the words are on their way; Escape no longer cancels.
    this.deps.setCancelKey(false);
    await this.deps.overlay.show(this.workingView(VOICE_TASK_MESSAGES.sending));
    const target = this.currentTarget();
    try {
      if (target) {
        await this.deps.steerTask(target.taskId, text);
        if (run !== this.run) return;
        this.sentTo = target.taskId;
        this.deps.log?.(`Voice message sent to a working session (${text.length} characters)`);
        await this.end(run, "done", voiceTaskSentMessage(target.title), DONE_VISIBLE_MS, true);
      } else {
        const created = await this.deps.startTask(text);
        if (run !== this.run) return;
        this.sentTo = created.taskId;
        this.deps.log?.(`Voice task started (${text.length} characters)`);
        await this.end(run, "done", voiceTaskStartedMessage(created.title), DONE_VISIBLE_MS, true);
      }
    } catch (error) {
      this.deps.log?.(`Voice task could not be sent (${errorName(error)})`);
      if (run !== this.run) return;
      // Keep the words (in memory only) so "Try again" doesn't need to hear them again.
      this.pending = { text };
      await this.end(
        run,
        "error",
        target ? VOICE_TASK_MESSAGES.sendFailed : VOICE_TASK_MESSAGES.startFailed,
        RETRY_VISIBLE_MS,
      );
    }
  }

  private currentTarget(): VoiceTaskTarget | null {
    return this.targetIndex >= 0 ? (this.targets[this.targetIndex] ?? null) : null;
  }

  private listeningView(): DictationView {
    return {
      state: "listening",
      message: VOICE_TASK_MESSAGES.listening,
      target: targetChip(this.currentTarget()),
      canChangeTarget: this.targets.length > 0,
    };
  }

  private workingView(message: string): DictationView {
    return { state: "working", message, target: targetChip(this.currentTarget()) };
  }

  private async end(
    run: number,
    state: DictationViewState,
    message: string,
    visibleMs = MESSAGE_VISIBLE_MS,
    open = false,
  ): Promise<void> {
    this.deps.setCancelKey(false);
    await this.showMessage(run, state, message, visibleMs, open);
  }

  private async showMessage(
    run: number,
    state: DictationViewState,
    message: string,
    visibleMs = MESSAGE_VISIBLE_MS,
    open = false,
  ): Promise<void> {
    if (run !== this.run) return;
    this.phase = "showing";
    const view: DictationView = { state, message };
    if (this.pending) view.retry = true;
    if (open) view.open = true;
    await this.deps.overlay.show(view);
    this.clearHideTimer();
    this.cancelHideTimer = this.deps.schedule(() => {
      if (run !== this.run || this.phase !== "showing") return;
      this.phase = "idle";
      this.pending = null;
      this.sentTo = null;
      this.deps.overlay.hide();
    }, visibleMs);
  }

  private clearMaxTimer(): void {
    this.cancelMaxTimer?.();
    this.cancelMaxTimer = null;
  }

  private clearConfirmTimer(): void {
    this.cancelConfirmTimer?.();
    this.cancelConfirmTimer = null;
  }

  private clearHideTimer(): void {
    this.cancelHideTimer?.();
    this.cancelHideTimer = null;
  }
}
