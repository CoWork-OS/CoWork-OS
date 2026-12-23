/**
 * Energy voice activity detector for PCM16 mono audio.
 *
 * Audio is cut into fixed frames (20 ms by default). A frame is voiced when its
 * RMS is above max(minThreshold, noiseFloor * noiseMultiplier); the noise floor
 * follows quiet frames quickly downward and slowly upward. A turn starts once
 * minSpeechMs of voiced audio accumulated (so clicks don't count as speech) and
 * ends after silenceMs of unvoiced audio or at maxUtteranceMs.
 */

export interface EnergyVadOptions {
  sampleRate?: number;
  frameMs?: number;
  minSpeechMs?: number;
  silenceMs?: number;
  preRollMs?: number;
  maxUtteranceMs?: number;
  /** Lowest RMS (in PCM16 units) that can count as speech. */
  minThreshold?: number;
  noiseMultiplier?: number;
}

export type EnergyVadEvent =
  /** audio = pre-roll plus the onset that confirmed speech. */
  | { type: "speech_start"; audio: Buffer }
  /** One frame of audio inside a confirmed utterance. */
  | { type: "speech_audio"; audio: Buffer }
  /** audio = the whole utterance including pre-roll and trailing silence. */
  | { type: "speech_end"; audio: Buffer; speechMs: number };

type State = "silence" | "onset" | "speech";

export class EnergyVad {
  private readonly frameBytes: number;
  private readonly frameMs: number;
  private readonly minSpeechFrames: number;
  private readonly silenceFrames: number;
  private readonly preRollFrames: number;
  private readonly maxFrames: number;
  private readonly minThreshold: number;
  private readonly noiseMultiplier: number;
  private remainder = Buffer.alloc(0);
  private state: State = "silence";
  private noiseFloor: number;
  private preRoll: Buffer[] = [];
  private onset: Buffer[] = [];
  private onsetVoiced = 0;
  private onsetQuiet = 0;
  private utterance: Buffer[] = [];
  private voicedFrames = 0;
  private quietRun = 0;

  constructor(options: EnergyVadOptions = {}) {
    const sampleRate = options.sampleRate ?? 16000;
    this.frameMs = options.frameMs ?? 20;
    this.frameBytes = Math.round((sampleRate * this.frameMs) / 1000) * 2;
    const frames = (ms: number) => Math.max(1, Math.ceil(ms / this.frameMs));
    this.minSpeechFrames = frames(options.minSpeechMs ?? 200);
    this.silenceFrames = frames(options.silenceMs ?? 700);
    this.preRollFrames = Math.floor((options.preRollMs ?? 300) / this.frameMs);
    this.maxFrames = frames(options.maxUtteranceMs ?? 30_000);
    this.minThreshold = options.minThreshold ?? 500;
    this.noiseMultiplier = options.noiseMultiplier ?? 3;
    this.noiseFloor = this.minThreshold / this.noiseMultiplier;
  }

  get inSpeech(): boolean {
    return this.state === "speech";
  }

  /** Feed PCM16 audio; returns the events it completed. */
  push(pcm: Buffer): EnergyVadEvent[] {
    const events: EnergyVadEvent[] = [];
    let data = this.remainder.length ? Buffer.concat([this.remainder, pcm]) : pcm;
    while (data.length >= this.frameBytes) {
      const frame = Buffer.from(data.subarray(0, this.frameBytes));
      data = data.subarray(this.frameBytes);
      this.frame(frame, events);
    }
    this.remainder = Buffer.from(data);
    return events;
  }

  /** Drop any partial utterance without emitting events. */
  reset(): void {
    this.remainder = Buffer.alloc(0);
    this.state = "silence";
    this.preRoll = [];
    this.onset = [];
    this.utterance = [];
    this.onsetVoiced = 0;
    this.onsetQuiet = 0;
    this.voicedFrames = 0;
    this.quietRun = 0;
  }

  private frame(frame: Buffer, events: EnergyVadEvent[]): void {
    const level = rms(frame);
    const threshold = Math.max(this.minThreshold, this.noiseFloor * this.noiseMultiplier);
    const voiced = level >= threshold;
    if (this.state !== "speech") this.adaptNoise(level, voiced);

    if (this.state === "silence") {
      if (voiced) {
        this.state = "onset";
        this.onset = [frame];
        this.onsetVoiced = 1;
        this.onsetQuiet = 0;
        this.maybeConfirm(events);
      } else this.remember(frame);
      return;
    }

    if (this.state === "onset") {
      this.onset.push(frame);
      if (voiced) {
        this.onsetVoiced++;
        this.onsetQuiet = 0;
        this.maybeConfirm(events);
      } else if (++this.onsetQuiet * this.frameMs >= 100) {
        // A short blip, not speech: fold it back into the pre-roll.
        for (const f of this.onset) this.remember(f);
        this.onset = [];
        this.state = "silence";
      }
      return;
    }

    this.utterance.push(frame);
    events.push({ type: "speech_audio", audio: frame });
    if (voiced) {
      this.voicedFrames++;
      this.quietRun = 0;
    } else this.quietRun++;
    if (this.quietRun >= this.silenceFrames || this.utterance.length >= this.maxFrames) {
      events.push({
        type: "speech_end",
        audio: Buffer.concat(this.utterance),
        speechMs: this.voicedFrames * this.frameMs,
      });
      this.utterance = [];
      this.preRoll = [];
      this.voicedFrames = 0;
      this.quietRun = 0;
      this.state = "silence";
    }
  }

  private maybeConfirm(events: EnergyVadEvent[]): void {
    if (this.onsetVoiced < this.minSpeechFrames) return;
    const start = Buffer.concat([...this.preRoll, ...this.onset]);
    this.utterance = [start];
    this.voicedFrames = this.onsetVoiced;
    this.quietRun = 0;
    this.preRoll = [];
    this.onset = [];
    this.state = "speech";
    events.push({ type: "speech_start", audio: start });
  }

  private remember(frame: Buffer): void {
    if (this.preRollFrames <= 0) return;
    this.preRoll.push(frame);
    if (this.preRoll.length > this.preRollFrames) this.preRoll.shift();
  }

  private adaptNoise(level: number, voiced: boolean): void {
    if (level < this.noiseFloor) this.noiseFloor += (level - this.noiseFloor) * 0.2;
    else if (!voiced) this.noiseFloor += (level - this.noiseFloor) * 0.02;
    else this.noiseFloor += (level - this.noiseFloor) * 0.002;
  }
}

function rms(frame: Buffer): number {
  let sum = 0;
  const samples = frame.length / 2;
  for (let i = 0; i < frame.length; i += 2) {
    const sample = frame.readInt16LE(i);
    sum += sample * sample;
  }
  return Math.sqrt(sum / samples);
}
