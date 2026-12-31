/**
 * The meeting recorder: records the microphone (and, when turned on, the computer's sound)
 * in parts of a few minutes, writes each part to disk as it finishes and has it written down
 * by the speech-to-text provider from Settings > Voice while recording goes on. Stopping
 * waits for the last parts, saves the meeting as a local meeting transcript (the same store
 * the meeting tools read) and offers to write notes from it in a new session.
 *
 * Everything outside the flow (the pill, files, speech-to-text, the transcript store, tasks)
 * is injected, so it is tested without a microphone.
 */
import type {
  MeetingArtifactSummary,
  MeetingCallAudio,
  MeetingRecorderState,
  MeetingRecorderStatus,
} from "../../../shared/types";
import type { RecordingFiles, RecordingMeta, StoredPart } from "./recording-files";
import type { RecordedPart, RecorderWindowLike } from "./recorder-window";
import { localMeetingTitle, type TranscriptPart } from "./meeting-transcript";

/** Long enough for speech to flow, small enough for any speech-to-text upload limit. */
export const PART_MS = 5 * 60_000;
/** How often the recording so far is saved to disk. */
export const SAVE_EVERY_MS = 15_000;
export const MAX_RECORDING_MS = 3 * 60 * 60_000;
const DONE_VISIBLE_MS = 20_000;
const MESSAGE_VISIBLE_MS = 6_000;
const DISCARD_CONFIRM_MS = 4_000;
const TRANSCRIBE_ATTEMPTS = 2;
/** A recording none of which could be written down is tried again for this long. */
export const KEEP_UNWRITTEN_MS = 7 * 24 * 60 * 60_000;

export const RECORDER_MESSAGES = {
  starting: "Starting…",
  recording: "Recording",
  callAudio: "Microphone and the computer's sound",
  micOnly: "Microphone only",
  callAudioUnavailable: "Microphone only: the computer's sound isn't available",
  callAudioLost: "The computer's sound stopped; still recording the microphone",
  defaultMicrophone: "Your microphone isn't available; recording the system default",
  discardConfirm: "Discard this recording? Click × again.",
  saving: "Writing it down…",
  saved: "Meeting saved",
  savedWithGaps: "Meeting saved; some parts couldn't be written down",
  notesStarted: "Writing notes in a new session",
  noProvider: "Set up speech-to-text in Settings > Voice first.",
  microphoneBlocked:
    "CoWork OS can't use the microphone. Allow it in System Settings > Privacy & Security > Microphone.",
  noMicrophone: "No microphone found.",
  nothingRecorded: "Nothing was recorded.",
  saveFailed: "The meeting couldn't be saved. What was recorded is kept and saved next time.",
  nothingWritten:
    "Speech-to-text failed, so the meeting isn't saved yet. The recording is kept and written down the next time you start the recorder.",
  notesFailed: "Couldn't start the notes session.",
} as const;

export interface MeetingRecorderDeps {
  window: RecorderWindowLike;
  files: Pick<
    RecordingFiles,
    | "create"
    | "updateMeta"
    | "writePart"
    | "writePartial"
    | "writeText"
    | "readAudio"
    | "readMeta"
    | "parts"
    | "leftovers"
    | "remove"
  >;
  microphoneAccess(): Promise<"granted" | "denied">;
  microphoneStatus(): MeetingRecorderStatus["microphone"];
  transcriptionReady(): boolean;
  transcribe(audio: Buffer): Promise<string>;
  /** The setting: record the computer's sound too. */
  wantsCallAudio(): boolean;
  /** Saves the meeting as a local transcript; returns it. */
  saveMeeting(input: {
    sessionId: string;
    title: string;
    startedAt: number;
    endedAt: number;
    callAudio: MeetingCallAudio;
    partMs: number;
    parts: TranscriptPart[];
  }): MeetingArtifactSummary;
  /** Starts a session that writes notes from a saved meeting; returns the session. */
  startNotes(artifact: MeetingArtifactSummary): Promise<{ taskId: string }>;
  getArtifact(id: string): MeetingArtifactSummary | null;
  openTask(taskId: string): void;
  revealArtifact(id: string): void;
  newId(): string;
  now(): number;
  schedule(callback: () => void, ms: number): () => void;
  /** The status changed (for the app's windows). */
  emit(status: MeetingRecorderStatus): void;
  log?(message: string): void;
  partMs?: number;
}

