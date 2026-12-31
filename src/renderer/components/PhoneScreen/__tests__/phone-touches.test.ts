import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PhoneOrientation, PhonePoint } from "../../../../shared/phone-screen";
import { onPhone, pointIn, shownShape, sideFor, turnUpright } from "../phone-geometry";
import { phoneKey } from "../phone-keys";
import { PhoneTouches } from "../phone-touches";

describe("places on the phone", () => {
  const box = { left: 100, top: 50, width: 200, height: 400 };

  it("are shares of the shown screen, and its edge for a place beside it", () => {
    expect(pointIn(box, 100, 50)).toEqual([0, 0]);
    expect(pointIn(box, 250, 150)).toEqual([0.75, 0.25]);
    expect(pointIn(box, 0, 900)).toEqual([0, 1]);
    expect(pointIn({ ...box, width: 0, height: 0 }, 100, 50)).toEqual([0, 0]);
  });

  /** Where the drawing puts a place of the phone's own picture, from 0 to 1. */
  function drawnAt([x, y]: PhonePoint, orientation: PhoneOrientation): PhonePoint {
    const [width, height] = [600, 1200];
    const shape = shownShape(width, height, orientation);
    const setTransform = vi.fn();
    turnUpright({ setTransform }, shape);
    const [a, b, c, d, e, f] = setTransform.mock.calls[0] as number[];
    const [px, py] = [x * width, y * height];
    return [(a * px + c * py + e) / shape.width, (b * px + d * py + f) / shape.height];
  }

  it.each([1, 2, 3, 4] as const)("go back to where the picture came from, turned %i", (turned) => {
    for (const place of [
      [0.1, 0.2],
      [0.9, 0.3],
      [0.5, 1],
    ] as PhonePoint[]) {
      const [x, y] = onPhone(drawnAt(place, turned), turned);
      expect(x).toBeCloseTo(place[0]);
      expect(y).toBeCloseTo(place[1]);
    }
  });

  it("know which side of the phone is down when it lies on its side", () => {
    // Measured on a simulator: the lower edge is the phone's left side in 4, its right side in 3.
    expect(onPhone([0.5, 1], 4)).toEqual([0, 0.5]);
    expect(onPhone([0.5, 1], 3)).toEqual([1, 0.5]);
    expect(shownShape(600, 1200, 4)).toEqual({ width: 1200, height: 600, orientation: 4 });
  });

  it("asks for as many pixels as the space shows, in steps and within limits", () => {
    const upright = shownShape(600, 1200, 1);
    expect(sideFor({ width: 420, height: 700 }, upright, 2)).toBe(1400);
    expect(sideFor({ width: 300, height: 700 }, upright, 2)).toBe(1200);
    expect(sideFor({ width: 420, height: 700 }, shownShape(600, 1200, 4), 2)).toBe(900);
    expect(sideFor({ width: 4000, height: 4000 }, null, 2)).toBe(2600);
    expect(sideFor({ width: 10, height: 10 }, null, 1)).toBe(400);
  });
});

