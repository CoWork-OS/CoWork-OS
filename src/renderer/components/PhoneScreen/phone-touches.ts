import type { PhonePoint } from "../../../shared/phone-screen";

type Send = (phase: "down" | "move" | "up", points: PhonePoint[]) => void;

/** Scrolling stays away from the edges, where phones have gestures of their own. */
const EDGE = 0.08;
/** The room a scrolling finger gets, also when the mouse is close to that edge. */
const ROOM = 0.3;
/** Less than this would be a tap, so no finger goes down for it. */
const MIN_SCROLL = 0.02;
/** Phones leave out a finger's first movement, so it makes a small one that does not count. */
const FIRST_MOVE = 0.025;
/** More than this is still under way when the wheel has long stopped. */
const MAX_SCROLL = 1.5;
/**
 * The finger follows the wheel like this: every step takes it a share of the way that is left. It
 * has to slow down before it lifts, because a phone takes a fast finger for a flick, even when it
 * stood still for a while after that.
 */
const STEP_MS = 24;
const STEP_SHARE = 0.4;
const ARRIVED = 0.0005;
/** How long the finger waits for more before it lifts. */
const PAUSE_MS = 120;

interface Scroll {
  /** Where the mouse is. */
  from: PhonePoint;
  /** How far the finger still has to go. */
  left: PhonePoint;
  /** Where the finger is, once it is down. */
  at?: PhonePoint;
  /** It went down just now, and has not moved yet. */
  fresh: boolean;
  waited: number;
  timer: ReturnType<typeof setInterval>;
}

const inside = (value: number) => Math.min(1 - EDGE, Math.max(EDGE, value));
const limited = (value: number) => Math.min(MAX_SCROLL, Math.max(-MAX_SCROLL, value));

/** Where a finger goes down that has to move this way, on one axis. */
function startFor(from: number, way: number): number {
  if (Math.abs(way) < MIN_SCROLL / 2) return inside(from);
  return way < 0 ? Math.max(inside(from), EDGE + ROOM) : Math.min(inside(from), 1 - EDGE - ROOM);
}

/** Turns the mouse and its wheel into fingers on the phone. */
export class PhoneTouches {
  private last?: PhonePoint;
  /** Two fingers move as mirror images around the middle of the screen. */
  private pair = false;
  private scroll?: Scroll;

  constructor(private readonly send: Send) {}

  down(point: PhonePoint, pair = false): void {
    this.endScroll();
    this.up();
    this.pair = pair;
    this.touch("down", point);
  }

  move(point: PhonePoint): void {
    if (this.last && (this.last[0] !== point[0] || this.last[1] !== point[1]))
      this.touch("move", point);
  }

  up(point = this.last): void {
    if (!this.last || !point) return;
    this.touch("up", point);
    this.last = undefined;
  }

  /** `dx` and `dy` say how far the content should move on, as shares of the screen. */
  wheel(point: PhonePoint, dx: number, dy: number): void {
    if (this.last) return;
    this.scroll ??= {
      from: point,
      left: [0, 0],
      fresh: false,
      waited: 0,
      timer: setInterval(() => this.scrollStep(), STEP_MS),
    };
    const { left } = this.scroll;
    this.scroll.from = point;
    this.scroll.left = [limited(left[0] - dx), limited(left[1] - dy)];
    this.scroll.waited = 0;
  }

  /** Lifts every finger, for a screen that is left or goes away. */
  end(): void {
    this.endScroll();
    this.up();
  }

  private scrollStep(): void {
    const { scroll } = this;
    if (!scroll) return;
    const { at, from, left } = scroll;
    const enough = Math.hypot(...left) >= MIN_SCROLL;
    if (!at && enough) {
      scroll.at = [startFor(from[0], left[0]), startFor(from[1], left[1])];
      scroll.fresh = true;
      this.send("down", [scroll.at]);
      return;
    }
    if (at && scroll.fresh) {
      const share = FIRST_MOVE / (Math.hypot(...left) || 1);
      scroll.at = [at[0] + left[0] * share, at[1] + left[1] * share];
      scroll.fresh = false;
      this.send("move", [scroll.at]);
      return;
    }
    const way = at && [inside(at[0] + left[0]) - at[0], inside(at[1] + left[1]) - at[1]];
    if (!at || !way || Math.hypot(...way) < ARRIVED) {
      if (at && enough) {
        // At the edge the finger lifts, and goes on from where the mouse is.
        this.send("up", [at]);
        scroll.at = undefined;
        return;
      }
      scroll.waited += STEP_MS;
      if (scroll.waited >= PAUSE_MS) this.endScroll();
      return;
    }
    const step = [way[0] * STEP_SHARE, way[1] * STEP_SHARE];
    scroll.at = [at[0] + step[0], at[1] + step[1]];
    scroll.left = [left[0] - step[0], left[1] - step[1]];
    scroll.waited = 0;
    this.send("move", [scroll.at]);
  }

  private endScroll(): void {
    if (!this.scroll) return;
    const { at, timer } = this.scroll;
    clearInterval(timer);
    this.scroll = undefined;
    if (at) this.send("up", [at]);
  }

  private touch(phase: "down" | "move" | "up", point: PhonePoint): void {
    this.last = point;
    this.send(phase, this.pair ? [point, [1 - point[0], 1 - point[1]]] : [point]);
  }
}