interface Recording {
  sessionId: string;
  startedAt: number;
  callAudio: MeetingCallAudio;
  /** The picked microphone wasn't available at the start, so the system default records. */
  defaultMicrophone?: boolean;
  /** Text by part; undefined while waiting, null when it couldn't be written down. */
  texts: Map<number, string | null>;
  /** Parts waiting to be written down, in order. */
  queue: number[];
  /** Highest part index seen. */
  lastIndex: number;
  working: Promise<void> | null;
}

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : "Error";
}

function microphoneMessage(error?: string): string {
  return error === "NotFoundError" || error === "DevicesNotFoundError"
    ? RECORDER_MESSAGES.noMicrophone
    : RECORDER_MESSAGES.microphoneBlocked;
}

function callAudioSub(callAudio: MeetingCallAudio): string {
  if (callAudio === "on") return RECORDER_MESSAGES.callAudio;
  if (callAudio === "lost") return RECORDER_MESSAGES.callAudioLost;
  if (callAudio === "unavailable") return RECORDER_MESSAGES.callAudioUnavailable;
  return RECORDER_MESSAGES.micOnly;
}

export class MeetingRecorder {
  private state: MeetingRecorderState = "idle";
  private recording: Recording | null = null;
  private lastArtifactId: string | undefined;
  private lastError: string | undefined;
  /** The notes session started from the pill, for its Open button. */
  private notesTaskId: string | null = null;
  private discardArmed = false;
  private cancelSave: (() => void) | null = null;
  private cancelMax: (() => void) | null = null;
  private cancelHide: (() => void) | null = null;
  private cancelDiscard: (() => void) | null = null;
  private recovering: Promise<void> | null = null;
  /** Bumped by every start and discard, so a stale step stops when it resumes. */
  private run = 0;

  constructor(private readonly deps: MeetingRecorderDeps) {}

  private get partMs(): number {
    return this.deps.partMs ?? PART_MS;
  }

  status(): MeetingRecorderStatus {
    const recording = this.recording;
    return {
      state: this.state,
      ...(recording ? { startedAt: recording.startedAt, callAudio: recording.callAudio } : {}),
      parts: recording ? recording.lastIndex + 1 : 0,
      partsWritten: recording
        ? [...recording.texts.values()].filter((text) => text !== undefined).length
        : 0,
      transcriptionReady: this.deps.transcriptionReady(),
      microphone: this.deps.microphoneStatus(),
      ...(this.lastArtifactId ? { lastArtifactId: this.lastArtifactId } : {}),
      ...(this.lastError ? { lastError: this.lastError } : {}),
    };
  }

  get busy(): boolean {
    return this.state !== "idle";
  }

  async start(): Promise<MeetingRecorderStatus> {
    if (this.state !== "idle") return this.status();
    const run = ++this.run;
    this.clearHide();
    this.lastError = undefined;
    this.notesTaskId = null;
    this.setState("starting");

    if (!this.deps.transcriptionReady()) return this.fail(run, RECORDER_MESSAGES.noProvider);
    if ((await this.deps.microphoneAccess()) !== "granted") {
      return this.fail(run, RECORDER_MESSAGES.microphoneBlocked);
    }
    if (run !== this.run) return this.status();

    const wantsCallAudio = this.deps.wantsCallAudio();
    await this.deps.window.show({ state: "starting", message: RECORDER_MESSAGES.starting });
    const started = await this.deps.window.start({
      callAudio: wantsCallAudio,
      partMs: this.partMs,
    });
    if (run !== this.run) {
      await this.deps.window.cancel();
      return this.status();
    }
    if (!started.ok) return this.fail(run, microphoneMessage(started.error));

    const sessionId = this.deps.newId();
    const startedAt = started.startedAt ?? this.deps.now();
    const callAudio: MeetingCallAudio = wantsCallAudio
      ? (started.callAudio ?? "unavailable")
      : "off";
    try {
      this.deps.files.create(sessionId, { startedAt, callAudio, partMs: this.partMs });
    } catch (error) {
      this.deps.log?.(`The recording folder couldn't be made (${errorName(error)})`);
      await this.deps.window.cancel();
      return this.fail(run, RECORDER_MESSAGES.saveFailed);
    }
    this.recording = {
      sessionId,
      startedAt,
      callAudio,
      ...(started.defaultMicrophone ? { defaultMicrophone: true } : {}),
      texts: new Map(),
      queue: [],
      lastIndex: 0,
      working: null,
    };
    this.setState("recording");
    await this.showRecording();
    this.cancelSave = this.deps.schedule(() => void this.saveProgress(run), SAVE_EVERY_MS);
    this.cancelMax = this.deps.schedule(() => void this.stop(), MAX_RECORDING_MS);
    return this.status();
  }

