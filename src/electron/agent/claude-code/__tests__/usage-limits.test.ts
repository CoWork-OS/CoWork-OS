import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  AUTOMATIC_REFRESH_INTERVAL_MS,
  ClaudeCodeUsageLimits,
  parseLimitNotice,
  parseUsageOutput,
  USAGE_ARGS,
  type UsageReadResult,
} from "../usage-limits";

const RESET = "2026-12-25T18:00:00.000Z";
const stream = (report: unknown, result: Record<string, unknown> = {}) =>
  [
    { type: "system", subtype: "init" },
    {
      type: "assistant",
      message: { content: [{ type: "text", text: "Current session: 99% used" }] },
      ...(report === undefined ? {} : { usage_report: report }),
    },
    { type: "result", subtype: "success", is_error: false, num_turns: 0, ...result },
  ]
    .map((line) => JSON.stringify(line))
    .join("\n");

const REPORT = {
  subscription_type: "max",
  account_email: "someone@example.org",
  rate_limits: {
    limits: [
      { kind: "session", percent: 42.4, resets_at: RESET, severity: "normal" },
      { kind: "weekly_all", percent: 81, resets_at: RESET, severity: "warning" },
      {
        kind: "weekly_scoped",
        percent: 100,
        resets_at: null,
        severity: "critical",
        scope: { model: { display_name: "Opus" } },
      },
    ],
    extra_usage: { is_enabled: true, monthly_limit: 5000, used_credits: 1250 },
  },
};

describe("reading Claude Code's plan limits", () => {
  it("asks for the report with no tools, servers, hooks or saved session", () => {
    expect(USAGE_ARGS).toMatchInlineSnapshot(`
      [
        "-p",
        "/usage",
        "--output-format",
        "stream-json",
        "--verbose",
        "--tools",
        "",
        "--strict-mcp-config",
        "--no-session-persistence",
        "--no-chrome",
        "--setting-sources",
        "user",
        "--settings",
        "{"disableAllHooks":true}",
      ]
    `);
  });

  it("returns only windows, times and extra usage, never the account", () => {
    expect(parseUsageOutput(stream(REPORT))).toEqual({
      state: "available",
      windows: [
        { kind: "session", percent: 42.4, resetsAt: Date.parse(RESET), severity: "normal" },
        { kind: "weekly_all", percent: 81, resetsAt: Date.parse(RESET), severity: "warning" },
        { kind: "weekly_scoped", scope: "Opus", percent: 100, severity: "critical" },
      ],
      extraUsage: { enabled: true, percent: 25 },
    });
  });

  it("leaves out rows it can't read instead of guessing", () => {
    const limits = [
      { kind: "session", percent: null },
      { kind: "session", percent: 140 },
      { kind: "monthly", percent: 10 },
      { kind: "weekly_scoped", percent: 10 },
      { kind: "weekly_all", percent: 7, resets_at: "soon", severity: "new" },
    ];
    expect(parseUsageOutput(stream({ rate_limits: { limits } }))).toEqual({
      state: "available",
      windows: [{ kind: "weekly_all", percent: 7, severity: "normal" }],
    });
  });

  it("says limits don't apply for an API key and are unavailable when unreadable", () => {
    expect(parseUsageOutput(stream(undefined))).toEqual({ state: "not_applicable" });
    expect(parseUsageOutput(stream(null))).toEqual({ state: "not_applicable" });
    expect(parseUsageOutput(stream({ rate_limits: null }))).toEqual({ state: "not_applicable" });
    expect(parseUsageOutput(stream({ rate_limits: { limits: [] } }))).toEqual({
      state: "unavailable",
    });
    expect(parseUsageOutput(stream("text"))).toEqual({ state: "unavailable" });
    expect(parseUsageOutput(stream(REPORT, { is_error: true }))).toEqual({ state: "unavailable" });
    expect(parseUsageOutput("not json")).toEqual({ state: "unavailable" });
  });

  it("notices when the command would spend a turn", () => {
    expect(parseUsageOutput(stream(REPORT, { num_turns: 1 }))).toEqual({ state: "model_call" });
    expect(parseUsageOutput(stream(REPORT, { num_turns: undefined }))).toEqual({
      state: "model_call",
    });
  });

  it("reads a notice sent during a turn, in seconds or milliseconds", () => {
    expect(
      parseLimitNotice(
        { status: "allowed_warning", rateLimitType: "five_hour", resetsAt: 1_798_000_000 },
        5,
      ),
    ).toEqual({
      status: "allowed_warning",
      window: "5-hour limit",
      resetsAt: 1_798_000_000_000,
      usingExtraUsage: false,
      observedAt: 5,
    });
    expect(parseLimitNotice({ status: "rejected", isUsingOverage: true }, 5)).toMatchObject({
      usingExtraUsage: true,
    });
    expect(parseLimitNotice({ status: "unknown" }, 5)).toBeNull();
    expect(parseLimitNotice(null, 5)).toBeNull();
  });
});

