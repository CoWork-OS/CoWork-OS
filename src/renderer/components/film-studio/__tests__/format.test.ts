import { describe, expect, it } from "vitest";
import {
  formatAgo,
  formatBytes,
  formatDuration,
  formatFilmFacts,
  formatHourly,
  formatLoad,
  formatPercent,
  formatRangesForCommand,
  formatRate,
  formatTimeLeft,
  formatUsd,
} from "../format";
import { STUDIO_NOW } from "./fixtures";

describe("Studio numbers", () => {
  it("shows what is unknown as a dash and never as zero", () => {
    expect(formatUsd(undefined)).toBe("–");
    expect(formatHourly(null)).toBe("–");
    expect(formatLoad(null)).toBe("–");
    expect(formatBytes(undefined)).toBe("–");
    expect(formatDuration(null)).toBe("–");
    expect(formatPercent(0, 0)).toBe("–");
    expect(formatAgo(undefined, STUDIO_NOW)).toBe("–");
  });

  it("never rounds up to finished", () => {
    expect(formatPercent(719, 720)).toBe("99%");
    expect(formatPercent(1, 720)).toBe("1%");
    expect(formatPercent(720, 720)).toBe("100%");
  });

  it("writes money, sizes and times", () => {
    expect(formatHourly(4.36)).toBe("$4.36/h");
    expect(formatUsd(1234.5)).toBe("$1,234.50");
    expect(formatBytes(999_600)).toBe("1.0 MB");
    expect(formatDuration(3_599)).toBe("1 h");
    expect(formatDuration(4_800)).toBe("1 h 20 min");
    expect(formatDuration(27 * 3_600)).toBe("1 d 3 h");
    expect(formatAgo(STUDIO_NOW - 90_000, STUDIO_NOW)).toBe("1 min ago");
    expect(formatAgo(STUDIO_NOW - 30 * 3_600_000, STUDIO_NOW)).toBe("yesterday");
  });

  it("gives a rate and the time left only while frames are drawn", () => {
    expect(formatRate(2.4)).toBe("2.4/min");
    expect(formatRate(0.3)).toBe("18/h");
    expect(formatRate(undefined)).toBe("");
    expect(formatTimeLeft(96, 144, 2.4)).toBe("20 min left");
    expect(formatTimeLeft(144, 144, 2.4)).toBe("");
    expect(formatTimeLeft(10, 144, undefined)).toBe("");
  });

  it("writes ranges for a command and the facts of a film", () => {
    expect(
      formatRangesForCommand([
        [12, 14],
        [20, 20],
      ]),
    ).toBe("12-14, 20");
    expect(formatFilmFacts({ fps: 24, width: 1920, height: 1080 }, 720)).toBe(
      "24 fps · 1920 × 1080 · 0:30.00",
    );
  });
});