  /** Stop and save. Waits until the meeting is written down and saved. */
  async stop(): Promise<MeetingRecorderStatus> {
    const recording = this.recording;
    if (this.state !== "recording" || !recording) return this.status();
    const run = this.run;
    this.clearTimers();
    this.discardArmed = false;
    this.setState("saving");
    await this.showSaving();

    const final = await this.deps.window.stop();
    if (run !== this.run) return this.status();
    if (final.callAudio) this.noteCallAudio(final.callAudio);
    this.storeParts(final.parts);
    const endedAt = this.deps.now();
    this.safely(() => this.deps.files.updateMeta(recording.sessionId, { endedAt }));
    await this.drain(recording);
    if (run !== this.run) return this.status();
    return this.save(run, recording, endedAt);
  }

  /** The pill's ×: the first click asks, the second discards everything recorded. */
  async discard(): Promise<void> {
    const recording = this.recording;
    if (this.state !== "recording" || !recording) return;
    if (!this.discardArmed) {
      this.discardArmed = true;
      await this.deps.window.show({
        state: "recording",
        message: RECORDER_MESSAGES.discardConfirm,
        buttons: ["stop", "discard"],
      });
      this.cancelDiscard?.();
      this.cancelDiscard = this.deps.schedule(() => {
        if (!this.discardArmed || this.recording !== recording) return;
        this.discardArmed = false;
        void this.showRecording();
      }, DISCARD_CONFIRM_MS);
      return;
    }
    this.run += 1;
    this.clearTimers();
    this.discardArmed = false;
    this.recording = null;
    await this.deps.window.cancel();
    this.safely(() => this.deps.files.remove(recording.sessionId));
    this.deps.log?.("Meeting recording discarded");
    this.setState("idle");
    this.deps.window.hide();
  }

  /** "Write notes" on the pill or in Settings: a new session that writes notes from it. */
  async writeNotes(artifactId?: string): Promise<{ taskId: string } | null> {
    const id = artifactId ?? this.lastArtifactId;
    const artifact = id ? this.deps.getArtifact(id) : null;
    if (!artifact || artifact.provider !== "local") return null;
    try {
      const started = await this.deps.startNotes(artifact);
      if (!artifactId) {
        this.notesTaskId = started.taskId;
        await this.deps.window.show({
          state: "done",
          message: RECORDER_MESSAGES.notesStarted,
          buttons: ["open", "close"],
        });
        this.hideLater(DONE_VISIBLE_MS);
      }
      return started;
    } catch (error) {
      this.deps.log?.(`The notes session couldn't start (${errorName(error)})`);
      if (!artifactId) {
        await this.deps.window.show({
          state: "error",
          message: RECORDER_MESSAGES.notesFailed,
          buttons: ["close"],
        });
        this.hideLater(MESSAGE_VISIBLE_MS);
      }
      throw error;
    }
  }

  /** The pill's buttons. */
  async onAction(action: string): Promise<void> {
    if (action === "stop") await this.stop();
    else if (action === "discard") await this.discard();
    else if (action === "notes") await this.writeNotes().catch(() => undefined);
    else if (action === "show" && this.lastArtifactId) {
      this.deps.revealArtifact(this.lastArtifactId);
    } else if (action === "open" && this.notesTaskId) {
      this.deps.openTask(this.notesTaskId);
      this.closePill();
    } else if (action === "close") this.closePill();
  }

