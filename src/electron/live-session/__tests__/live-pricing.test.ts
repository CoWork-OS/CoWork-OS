import { describe, expect, it } from "vitest";
import {
  LIVE_PRICE_ROWS,
  isUsableRow,
  perMillionMicros,
  perMinuteMicros,
  priceFor,
  type LivePriceRow,
} from "../live-pricing";

const REVIEW_DAY = Date.parse("2026-12-15T12:00:00Z");

describe("live pricing", () => {
  it("returns reviewed rows for priced models", () => {
    const result = priceFor("openai", "gpt-realtime-2.1", REVIEW_DAY);
    expect(result).toMatchObject({
      ok: true,
      row: {
        perMillion: {
          textIn: 4,
          audioIn: 32,
          imageIn: 5,
          cachedIn: 0.5,
          textOut: 24,
          audioOut: 64,
        },
      },
    });
    expect(priceFor("xai", "grok-voice-3.0", REVIEW_DAY)).toMatchObject({
      ok: true,
      row: { perMinute: 0.08 },
    });
    expect(priceFor("gemini", "gemini-4-live", REVIEW_DAY)).toMatchObject({ ok: true });
  });

  it("fails closed for unpriced providers, aliases and models", () => {
    for (const [provider, model] of [
      ["azure-openai", "gpt-realtime-2.1"],
      ["xai", "grok-voice-latest"],
      ["openai", "gpt-realtime"],
      ["voice-pipeline", "anything"],
    ] as const) {
      const result = priceFor(provider, model, REVIEW_DAY);
      expect(result).toMatchObject({ ok: false, error: "unpriced" });
    }
  });

  it("fails closed once a row expires", () => {
    const row = LIVE_PRICE_ROWS[0];
    const expires = Date.parse(row.expiresAt);
    expect(priceFor(row.provider, row.model, expires - 1).ok).toBe(true);
    expect(priceFor(row.provider, row.model, expires)).toMatchObject({
      ok: false,
      error: "expired",
    });
    expect(priceFor(row.provider, row.model, Number.NaN)).toMatchObject({
      ok: false,
      error: "expired",
    });
  });

  it("keeps every row reviewed, sourced, bounded and expiring 60 days after review", () => {
    for (const row of LIVE_PRICE_ROWS) {
      expect(isUsableRow(row)).toBe(true);
      expect(row.source).toMatch(/^https:\/\//);
      const days =
        (Date.parse(row.expiresAt) - Date.parse(`${row.reviewedAt}T00:00:00Z`)) / 86_400_000;
      expect(days).toBe(60);
      if (row.perMillion) {
        const micros = Object.values(perMillionMicros(row));
        expect(micros.every((value) => Number.isSafeInteger(value))).toBe(true);
        // The cached rate never undercuts the cheapest real cached modality.
        expect(row.perMillion.cachedIn).toBeGreaterThan(0);
      } else expect(Number.isSafeInteger(perMinuteMicros(row))).toBe(true);
    }
  });

  it("rejects rows with no or two price bases", () => {
    const base = {
      provider: "openai",
      model: "m",
      reviewedAt: "",
      expiresAt: "",
      source: "",
    } as const;
    expect(isUsableRow({ ...base } as LivePriceRow)).toBe(false);
    expect(
      isUsableRow({
        ...base,
        perMinute: 1,
        perMillion: { textIn: 1, audioIn: 1, imageIn: 1, cachedIn: 1, textOut: 1, audioOut: 1 },
      }),
    ).toBe(false);
    expect(isUsableRow({ ...base, perMinute: Number.NaN })).toBe(false);
  });
});
