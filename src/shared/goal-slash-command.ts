import type { AgentConfig, GoalCompletionCheck, PersistentTaskGoalConfig } from "./types";

export type GoalSlashCommandAction = "start" | "status" | "pause" | "resume" | "clear" | "checks";

export interface ParsedGoalSlashCommand {
  matched: boolean;
  action?: GoalSlashCommandAction;
  objective?: string;
  raw?: string;
  checks?: GoalCompletionCheck[];
  error?: string;
  maxAutoContinuations?: number;
  lifetimeMaxTurns?: number;
}

const GOAL_ACTIONS = new Set(["pause", "resume", "clear", "status", "checks"]);

function clampInteger(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.floor(value)));
}

function readNumberFlag(tokens: string[], index: number): { value?: number; nextIndex: number } {
  const token = tokens[index] || "";
  const equalsIndex = token.indexOf("=");
  if (equalsIndex >= 0) {
    const value = Number(token.slice(equalsIndex + 1));
    return { value: Number.isFinite(value) ? value : undefined, nextIndex: index + 1 };
  }

  const value = Number(tokens[index + 1]);
  return { value: Number.isFinite(value) ? value : undefined, nextIndex: index + 2 };
}

export const GOAL_CHECK_HELP =
  "Add one check per line using Check command: <exact command>, Check artifact: <workspace path>, or Check readback: <application capability>.";

const GOAL_CHECK_LIMIT = 6;

export function isGoalCompletionCheck(value: unknown): value is GoalCompletionCheck {
  if (!value || typeof value !== "object") return false;
  const { type, target } = value as GoalCompletionCheck;
  if (
    typeof target !== "string" ||
    !target ||
    target !== target.trim() ||
    /[\x00-\x1f\x7f]/.test(target)
  )
    return false;
  if (type === "command") return target.length <= 500;
  if (type === "readback") return /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/.test(target);
  return (
    type === "artifact" &&
    target.length <= 240 &&
    !/[\\:]/.test(target) &&
    target.split("/").every((part) => Boolean(part) && part !== "." && part !== "..")
  );
}

export function validGoalCompletionChecks(value: unknown): value is GoalCompletionCheck[] {
  return (
    Array.isArray(value) &&
    value.length <= GOAL_CHECK_LIMIT &&
    value.every(isGoalCompletionCheck) &&
    new Set(value.map(({ type, target }) => `${type}:${target}`)).size === value.length
  );
}

export function describeGoalCheck(check: GoalCompletionCheck): string {
  return `${check.type}: ${check.target}`;
}

export function parseLeadingGoalSlashCommand(input: string): ParsedGoalSlashCommand {
  const raw = String(input || "").trim();
  const match = raw.match(/^\/goal(?=\s|$)([\s\S]*)$/i);
  if (!match) return { matched: false };

  const args = String(match[1] || "").trim();
  if (!args) {
    return { matched: true, action: "status", raw };
  }

  const objectiveLines: string[] = [];
  const checks: GoalCompletionCheck[] = [];
  for (const line of args.split(/\r?\n/)) {
    const check = line.match(/^\s*check\s+(command|artifact|readback)\s*:\s*(.*?)\s*$/i);
    if (check) {
      checks.push({
        type: check[1].toLowerCase() as GoalCompletionCheck["type"],
        target: check[2],
      });
    } else if (/^\s*check\s+\S+\s*:/i.test(line)) {
      return { matched: true, raw, error: GOAL_CHECK_HELP };
    } else {
      objectiveLines.push(line);
    }
  }

  if (!validGoalCompletionChecks(checks)) {
    return {
      matched: true,
      raw,
      error: `Use up to ${GOAL_CHECK_LIMIT} distinct, valid checks. ${GOAL_CHECK_HELP}`,
    };
  }
  const tokens = objectiveLines.join(" ").trim().split(/\s+/);
  const first = String(tokens[0] || "").toLowerCase();
  if (GOAL_ACTIONS.has(first)) {
    if (first === "checks" && checks.length && tokens.length === 1) {
      return { matched: true, action: "checks", checks, raw };
    }
    if (first === "checks" || checks.length) {
      return { matched: true, raw, error: GOAL_CHECK_HELP };
    }
    return { matched: true, action: first as GoalSlashCommandAction, raw };
  }

  const objectiveTokens: string[] = [];
  let maxAutoContinuations: number | undefined;
  let lifetimeMaxTurns: number | undefined;
  for (let i = 0; i < tokens.length;) {
    const token = tokens[i] || "";
    const lower = token.toLowerCase();
    if (lower === "--max-continuations" || lower.startsWith("--max-continuations=")) {
      const parsed = readNumberFlag(tokens, i);
      if (typeof parsed.value === "number") {
        maxAutoContinuations = clampInteger(parsed.value, 0, 20);
      }
      i = parsed.nextIndex;
      continue;
    }
    if (lower === "--max-turns" || lower.startsWith("--max-turns=")) {
      const parsed = readNumberFlag(tokens, i);
      if (typeof parsed.value === "number") {
        lifetimeMaxTurns = clampInteger(parsed.value, 1, 5000);
      }
      i = parsed.nextIndex;
      continue;
    }
    objectiveTokens.push(token);
    i += 1;
  }

  const objective = objectiveTokens.join(" ").trim();
  if (!objective && checks.length)
    return { matched: true, raw, error: "Add an objective after /goal." };
  return {
    matched: true,
    checks,
    action: objective ? "start" : "status",
    objective,
    raw,
    maxAutoContinuations,
    lifetimeMaxTurns,
  };
}