  /**
   * Recordings left by an earlier run (the app quit or crashed while recording): write
   * down what isn't yet and save them, titled as recovered. Needs a speech-to-text provider;
   * without one they wait for a later start.
   */
  recoverLeftovers(): Promise<void> {
    if (this.recovering) return this.recovering;
    if (!this.deps.transcriptionReady()) return Promise.resolve();
    this.recovering = (async () => {
      const leftovers = this.deps.files.leftovers(this.recording?.sessionId ?? null);
      for (const leftover of leftovers) {
        try {
          await this.recoverOne(leftover.sessionId, leftover.meta, leftover.parts);
        } catch (error) {
          this.deps.log?.(`A recording couldn't be recovered (${errorName(error)})`);
        }
      }
    })().finally(() => {
      this.recovering = null;
    });
    return this.recovering;
  }

  /**
   * The pill's page went away (it crashed or was closed) while recording: nothing is being
   * recorded any more, so save what is on disk rather than show a recording that isn't.
   */
  async windowGone(): Promise<void> {
    const recording = this.recording;
    if (this.state !== "recording" || !recording) return;
    const run = this.run;
    this.clearTimers();
    this.discardArmed = false;
    this.deps.log?.("The recorder's page went away; saving what was recorded");
    this.setState("saving");
    const endedAt = this.deps.now();
    this.safely(() => this.deps.files.updateMeta(recording.sessionId, { endedAt }));
    await this.drain(recording);
    if (run !== this.run) return;
    await this.save(run, recording, endedAt);
  }

  /** The app is quitting: stop recording but keep what was recorded, to save next time. */
  async shutdown(): Promise<void> {
    const recording = this.recording;
    this.clearTimers();
    if (!recording || this.state !== "recording") return;
    try {
      const final = await this.deps.window.stop();
      this.storeParts(final.parts);
      this.safely(() =>
        this.deps.files.updateMeta(recording.sessionId, { endedAt: this.deps.now() }),
      );
    } catch {
      // What was saved every few seconds is still on disk.
    }
  }

  // ---- Recording ----

  private async saveProgress(run: number): Promise<void> {
    const recording = this.recording;
    if (run !== this.run || this.state !== "recording" || !recording) return;
    try {
      const taken = await this.deps.window.take();
      if (run !== this.run || this.recording !== recording) return;
      if (taken.callAudio) this.noteCallAudio(taken.callAudio);
      this.storeParts(taken.parts);
      if (taken.partial && taken.partial.index > recording.lastIndex) {
        recording.lastIndex = taken.partial.index;
      }
      if (taken.partial) {
        const partial = taken.partial;
        this.safely(() =>
          this.deps.files.writePartial(recording.sessionId, partial.index, partial.bytes),
        );
      }
    } catch (error) {
      this.deps.log?.(`Saving the recording so far failed (${errorName(error)})`);
    }
    if (run === this.run && this.state === "recording") {
      this.cancelSave = this.deps.schedule(() => void this.saveProgress(run), SAVE_EVERY_MS);
    }
  }

  private noteCallAudio(callAudio: MeetingCallAudio): void {
    const recording = this.recording;
    if (!recording || recording.callAudio !== "on" || callAudio !== "lost") return;
    recording.callAudio = "lost";
    this.safely(() => this.deps.files.updateMeta(recording.sessionId, { callAudio: "lost" }));
    this.emit();
    if (this.state === "recording" && !this.discardArmed) void this.showRecording();
  }

  /** Finished parts: to disk, then in line to be written down. */
  private storeParts(parts: RecordedPart[]): void {
    const recording = this.recording;
    if (!recording) return;
    for (const part of [...parts].sort((a, b) => a.index - b.index)) {
      if (recording.texts.has(part.index) || recording.queue.includes(part.index)) continue;
      recording.lastIndex = Math.max(recording.lastIndex, part.index);
      try {
        this.deps.files.writePart(recording.sessionId, part.index, part.bytes);
      } catch (error) {
        this.deps.log?.(`A recorded part couldn't be saved (${errorName(error)})`);
        continue;
      }
      recording.queue.push(part.index);
    }
    this.emit();
    this.pump(recording);
  }

