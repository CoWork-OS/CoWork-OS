/**
 * The plan limits Codex reports, as CoWork shows them. Codex answers with all of them once and
 * then sends what changed, so the two are merged. A figure that is missing is left out.
 */
import type { ClaudeCodeLimitWindow } from "../../../shared/claude-code-runtime";
import type { PlanLimits } from "../../../shared/connected-agents";
import { fields } from "./codex-items";
import { isRecord, text } from "./rpc";

type Fields = Record<string, unknown>;

/** The allowance for everything. Others are for a single model and carry its name. */
const MAIN = "codex";
const WARN_AT = 90;

const isCount = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;

function windowName(minutes: unknown): string {
  if (!isCount(minutes) || minutes === 0) return "Plan limit";
  const days = minutes / (24 * 60);
  if (days === 7) return "Weekly limit";
  if (Number.isInteger(days)) return `${days}-day limit`;
  const hours = minutes / 60;
  return Number.isInteger(hours) ? `${hours}-hour limit` : `${minutes}-minute limit`;
}

function toWindow(raw: unknown, model: string): ClaudeCodeLimitWindow[] {
  const { usedPercent, windowDurationMins, resetsAt } = fields(raw);
  if (!isCount(usedPercent)) return [];
  const percent = Math.min(100, usedPercent);
  const name = windowName(windowDurationMins);
  return [
    {
      kind: "named",
      scope: model ? `${name} (${model})` : name,
      percent,
      ...(isCount(resetsAt) && resetsAt > 0 ? { resetsAt: resetsAt * 1000 } : {}),
      severity: percent >= 100 ? "critical" : percent >= WARN_AT ? "warning" : "normal",
    },
  ];
}

export class CodexLimits {
  private readonly allowances = new Map<string, Fields>();

  /** The answer to `account/rateLimits/read`. */
  replace(answer: Fields): void {
    this.allowances.clear();
    this.add(answer.rateLimits);
    for (const allowance of Object.values(fields(answer.rateLimitsByLimitId))) this.add(allowance);
  }

  /** A later report. Whatever it leaves empty is as it was. False when it says nothing new. */
  merge(update: unknown): boolean {
    const { primary, secondary } = fields(update);
    if (!isRecord(primary) && !isRecord(secondary)) return false;
    this.add(update);
    return true;
  }

  /** Undefined for a sign-in without plan limits, such as an API key. */
  get(now = Date.now()): PlanLimits | undefined {
    const windows = [...this.allowances].flatMap(([id, { limitName, primary, secondary }]) => {
      const model = id === MAIN ? "" : (text(limitName) || id).slice(0, 60);
      return [...toWindow(primary, model), ...toWindow(secondary, model)];
    });
    return windows.length > 0 ? { state: "available", windows, checkedAt: now } : undefined;
  }

  /**
   * When the agent can work again, if that is certain. With limits of several models used up, it
   * isn't known which one stopped the work.
   */
  resetsAt(now = Date.now()): number | undefined {
    const full = [...this.allowances.values()]
      .map(({ primary, secondary }) =>
        [...toWindow(primary, ""), ...toWindow(secondary, "")].filter(
          ({ percent, resetsAt }) => percent >= 100 && (resetsAt === undefined || resetsAt > now),
        ),
      )
      .filter((windows) => windows.length > 0);
    if (full.length !== 1) return undefined;
    const times = full[0].map(({ resetsAt }) => resetsAt ?? Number.NaN);
    const last = Math.max(...times);
    return Number.isNaN(last) ? undefined : last;
  }

  private add(raw: unknown): void {
    if (!isRecord(raw)) return;
    const id = text(raw.limitId) || MAIN;
    const known = Object.fromEntries(Object.entries(raw).filter(([, value]) => value !== null));
    this.allowances.set(id, { ...this.allowances.get(id), ...known });
  }
}
