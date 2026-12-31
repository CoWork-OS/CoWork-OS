import type { PhoneInput, PhoneInputResult, PhoneKey, PhonePoint } from "../../shared/phone-screen";
import { androidTyping, TYPED_AT_ONCE } from "./android-text";
import type { AndroidShell } from "./android-shell";

export interface ScreenSize {
  width: number;
  height: number;
}

const KEYS: Record<PhoneKey, number> = {
  enter: 66,
  backspace: 67,
  delete: 112,
  escape: 111,
  up: 19,
  down: 20,
  left: 21,
  right: 22,
  home: 122,
  end: 123,
  pageup: 92,
  pagedown: 93,
};
const BUTTONS = { home: 3, back: 4, recents: 187, lock: 26 } as const;

/** A finger that moved less than this share of the screen did not move. */
const STILL = 0.015;
const MIN_SWIPE_MS = 80;
const MAX_SWIPE_MS = 5_000;

const between = (value: number, size: number) =>
  Math.min(size - 1, Math.max(0, Math.round(value * size)));
export const onScreen = ([x, y]: PhonePoint, { width, height }: ScreenSize): string =>
  `${between(x, width)} ${between(y, height)}`;

/**
 * Touches, keys and text for Android, through its `input` command. Each one takes 30 to 140 ms, so
 * what is typed or moved while the last one runs goes into the next one together.
 */
export class AndroidInput {
  /** The last job in the queue, while a newer event of its kind can still join it. */
  private open?: { move: PhonePoint } | { text: string };
  private down?: { point: PhonePoint; last: PhonePoint; at: number };

  /** Where a finger is on the screen now. */
  private pressed?: PhonePoint;

  constructor(
    private readonly shell: Pick<AndroidShell, "run">,
    private readonly size: () => ScreenSize,
    /** Whether `input` knows a finger that goes down, moves and lifts. Older versions only swipe. */
    private readonly fingers: boolean,
    private readonly now: () => number = Date.now,
  ) {}

  async send(input: PhoneInput): Promise<PhoneInputResult> {
    if (input.kind === "touch") {
      this.touch(input.phase, input.points[0]);
      return {};
    }
    if (input.kind === "text") return this.type(input.text);
    if (input.kind === "key") return this.press(KEYS[input.key]);
    if (input.button === "turn") return {};
    return this.press(BUTTONS[input.button]);
  }

  /** Lifts a finger that is still down; undefined when there is none. */
  lift(): Promise<unknown> | undefined {
    const point = this.pressed;
    if (!point) return undefined;
    this.pressed = undefined;
    return this.shell.run(`input motionevent UP ${onScreen(point, this.size())}`);
  }

  private run(command: string | (() => string)): void {
    // The stream notices a broken connection itself.
    this.shell.run(command).catch(() => {});
  }

  private press(key: number): PhoneInputResult {
    this.open = undefined;
    this.run(`input keyevent ${key}`);
    return {};
  }

  private type(text: string): PhoneInputResult {
    const { commands, skipped } = androidTyping(text);
    if (commands.length > 1) {
      // Long text goes piece by piece, each with its own time limit.
      this.open = undefined;
      for (const command of commands) this.run(command);
    } else if (commands.length === 1) {
      const typed = [...text].filter((one) => !skipped.includes(one)).join("");
      if (this.open && "text" in this.open && this.open.text.length < TYPED_AT_ONCE) {
        this.open.text += typed;
      } else {
        const job = { text: typed };
        this.open = job;
        this.run(() => {
          if (this.open === job) this.open = undefined;
          return androidTyping(job.text).commands.join("\n");
        });
      }
    }
    return skipped ? { skipped } : {};
  }

  private touch(phase: "down" | "move" | "up", point: PhonePoint): void {
    if (!this.fingers) return this.swipe(phase, point);
    this.pressed = phase === "up" ? undefined : point;
    const event = (name: string, at: PhonePoint) =>
      `input motionevent ${name} ${onScreen(at, this.size())}`;
    if (phase !== "move") {
      this.open = undefined;
      this.run(() => event(phase === "down" ? "DOWN" : "UP", point));
    } else if (this.open && "move" in this.open) {
      this.open.move = point;
    } else {
      const job = { move: point };
      this.open = job;
      this.run(() => {
        if (this.open === job) this.open = undefined;
        return event("MOVE", job.move);
      });
    }
  }

  /** Without single finger events, the whole gesture is sent when the finger lifts. */
  private swipe(phase: "down" | "move" | "up", point: PhonePoint): void {
    if (phase === "down") this.down = { point, last: point, at: this.now() };
    if (!this.down) return;
    this.down.last = point;
    if (phase !== "up") return;
    const { point: from, at } = this.down;
    this.down = undefined;
    this.open = undefined;
    const time = Math.min(MAX_SWIPE_MS, Math.max(MIN_SWIPE_MS, this.now() - at));
    const still = Math.hypot(point[0] - from[0], point[1] - from[1]) < STILL;
    this.run(() => {
      const size = this.size();
      return still && time < 400
        ? `input tap ${onScreen(from, size)}`
        : `input swipe ${onScreen(from, size)} ${onScreen(still ? from : point, size)} ${time}`;
    });
  }
}
