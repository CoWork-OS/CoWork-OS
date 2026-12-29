import type { ChildProcessWithoutNullStreams } from "node:child_process";
import type { PhoneInput, PhoneInputResult } from "../../shared/phone-screen";
import { createLogger } from "../utils/logger";
import { AndroidInput, type ScreenSize } from "./android-input";
import { AndroidShell } from "./android-shell";
import { H264Frames, type H264Frame } from "./h264-frames";
import type { PhoneStream, StreamEnd, StreamListener } from "./phone-stream";
import { killPhoneProcess, runPhoneTool, startPhoneTool } from "./phone-tools";

const logger = createLogger("PhoneScreen");

/** The longer side of the recording. Phones encode this in real time, and it is sharp enough. */
const LONG_SIDE = 1600;
const SMALLER_SIDE = 1280;
const BIT_RATE = "8M";
/** After this silence the last picture counts as complete. Longer once that was wrong. */
const SILENCE_MS = 8;
const MAX_SILENCE_MS = 200;
/** Pictures the window may be behind before the recording starts again with the newest. */
const MAX_BEHIND = 120;
const TURN_CHECK_MS = 700;
const MAX_FAILURES = 3;
const FAILURES_WITHIN_MS = 15_000;
/** The most time that lifting a finger may take when the screen closes. */
const LIFT_MS = 1_000;
const WAKE_UP = "input keyevent 224";

/** What the phone can do, asked in one go. The `input` and `screenrecord` help texts say it. */
const ABOUT_SCREEN = [
  "input 2>&1 | grep -c motionevent",
  "screenrecord --help 2>&1 | grep -c 'remove the time limit'",
  "dumpsys window displays 2>/dev/null | grep -m1 cur=",
].join("\n");
const SIZE = "dumpsys window displays 2>/dev/null | grep -m1 cur=";

export function parseScreenSize(output: string): ScreenSize | undefined {
  const match = /\bcur=(\d{2,5})x(\d{2,5})\b/.exec(output);
  return match ? { width: Number(match[1]), height: Number(match[2]) } : undefined;
}

/** A size encoders take: the width in steps of 16, and the height that keeps the proportions. */
export function recordingSize({ width, height }: ScreenSize, longSide: number): string {
  const scale = Math.min(1, longSide / Math.max(width, height));
  const wide = Math.max(16, Math.round((width * scale) / 16) * 16);
  return `${wide}x${Math.max(16, Math.round((wide * height) / width / 2) * 2)}`;
}

/**
 * Records the screen to standard output. The recording belongs to this connection: the phone ends
 * it when adb is stopped, and the part in brackets ends it when CoWork dies and adb lives on.
 */
export function recordCommand(size: string | undefined, unlimited: boolean): string {
  const record = [
    "exec screenrecord --output-format=h264",
    ...(unlimited ? ["--time-limit 0"] : []),
    `--bit-rate ${BIT_RATE}`,
    ...(size ? [`--size ${size}`] : []),
    "- </dev/null",
  ].join(" ");
  return `exec 3<&0; (cat <&3 >/dev/null; kill -INT $$) >/dev/null 2>&1 & exec 3<&-; ${record}`;
}

export interface AndroidStreamOptions {
  adb: string;
  serial: string;
  /** An emulator, whose settings CoWork may change to turn it. */
  emulator: boolean;
  /** Turns the screen on first, as a sleeping phone only shows black. */
  wake: boolean;
}

/** An Android screen as the phone's own video recording, sent while it is being made. */
export class AndroidStream implements PhoneStream {
  private readonly shell: AndroidShell;
  private keys?: AndroidInput;
  private size?: ScreenSize;
  private unlimited = false;
  private recording?: ChildProcessWithoutNullStreams;
  private frameId = 0;
  private waiting: number[] = [];
  private behind = false;
  private failures: number[] = [];
  private silence = SILENCE_MS;
  private changed = false;
  private turnTimer?: ReturnType<typeof setInterval>;
  /** Whether the emulator turned by itself before CoWork held it on its side. */
  private turnedItself = "1";
  private over = false;

  constructor(
    private readonly options: AndroidStreamOptions,
    private readonly listener: StreamListener,
  ) {
    this.shell = new AndroidShell(options.adb, options.serial, (reason) => {
      if (/-T|PTY/.test(reason)) this.fail("This needs Android 7 or newer.");
      else this.end({ kind: "lost" });
    });
    void this.start();
  }

  drawn(frameId: number, failed: boolean): void {
    this.waiting = this.waiting.filter((id) => id > frameId);
    if (failed) {
      if (this.failedTooOften()) this.fail("This computer could not read the video.");
      else this.record();
    } else if (this.behind) {
      this.record();
    }
  }

  /** The recording keeps its size: a new one would start with a pause. */
  resize(): void {}

  async input(input: PhoneInput): Promise<PhoneInputResult> {
    if (input.kind === "button" && input.button === "turn") {
      if (this.options.emulator) await this.turn();
      return {};
    }
    return (await this.keys?.send(input)) ?? {};
  }

