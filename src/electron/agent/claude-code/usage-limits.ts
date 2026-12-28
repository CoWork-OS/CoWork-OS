/**
 * The person's plan limits, as their own Claude Code reports them (docs/claude-code-runtime.md).
 *
 * Two sources: the structured report behind its `/usage` command, asked on demand, and the
 * notices it sends during a turn. CoWork never contacts Anthropic for this and never reads the
 * printed text. The report is marked experimental by Anthropic, so every field is optional here:
 * a row that can't be read is left out, never guessed. Everything stays in memory, and no figure
 * ever decides which account, model or runtime is used.
 */
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { z } from "zod";
import {
  CLAUDE_CODE_LIMITS_UNCHECKED,
  type ClaudeCodeLimitNotice,
  type ClaudeCodeLimits,
  type ClaudeCodeLimitWindow,
} from "../../../shared/claude-code-runtime";
import { createLogger } from "../../utils/logger";
import { buildClaudeEnvironment } from "./environment";
import { knownWorkspaceRoots, locateClaude } from "./locate";
import { runClaudeOnce } from "./process";
import { isSupportedVersion, readClaudeVersion } from "./status";

const log = createLogger("ClaudeCodeLimits");

const USAGE_TIMEOUT_MS = 45_000;
export const AUTOMATIC_REFRESH_INTERVAL_MS = 5 * 60 * 1000;
/** Even the person's own clicks leave this much time between two reads. */
const MANUAL_REFRESH_INTERVAL_MS = 15 * 1000;
const FIRST_BACKOFF_MS = 5 * 60 * 1000;
const MAX_BACKOFF_MS = 60 * 60 * 1000;

/** `/usage` answers without a model call. Nothing else may run: no tools, servers or hooks. */
export const USAGE_ARGS = [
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
  JSON.stringify({ disableAllHooks: true }),
] as const;

const rowSchema = z.object({
  kind: z.enum(["session", "weekly_all", "weekly_scoped"]),
  percent: z.number().finite().min(0).max(100),
  resets_at: z.string().nullish().catch(undefined),
  severity: z.enum(["normal", "warning", "critical"]).catch("normal"),
  scope: z
    .object({
      model: z.object({ display_name: z.string() }).nullish().catch(undefined),
      surface: z.object({ display_name: z.string() }).nullish().catch(undefined),
    })
    .nullish()
    .catch(undefined),
});

const reportSchema = z.object({
  rate_limits: z
    .object({
      limits: z.array(z.unknown()).nullish().catch(undefined),
      extra_usage: z
        .object({
          is_enabled: z.boolean(),
          // The scale of the report's own `utilization` is not documented, so the share is
          // worked out from the two amounts instead.
          monthly_limit: z.number().finite().positive().nullish().catch(undefined),
          used_credits: z.number().finite().min(0).nullish().catch(undefined),
        })
        .nullish()
        .catch(undefined),
    })
    .nullish(),
});

const noticeSchema = z.object({
  status: z.enum(["allowed", "allowed_warning", "rejected"]),
  resetsAt: z.number().finite().positive().optional().catch(undefined),
  rateLimitType: z.string().max(60).optional().catch(undefined),
  isUsingOverage: z.boolean().optional().catch(undefined),
  overageInUse: z.boolean().optional().catch(undefined),
});

const NOTICE_WINDOWS: Record<string, string> = {
  five_hour: "5-hour limit",
  seven_day: "Weekly limit",
  seven_day_opus: "Weekly limit (Opus)",
  seven_day_sonnet: "Weekly limit (Sonnet)",
  seven_day_overage_included: "Weekly limit",
  overage: "Extra usage",
};

/** The unit is not documented: ten digits are seconds, thirteen are milliseconds. */
function toMilliseconds(value: number | undefined): number | undefined {
  if (value === undefined) return undefined;
  const time = value < 1e11 ? value * 1000 : value;
  return time > 1e12 && time < 1e13 ? Math.round(time) : undefined;
}

function toWindow(raw: unknown): ClaudeCodeLimitWindow | null {
  const parsed = rowSchema.safeParse(raw);
  if (!parsed.success) return null;
  const { kind, percent, resets_at, severity, scope } = parsed.data;
  const label = (scope?.model?.display_name ?? scope?.surface?.display_name)?.trim().slice(0, 60);
  // A scoped row without its scope would read as the limit for everything.
  if (kind === "weekly_scoped" && !label) return null;
  const resetsAt = resets_at ? Date.parse(resets_at) : Number.NaN;
  return {
    kind,
    ...(kind === "weekly_scoped" && label ? { scope: label } : {}),
    percent,
    ...(Number.isFinite(resetsAt) ? { resetsAt } : {}),
    severity,
  };
}

