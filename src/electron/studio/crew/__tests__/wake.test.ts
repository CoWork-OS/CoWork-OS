import { describe, expect, it } from "vitest";
import { STUDIO_LIMITS } from "../../../../shared/studio";
import {
  decideWake,
  describeDelivery,
  heldFromWaiter,
  hopOfNewest,
  nextHop,
  readyForWaiter,
  type RuledMessage,
  WAIT_HOPS,
} from "../wake";

let seq = 0;
const message = (change: Partial<RuledMessage> = {}): RuledMessage => ({
  kind: "message",
  fromSeatId: "a",
  toEveryone: false,
  hop: 1,
  seq: ++seq,
  ...change,
});
const input = (waiting: RuledMessage[], change = {}) => ({
  wakesItself: true,
  state: "idle" as const,
  paused: false,
  wakesLastHour: 0,
  waiting,
  ...change,
});

describe("rules of the channel", () => {
  it("counts from the newest message an agent took", () => {
    expect(nextHop(null)).toBe(1);
    expect(nextHop(5)).toBe(6);
    expect(hopOfNewest([message({ hop: 6, seq: 9 }), message({ hop: 2, seq: 10 })])).toBe(2);
    expect(hopOfNewest([])).toBe(0);
  });

  it("starts an agent for a message to it, with the news to everyone beside it", () => {
    const news = message({ toEveryone: true });
    const direct = message();
    expect(decideWake(input([news]))).toEqual({ wake: null });
    expect(decideWake(input([news, direct]))).toEqual({ wake: [news, direct] });
  });

  it("starts nothing above the hop limit, and takes a held message along with a new one", () => {
    const last = message({ hop: STUDIO_LIMITS.wakeHops });
    const over = message({ hop: STUDIO_LIMITS.wakeHops + 1 });
    expect(decideWake(input([over]))).toEqual({ wake: null, reason: "hops" });
    expect(decideWake(input([over, last]))).toEqual({ wake: [over, last] });
  });

  it("lets CoWork's own message through for longer, but not for ever or while paused", () => {
    const system = message({ kind: "system", fromSeatId: null, hop: WAIT_HOPS });
    expect(decideWake(input([system]))).toEqual({ wake: [system] });
    expect(decideWake(input([system], { paused: true }))).toEqual({ wake: null, reason: "paused" });
    const endless = { ...system, hop: WAIT_HOPS + 1 };
    expect(decideWake(input([endless]))).toEqual({ wake: null, reason: "hops" });
    // It gives a chain of agents' messages no new beginning.
    expect(hopOfNewest([message({ hop: 6 }), message({ kind: "system", hop: 1 })])).toBe(6);
  });

  it("puts nothing into a running turn, where studio_wait would not find it", () => {
    expect(decideWake(input([message()], { state: "working" }))).toEqual({
      wake: null,
      reason: "working",
    });
  });

  it("respects the hourly limit", () => {
    const direct = message();
    const limit = STUDIO_LIMITS.wakesPerHour;
    expect(decideWake(input([direct], { wakesLastHour: limit - 1 })).wake).toEqual([direct]);
    expect(decideWake(input([direct], { wakesLastHour: limit }))).toEqual({
      wake: null,
      reason: "rate",
    });
  });

  it("never starts an agent on the person's sign-in, one that asked something, or a stopped one", () => {
    const waiting = [message()];
    expect(decideWake(input(waiting, { wakesItself: false })).wake).toBeNull();
    for (const state of ["needs_you", "stopped", "failed", "offline"]) {
      expect(decideWake(input(waiting, { state })).wake).toBeNull();
    }
    expect(decideWake(input(waiting, { state: "new", wakesItself: false })).wake).toBeNull();
    expect(decideWake(input(waiting, { state: "new" })).wake).toEqual(waiting);
  });

  it("serves a waiting agent for longer, but not for ever", () => {
    const later = message({ hop: STUDIO_LIMITS.wakeHops + 1 });
    const endless = message({ hop: WAIT_HOPS + 1 });
    expect(readyForWaiter([later, endless], false)).toEqual([later]);
    expect(heldFromWaiter([endless], false)).toBe("hops");
    expect(heldFromWaiter([later], true)).toBe("paused");
    expect(heldFromWaiter([], true)).toBeNull();
    const person = message({ fromSeatId: null, hop: 0 });
    expect(readyForWaiter([person], true)).toEqual([person]);
  });

  it("reports the hourly hold instead of promising an immediate start", () => {
    const text = describeDelivery({
      handle: "editor",
      wakesItself: true,
      state: "idle",
      waitsNow: false,
      toEveryone: false,
      paused: false,
      hop: 1,
      wakesLastHour: STUDIO_LIMITS.wakesPerHour,
    });
    expect(text).toContain("hourly limit");
    expect(text).not.toContain("starts with it");
  });

  it("tells the writer what will really happen", () => {
    const base = {
      handle: "light",
      wakesItself: true,
      state: "idle" as const,
      waitsNow: false,
      toEveryone: false,
      paused: false,
      hop: 1,
    };
    expect(describeDelivery(base)).toContain("starts with it");
    expect(describeDelivery({ ...base, wakesItself: false })).toContain("director starts");
    expect(describeDelivery({ ...base, state: "new" })).toContain("starts with it");
    expect(describeDelivery({ ...base, state: "new", wakesItself: false })).toContain(
      "director starts",
    );
    expect(describeDelivery({ ...base, hop: 7 })).toContain("director steps in");
    expect(describeDelivery({ ...base, state: "working" })).toContain("right after this turn");
    expect(describeDelivery({ ...base, paused: true })).toContain("pause");
    expect(describeDelivery({ ...base, waitsNow: true, state: "working" })).toContain(
      "gets it now",
    );
  });
});