  async picture(): Promise<Buffer> {
    const { adb, serial } = this.options;
    const printed = await runPhoneTool(adb, ["-s", serial, "exec-out", "screencap", "-p"]);
    // Phones with two screens print a warning first.
    const start = printed.indexOf(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    if (start < 0) throw new Error("The phone gave no picture. Try again.");
    return printed.subarray(start);
  }

  stop(): void {
    this.over = true;
    clearInterval(this.turnTimer);
    this.stopRecording();
    const lifted = this.keys?.lift();
    if (!lifted) return this.shell.close();
    // The phone would go on seeing a finger that never lifts.
    const close = () => {
      clearTimeout(timer);
      this.shell.close();
    };
    const timer = setTimeout(close, LIFT_MS);
    lifted.then(close, close);
  }

  private end(end: StreamEnd): void {
    if (this.over) return;
    this.stop();
    this.listener.ended(end);
  }

  private fail(detail: string): void {
    this.end({ kind: "failed", reason: "stream", detail });
  }

  private failedTooOften(): boolean {
    const now = Date.now();
    this.failures = [...this.failures.filter((at) => now - at < FAILURES_WITHIN_MS), now];
    return this.failures.length > MAX_FAILURES;
  }

  private async start(): Promise<void> {
    try {
      if (this.options.wake) await this.shell.run(WAKE_UP);
      const [fingers, unlimited, size] = (await this.shell.run(ABOUT_SCREEN)).split("\n");
      this.unlimited = Number(unlimited) > 0;
      this.size = parseScreenSize(size ?? "");
      if (!this.size) return this.fail("The phone did not say how large its screen is.");
      this.keys = new AndroidInput(this.shell, () => this.size!, Number(fingers) > 0);
      this.turnTimer = setInterval(() => void this.checkTurn(), TURN_CHECK_MS);
      this.record();
    } catch {
      // The shell closed, which has ended the stream already.
    }
  }

  private stopRecording(): void {
    const recording = this.recording;
    this.recording = undefined;
    this.waiting = [];
    this.behind = false;
    if (recording) killPhoneProcess(recording);
  }

  /** Starts a new recording in place of the last one. `attempt` counts sizes the phone refused. */
  private record(attempt = 0): void {
    if (this.over || !this.size) return;
    this.stopRecording();
    const size =
      attempt < 2 ? recordingSize(this.size, attempt ? SMALLER_SIDE : LONG_SIDE) : undefined;
    const { adb, serial } = this.options;
    const child = startPhoneTool(adb, [
      "-s",
      serial,
      "shell",
      "-T",
      recordCommand(size, this.unlimited),
    ]);
    this.recording = child;
    const frames = new H264Frames();
    let silent: ReturnType<typeof setTimeout> | undefined;
    let sent = false;
    let errors = "";
    const send = (ready: H264Frame[]) => {
      for (const frame of ready) {
        if (!sent && !frame.codec) continue;
        sent = true;
        this.send(frame);
      }
    };
    child.stdout.on("data", (chunk: Buffer) => {
      if (this.recording !== child) return;
      clearTimeout(silent);
      send(frames.push(chunk));
      if (this.recording !== child) return;
      if (frames.cut) {
        this.silence = Math.min(MAX_SILENCE_MS, this.silence * 4);
        logger.debug(`A picture came in two parts; waiting ${this.silence} ms from now on.`);
        return this.record();
      }
      if (frames.waiting) silent = setTimeout(() => send(frames.flush()), this.silence);
    });
    child.stderr.on("data", (chunk: Buffer) => {
      errors = (errors + chunk.toString()).slice(-1000);
    });
    child.on("error", () => {});
    child.on("close", () => {
      clearTimeout(silent);
      if (this.recording !== child) return;
      this.recording = undefined;
      // Older phones stop after three minutes, and some when they turn. Then it just goes on.
      if (sent) return this.failedTooOften() ? this.fail(errors.trim()) : this.record();
      if (attempt < 2) return this.record(attempt + 1);
      // The shell tells a phone that is gone from one that can't record.
      this.shell.run("true").then(
        () => this.fail(errors.trim()),
        () => {},
      );
    });
  }

  private send({ key, codec, data }: H264Frame): void {
    this.changed = true;
    if (this.behind) return;
    if (this.waiting.length >= MAX_BEHIND) {
      // Leaving pictures out would break the ones after them. Start again once the window is back.
      this.stopRecording();
      this.behind = true;
      return;
    }
    this.frameId += 1;
    this.waiting.push(this.frameId);
    this.listener.frame({ id: this.frameId, kind: "h264", key, ...(codec ? { codec } : {}), data });
  }

  /** A recording keeps the shape it began with, so a phone that was turned needs a new one. */
  private async checkTurn(): Promise<void> {
    if (!this.changed) return;
    this.changed = false;
    const size = parseScreenSize(await this.shell.run(SIZE).catch(() => ""));
    if (!size || !this.size || this.over) return;
    if (size.width === this.size.width && size.height === this.size.height) return;
    this.size = size;
    this.record();
  }

  private async turn(): Promise<void> {
    const setting = (name: string) => `settings get system ${name}`;
    const [automatic, rotation] = (
      await this.shell.run(`${setting("accelerometer_rotation")}\n${setting("user_rotation")}`)
    ).split("\n");
    const onItsSide = automatic === "0" && rotation === "1";
    if (!onItsSide && /^[01]$/.test(automatic)) this.turnedItself = automatic;
    await this.shell.run(
      onItsSide
        ? `settings put system user_rotation 0\nsettings put system accelerometer_rotation ${this.turnedItself}`
        : "settings put system accelerometer_rotation 0\nsettings put system user_rotation 1",
    );
    this.changed = true;
  }
}