export function buildPersistentGoalPrompt(
  objective: string,
  context?: string,
  checks: GoalCompletionCheck[] = [],
): string {
  const trimmedObjective = String(objective || "").trim();
  const trimmedContext = String(context || "").trim();
  const contextBlock =
    trimmedContext && trimmedContext !== `/goal ${trimmedObjective}`.trim()
      ? `\n\nInitial context:\n${trimmedContext}`
      : "";

  return [
    "Persistent goal mode is active.",
    "",
    `Goal: ${trimmedObjective}`,
    contextBlock,
    "",
    "Work toward this goal until it is verified complete, explicitly blocked, or paused by the user.",
    "Use the goal as the source of truth across continuations. Keep progress visible, continue after turn-window exhaustion when there is still useful progress to make, and avoid stopping after partial progress.",
    checks.length
      ? "Required completion checks:"
      : "Completion requires user-defined checks. Ask the user to add them with /goal checks if none are attached.",
    ...checks.map((check) => `- ${describeGoalCheck(check)}`),
    "Use the normal approval controls. Run exact check commands in the workspace root in the foreground. Use the application execution service for readback, and avoid repeating external changes to obtain evidence.",
    "Report the concrete outcome and any blockers. The runtime decides completion from recorded evidence.",
  ].join("\n");
}

export function buildPersistentGoalAgentConfig(
  parsed: ParsedGoalSlashCommand,
  now: number,
  base?: AgentConfig,
): AgentConfig {
  const objective = String(parsed.objective || "").trim();
  const goalMode: PersistentTaskGoalConfig = {
    objective,
    status: "active",
    checks: parsed.checks ?? [],
    createdAt: now,
    updatedAt: now,
  };
  if (typeof parsed.maxAutoContinuations === "number") {
    goalMode.maxAutoContinuations = parsed.maxAutoContinuations;
  }
  if (typeof parsed.lifetimeMaxTurns === "number") {
    goalMode.lifetimeMaxTurns = parsed.lifetimeMaxTurns;
  }

  return {
    ...base,
    goalMode,
    executionMode: "execute",
    deepWorkMode: true,
    autoReportEnabled: true,
    progressJournalEnabled: true,
    autoContinueOnTurnLimit: true,
    maxAutoContinuations: parsed.maxAutoContinuations ?? base?.maxAutoContinuations ?? 12,
    lifetimeMaxTurns: parsed.lifetimeMaxTurns ?? base?.lifetimeMaxTurns ?? 1200,
    minProgressScoreForAutoContinue: base?.minProgressScoreForAutoContinue ?? -0.05,
    continuationStrategy: "adaptive_progress",
    compactOnContinuation: true,
    globalNoProgressCircuitBreaker: base?.globalNoProgressCircuitBreaker ?? 4,
    loopWarningThreshold: base?.loopWarningThreshold ?? 3,
    loopCriticalThreshold: base?.loopCriticalThreshold ?? 5,
  };
}