export type UsageReadResult =
  | {
      state: "available";
      windows: ClaudeCodeLimitWindow[];
      unreadable?: number;
      extraUsage?: ClaudeCodeLimits["extraUsage"];
    }
  | { state: "not_applicable" }
  | { state: "unavailable" }
  /** The program made a model call for `/usage`: CoWork must stop asking it. */
  | { state: "model_call" };

/** Reads the stream of one `/usage` run. */
export function parseUsageOutput(stdout: string): UsageReadResult {
  let report: unknown;
  let sawReport = false;
  let result: Record<string, unknown> | undefined;
  for (const line of stdout.split("\n")) {
    if (!line.trim()) continue;
    let message: Record<string, unknown>;
    try {
      message = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }
    if (message?.type === "assistant" && "usage_report" in message) {
      report = message.usage_report;
      sawReport = true;
    } else if (message?.type === "result") result = message;
  }
  if (!result) return { state: "unavailable" };
  // No turn may be spent on this. A missing count is treated like a spent one.
  if (result.num_turns !== 0) return { state: "model_call" };
  if (result.is_error === true) return { state: "unavailable" };
  // Signed in with a key, a cloud provider or a long-lived token: there is no plan to report.
  if (!sawReport || report === null) return { state: "not_applicable" };
  const parsed = reportSchema.safeParse(report);
  if (!parsed.success) return { state: "unavailable" };
  const limits = parsed.data.rate_limits;
  if (!limits) return { state: "not_applicable" };
  const rows = limits.limits ?? [];
  const windows = rows
    .slice(0, 12)
    .map(toWindow)
    .filter((window): window is ClaudeCodeLimitWindow => window !== null);
  const extra = limits.extra_usage;
  if (windows.length === 0) return { state: "unavailable" };
  const unreadable = rows.length - windows.length;
  return {
    state: "available",
    windows,
    ...(unreadable > 0 ? { unreadable } : {}),
    ...(extra
      ? {
          extraUsage: {
            enabled: extra.is_enabled,
            ...(typeof extra.monthly_limit === "number" && typeof extra.used_credits === "number"
              ? { percent: Math.min(100, (extra.used_credits / extra.monthly_limit) * 100) }
              : {}),
          },
        }
      : {}),
  };
}

export function parseLimitNotice(raw: unknown, now: number): ClaudeCodeLimitNotice | null {
  const parsed = noticeSchema.safeParse(raw);
  if (!parsed.success) return null;
  const { status, resetsAt, rateLimitType, isUsingOverage, overageInUse } = parsed.data;
  const window = rateLimitType ? NOTICE_WINDOWS[rateLimitType] : undefined;
  const reset = toMilliseconds(resetsAt);
  return {
    status,
    ...(window ? { window } : {}),
    ...(reset ? { resetsAt: reset } : {}),
    usingExtraUsage: isUsingOverage === true || overageInUse === true,
    observedAt: now,
  };
}

/** Asks the installed program once, from an empty folder. */
export async function readUsage(source: NodeJS.ProcessEnv = process.env): Promise<UsageReadResult> {
  const launcher = locateClaude({ env: source, excludedRoots: await knownWorkspaceRoots() });
  if (!launcher) return { state: "unavailable" };
  const env = buildClaudeEnvironment(source, { binDir: launcher.binDir });
  if (!isSupportedVersion(await readClaudeVersion(launcher, env))) return { state: "unavailable" };
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), "cowork-usage-"));
  try {
    const result = await runClaudeOnce(launcher, USAGE_ARGS, {
      cwd,
      env,
      timeoutMs: USAGE_TIMEOUT_MS,
      maxBytes: 4 * 1024 * 1024,
    });
    return result.timedOut || result.code === null
      ? { state: "unavailable" }
      : parseUsageOutput(result.stdout);
  } finally {
    await fs.rm(cwd, { recursive: true, force: true }).catch(() => {});
  }
}

export interface UsageLimitsDeps {
  read?: () => Promise<UsageReadResult>;
  now?: () => number;
  onChange?: (limits: ClaudeCodeLimits) => void;
}