  /** Writes down queued parts one at a time, in order. */
  private pump(recording: Recording): void {
    if (recording.working || recording.queue.length === 0) return;
    recording.working = (async () => {
      while (recording.queue.length > 0) {
        const index = recording.queue[0];
        const text = await this.transcribePart(recording.sessionId, index);
        recording.queue.shift();
        recording.texts.set(index, text);
        this.emit();
        if (this.state === "saving" && this.recording === recording) await this.showSaving();
      }
    })().finally(() => {
      recording.working = null;
    });
  }

  private async drain(recording: Recording): Promise<void> {
    this.pump(recording);
    while (recording.working) await recording.working;
  }

  /** One part to text; the text is kept on disk and the audio dropped. Null on failure. */
  private async transcribePart(
    sessionId: string,
    index: number,
    audioPath?: string,
  ): Promise<string | null> {
    const path =
      audioPath ?? this.deps.files.parts(sessionId).find((part) => part.index === index)?.audioPath;
    const audio = path ? this.deps.files.readAudio(path) : null;
    if (!audio) return null;
    for (let attempt = 1; attempt <= TRANSCRIBE_ATTEMPTS; attempt += 1) {
      try {
        const text = (await this.deps.transcribe(audio)).trim();
        this.safely(() => this.deps.files.writeText(sessionId, index, text));
        return text;
      } catch (error) {
        // The provider's message can carry request details, so only the error's kind.
        this.deps.log?.(
          `Writing down part ${index + 1} failed (${errorName(error)}), attempt ${attempt}`,
        );
      }
    }
    return null;
  }

  // ---- Saving ----

  private async save(
    run: number,
    recording: Recording,
    endedAt: number,
  ): Promise<MeetingRecorderStatus> {
    // A part only saved as it was being recorded (the last one, if the recorder couldn't
    // finish it) still gets written down.
    for (const part of this.deps.files.parts(recording.sessionId)) {
      if (part.text === undefined && part.audioPath && !recording.texts.has(part.index)) {
        recording.texts.set(
          part.index,
          await this.transcribePart(recording.sessionId, part.index, part.audioPath),
        );
      }
    }
    if (run !== this.run) return this.status();
    const stored = this.deps.files.parts(recording.sessionId);
    if (stored.length === 0) {
      this.safely(() => this.deps.files.remove(recording.sessionId));
      this.recording = null;
      return this.fail(run, RECORDER_MESSAGES.nothingRecorded);
    }
    if (stored.every((part) => part.text === undefined)) {
      // Speech-to-text is likely down: keep the audio for the next start instead of saving
      // a meeting with nothing in it.
      this.recording = null;
      return this.fail(run, RECORDER_MESSAGES.nothingWritten);
    }
    let artifact: MeetingArtifactSummary;
    try {
      artifact = this.saveFromDisk(recording.sessionId, {
        startedAt: recording.startedAt,
        endedAt,
        callAudio: recording.callAudio,
        partMs: this.partMs,
      });
    } catch (error) {
      this.deps.log?.(`The meeting couldn't be saved (${errorName(error)})`);
      // Left on disk: the next start saves it as recovered.
      this.recording = null;
      return this.fail(run, RECORDER_MESSAGES.saveFailed);
    }
    this.recording = null;
    this.lastArtifactId = artifact.id;
    this.setState("idle");
    const gaps = stored.some((part) => part.text === undefined);
    await this.deps.window.show({
      state: "done",
      message: gaps ? RECORDER_MESSAGES.savedWithGaps : RECORDER_MESSAGES.saved,
      sub: artifact.title,
      buttons: ["notes", "show", "close"],
    });
    this.hideLater(DONE_VISIBLE_MS);
    return this.status();
  }

