import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { classifyProviderError } from "../provider-error-classifier";
import { readLimitReset } from "../usage-limit";

const NOW = Date.UTC(2027, 0, 14, 12, 0, 0);
const MIN = 60_000;
const HOUR = 60 * MIN;

const failure = (message: string, extra: Record<string, unknown> = {}) =>
  Object.assign(new Error(message), extra);

describe("readLimitReset", () => {
  it.each([
    ["Try again in ~94 min.", NOW + 94 * MIN],
    ["Please try again in 7m12.5s.", NOW + 7 * MIN + 12_500],
    ["Limit reached, retry after 1 hour and 5 minutes", NOW + 65 * MIN],
    ["Your limit resets in 2 days", NOW + 48 * HOUR],
    ["You will regain access on 2027-02-01 at 00:00 UTC.", Date.UTC(2027, 1, 1)],
    ['{"error":{"resets_at":1800021600}}', 1_800_021_600_000],
    ['{"resets_in_seconds": 5400}', NOW + 90 * MIN],
  ])("reads %s", (text, expected) => {
    expect(readLimitReset(text, NOW)).toBe(expected);
  });

  it.each([
    "Usage limit reached.",
    // Without a time zone this could be off by most of a day.
    "Your limit will reset at 2027-01-14 18:00:00",
    "Try again in a while",
    "Try again in 5 apples",
    // Further than any known allowance, and in the past: misread numbers.
    '{"resets_at":1900000000}',
    '{"resets_at":1700000000}',
  ])("never guesses from %s", (text) => {
    expect(readLimitReset(text, NOW)).toBeUndefined();
  });

  it("prefers an exact field, then a header, then the rounded words", () => {
    const words = "Try again in ~94 min.";
    const headers = { "Retry-After": "5600" };
    const cause = { error: { resets_at: (NOW + 93 * MIN) / 1000 } };
    expect(readLimitReset(failure(words, { headers, cause }), NOW)).toBe(NOW + 93 * MIN);
    expect(readLimitReset(failure(words, { headers }), NOW)).toBe(NOW + 5_600_000);
    expect(readLimitReset(failure(words), NOW)).toBe(NOW + 94 * MIN);
  });

  it("ignores a window that still has requests left", () => {
    const reset = String(NOW + 8 * HOUR);
    const headers = (remaining: string) =>
      new Headers({ "x-ratelimit-reset": reset, "x-ratelimit-remaining": remaining });
    expect(readLimitReset({ headers: headers("0") }, NOW)).toBe(NOW + 8 * HOUR);
    expect(readLimitReset({ headers: headers("12") }, NOW)).toBeUndefined();
  });

  it("survives a cause that points back at itself", () => {
    const error = failure("limit");
    (error as { cause?: unknown }).cause = error;
    expect(readLimitReset(error, NOW)).toBeUndefined();
  });
});

describe("classifying a used-up plan", () => {
  beforeEach(() => void vi.useFakeTimers({ now: NOW }));
  afterEach(() => void vi.useRealTimers());

  it.each([
    [
      "a ChatGPT plan",
      failure("You have hit your ChatGPT usage limit (plus plan). Try again in ~94 min.", {
        code: "PI_AI_ERROR",
      }),
      NOW + 94 * MIN,
    ],
    [
      "Sign in with ChatGPT, which gives no time",
      failure("CoWork OS reached its ChatGPT usage limit. Wait for the limit to reset.", {
        status: 429,
        code: "subscription_sharing_usage_limit_exceeded",
        retryable: false,
      }),
      undefined,
    ],
    [
      "a daily allowance of free requests",
      failure("Rate limit exceeded: free-models-per-day", {
        status: 429,
        error: { metadata: { headers: { "X-RateLimit-Reset": String(NOW + 12 * HOUR) } } },
      }),
      NOW + 12 * HOUR,
    ],
    [
      "a throttle that lasts for hours",
      failure("Rate limit reached. Please try again in 2h3m.", { status: 429 }),
      NOW + 123 * MIN,
    ],
  ])("recognizes %s", (_name, error, limitResetsAt) => {
    const result = classifyProviderError(error);
    // A configured fallback may take over, but the same request isn't sent again and again.
    expect(result).toMatchObject({
      reason: "usage_limit",
      retryable: false,
      failoverEligible: true,
    });
    expect(result.limitResetsAt).toBe(limitResetsAt);
  });

  it("leaves short throttles and unpaid bills as they were", () => {
    expect(
      classifyProviderError(failure("Rate limit reached. Try again in 20s.", { status: 429 })),
    ).toMatchObject({ reason: "rate_limited", retryable: true });
    expect(
      classifyProviderError(
        failure("You exceeded your current quota, please check your plan and billing details.", {
          status: 429,
          code: "insufficient_quota",
        }),
      ).reason,
    ).toBe("quota_exhausted");
    expect(classifyProviderError(failure("Set a usage limit in your account")).reason).toBe(
      "unknown",
    );
  });
});