export class ClaudeCodeUsageLimits {
  private limits: ClaudeCodeLimits = CLAUDE_CODE_LIMITS_UNCHECKED;
  private lastAttemptAt = Number.NEGATIVE_INFINITY;
  private failures = 0;
  private stopped = false;
  private running: Promise<ClaudeCodeLimits> | null = null;
  /** Raised by reset(), so a read that began before it cannot bring old figures back. */
  private generation = 0;
  private onChange?: (limits: ClaudeCodeLimits) => void;

  constructor(private readonly deps: UsageLimitsDeps = {}) {
    this.onChange = deps.onChange;
  }

  setListener(listener: (limits: ClaudeCodeLimits) => void): void {
    this.onChange = listener;
  }

  get(): ClaudeCodeLimits {
    return this.limits;
  }

  /** Forget everything: the runtime was turned off, or the sign-in changed. */
  reset(): void {
    this.generation += 1;
    this.running = null;
    this.failures = 0;
    this.lastAttemptAt = Number.NEGATIVE_INFINITY;
    this.set(
      this.stopped
        ? { state: "unavailable", windows: [], stopped: true }
        : CLAUDE_CODE_LIMITS_UNCHECKED,
    );
  }

  observe(raw: unknown): ClaudeCodeLimitNotice | null {
    const notice = parseLimitNotice(raw, this.now());
    if (notice) this.set({ ...this.limits, notice });
    return notice;
  }

  /**
   * Reads the figures again when enough time has passed; otherwise returns the last ones.
   * Callers make sure the runtime is on and signed in.
   */
  async refresh(trigger: "automatic" | "person"): Promise<ClaudeCodeLimits> {
    if (this.running) return this.running;
    const now = this.now();
    if (this.stopped) return this.limits;
    if (trigger === "person") {
      // Also after a failure: a click that did nothing would look like fresh figures.
      if (now - this.lastAttemptAt < MANUAL_REFRESH_INTERVAL_MS) return this.limits;
    } else {
      if (this.limits.retryAt !== undefined && now < this.limits.retryAt) return this.limits;
      // A limit that has reset since the last read makes its figure wrong at once.
      const resetSince = this.limits.windows.some(
        ({ resetsAt }) =>
          resetsAt !== undefined && resetsAt <= now && this.lastAttemptAt < resetsAt,
      );
      if (!resetSince && now - this.lastAttemptAt < AUTOMATIC_REFRESH_INTERVAL_MS) {
        return this.limits;
      }
    }
    this.lastAttemptAt = now;
    const generation = this.generation;
    const attempt = this.read(generation, trigger).finally(() => {
      if (this.running === attempt) this.running = null;
    });
    this.running = attempt;
    return attempt;
  }

  private async read(
    generation: number,
    trigger: "automatic" | "person",
  ): Promise<ClaudeCodeLimits> {
    let result: UsageReadResult;
    try {
      result = await (this.deps.read ?? readUsage)();
    } catch {
      result = { state: "unavailable" };
    }
    if (generation !== this.generation) return this.limits;
    const now = this.now();
    const { notice } = this.limits;
    const kept = notice ? { notice } : {};
    if (result.state === "available") {
      this.failures = 0;
      this.set({ ...result, checkedAt: now, ...kept });
    } else if (result.state === "not_applicable") {
      this.failures = 0;
      this.set({ state: "not_applicable", windows: [], checkedAt: now, ...kept });
    } else if (result.state === "model_call") {
      this.stopped = true;
      log.warn("Claude Code no longer answers /usage without a model call; limits are off.");
      // Nothing will replace the old figures any more, so they go.
      this.set({ state: "unavailable", windows: [], stopped: true, failedAt: now, ...kept });
    } else {
      // Someone's own clicks don't push the next automatic read further away.
      if (trigger === "automatic" || this.failures === 0) this.failures += 1;
      const wait = Math.min(FIRST_BACKOFF_MS * 2 ** (this.failures - 1), MAX_BACKOFF_MS);
      this.set({
        ...this.limits,
        state: this.limits.state === "available" ? "available" : "unavailable",
        failedAt: now,
        retryAt: now + wait,
      });
    }
    return this.limits;
  }

  private set(limits: ClaudeCodeLimits): void {
    this.limits = limits;
    this.onChange?.(limits);
  }

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }
}

export const claudeCodeUsageLimits = new ClaudeCodeUsageLimits();
