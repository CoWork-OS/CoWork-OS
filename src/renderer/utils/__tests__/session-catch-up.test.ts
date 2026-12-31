import { describe, expect, it } from "vitest";
import { hasRepliedSince } from "../../hooks/useSessionCatchUp";
import { markSessionSeen, readSessionLastSeen, repliesWhileAway } from "../session-catch-up";

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  };
}

describe("while you were away", () => {
  it("counts replies after you last looked and before you came back, first one first", () => {
    const replies = [
      { key: "c", at: 300 },
      { key: "a", at: 100 },
      { key: "b", at: 200 },
      { key: "live", at: 900 },
    ];
    expect(repliesWhileAway(replies, 150, 500)).toEqual({ count: 2, firstKey: "b" });
    expect(repliesWhileAway(replies, 400, 500)).toEqual({ count: 0, firstKey: null });
  });

  it("is over once you write in the session yourself", () => {
    const row = (type: string, timestamp: number) =>
      ({
        kind: "timeline",
        item: { kind: "event", event: { type, timestamp, payload: {} } },
      }) as Any;
    expect(hasRepliedSince([row("user_message", 400), row("assistant_message", 600)], 500)).toBe(
      false,
    );
    expect(hasRepliedSince([row("user_message", 600)], 500)).toBe(true);
  });

  it("shows nothing for a session never opened here before", () => {
    expect(repliesWhileAway([{ key: "a", at: 100 }], null, 500)).toEqual({
      count: 0,
      firstKey: null,
    });
  });

  it("remembers when each session was last seen, only moving forward", () => {
    const storage = memoryStorage();
    expect(readSessionLastSeen("t1", storage)).toBeNull();
    markSessionSeen("t1", 500, storage);
    markSessionSeen("t1", 300, storage);
    expect(readSessionLastSeen("t1", storage)).toBe(500);
    expect(readSessionLastSeen("t2", storage)).toBeNull();
  });

  it("survives broken or missing storage", () => {
    const broken = { getItem: () => "{not json", setItem: () => undefined };
    expect(readSessionLastSeen("t1", broken)).toBeNull();
    expect(() => markSessionSeen("t1", 1, broken)).not.toThrow();
    expect(readSessionLastSeen("t1", undefined)).toBeNull();
  });
});
