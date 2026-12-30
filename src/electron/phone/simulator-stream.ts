import type { ChildProcessWithoutNullStreams } from "node:child_process";
import type {
  PhoneInput,
  PhoneInputResult,
  PhoneOrientation,
  PhonePoint,
} from "../../shared/phone-screen";
import { createLogger } from "../utils/logger";
import type { PhoneStream, StreamEnd, StreamListener } from "./phone-stream";
import { killPhoneProcess, runPhoneTool, startPhoneTool } from "./phone-tools";
import { COMMAND_V, keysFor, SIMULATOR_KEYS, type SimulatorKey } from "./simulator-keys";
import { ViewerMessages, type ViewerMessage } from "./viewer-messages";

const logger = createLogger("PhoneScreen");

/** Pictures on their way at once: one is drawn while the next is made. */
const FRAMES_AHEAD = 2;
const PICTURE_TIMEOUT_MS = 15_000;
/** What the viewer gets to lift a finger when the screen closes. */
const LIFT_MS = 150;
/** Pasting is faster than typing for more than this. */
const MAX_TYPED = 40;

export interface SimulatorStreamOptions {
  /** The program from `simulatorViewer`. */
  viewer: string;
  xcode: string;
  simctl: string;
  udid: string;
  side: number;
}

/** A simulator's screen through the viewer program, which sends a picture only when asked. */
export class SimulatorStream implements PhoneStream {
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly messages = new ViewerMessages();
  private frameId = 0;
  private waiting: number[] = [];
  private pictures: Array<(png: Buffer | null) => void> = [];
  private typing: Promise<unknown> = Promise.resolve();
  private readonly canceled = new AbortController();
  /** The fingers that are on the screen now. */
  private pressed?: PhonePoint[];
  private over = false;

  constructor(
    private readonly options: SimulatorStreamOptions,
    private readonly listener: StreamListener,
  ) {
    this.child = startPhoneTool(options.viewer, [options.xcode, options.udid]);
    this.child.stdout.on("data", (chunk: Buffer) => this.read(chunk));
    let errors = "";
    this.child.stderr.on("data", (chunk: Buffer) => {
      errors = (errors + chunk.toString()).slice(-1000);
    });
    this.child.on("error", (error) =>
      this.end({ kind: "failed", reason: "viewer", detail: error.message }),
    );
    this.child.on("close", (code, signal) => {
      if (!this.over && errors) logger.warn(`Simulator viewer: ${errors.trim()}`);
      this.end({ kind: "failed", reason: "viewer", detail: `It ended with ${signal ?? code}.` });
    });
    this.resize(options.side);
    for (let i = 0; i < FRAMES_AHEAD; i += 1) this.order({ do: "frame" });
  }

  drawn(frameId: number): void {
    const left = this.waiting.filter((id) => id > frameId);
    for (let i = left.length; i < this.waiting.length; i += 1) this.order({ do: "frame" });
    this.waiting = left;
  }

  resize(side: number): void {
    this.order({ do: "size", side });
  }

  async input(input: PhoneInput): Promise<PhoneInputResult> {
    if (input.kind === "touch") {
      this.pressed = input.phase === "up" ? undefined : input.points;
      this.order({ do: "touch", phase: input.phase, points: input.points });
    } else if (input.kind === "key") {
      await this.inTurn(() => this.press([SIMULATOR_KEYS[input.key]]));
    } else if (input.kind === "text") {
      await this.inTurn(() => this.type(input.text));
    } else if (input.button === "turn") {
      this.order({ do: "turn" });
    } else if (input.button === "home" || input.button === "lock") {
      this.order({ do: "button", name: input.button });
    }
    return {};
  }

  picture(): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      if (this.over) return reject(new Error("This phone is no longer shown."));
      const timer = setTimeout(() => answer(null), PICTURE_TIMEOUT_MS);
      const answer = (png: Buffer | null) => {
        clearTimeout(timer);
        this.pictures = this.pictures.filter((one) => one !== answer);
        if (png?.length) resolve(png);
        else reject(new Error("The simulator gave no picture. Try again."));
      };
      this.pictures.push(answer);
      this.order({ do: "picture" });
    });
  }

  stop(): void {
    if (this.over) return;
    // The phone would go on seeing a finger that never lifts.
    const { pressed } = this;
    if (pressed) this.order({ do: "touch", phase: "up", points: pressed });
    this.over = true;
    this.canceled.abort();
    for (const answer of this.pictures) answer(null);
    if (pressed) setTimeout(() => killPhoneProcess(this.child), LIFT_MS);
    else killPhoneProcess(this.child);
  }

  private end(end: StreamEnd): void {
    if (this.over) return;
    this.stop();
    this.listener.ended(end);
  }

  private order(order: Record<string, unknown>): void {
    if (!this.over && this.child.stdin.writable)
      this.child.stdin.write(`${JSON.stringify(order)}\n`);
  }

  /** What is typed arrives in the order it was typed, also when a part takes longer. */
  private inTurn(step: () => unknown): Promise<unknown> {
    const next = this.typing.then(step);
    this.typing = next.catch(() => {});
    return next;
  }

  private press(keys: SimulatorKey[]): void {
    this.order({ do: "keys", keys });
  }

  private async type(text: string): Promise<void> {
    const keys = [...text].length <= MAX_TYPED ? keysFor(text) : undefined;
    if (keys) return this.press(keys);
    // The simulator's own clipboard, not the one of this computer.
    await runPhoneTool(this.options.simctl, ["pbcopy", this.options.udid], {
      input: text,
      signal: this.canceled.signal,
    });
    this.press([COMMAND_V]);
  }

  private read(chunk: Buffer): void {
    if (this.over) return;
    try {
      for (const message of this.messages.push(chunk)) this.take(message);
    } catch (error) {
      this.end({ kind: "failed", reason: "viewer", detail: String(error) });
    }
  }

  private take({ kind, content }: ViewerMessage): void {
    if (kind === "f") {
      const orientation = content[0];
      this.frameId += 1;
      this.waiting.push(this.frameId);
      this.listener.frame({
        id: this.frameId,
        kind: "jpeg",
        orientation: (orientation >= 1 && orientation <= 4 ? orientation : 1) as PhoneOrientation,
        data: content.subarray(1),
      });
    } else if (kind === "p") {
      this.pictures[0]?.(Buffer.from(content));
    } else if (kind === "e") {
      const event = JSON.parse(content.toString("utf8")) as Record<string, unknown>;
      if (event.event === "off") this.end({ kind: "off" });
      else if (event.event === "error") this.endWith(String(event.code), String(event.message));
      else if (event.event === "notice") logger.warn(`Simulator viewer: ${String(event.message)}`);
    }
  }

  private endWith(code: string, detail: string): void {
    if (code === "off") this.end({ kind: "off" });
    else if (code === "gone") this.end({ kind: "lost" });
    else if (code === "unsupported")
      this.end({ kind: "failed", reason: "unsupported_xcode", detail });
    else this.end({ kind: "failed", reason: "viewer", detail });
  }
}
