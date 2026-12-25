import { describe, expect, it } from "vitest";

import { SIDEBAR_ICON_IDS } from "../../../../shared/sidebar-icons";
import {
  SIDEBAR_STRIP_ICONS,
  getItemsWithoutIcon,
  nextAsk,
  readStripIcons,
  writeStripIcons,
} from "../sidebar-strip-icons";

describe("strip icons", () => {
  it("draws every icon the model can name, each differently", () => {
    const drawn = SIDEBAR_ICON_IDS.map((id) => SIDEBAR_STRIP_ICONS[id]);
    expect(drawn.every(Boolean)).toBe(true);
    expect(new Set(drawn).size).toBe(drawn.length);
  });

  it("keeps picks and drops unreadable ones", () => {
    let stored = "";
    const storage = {
      getItem: () => stored,
      setItem: (_: string, value: string) => void (stored = value),
    };
    writeStripIcons(new Map([["a", { icon: "travel" as const, title: "Trip" }]]), storage);
    expect(readStripIcons(storage).get("a")).toEqual({ icon: "travel", title: "Trip" });
    stored = JSON.stringify([["b", { icon: "nope", title: "x" }], 3]);
    expect(readStripIcons(storage).size).toBe(0);
    stored = "{broken";
    expect(readStripIcons(storage).size).toBe(0);
  });

  it("asks once per title, and again after a rename", () => {
    const item = { id: "a", kind: "session" as const, title: "New name" };
    const picked = (title: string) => new Map([["a", { icon: "chat" as const, title }]]);
    const asked = (title: string) => new Map([["a", nextAsk(undefined, title, 0)]]);
    expect(getItemsWithoutIcon([item], new Map(), new Map(), 1)).toEqual([item]);
    expect(getItemsWithoutIcon([item], picked("New name"), new Map(), 1)).toEqual([]);
    expect(getItemsWithoutIcon([item], picked("Old name"), asked("Old name"), 1)).toEqual([item]);
    expect(getItemsWithoutIcon([item], new Map(), asked("New name"), 1)).toEqual([]);
  });

  it("asks again later when no answer came, and gives up after three attempts", () => {
    const item = { id: "a", kind: "session" as const, title: "Trip" };
    const wants = (ask: ReturnType<typeof nextAsk>, now: number) =>
      getItemsWithoutIcon([item], new Map(), new Map([["a", ask]]), now).length === 1;
    const first = nextAsk(undefined, "Trip", 0);
    expect(wants(first, first.retryAt - 1)).toBe(false);
    expect(wants(first, first.retryAt)).toBe(true);
    const third = nextAsk(nextAsk(first, "Trip", 0), "Trip", 0);
    expect(wants(third, Number.MAX_SAFE_INTEGER)).toBe(false);
    expect(nextAsk(third, "Trip to Rome", 0).attempts).toBe(1);
  });
});