describe("how often plan limits are read", () => {
  const good: UsageReadResult = {
    state: "available",
    windows: [{ kind: "session", percent: 10, severity: "normal" }],
  };
  let now: number;
  let read: ReturnType<typeof vi.fn>;
  let limits: ClaudeCodeUsageLimits;
  const minutes = (count: number) => {
    now += count * 60 * 1000;
  };

  beforeEach(() => {
    now = Date.parse("2026-12-25T12:00:00Z");
    read = vi.fn(async () => good);
    limits = new ClaudeCodeUsageLimits({ read: read as never, now: () => now });
  });

  it("leaves five minutes between automatic reads; a click may come sooner", async () => {
    expect(AUTOMATIC_REFRESH_INTERVAL_MS).toBe(300_000);
    expect(await limits.refresh("automatic")).toMatchObject({ state: "available", checkedAt: now });
    minutes(4);
    await limits.refresh("automatic");
    expect(read).toHaveBeenCalledTimes(1);
    await limits.refresh("person");
    expect(read).toHaveBeenCalledTimes(2);
    await limits.refresh("person");
    expect(read).toHaveBeenCalledTimes(2);
    minutes(6);
    await limits.refresh("automatic");
    expect(read).toHaveBeenCalledTimes(3);
  });

  it("joins a read already running", async () => {
    await Promise.all([limits.refresh("person"), limits.refresh("automatic")]);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("keeps the last figures and their time after a failure, and backs off", async () => {
    await limits.refresh("automatic");
    const checkedAt = now;
    minutes(6);
    read.mockResolvedValue({ state: "unavailable" });
    expect(await limits.refresh("automatic")).toMatchObject({
      state: "available",
      windows: good.windows,
      checkedAt,
      refreshFailed: true,
      retryAt: now + 5 * 60 * 1000,
    });
    minutes(1);
    await limits.refresh("person");
    expect(read).toHaveBeenCalledTimes(2);
    minutes(5);
    expect((await limits.refresh("automatic")).retryAt).toBe(now + 10 * 60 * 1000);
    minutes(11);
    read.mockResolvedValue(good);
    const recovered = await limits.refresh("automatic");
    expect(recovered.refreshFailed).toBeUndefined();
    expect(recovered.retryAt).toBeUndefined();
  });

  it("stops for good once the command costs a model call", async () => {
    read.mockResolvedValue({ state: "model_call" });
    expect(await limits.refresh("person")).toMatchObject({ state: "unavailable" });
    minutes(600);
    await limits.refresh("person");
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("forgets everything on reset, also from a read still running", async () => {
    let finish!: (value: UsageReadResult) => void;
    read.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    const pending = limits.refresh("person");
    limits.observe({ status: "allowed_warning" });
    limits.reset();
    finish(good);
    await pending;
    expect(limits.get()).toEqual({ state: "unchecked", windows: [] });
  });

  it("tells the listener about a notice", () => {
    const listener = vi.fn();
    limits.setListener(listener);
    limits.observe({ status: "rejected", rateLimitType: "seven_day" });
    expect(listener).toHaveBeenCalledWith(
      expect.objectContaining({ notice: expect.objectContaining({ window: "Weekly limit" }) }),
    );
  });
});