  /**
   * The transcript from what is on disk, saved; then the recording's folder is cleared,
   * except the audio of parts that couldn't be written down. Nothing is cleared if saving
   * fails, so the next start can save it.
   */
  private saveFromDisk(
    sessionId: string,
    meta: RecordingMeta & { endedAt: number },
    recovered = false,
  ): MeetingArtifactSummary {
    // A part that couldn't be written down is marked as a gap; its audio goes with the rest.
    const parts: TranscriptPart[] = this.deps.files
      .parts(sessionId)
      .map((part) =>
        part.text !== undefined ? { index: part.index, text: part.text } : { index: part.index },
      );
    const artifact = this.deps.saveMeeting({
      sessionId,
      title: localMeetingTitle(meta.startedAt, recovered),
      startedAt: meta.startedAt,
      endedAt: meta.endedAt,
      callAudio: meta.callAudio,
      partMs: meta.partMs,
      parts,
    });
    this.safely(() => this.deps.files.remove(sessionId));
    return artifact;
  }

  private async recoverOne(
    sessionId: string,
    meta: RecordingMeta,
    parts: StoredPart[],
  ): Promise<void> {
    for (const part of parts) {
      if (part.text !== undefined || !part.audioPath) continue;
      await this.transcribePart(sessionId, part.index, part.audioPath);
    }
    if (this.deps.files.parts(sessionId).every((part) => part.text === undefined)) {
      // Still nothing written down: try again next time, for a week at most.
      if (this.deps.now() - meta.startedAt > KEEP_UNWRITTEN_MS) {
        this.safely(() => this.deps.files.remove(sessionId));
        this.deps.log?.("A recording that couldn't be written down for a week was removed");
      }
      return;
    }
    const last = parts.at(-1)?.index ?? 0;
    const endedAt = meta.endedAt ?? meta.startedAt + (last + 1) * meta.partMs;
    const artifact = this.saveFromDisk(sessionId, { ...meta, endedAt }, true);
    this.deps.log?.("A recording from an earlier run was saved");
    this.lastArtifactId ??= artifact.id;
    this.emit();
  }

  // ---- The pill and status ----

  private async showRecording(): Promise<void> {
    const recording = this.recording;
    if (!recording) return;
    await this.deps.window.show({
      state: "recording",
      message: RECORDER_MESSAGES.recording,
      sub:
        recording.defaultMicrophone && recording.callAudio !== "lost"
          ? RECORDER_MESSAGES.defaultMicrophone
          : callAudioSub(recording.callAudio),
      buttons: ["stop", "discard"],
    });
  }

  private async showSaving(): Promise<void> {
    const recording = this.recording;
    if (!recording) return;
    const total = recording.lastIndex + 1;
    const written = [...recording.texts.values()].length;
    await this.deps.window.show({
      state: "saving",
      message: RECORDER_MESSAGES.saving,
      sub: total > 1 ? `${Math.min(written, total)} of ${total} parts` : "",
    });
  }

  private async fail(run: number, message: string): Promise<MeetingRecorderStatus> {
    if (run !== this.run) return this.status();
    this.lastError = message;
    this.setState("idle");
    await this.deps.window.show({ state: "error", message, buttons: ["close"] });
    this.hideLater(MESSAGE_VISIBLE_MS);
    return this.status();
  }

  private closePill(): void {
    this.clearHide();
    if (this.state === "idle") this.deps.window.hide();
  }

  private hideLater(ms: number): void {
    this.clearHide();
    const run = this.run;
    this.cancelHide = this.deps.schedule(() => {
      if (run === this.run && this.state === "idle") this.deps.window.hide();
    }, ms);
  }

  private setState(state: MeetingRecorderState): void {
    this.state = state;
    this.emit();
  }

  private emit(): void {
    this.deps.emit(this.status());
  }

  private clearTimers(): void {
    this.cancelSave?.();
    this.cancelMax?.();
    this.cancelDiscard?.();
    this.cancelSave = this.cancelMax = this.cancelDiscard = null;
  }

  private clearHide(): void {
    this.cancelHide?.();
    this.cancelHide = null;
  }

  private safely(step: () => void): void {
    try {
      step();
    } catch (error) {
      this.deps.log?.(`A recording file step failed (${errorName(error)})`);
    }
  }
}
