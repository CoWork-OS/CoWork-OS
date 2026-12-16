import type { LiveProviderId } from "./adapters/types";

/**
 * Reviewed Live session prices. A provider/model without a row, or whose row
 * expired, fails closed: no billable Live work is admitted for it.
 *
 * Rows are re-reviewed against the official source before expiresAt
 * (reviewedAt + 60 days). The voice pipeline is priced by the app's own model
 * pricing, not here.
 *
 * Not priced (fails closed with "unpriced"):
 * - azure-openai: the official page
 *   https://azure.microsoft.com/en-us/pricing/details/cognitive-services/openai-service/
 *   renders GPT-Realtime-2.1 prices client-side ("$-" placeholders when fetched)
 *   and the Azure Retail Prices API listed no gpt-realtime-2.1 meters on 2026-12-15.
 *   Azure prices also vary by deployment type and region.
 * - xai grok-voice-latest: an alias that can move to another model.
 */
export interface LivePriceRow {
  provider: LiveProviderId;
  model: string;
  /** ISO date the price was checked against source. */
  reviewedAt: string;
  /** ISO instant after which the row is no longer trusted. */
  expiresAt: string;
  source: string;
  /** USD per 1M tokens. cachedIn applies to cached tokens of every modality. */
  perMillion?: {
    textIn: number;
    audioIn: number;
    imageIn: number;
    cachedIn: number;
    textOut: number;
    audioOut: number;
  };
  /** USD per minute of connected session time. */
  perMinute?: number;
}

export type LivePriceResult =
  | { ok: true; row: LivePriceRow }
  | { ok: false; error: "unpriced" | "expired"; message: string };

const REVIEWED = "2026-12-15";
const EXPIRES = "2027-02-13T00:00:00Z"; // reviewedAt + 60 days

export const LIVE_PRICE_ROWS: readonly LivePriceRow[] = Object.freeze([
  {
    // Model page lists text 4 / cached 0.4 / out 24, audio 32 / cached 0.4 / out 64,
    // image 5 / cached 0.5. The cached rate is the dearest cached modality (image).
    provider: "openai",
    model: "gpt-realtime-2.1",
    reviewedAt: REVIEWED,
    expiresAt: EXPIRES,
    source: "https://developers.openai.com/api/docs/pricing",
    perMillion: { textIn: 4, audioIn: 32, imageIn: 5, cachedIn: 0.5, textOut: 24, audioOut: 64 },
  },
  {
    // Text 0.6 / cached 0.06 / out 2.4, audio 10 / cached 0.3 / out 20, image 0.8 /
    // cached 0.08. Cached rate = dearest cached modality (audio).
    provider: "openai",
    model: "gpt-realtime-2.1-mini",
    reviewedAt: REVIEWED,
    expiresAt: EXPIRES,
    source: "https://developers.openai.com/api/docs/pricing",
    perMillion: {
      textIn: 0.6,
      audioIn: 10,
      imageIn: 0.8,
      cachedIn: 0.3,
      textOut: 2.4,
      audioOut: 20,
    },
  },
  {
    // "$0.08 / min ($4.80 / hr)" for Speech to Speech (grok-voice-3.0); server_vad
    // sessions are billed for session duration. The separate $0.004 per text input
    // item does not apply: the adapter only sends function_call_output items,
    // which the docs bill under the audio meter.
    provider: "xai",
    model: "grok-voice-3.0",
    reviewedAt: REVIEWED,
    expiresAt: EXPIRES,
    source: "https://docs.grok.com/developers/pricing#voice-api-pricing",
    perMinute: 0.08,
  },
  {
    // Paid tier: text 0.75, audio 3.00, image/video 1.00 in; text 4.50, audio 12.00
    // out. No cache price is published, so cached input is charged at the dearest
    // input rate.
    provider: "gemini",
    model: "gemini-4-live",
    reviewedAt: REVIEWED,
    expiresAt: EXPIRES,
    source: "https://aistudio.google.com/docs/pricing",
    perMillion: { textIn: 0.75, audioIn: 3, imageIn: 1, cachedIn: 3, textOut: 4.5, audioOut: 12 },
  },
  {
    // Same published table as gemini-4-live.
    provider: "gemini",
    model: "gemini-3.8-live",
    reviewedAt: REVIEWED,
    expiresAt: EXPIRES,
    source: "https://aistudio.google.com/docs/pricing",
    perMillion: { textIn: 0.75, audioIn: 3, imageIn: 1, cachedIn: 3, textOut: 4.5, audioOut: 12 },
  },
] satisfies LivePriceRow[]);

/** Look up the reviewed price of a provider model at `now` (ms since epoch). */
export function priceFor(
  provider: LiveProviderId,
  model: string,
  now: number = Date.now(),
): LivePriceResult {
  const row = LIVE_PRICE_ROWS.find((r) => r.provider === provider && r.model === model);
  if (!row || !isUsableRow(row))
    return {
      ok: false,
      error: "unpriced",
      message: `No reviewed Live price for ${provider} ${model}; Live is unavailable for it`,
    };
  const expires = Date.parse(row.expiresAt);
  if (!Number.isFinite(now) || !Number.isFinite(expires) || now >= expires)
    return {
      ok: false,
      error: "expired",
      message: `The Live price for ${provider} ${model} needs review; Live is unavailable for it`,
    };
  return { ok: true, row };
}

/** Integer micro-USD per 1M tokens for each rate of a token-priced row. */
export function perMillionMicros(row: LivePriceRow): NonNullable<LivePriceRow["perMillion"]> {
  if (!row.perMillion) throw new Error("Row is not priced per token");
  const p = row.perMillion;
  const micros = (usd: number) => Math.round(usd * 1_000_000);
  return {
    textIn: micros(p.textIn),
    audioIn: micros(p.audioIn),
    imageIn: micros(p.imageIn),
    cachedIn: micros(p.cachedIn),
    textOut: micros(p.textOut),
    audioOut: micros(p.audioOut),
  };
}

/** Integer micro-USD per minute of a minute-priced row. */
export function perMinuteMicros(row: LivePriceRow): number {
  if (row.perMinute === undefined) throw new Error("Row is not priced per minute");
  return Math.round(row.perMinute * 1_000_000);
}

function isRate(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 10_000;
}

/** A row is usable only with exactly one positive, bounded price basis. */
export function isUsableRow(row: LivePriceRow): boolean {
  const hasTokens = row.perMillion !== undefined;
  const hasMinutes = row.perMinute !== undefined;
  if (hasTokens === hasMinutes) return false;
  if (hasMinutes) return isRate(row.perMinute) && (row.perMinute as number) > 0;
  const p = row.perMillion as NonNullable<LivePriceRow["perMillion"]>;
  const rates = [p.textIn, p.audioIn, p.imageIn, p.cachedIn, p.textOut, p.audioOut];
  return rates.every(isRate) && rates.some((rate) => rate > 0);
}
