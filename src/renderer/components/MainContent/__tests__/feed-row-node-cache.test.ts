import { describe, expect, it, vi } from "vitest";
import { FeedRowNodeCache } from "../feed-row-node-cache";

describe("FeedRowNodeCache", () => {
  it("draws a row again only when its signature changes", () => {
    const cache = new FeedRowNodeCache<string>();
    const draw = vi.fn(() => "node");
    cache.startScope();
    cache.read("a", "1", draw);
    cache.startScope();
    cache.read("a", "1", draw);
    expect(draw).toHaveBeenCalledTimes(1);
    cache.read("a", "2", draw);
    expect(draw).toHaveBeenCalledTimes(2);
  });

  it("keeps rows from a limited number of renders as a session grows", () => {
    const cache = new FeedRowNodeCache<number>(4);
    let draws = 0;
    for (let turn = 1; turn <= 200; turn += 1) {
      cache.startScope();
      // Every settled row stays on screen and one more joins it.
      for (let row = 1; row <= turn; row += 1) {
        cache.read(`row-${row}`, "settled", () => (draws += 1));
      }
      expect(cache.scopeCount()).toBeLessThanOrEqual(5);
    }
    // Far fewer than drawing every row in every render (20,100).
    expect(draws).toBeLessThan(5_200);
  });

  it("forgets rows that left the feed", () => {
    const cache = new FeedRowNodeCache<string>();
    const draw = vi.fn(() => "node");
    cache.startScope();
    cache.read("a", "1", draw);
    cache.read("b", "1", draw);
    cache.keepOnly(new Set(["b"]));
    cache.read("a", "1", draw);
    cache.read("b", "1", draw);
    expect(draw).toHaveBeenCalledTimes(3);
  });
});