describe("the mouse as a finger", () => {
  const sent: Array<[string, PhonePoint[]]> = [];
  let touches: PhoneTouches;
  beforeEach(() => {
    vi.useFakeTimers();
    sent.length = 0;
    touches = new PhoneTouches((phase, points) => sent.push([phase, points]));
  });
  afterEach(() => vi.useRealTimers());

  it("goes down, moves and lifts, and hovering does nothing", () => {
    touches.move([0.1, 0.1]);
    touches.up([0.1, 0.1]);
    touches.down([0.2, 0.2]);
    touches.move([0.2, 0.2]);
    touches.move([0.3, 0.4]);
    touches.up([0.3, 0.5]);
    touches.up([0.3, 0.5]);
    expect(sent).toEqual([
      ["down", [[0.2, 0.2]]],
      ["move", [[0.3, 0.4]]],
      ["up", [[0.3, 0.5]]],
    ]);
  });

  it("is two mirrored fingers with Option", () => {
    touches.down([0.25, 0.5], true);
    touches.move([0.125, 0.25]);
    touches.end();
    expect(sent.map(([phase, points]) => [phase, points[1]])).toEqual([
      ["down", [0.75, 0.5]],
      ["move", [0.875, 0.75]],
      ["up", [0.875, 0.75]],
    ]);
    sent.length = 0;
    touches.down([0.25, 0.5]);
    expect(sent[0][1]).toHaveLength(1);
  });

  const phases = () => sent.map(([phase]) => phase).join(" ");
  const heights = () => sent.map(([, [[, y]]]) => y);

  it("scrolls exactly as far as the wheel, and slows down before it lifts", () => {
    touches.wheel([0.5, 0.5], 0, 0.1);
    vi.advanceTimersByTime(48);
    touches.wheel([0.5, 0.5], 0, 0.1);
    vi.advanceTimersByTime(2_000);
    expect(phases()).toMatch(/^down( move)+ up$/);
    const [down, first, ...rest] = heights();
    expect(down).toBe(0.5);
    // Phones leave out the first movement, so the way counts from there.
    expect(first).toBeCloseTo(0.475);
    expect(first - rest.at(-1)!).toBeCloseTo(0.2, 2);
    // A finger that is still fast when it lifts would throw the page far on.
    const [before, last, up] = rest.slice(-3);
    expect(Math.abs(last - before)).toBeLessThan(0.002);
    expect(up).toBe(last);
  });

  it("waits for more before it lifts, and then goes on with the same finger", () => {
    touches.wheel([0.5, 0.5], 0, 0.05);
    vi.advanceTimersByTime(24 * 12);
    expect(phases()).toMatch(/^down( move)+$/);
    touches.wheel([0.5, 0.5], 0, 0.05);
    vi.advanceTimersByTime(2_000);
    expect(phases()).toMatch(/^down( move)+ up$/);
  });

  it("never taps for a wheel that hardly moved", () => {
    touches.wheel([0.5, 0.5], 0.002, 0.01);
    vi.advanceTimersByTime(2_000);
    touches.wheel([0.5, 0.5], 0, 0.015);
    vi.advanceTimersByTime(2_000);
    expect(sent).toEqual([]);
  });

  it("finds room when the mouse is at the edge the finger has to go to", () => {
    touches.wheel([0.5, 0], 0, 0.2);
    vi.advanceTimersByTime(2_000);
    expect(phases()).toMatch(/^down( move)+ up$/);
    expect(heights()[0]).toBeCloseTo(0.38);
    sent.length = 0;
    touches.wheel([0.5, 1], 0, -0.2);
    vi.advanceTimersByTime(2_000);
    expect(heights()[0]).toBeCloseTo(0.62);
  });

  it("takes a new hold at the edge, and stays away from the phone's own edge gestures", () => {
    touches.wheel([0.5, 0.99], 0, 1.2);
    vi.advanceTimersByTime(5_000);
    expect(phases()).toMatch(/^down( move)+ up down( move)+ up$/);
    let moved = 0;
    let from = 0;
    sent.forEach(([phase, [[, y]]], index) => {
      expect(y).toBeGreaterThanOrEqual(0.08);
      expect(y).toBeLessThanOrEqual(0.92);
      if (sent[index - 1]?.[0] === "down") from = y;
      if (phase === "up") moved += from - y;
    });
    expect(moved).toBeCloseTo(1.2, 2);
  });

  it("lifts the scrolling finger before a press", () => {
    touches.wheel([0.5, 0.5], 0, 0.1);
    vi.advanceTimersByTime(48);
    touches.down([0.2, 0.2]);
    touches.wheel([0.5, 0.5], 0, 0.1);
    vi.advanceTimersByTime(1_000);
    expect(phases()).toBe("down move up down");
  });
});

describe("keys for the phone", () => {
  const press = (key: string, more = {}) =>
    phoneKey({ key, metaKey: false, ctrlKey: false, altKey: false, isComposing: false, ...more });

  it("are the ones that write no letter", () => {
    expect(press("Enter")).toBe("enter");
    expect(press("ArrowLeft")).toBe("left");
    expect(press("Escape")).toBe("escape");
    expect(press("a")).toBeUndefined();
    expect(press("constructor")).toBeUndefined();
  });

  it("leaves Tab, shortcuts and input methods alone", () => {
    expect(press("Tab")).toBeUndefined();
    expect(press("Enter", { metaKey: true })).toBeUndefined();
    expect(press("Backspace", { ctrlKey: true })).toBeUndefined();
    expect(press("Enter", { isComposing: true })).toBeUndefined();
  });
});
