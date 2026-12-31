import Database from "better-sqlite3";
import {
  addAwuOutcome,
  addInterventionRow,
  awuCompletedCondition,
  awuOutcomeExpression,
  emptyAwuOutcomeCounts,
  emptyInterventionCounts,
  interventionCountsSql,
  type AwuOutcomeCounts,
  type InterventionCounts,
} from "./awu-outcomes";
import { normalizeLlmProviderType } from "../../shared/llmProviderDisplay";
import { usageLocalDateKey, type UsageInsightsDateRange } from "../../shared/usageInsightsDates";
import type { UsageSessionBreakdown } from "../../shared/usageSessionBreakdown";
import { UsageInsightsProjector } from "./UsageInsightsProjector";
import {
  buildSessionUsageBreakdown,
  type SessionUsageCallGroup,
  type SessionUsageTaskRow,
} from "./usage-session-breakdown";
import { providerLogPayloadAt, routingPayloadAt } from "./usage-sql";
import { calculateCost, getCacheTokenAccounting, isModelPriced } from "../agent/llm/pricing";
import type { DatabaseClient } from "../database/async/DatabaseClient";
import { localTasksSql } from "../database/local-tasks-sql";

/**
 * How a report is computed, decided on the host (which owns the projector state) and run
 * wherever the connection is: the host, or the reporting reader worker (DB4).
 */
export type UsageReportPlan =
  | { kind: "fast" }
  | {
      kind: "duringBackfill";
      watermarks: { taskWatermarkMs: number; eventWatermarkMs: number; llmWatermarkMs: number };
    }
  | { kind: "raw"; canonical: boolean };

function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

export interface UsageInsightsCostByModelRow {
  model: string;
  cost: number;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  distinctTasks: number;
  /** False when some calls used a model without a known price, so `cost` is a lower bound. */
  costKnown: boolean;
}

export interface UsageInsightsLlmSummary {
  totalLlmCalls: number;
  totalCost: number;
  /** Percentage of LLM calls with cost > 0; null if no calls */
  chargeableCallRate: number | null;
  avgTokensPerCall: number | null;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCachedTokens: number;
  /** cached / input as percentage when input > 0 */
  cacheReadRate: number | null;
  distinctTaskCount: number;
  /** Calls whose model has no known price; their cost is excluded from totalCost. */
  unpricedCallCount: number;
}

export interface UsageInsightsJevPurposeRow {
  purpose: string;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  reportedCost: number;
}

export interface UsageInsightsJevSummary {
  totalJevCalls: number;
  successfulCalls: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalReportedCost: number;
  avgLatencyMs: number | null;
  cacheHitRate: number | null;
  distinctTaskCount: number;
  byPurpose: UsageInsightsJevPurposeRow[];
}

export interface UsageInsightsRequestDay {
  dateKey: string;
  llmCalls: number;
  cost: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
}

export interface UsageInsightsAwuDay {
  dateKey: string;
  awuCount: number;
  totalTokens: number;
  totalCost: number;
  tokensPerAwu: number | null;
  costPerAwu: number | null;
  verifiedCount: number;
  costPerVerifiedAwu: number | null;
}

export interface UsageInsightsProviderSlice {
  provider: string;
  calls: number;
  distinctTasks: number;
  cost: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  percent: number;
}

export interface UsageInsightsPersonaMetric {
  personaId: string;
  personaName: string;
  total: number;
  completed: number;
  failed: number;
  cancelled: number;
  successRate: number;
  avgCompletionTimeMs: number | null;
  avgAttempts: number | null;
  totalCost: number;
}

export interface UsageInsightsFeedbackMetrics {
  totalFeedback: number;
  accepted: number;
  rejected: number;
  satisfactionRate: number | null;
  topRejectionReasons: Array<{ reason: string; count: number }>;
}

export interface UsageInsightsRetryMetrics {
  avgAttempts: number | null;
  retriedTasks: number;
  retriedRate: number | null;
  maxAttempts: number;
}

export interface UsageInsights {
  periodStart: number;
  periodEnd: number;
  workspaceId: string | null;
  generatedAt: number;

  taskMetrics: {
    totalCreated: number;
    completed: number;
    failed: number;
    cancelled: number;
    avgCompletionTimeMs: number | null;
  };

  costMetrics: {
    totalCost: number;
    totalInputTokens: number;
    totalOutputTokens: number;
    costByModel: UsageInsightsCostByModelRow[];
  };

  /** LLM call success: llm_usage / (llm_usage + llm_error events); null if no denominator */
  llmSuccessRate: number | null;

  llmSummary: UsageInsightsLlmSummary;

  /** Jev provider usage is reported separately and is never run through LLM pricing. */
  jevSummary: UsageInsightsJevSummary;

  /** Usage by kind of work, and the sessions that used the most. */
  sessionUsage: UsageSessionBreakdown;

  requestsByDay: UsageInsightsRequestDay[];

  providerBreakdown: UsageInsightsProviderSlice[];

  activityPattern: {
    tasksByDayOfWeek: number[];
    tasksByHour: number[];
    mostActiveDay: string;
    mostActiveHour: number;
  };

  topSkills: Array<{ skill: string; count: number }>;

  personaMetrics: UsageInsightsPersonaMetric[];

  feedbackMetrics: UsageInsightsFeedbackMetrics;

  retryMetrics: UsageInsightsRetryMetrics;

  executionMetrics: {
    totalPromptTokens: number;
    totalCompletionTokens: number;
    totalTokens: number;
    totalLlmCalls: number;
    avgTokensPerLlmCall: number | null;
    avgTokensPerTask: number | null;
    outputInputRatio: number | null;
    totalToolCalls: number;
    totalToolResults: number;
    toolErrors: number;
    toolBlocked: number;
    toolWarnings: number;
    toolCompletionRate: number | null;
    uniqueTools: number;
    topTools: Array<{ tool: string; calls: number; errors: number }>;
  };

  awuMetrics: {
    /** Completed work units of any terminal status (the pre-verification count). */
    awuCount: number;
    totalTokens: number;
    totalCost: number;
    tokensPerAwu: number | null;
    /** Cost per completed unit of any status; shown as a secondary number. */
    costPerAwu: number | null;
    awuPerDollar: number | null;
    /** Units that ended `ok` without an unmet or partial outcome contract. */
    verifiedCount: number;
    /** Verified units whose outcome contract was satisfied by a server-side check. */
    verifiedByContractCount: number;
    partialCount: number;
    needsUserActionCount: number;
    tokensPerVerifiedAwu: number | null;
    /** All model cost in the period, retries and provider escalations included, per verified unit. */
    costPerVerifiedAwu: number | null;
    byDay: UsageInsightsAwuDay[];
    trend: {
      previousAwuCount: number;
      previousTokensPerAwu: number | null;
      previousCostPerAwu: number | null;
      tokensPerAwuChange: number | null;
      costPerAwuChange: number | null;
      previousVerifiedCount: number;
      previousCostPerVerifiedAwu: number | null;
      costPerVerifiedAwuChange: number | null;
    };
    /** How often a person stepped in, and how often work escalated or was re-run. */
    interventions: {
      approvalDecisions: number;
      inputAnswers: number;
      steeringMessages: number;
      /** Approval decisions, input answers and steering messages. */
      humanInterventions: number;
      providerEscalations: number;
      reworkRuns: number;
      /** Human interventions per completed unit of any status. */
      perCompletedUnit: number | null;
    };
  };

  formatted: string;
}

interface LlmUsageScanResult {
  totalCost: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCachedTokens: number;
  totalLlmCalls: number;
  chargeableCalls: number;
  unpricedCalls: number;
  distinctTaskIds: Set<string>;
  byModel: Map<
    string,
    {
      cost: number;
      calls: number;
      unpricedCalls: number;
      inputTokens: number;
      outputTokens: number;
      cachedTokens: number;
      taskIds: Set<string>;
    }
  >;
  byDay: Map<
    string,
    {
      llmCalls: number;
      cost: number;
      inputTokens: number;
      outputTokens: number;
      cachedTokens: number;
    }
  >;
  byProvider: Map<
    string,
    {
      calls: number;
      cost: number;
      inputTokens: number;
      outputTokens: number;
      cachedTokens: number;
      taskIds: Set<string>;
    }
  >;
}

/** Returns a SQL WHERE fragment and params for optional workspace filtering. */
function wsFilter(
  workspaceId: string | null,
  alias: string,
): { clause: string; params: unknown[] } {
  if (workspaceId) return { clause: `${alias}workspace_id = ? AND `, params: [workspaceId] };
  return { clause: "", params: [] };
}

/** The same for the tasks table, counting only the sessions that ran on this computer. */
function localTaskFilter(
  workspaceId: string | null,
  alias: string,
): { clause: string; params: unknown[] } {
  const workspace = wsFilter(workspaceId, alias);
  return {
    clause: `${localTasksSql(alias)} AND ${workspace.clause}`,
    params: workspace.params,
  };
}

function emptyLlmScan(): LlmUsageScanResult {
  return {
    totalCost: 0,
    totalInputTokens: 0,
    totalOutputTokens: 0,
    totalCachedTokens: 0,
    totalLlmCalls: 0,
    chargeableCalls: 0,
    unpricedCalls: 0,
    distinctTaskIds: new Set(),
    byModel: new Map(),
    byDay: new Map(),
    byProvider: new Map(),
  };
}

function mergeLlmScans(target: LlmUsageScanResult, source: LlmUsageScanResult): LlmUsageScanResult {
  target.totalCost += source.totalCost;
  target.totalInputTokens += source.totalInputTokens;
  target.totalOutputTokens += source.totalOutputTokens;
  target.totalCachedTokens += source.totalCachedTokens;
  target.totalLlmCalls += source.totalLlmCalls;
  target.chargeableCalls += source.chargeableCalls;
  target.unpricedCalls += source.unpricedCalls;

  for (const taskId of source.distinctTaskIds) {
    target.distinctTaskIds.add(taskId);
  }

  for (const [model, data] of source.byModel.entries()) {
    const current = target.byModel.get(model) ?? {
      cost: 0,
      calls: 0,
      unpricedCalls: 0,
      inputTokens: 0,
      outputTokens: 0,
      cachedTokens: 0,
      taskIds: new Set<string>(),
    };
    current.cost += data.cost;
    current.calls += data.calls;
    current.unpricedCalls += data.unpricedCalls;
    current.inputTokens += data.inputTokens;
    current.outputTokens += data.outputTokens;
    current.cachedTokens += data.cachedTokens;
    for (const taskId of data.taskIds) {
      current.taskIds.add(taskId);
    }
    target.byModel.set(model, current);
  }

  for (const [dateKey, data] of source.byDay.entries()) {
    const current = target.byDay.get(dateKey) ?? {
      llmCalls: 0,
      cost: 0,
      inputTokens: 0,
      outputTokens: 0,
      cachedTokens: 0,
    };
    current.llmCalls += data.llmCalls;
    current.cost += data.cost;
    current.inputTokens += data.inputTokens;
    current.outputTokens += data.outputTokens;
    current.cachedTokens += data.cachedTokens;
    target.byDay.set(dateKey, current);
  }

  for (const [provider, data] of source.byProvider.entries()) {
    const current = target.byProvider.get(provider) ?? {
      calls: 0,
      cost: 0,
      inputTokens: 0,
      outputTokens: 0,
      cachedTokens: 0,
      taskIds: new Set<string>(),
    };
    current.calls += data.calls;
    current.cost += data.cost;
    current.inputTokens += data.inputTokens;
    current.outputTokens += data.outputTokens;
    current.cachedTokens += data.cachedTokens;
    for (const taskId of data.taskIds) {
      current.taskIds.add(taskId);
    }
    target.byProvider.set(provider, current);
  }

  return target;
}

function collectLocalDateKeysInRange(periodStart: number, periodEnd: number): string[] {
  const keys: string[] = [];
  const d = new Date(periodStart);
  d.setHours(0, 0, 0, 0);
  const end = new Date(periodEnd);
  end.setHours(0, 0, 0, 0);
  while (d.getTime() <= end.getTime()) {
    keys.push(usageLocalDateKey(d.getTime()));
    d.setDate(d.getDate() + 1);
  }
  return keys;
}

/**
 * Aggregates usage data from the tasks and task_events tables
 * to produce weekly/monthly insight reports.
 */
interface TaskMetricsAccumulator {
  totalCreated: number;
  completed: number;
  failed: number;
  cancelled: number;
  completedDurationMsSum: number;
  completedDurationCount: number;
}

interface RetryAccumulator {
  attemptSum: number;
  attemptCount: number;
  retriedTasks: number;
  maxAttempts: number;
}

interface ActivityAccumulator {
  tasksByDayOfWeek: number[];
  tasksByHour: number[];
}

interface FeedbackAccumulator {
  accepted: number;
  rejected: number;
  reasons: Map<string, number>;
}

interface ToolAccumulator {
  totalToolCalls: number;
  totalToolResults: number;
  toolErrors: number;
  toolBlocked: number;
  toolWarnings: number;
  toolMap: Map<string, { calls: number; errors: number }>;
}

interface PersonaAccumulatorEntry {
  personaId: string;
  personaName: string;
  total: number;
  completed: number;
  failed: number;
  cancelled: number;
  completionDurationMsSum: number;
  completionDurationCount: number;
  attemptsSum: number;
  attemptsCount: number;
  totalCost: number;
}

interface AwuAccumulator extends AwuOutcomeCounts {
  byDay: Map<string, number>;
  verifiedByDay: Map<string, number>;
  interventions: InterventionCounts;
}

interface NonLlmAccumulator {
  taskMetrics: TaskMetricsAccumulator;
  retry: RetryAccumulator;
  activity: ActivityAccumulator;
  topSkills: Map<string, number>;
  persona: Map<string, PersonaAccumulatorEntry>;
  feedback: FeedbackAccumulator;
  tools: ToolAccumulator;
  awu: AwuAccumulator;
}

function emptyTaskMetricsAccumulator(): TaskMetricsAccumulator {
  return {
    totalCreated: 0,
    completed: 0,
    failed: 0,
    cancelled: 0,
    completedDurationMsSum: 0,
    completedDurationCount: 0,
  };
}

function emptyRetryAccumulator(): RetryAccumulator {
  return {
    attemptSum: 0,
    attemptCount: 0,
    retriedTasks: 0,
    maxAttempts: 0,
  };
}

function emptyActivityAccumulator(): ActivityAccumulator {
  return {
    tasksByDayOfWeek: Array.from({ length: 7 }, () => 0),
    tasksByHour: Array.from({ length: 24 }, () => 0),
  };
}

function emptyFeedbackAccumulator(): FeedbackAccumulator {
  return {
    accepted: 0,
    rejected: 0,
    reasons: new Map(),
  };
}

function emptyToolAccumulator(): ToolAccumulator {
  return {
    totalToolCalls: 0,
    totalToolResults: 0,
    toolErrors: 0,
    toolBlocked: 0,
    toolWarnings: 0,
    toolMap: new Map(),
  };
}

function emptyAwuAccumulator(): AwuAccumulator {
  return {
    ...emptyAwuOutcomeCounts(),
    byDay: new Map(),
    verifiedByDay: new Map(),
    interventions: emptyInterventionCounts(),
  };
}

function addCount(map: Map<string, number>, key: string, count: number): void {
  if (count) map.set(key, (map.get(key) || 0) + count);
}

function emptyNonLlmAccumulator(): NonLlmAccumulator {
  return {
    taskMetrics: emptyTaskMetricsAccumulator(),
    retry: emptyRetryAccumulator(),
    activity: emptyActivityAccumulator(),
    topSkills: new Map(),
    persona: new Map(),
    feedback: emptyFeedbackAccumulator(),
    tools: emptyToolAccumulator(),
    awu: emptyAwuAccumulator(),
  };
}

function mergeAwuInto(target: AwuAccumulator, source: AwuAccumulator): void {
  target.awuCount += source.awuCount;
  target.verifiedCount += source.verifiedCount;
  target.verifiedByContractCount += source.verifiedByContractCount;
  target.partialCount += source.partialCount;
  target.needsUserActionCount += source.needsUserActionCount;
  for (const [dateKey, count] of source.byDay) addCount(target.byDay, dateKey, count);
  for (const [dateKey, count] of source.verifiedByDay)
    addCount(target.verifiedByDay, dateKey, count);
  for (const key of Object.keys(source.interventions) as Array<keyof InterventionCounts>) {
    target.interventions[key] += source.interventions[key];
  }
}

function percentChange(current: number | null, previous: number | null): number | null {
  return current !== null && previous !== null && previous > 0
    ? ((current - previous) / previous) * 100
    : null;
}

/**
 * AWU metrics from outcome counts and model usage. Verified cost divides all model cost in the
 * period (retries and provider escalations included) by verified units only.
 */
function composeAwuMetrics(input: {
  periodStart: number;
  periodEnd: number;
  awu: AwuAccumulator;
  totalTokens: number;
  totalCost: number;
  llmByDay: LlmUsageScanResult["byDay"];
  previousAwu: AwuAccumulator;
  previousTokens: number;
  previousCost: number;
}): UsageInsights["awuMetrics"] {
  const { awu, totalTokens, totalCost, previousAwu } = input;
  const per = (value: number, units: number) => (units > 0 ? value / units : null);
  const tokensPer = (value: number, units: number) =>
    units > 0 ? Math.round(value / units) : null;
  const tokensPerAwu = tokensPer(totalTokens, awu.awuCount);
  const costPerAwu = per(totalCost, awu.awuCount);
  const costPerVerifiedAwu = per(totalCost, awu.verifiedCount);
  const previousTokensPerAwu = tokensPer(input.previousTokens, previousAwu.awuCount);
  const previousCostPerAwu = per(input.previousCost, previousAwu.awuCount);
  const previousCostPerVerifiedAwu = per(input.previousCost, previousAwu.verifiedCount);
  const humanInterventions =
    awu.interventions.approvalDecisions +
    awu.interventions.inputAnswers +
    awu.interventions.steeringMessages;
  return {
    awuCount: awu.awuCount,
    totalTokens,
    totalCost,
    tokensPerAwu,
    costPerAwu,
    awuPerDollar: totalCost > 0 ? awu.awuCount / totalCost : null,
    verifiedCount: awu.verifiedCount,
    verifiedByContractCount: awu.verifiedByContractCount,
    partialCount: awu.partialCount,
    needsUserActionCount: awu.needsUserActionCount,
    tokensPerVerifiedAwu: tokensPer(totalTokens, awu.verifiedCount),
    costPerVerifiedAwu,
    byDay: collectLocalDateKeysInRange(input.periodStart, input.periodEnd).map((dateKey) => {
      const dayAwuCount = awu.byDay.get(dateKey) || 0;
      const dayVerified = awu.verifiedByDay.get(dateKey) || 0;
      const llmDay = input.llmByDay.get(dateKey);
      const dayTokens = (llmDay?.inputTokens || 0) + (llmDay?.outputTokens || 0);
      const dayCost = llmDay?.cost || 0;
      return {
        dateKey,
        awuCount: dayAwuCount,
        totalTokens: dayTokens,
        totalCost: dayCost,
        tokensPerAwu: tokensPer(dayTokens, dayAwuCount),
        costPerAwu: per(dayCost, dayAwuCount),
        verifiedCount: dayVerified,
        costPerVerifiedAwu: per(dayCost, dayVerified),
      };
    }),
    trend: {
      previousAwuCount: previousAwu.awuCount,
      previousTokensPerAwu,
      previousCostPerAwu,
      tokensPerAwuChange: percentChange(tokensPerAwu, previousTokensPerAwu),
      costPerAwuChange: percentChange(costPerAwu, previousCostPerAwu),
      previousVerifiedCount: previousAwu.verifiedCount,
      previousCostPerVerifiedAwu,
      costPerVerifiedAwuChange: percentChange(costPerVerifiedAwu, previousCostPerVerifiedAwu),
    },
    interventions: {
      ...awu.interventions,
      humanInterventions,
      perCompletedUnit: awu.awuCount > 0 ? humanInterventions / awu.awuCount : null,
    },
  };
}

function startOfLocalDay(timestampMs: number): number {
  const d = new Date(timestampMs);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function nextLocalDayStart(timestampMs: number): number {
  const d = new Date(startOfLocalDay(timestampMs));
  d.setDate(d.getDate() + 1);
  return d.getTime();
}

function mergeNumberMap(target: Map<string, number>, source: Map<string, number>): void {
  for (const [key, value] of source.entries()) {
    target.set(key, (target.get(key) || 0) + value);
  }
}

function mergeNonLlmAccumulator(
  target: NonLlmAccumulator,
  source: NonLlmAccumulator,
): NonLlmAccumulator {
  target.taskMetrics.totalCreated += source.taskMetrics.totalCreated;
  target.taskMetrics.completed += source.taskMetrics.completed;
  target.taskMetrics.failed += source.taskMetrics.failed;
  target.taskMetrics.cancelled += source.taskMetrics.cancelled;
  target.taskMetrics.completedDurationMsSum += source.taskMetrics.completedDurationMsSum;
  target.taskMetrics.completedDurationCount += source.taskMetrics.completedDurationCount;

  target.retry.attemptSum += source.retry.attemptSum;
  target.retry.attemptCount += source.retry.attemptCount;
  target.retry.retriedTasks += source.retry.retriedTasks;
  target.retry.maxAttempts = Math.max(target.retry.maxAttempts, source.retry.maxAttempts);

  for (let index = 0; index < 7; index += 1) {
    target.activity.tasksByDayOfWeek[index] += source.activity.tasksByDayOfWeek[index] || 0;
  }
  for (let index = 0; index < 24; index += 1) {
    target.activity.tasksByHour[index] += source.activity.tasksByHour[index] || 0;
  }

  mergeNumberMap(target.topSkills, source.topSkills);

  for (const [personaId, entry] of source.persona.entries()) {
    const current = target.persona.get(personaId) ?? {
      personaId,
      personaName: entry.personaName,
      total: 0,
      completed: 0,
      failed: 0,
      cancelled: 0,
      completionDurationMsSum: 0,
      completionDurationCount: 0,
      attemptsSum: 0,
      attemptsCount: 0,
      totalCost: 0,
    };
    current.personaName = entry.personaName;
    current.total += entry.total;
    current.completed += entry.completed;
    current.failed += entry.failed;
    current.cancelled += entry.cancelled;
    current.completionDurationMsSum += entry.completionDurationMsSum;
    current.completionDurationCount += entry.completionDurationCount;
    current.attemptsSum += entry.attemptsSum;
    current.attemptsCount += entry.attemptsCount;
    current.totalCost += entry.totalCost;
    target.persona.set(personaId, current);
  }

  target.feedback.accepted += source.feedback.accepted;
  target.feedback.rejected += source.feedback.rejected;
  mergeNumberMap(target.feedback.reasons, source.feedback.reasons);

  target.tools.totalToolCalls += source.tools.totalToolCalls;
  target.tools.totalToolResults += source.tools.totalToolResults;
  target.tools.toolErrors += source.tools.toolErrors;
  target.tools.toolBlocked += source.tools.toolBlocked;
  target.tools.toolWarnings += source.tools.toolWarnings;
  for (const [tool, entry] of source.tools.toolMap.entries()) {
    const current = target.tools.toolMap.get(tool) ?? { calls: 0, errors: 0 };
    current.calls += entry.calls;
    current.errors += entry.errors;
    target.tools.toolMap.set(tool, current);
  }

  target.awu.awuCount += source.awu.awuCount;
  target.awu.verifiedCount += source.awu.verifiedCount;
  target.awu.verifiedByContractCount += source.awu.verifiedByContractCount;
  target.awu.partialCount += source.awu.partialCount;
  target.awu.needsUserActionCount += source.awu.needsUserActionCount;
  for (const [dateKey, count] of source.awu.byDay.entries()) {
    target.awu.byDay.set(dateKey, (target.awu.byDay.get(dateKey) || 0) + count);
  }
  for (const [dateKey, count] of source.awu.verifiedByDay.entries()) {
    addCount(target.awu.verifiedByDay, dateKey, count);
  }
  for (const key of Object.keys(source.awu.interventions) as Array<keyof InterventionCounts>) {
    target.awu.interventions[key] += source.awu.interventions[key];
  }

  return target;
}

export class UsageInsightsService {
  constructor(private db: Database.Database) {}

  /**
   * Estimate cost for history rows recorded without one, using the same shared
   * pricing as live tasks (src/electron/agent/llm/pricing.ts).
   */
  private estimateCost(
    modelKey: string,
    providerType: string | null,
    inputTokens: number,
    outputTokens: number,
    cachedTokens: number,
  ): number {
    return calculateCost(
      modelKey,
      inputTokens,
      outputTokens,
      cachedTokens,
      0,
      getCacheTokenAccounting(providerType, modelKey),
      { providerType },
    );
  }

  private parseJsonObject(value?: string | null): Record<string, unknown> | null {
    if (typeof value !== "string" || !value.trim()) return null;
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  }

  private getProviderTypeFromRoutingPayload(routingPayload?: string | null): string | null {
    const payload = this.parseJsonObject(routingPayload);
    const activeProvider =
      typeof payload?.activeProvider === "string"
        ? payload.activeProvider
        : typeof payload?.currentProvider === "string"
          ? payload.currentProvider
          : null;
    const normalized = normalizeLlmProviderType(activeProvider);
    return normalized && normalized !== "unknown" ? normalized : null;
  }

  private getProviderTypeFromAgentConfig(agentConfig?: string | null): string | null {
    const payload = this.parseJsonObject(agentConfig);
    const providerType = typeof payload?.providerType === "string" ? payload.providerType : null;
    const normalized = normalizeLlmProviderType(providerType);
    return normalized && normalized !== "unknown" ? normalized : null;
  }

  private getProviderTypeFromLogPayload(logPayload?: string | null): string | null {
    const payload = this.parseJsonObject(logPayload);
    const message = typeof payload?.message === "string" ? payload.message : null;
    if (!message) return null;
    const match = message.match(/\bprovider=([a-z0-9._-]+)/i);
    const normalized = normalizeLlmProviderType(match?.[1]?.toLowerCase() || null);
    return normalized && normalized !== "unknown" ? normalized : null;
  }

  private resolveProviderType(entry: {
    providerType?: string | null;
    routingPayload?: string | null;
    providerLogPayload?: string | null;
    agentConfig?: string | null;
  }): string {
    const direct = normalizeLlmProviderType(entry.providerType);
    if (direct && direct !== "unknown") return direct;

    const routed = this.getProviderTypeFromRoutingPayload(entry.routingPayload);
    if (routed) return routed;

    const logged = this.getProviderTypeFromLogPayload(entry.providerLogPayload);
    if (logged) return logged;

    const taskConfig = this.getProviderTypeFromAgentConfig(entry.agentConfig);
    if (taskConfig) return taskConfig;

    return "unknown";
  }

  private applyUsageScanEntry(
    out: LlmUsageScanResult,
    entry: {
      taskId?: string | null;
      timestamp: number;
      providerType?: string | null;
      modelKey?: string | null;
      modelId?: string | null;
      inputTokens?: number;
      outputTokens?: number;
      cachedTokens?: number;
      cost?: number;
    },
  ): void {
    const deltaInput =
      typeof entry.inputTokens === "number" && Number.isFinite(entry.inputTokens)
        ? entry.inputTokens
        : 0;
    const deltaOutput =
      typeof entry.outputTokens === "number" && Number.isFinite(entry.outputTokens)
        ? entry.outputTokens
        : 0;
    const deltaCached =
      typeof entry.cachedTokens === "number" && Number.isFinite(entry.cachedTokens)
        ? entry.cachedTokens
        : 0;
    const modelKey =
      (typeof entry.modelKey === "string" && entry.modelKey) ||
      (typeof entry.modelId === "string" && entry.modelId) ||
      "unknown";
    const rawCost = typeof entry.cost === "number" && Number.isFinite(entry.cost) ? entry.cost : 0;
    const providerForPricing = normalizeLlmProviderType(entry.providerType) || null;
    // A recorded $0 with tokens is ambiguous: older builds stored unknown prices as 0.
    // Classify at read time so existing history is covered without a migration.
    const unpriced =
      rawCost <= 0 && deltaInput + deltaOutput > 0 && !isModelPriced(modelKey, providerForPricing);
    const deltaCost =
      rawCost > 0
        ? rawCost
        : deltaInput + deltaOutput > 0 && !unpriced
          ? this.estimateCost(modelKey, providerForPricing, deltaInput, deltaOutput, deltaCached)
          : 0;

    out.totalCost += deltaCost;
    out.totalInputTokens += deltaInput;
    out.totalOutputTokens += deltaOutput;
    out.totalCachedTokens += deltaCached;
    out.totalLlmCalls += 1;
    if (deltaCost > 0) out.chargeableCalls += 1;
    if (unpriced) out.unpricedCalls += 1;
    if (entry.taskId) out.distinctTaskIds.add(entry.taskId);

    const byModel = out.byModel.get(modelKey) ?? {
      cost: 0,
      calls: 0,
      unpricedCalls: 0,
      inputTokens: 0,
      outputTokens: 0,
      cachedTokens: 0,
      taskIds: new Set<string>(),
    };
    byModel.cost += deltaCost;
    byModel.calls += 1;
    if (unpriced) byModel.unpricedCalls += 1;
    byModel.inputTokens += deltaInput;
    byModel.outputTokens += deltaOutput;
    byModel.cachedTokens += deltaCached;
    if (entry.taskId) byModel.taskIds.add(entry.taskId);
    out.byModel.set(modelKey, byModel);

    const dayKey = usageLocalDateKey(entry.timestamp);
    const day = out.byDay.get(dayKey) ?? {
      llmCalls: 0,
      cost: 0,
      inputTokens: 0,
      outputTokens: 0,
      cachedTokens: 0,
    };
    day.llmCalls += 1;
    day.cost += deltaCost;
    day.inputTokens += deltaInput;
    day.outputTokens += deltaOutput;
    day.cachedTokens += deltaCached;
    out.byDay.set(dayKey, day);

    const provider = normalizeLlmProviderType(entry.providerType) || "unknown";
    const byProvider = out.byProvider.get(provider) ?? {
      calls: 0,
      cost: 0,
      inputTokens: 0,
      outputTokens: 0,
      cachedTokens: 0,
      taskIds: new Set<string>(),
    };
    byProvider.calls += 1;
    byProvider.cost += deltaCost;
    byProvider.inputTokens += deltaInput;
    byProvider.outputTokens += deltaOutput;
    byProvider.cachedTokens += deltaCached;
    if (entry.taskId) byProvider.taskIds.add(entry.taskId);
    out.byProvider.set(provider, byProvider);
  }

  /**
   * The earliest task in scope. Synchronous on this connection; hosts call
   * `earliestActivityMs`, which runs it as a report unit on the reporting reader (DB6).
   */
  getEarliestActivityMs(workspaceId: string | null): number | null {
    const ws = localTaskFilter(workspaceId, "");
    const row = this.db
      .prepare(
        `SELECT MIN(created_at) as earliest FROM tasks WHERE ${ws.clause} created_at IS NOT NULL`,
      )
      .get(...ws.params) as { earliest: number | null } | undefined;
    return row?.earliest ?? null;
  }

  generate(
    workspaceId: string | null,
    periodDays = 7,
    range?: UsageInsightsDateRange,
  ): UsageInsights {
    const candidateProjector = UsageInsightsProjector.getIfInitialized();
    const projector = candidateProjector?.isForDatabase(this.db) ? candidateProjector : null;
    if (projector) {
      projector.warm();
      const cacheKey = `${workspaceId || "__all__"}|${periodDays}|${range ? `${range.startMs}|${range.endMs}|` : ""}jev-ledger-v1`;
      const cached = projector.getCachedReport<UsageInsights>(cacheKey);
      if (cached) {
        return cached;
      }

      if (projector.isBackfillComplete()) {
        const result = this.generateFast(workspaceId, periodDays, range?.endMs, range?.startMs);
        if (range) result.generatedAt = Date.now();
        projector.setCachedReport(cacheKey, result);
        return result;
      }

      const result = this.generateDuringBackfill(
        workspaceId,
        periodDays,
        projector,
        range?.endMs,
        range?.startMs,
      );
      if (range) result.generatedAt = Date.now();
      projector.setCachedReport(cacheKey, result);
      return result;
    }

    const result = this.generateRawWindow(
      workspaceId,
      periodDays,
      undefined,
      range?.endMs,
      range?.startMs,
    );
    if (range) result.generatedAt = Date.now();
    return result;
  }

  /**
   * The report computed in the reporting reader: the host decides the plan from the
   * projector state and the scans run on the reader's connection. A reader failure is
   * raised to the caller, never replaced by a host scan or an empty report.
   */
  async generateInReader(
    reader: DatabaseClient,
    workspaceId: string | null,
    periodDays = 7,
    options: { signal?: AbortSignal; range?: UsageInsightsDateRange } = {},
  ): Promise<UsageInsights> {
    const candidateProjector = UsageInsightsProjector.getIfInitialized();
    const projector = candidateProjector?.isForDatabase(this.db) ? candidateProjector : null;
    if (!projector) {
      return reader.execute(
        "usage.generateReport",
        { workspaceId, periodDays, plan: { kind: "raw", canonical: false }, range: options.range },
        { signal: options.signal },
      );
    }
    projector.warm();
    await projector.flushPendingRefreshesAsync();
    const range = options.range;
    const cacheKey = `${workspaceId || "__all__"}|${periodDays}|${range ? `${range.startMs}|${range.endMs}|` : ""}jev-ledger-v1`;
    const cached = projector.getCachedReport<UsageInsights>(cacheKey);
    if (cached) return cached;
    const version = projector.getCacheVersion();
    const plan: UsageReportPlan = projector.isBackfillComplete()
      ? { kind: "fast" }
      : { kind: "duringBackfill", watermarks: projector.getWatermarks() };
    const result = await reader.execute(
      "usage.generateReport",
      { workspaceId, periodDays, plan, range },
      { signal: options.signal },
    );
    projector.setCachedReport(cacheKey, result, version);
    return result;
  }

  /**
   * Run a report plan on this service's connection. `nowMs` pins the period end, so two
   * computations of the same plan (host and reader, in parity checks) cover one window.
   */
  generateWithPlan(
    workspaceId: string | null,
    periodDays: number,
    plan: UsageReportPlan,
    nowMs = Date.now(),
    range?: UsageInsightsDateRange,
  ): UsageInsights {
    const end = range?.endMs ?? nowMs;
    let result: UsageInsights;
    if (plan.kind === "fast")
      result = this.generateFast(workspaceId, periodDays, end, range?.startMs);
    else if (plan.kind === "duringBackfill") {
      result = this.generateDuringBackfill(
        workspaceId,
        periodDays,
        plan.watermarks,
        end,
        range?.startMs,
      );
    } else {
      result = this.generateRawWindow(workspaceId, periodDays, plan.canonical, end, range?.startMs);
    }
    if (range) result.generatedAt = Date.now();
    return result;
  }

  private generateDuringBackfill(
    workspaceId: string | null,
    periodDays: number,
    source:
      | UsageInsightsProjector
      | Extract<UsageReportPlan, { kind: "duringBackfill" }>["watermarks"],
    now = Date.now(),
    periodStart = now - periodDays * 24 * 60 * 60 * 1000,
  ): UsageInsights {
    const periodEnd = now;
    const { taskWatermarkMs, eventWatermarkMs, llmWatermarkMs } =
      source instanceof UsageInsightsProjector ? source.getWatermarks() : source;
    const nonLlmWatermarkMs =
      taskWatermarkMs > 0 && eventWatermarkMs > 0 ? Math.min(taskWatermarkMs, eventWatermarkMs) : 0;

    if (llmWatermarkMs <= 0 && nonLlmWatermarkMs <= 0) {
      return this.generateRawWindow(workspaceId, periodDays, undefined, now, periodStart);
    }

    const nonLlm =
      nonLlmWatermarkMs > 0
        ? this.readNonLlmAccumulatorOverlay(workspaceId, periodStart, periodEnd, nonLlmWatermarkMs)
        : this.readRawNonLlmAccumulator(workspaceId, periodStart, periodEnd);

    const llmScan = emptyLlmScan();
    let llmErrorCount = 0;
    if (llmWatermarkMs > 0) {
      const llmProcessedEnd = Math.min(periodEnd, llmWatermarkMs);
      mergeLlmScans(
        llmScan,
        this.collectCanonicalLlmUsageScan(workspaceId, periodStart, llmProcessedEnd),
      );
      llmErrorCount += this.countCanonicalLlmErrors(workspaceId, periodStart, llmProcessedEnd);
      if (llmProcessedEnd < periodEnd) {
        mergeLlmScans(
          llmScan,
          this.collectLlmUsageScan(workspaceId, llmProcessedEnd + 1, periodEnd),
        );
        llmErrorCount += this.countLlmErrors(workspaceId, llmProcessedEnd + 1, periodEnd);
      }
    } else {
      mergeLlmScans(
        llmScan,
        this.collectCanonicalLlmUsageScan(workspaceId, periodStart, periodEnd),
      );
      llmErrorCount += this.countCanonicalLlmErrors(workspaceId, periodStart, periodEnd);
    }
    this.applyCanonicalPersonaCosts(nonLlm.persona, workspaceId, periodStart, periodEnd);

    const costMetrics = this.costMetricsFromScan(llmScan);
    const llmSummary = this.llmSummaryFromScan(llmScan);
    const jevSummary = this.collectJevUsageSummary(workspaceId, periodStart, periodEnd);
    const sessionUsage = this.collectSessionUsage(workspaceId, periodStart, periodEnd);
    const requestsByDay = this.requestsByDayFromScan(llmScan, periodStart, periodEnd);
    const providerBreakdown = this.providerBreakdownFromScan(llmScan);
    const denom = llmScan.totalLlmCalls + llmErrorCount;
    const llmSuccessRate = denom > 0 ? (llmScan.totalLlmCalls / denom) * 100 : null;

    const taskMetrics = this.buildTaskMetricsFromAccumulator(nonLlm.taskMetrics);
    const activityPattern = this.buildActivityPatternFromAccumulator(nonLlm.activity);
    const topSkills = this.buildTopSkillsFromAccumulator(nonLlm.topSkills);
    const personaMetrics = this.buildPersonaMetricsFromAccumulator(nonLlm.persona);
    const feedbackMetrics = this.buildFeedbackMetricsFromAccumulator(nonLlm.feedback);
    const retryMetrics = this.buildRetryMetricsFromAccumulator(
      nonLlm.retry,
      taskMetrics.totalCreated,
    );
    const executionMetrics = this.buildExecutionMetricsFromAccumulator(
      nonLlm.tools,
      taskMetrics,
      llmScan,
    );
    const awuMetrics = this.buildAwuMetricsFromAccumulator(
      workspaceId,
      periodStart,
      periodEnd,
      nonLlm.awu,
      llmScan,
    );

    const formatted = this.formatReport(
      periodDays,
      taskMetrics,
      costMetrics,
      activityPattern,
      topSkills,
      personaMetrics,
      feedbackMetrics,
      retryMetrics,
      executionMetrics,
      awuMetrics,
      llmSummary,
      jevSummary,
      llmSuccessRate,
      llmErrorCount,
    );

    return {
      periodStart,
      periodEnd,
      workspaceId,
      generatedAt: now,
      taskMetrics,
      costMetrics,
      llmSuccessRate,
      llmSummary,
      jevSummary,
      sessionUsage,
      requestsByDay,
      providerBreakdown,
      activityPattern,
      topSkills,
      personaMetrics,
      feedbackMetrics,
      retryMetrics,
      executionMetrics,
      awuMetrics,
      formatted,
    };
  }

  private generateRawWindow(
    workspaceId: string | null,
    periodDays = 7,
    canonical?: boolean,
    now = Date.now(),
    periodStart = now - periodDays * 24 * 60 * 60 * 1000,
  ): UsageInsights {
    const periodEnd = now;
    const candidateProjector =
      canonical === undefined ? UsageInsightsProjector.getIfInitialized() : null;
    const projector =
      canonical ?? (candidateProjector?.isForDatabase(this.db) ? candidateProjector : null);

    const taskMetrics = this.getTaskMetrics(workspaceId, periodStart, periodEnd);
    const llmScan = projector
      ? this.collectCanonicalLlmUsageScan(workspaceId, periodStart, periodEnd)
      : this.collectLlmUsageScan(workspaceId, periodStart, periodEnd);
    const llmErrorCount = projector
      ? this.countCanonicalLlmErrors(workspaceId, periodStart, periodEnd)
      : this.countLlmErrors(workspaceId, periodStart, periodEnd);

    const costMetrics = this.costMetricsFromScan(llmScan);
    const llmSummary = this.llmSummaryFromScan(llmScan);
    const jevSummary = this.collectJevUsageSummary(workspaceId, periodStart, periodEnd);
    const sessionUsage = this.collectSessionUsage(workspaceId, periodStart, periodEnd);
    const requestsByDay = this.requestsByDayFromScan(llmScan, periodStart, periodEnd);
    const providerBreakdown = this.providerBreakdownFromScan(llmScan);

    const denom = llmScan.totalLlmCalls + llmErrorCount;
    const llmSuccessRate = denom > 0 ? (llmScan.totalLlmCalls / denom) * 100 : null;

    const activityPattern = this.getActivityPattern(workspaceId, periodStart, periodEnd);
    const topSkills = this.getTopSkills(workspaceId, periodStart, periodEnd);
    const personaMetrics = this.getPersonaMetrics(workspaceId, periodStart, periodEnd);
    const feedbackMetrics = this.getFeedbackMetrics(workspaceId, periodStart, periodEnd);
    const retryMetrics = this.getRetryMetrics(
      workspaceId,
      periodStart,
      periodEnd,
      taskMetrics.totalCreated,
    );
    const executionMetrics = this.getExecutionMetrics(
      workspaceId,
      periodStart,
      periodEnd,
      taskMetrics,
      llmScan,
    );
    const awuMetrics = this.getAwuMetrics(workspaceId, periodStart, periodEnd, llmScan);

    const formatted = this.formatReport(
      periodDays,
      taskMetrics,
      costMetrics,
      activityPattern,
      topSkills,
      personaMetrics,
      feedbackMetrics,
      retryMetrics,
      executionMetrics,
      awuMetrics,
      llmSummary,
      jevSummary,
      llmSuccessRate,
      llmErrorCount,
    );

    return {
      periodStart,
      periodEnd,
      workspaceId,
      generatedAt: now,
      taskMetrics,
      costMetrics,
      llmSuccessRate,
      llmSummary,
      jevSummary,
      sessionUsage,
      requestsByDay,
      providerBreakdown,
      activityPattern,
      topSkills,
      personaMetrics,
      feedbackMetrics,
      retryMetrics,
      executionMetrics,
      awuMetrics,
      formatted,
    };
  }

  private generateFast(
    workspaceId: string | null,
    periodDays = 7,
    now = Date.now(),
    periodStart = now - periodDays * 24 * 60 * 60 * 1000,
  ): UsageInsights {
    const periodEnd = now;

    const nonLlm = this.readNonLlmAccumulatorFast(workspaceId, periodStart, periodEnd);
    const llmScan = this.collectCanonicalLlmUsageScan(workspaceId, periodStart, periodEnd);
    const llmErrorCount = this.countCanonicalLlmErrors(workspaceId, periodStart, periodEnd);
    this.applyCanonicalPersonaCosts(nonLlm.persona, workspaceId, periodStart, periodEnd);

    const costMetrics = this.costMetricsFromScan(llmScan);
    const llmSummary = this.llmSummaryFromScan(llmScan);
    const jevSummary = this.collectJevUsageSummary(workspaceId, periodStart, periodEnd);
    const sessionUsage = this.collectSessionUsage(workspaceId, periodStart, periodEnd);
    const requestsByDay = this.requestsByDayFromScan(llmScan, periodStart, periodEnd);
    const providerBreakdown = this.providerBreakdownFromScan(llmScan);
    const denom = llmScan.totalLlmCalls + llmErrorCount;
    const llmSuccessRate = denom > 0 ? (llmScan.totalLlmCalls / denom) * 100 : null;

    const taskMetrics = this.buildTaskMetricsFromAccumulator(nonLlm.taskMetrics);
    const activityPattern = this.buildActivityPatternFromAccumulator(nonLlm.activity);
    const topSkills = this.buildTopSkillsFromAccumulator(nonLlm.topSkills);
    const personaMetrics = this.buildPersonaMetricsFromAccumulator(nonLlm.persona);
    const feedbackMetrics = this.buildFeedbackMetricsFromAccumulator(nonLlm.feedback);
    const retryMetrics = this.buildRetryMetricsFromAccumulator(
      nonLlm.retry,
      taskMetrics.totalCreated,
    );
    const executionMetrics = this.buildExecutionMetricsFromAccumulator(
      nonLlm.tools,
      taskMetrics,
      llmScan,
    );
    const awuMetrics = this.buildAwuMetricsFromAccumulator(
      workspaceId,
      periodStart,
      periodEnd,
      nonLlm.awu,
      llmScan,
    );

    const formatted = this.formatReport(
      periodDays,
      taskMetrics,
      costMetrics,
      activityPattern,
      topSkills,
      personaMetrics,
      feedbackMetrics,
      retryMetrics,
      executionMetrics,
      awuMetrics,
      llmSummary,
      jevSummary,
      llmSuccessRate,
      llmErrorCount,
    );

    return {
      periodStart,
      periodEnd,
      workspaceId,
      generatedAt: now,
      taskMetrics,
      costMetrics,
      llmSuccessRate,
      llmSummary,
      jevSummary,
      sessionUsage,
      requestsByDay,
      providerBreakdown,
      activityPattern,
      topSkills,
      personaMetrics,
      feedbackMetrics,
      retryMetrics,
      executionMetrics,
      awuMetrics,
      formatted,
    };
  }

  private readNonLlmAccumulatorFast(
    workspaceId: string | null,
    periodStart: number,
    periodEnd: number,
  ): NonLlmAccumulator {
    const firstFullDayStart = nextLocalDayStart(periodStart);
    const lastDayStart = startOfLocalDay(periodEnd);

    if (firstFullDayStart >= lastDayStart) {
      return this.readRawNonLlmAccumulator(workspaceId, periodStart, periodEnd);
    }

    const acc = emptyNonLlmAccumulator();
    const firstBoundaryEnd = Math.min(periodEnd, firstFullDayStart);
    if (periodStart < firstBoundaryEnd) {
      mergeNonLlmAccumulator(
        acc,
        this.readRawNonLlmAccumulator(workspaceId, periodStart, firstBoundaryEnd),
      );
    }

    const fullStartKey = usageLocalDateKey(firstFullDayStart);
    const fullEndKey = usageLocalDateKey(lastDayStart - 1);
    mergeNonLlmAccumulator(
      acc,
      this.readRollupNonLlmAccumulator(workspaceId, fullStartKey, fullEndKey),
    );

    if (lastDayStart < periodEnd) {
      mergeNonLlmAccumulator(
        acc,
        this.readRawNonLlmAccumulator(workspaceId, lastDayStart, periodEnd),
      );
    }

    return acc;
  }

  private readRollupNonLlmAccumulator(
    workspaceId: string | null,
    startDateKey: string,
    endDateKey: string,
  ): NonLlmAccumulator {
    const acc = emptyNonLlmAccumulator();
    const params = workspaceId
      ? [workspaceId, startDateKey, endDateKey]
      : [startDateKey, endDateKey];
    const dayWhere = workspaceId
      ? "workspace_id = ? AND date_key >= ? AND date_key <= ?"
      : "date_key >= ? AND date_key <= ?";

    const dayRows = this.db
      .prepare(
        `SELECT *
         FROM usage_insights_day
         WHERE ${dayWhere}`,
      )
      .all(...params) as Array<{
      date_key: string;
      task_created_total: number;
      task_completed_created: number;
      task_failed_created: number;
      task_cancelled_created: number;
      completed_duration_total_ms_created: number;
      completed_duration_count_created: number;
      attempt_sum_created: number;
      attempt_count_created: number;
      retried_tasks_created: number;
      max_attempt_created: number;
      feedback_accepted: number;
      feedback_rejected: number;
      awu_completed_ok: number;
      awu_verified_ok?: number;
      awu_verified_by_contract?: number;
      awu_partial?: number;
      awu_needs_user_action?: number;
      intervention_approval_decisions?: number;
      intervention_input_answers?: number;
      intervention_steering_messages?: number;
      provider_escalations?: number;
      rework_runs?: number;
    }>;
    for (const row of dayRows) {
      acc.taskMetrics.totalCreated += row.task_created_total || 0;
      acc.taskMetrics.completed += row.task_completed_created || 0;
      acc.taskMetrics.failed += row.task_failed_created || 0;
      acc.taskMetrics.cancelled += row.task_cancelled_created || 0;
      acc.taskMetrics.completedDurationMsSum += row.completed_duration_total_ms_created || 0;
      acc.taskMetrics.completedDurationCount += row.completed_duration_count_created || 0;
      acc.retry.attemptSum += row.attempt_sum_created || 0;
      acc.retry.attemptCount += row.attempt_count_created || 0;
      acc.retry.retriedTasks += row.retried_tasks_created || 0;
      acc.retry.maxAttempts = Math.max(acc.retry.maxAttempts, row.max_attempt_created || 0);
      acc.feedback.accepted += row.feedback_accepted || 0;
      acc.feedback.rejected += row.feedback_rejected || 0;
      acc.awu.awuCount += row.awu_completed_ok || 0;
      acc.awu.byDay.set(
        row.date_key,
        (acc.awu.byDay.get(row.date_key) || 0) + (row.awu_completed_ok || 0),
      );
      acc.awu.verifiedCount += row.awu_verified_ok || 0;
      acc.awu.verifiedByContractCount += row.awu_verified_by_contract || 0;
      acc.awu.partialCount += row.awu_partial || 0;
      acc.awu.needsUserActionCount += row.awu_needs_user_action || 0;
      addCount(acc.awu.verifiedByDay, row.date_key, row.awu_verified_ok || 0);
      addInterventionRow(acc.awu.interventions, {
        approval_decisions: row.intervention_approval_decisions,
        input_answers: row.intervention_input_answers,
        steering_messages: row.intervention_steering_messages,
        provider_escalations: row.provider_escalations,
        rework_runs: row.rework_runs,
      });
    }

    const hourRows = this.db
      .prepare(
        `SELECT day_of_week, hour_of_day, SUM(task_created_count) as count
         FROM usage_insights_hour
         WHERE ${dayWhere}
         GROUP BY day_of_week, hour_of_day`,
      )
      .all(...params) as Array<{ day_of_week: number; hour_of_day: number; count: number }>;
    for (const row of hourRows) {
      acc.activity.tasksByDayOfWeek[row.day_of_week] += row.count || 0;
      acc.activity.tasksByHour[row.hour_of_day] += row.count || 0;
    }

    const skillRows = this.db
      .prepare(
        `SELECT skill, SUM(count) as count
         FROM usage_insights_skill_day
         WHERE ${dayWhere}
         GROUP BY skill`,
      )
      .all(...params) as Array<{ skill: string; count: number }>;
    for (const row of skillRows) {
      acc.topSkills.set(row.skill, (acc.topSkills.get(row.skill) || 0) + (row.count || 0));
    }

    const personaRows = this.db
      .prepare(
        `SELECT
           persona_id,
           MAX(persona_name) as persona_name,
           SUM(total) as total,
           SUM(completed) as completed,
           SUM(failed) as failed,
           SUM(cancelled) as cancelled,
           SUM(completion_duration_total_ms) as completion_duration_total_ms,
           SUM(completion_duration_count) as completion_duration_count,
           SUM(attempt_sum) as attempt_sum,
           SUM(attempt_count) as attempt_count,
           SUM(total_cost) as total_cost
         FROM usage_insights_persona_day
         WHERE ${dayWhere}
         GROUP BY persona_id`,
      )
      .all(...params) as Array<{
      persona_id: string;
      persona_name: string;
      total: number;
      completed: number;
      failed: number;
      cancelled: number;
      completion_duration_total_ms: number;
      completion_duration_count: number;
      attempt_sum: number;
      attempt_count: number;
      total_cost: number;
    }>;
    for (const row of personaRows) {
      acc.persona.set(row.persona_id, {
        personaId: row.persona_id,
        personaName: row.persona_name,
        total: row.total || 0,
        completed: row.completed || 0,
        failed: row.failed || 0,
        cancelled: row.cancelled || 0,
        completionDurationMsSum: row.completion_duration_total_ms || 0,
        completionDurationCount: row.completion_duration_count || 0,
        attemptsSum: row.attempt_sum || 0,
        attemptsCount: row.attempt_count || 0,
        totalCost: row.total_cost || 0,
      });
    }

    const reasonRows = this.db
      .prepare(
        `SELECT reason, SUM(rejected_count) as count
         FROM usage_insights_feedback_reason_day
         WHERE ${dayWhere}
         GROUP BY reason`,
      )
      .all(...params) as Array<{ reason: string; count: number }>;
    for (const row of reasonRows) {
      acc.feedback.reasons.set(
        row.reason,
        (acc.feedback.reasons.get(row.reason) || 0) + (row.count || 0),
      );
    }

    const toolRows = this.db
      .prepare(
        `SELECT
           tool,
           SUM(calls) as calls,
           SUM(results) as results,
           SUM(errors) as errors,
           SUM(blocked) as blocked,
           SUM(warnings) as warnings
         FROM usage_insights_tool_day
         WHERE ${dayWhere}
         GROUP BY tool`,
      )
      .all(...params) as Array<{
      tool: string;
      calls: number;
      results: number;
      errors: number;
      blocked: number;
      warnings: number;
    }>;
    for (const row of toolRows) {
      acc.tools.totalToolCalls += row.calls || 0;
      acc.tools.totalToolResults += row.results || 0;
      acc.tools.toolErrors += row.errors || 0;
      acc.tools.toolBlocked += row.blocked || 0;
      acc.tools.toolWarnings += row.warnings || 0;
      acc.tools.toolMap.set(row.tool, {
        calls: row.calls || 0,
        errors: row.errors || 0,
      });
    }

    return acc;
  }

  private readNonLlmAccumulatorOverlay(
    workspaceId: string | null,
    periodStart: number,
    periodEnd: number,
    processedEndMs: number,
  ): NonLlmAccumulator {
    const effectiveProcessedEnd = Math.min(periodEnd, processedEndMs);
    if (effectiveProcessedEnd < periodStart) {
      return this.readRawNonLlmAccumulator(workspaceId, periodStart, periodEnd);
    }

    const acc = this.readNonLlmAccumulatorFast(workspaceId, periodStart, effectiveProcessedEnd);
    if (effectiveProcessedEnd < periodEnd) {
      mergeNonLlmAccumulator(
        acc,
        this.readRawNonLlmAccumulator(workspaceId, effectiveProcessedEnd + 1, periodEnd),
      );
    }
    return acc;
  }

  private readRawNonLlmAccumulator(
    workspaceId: string | null,
    periodStart: number,
    periodEnd: number,
  ): NonLlmAccumulator {
    const acc = emptyNonLlmAccumulator();
    const wsTasks = localTaskFilter(workspaceId, "");
    const wsEvents = wsFilter(workspaceId, "t.");

    const taskRow = this.db
      .prepare(
        `SELECT
           COUNT(*) as total,
           SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) as completed,
           SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) as failed,
           SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END) as cancelled,
           SUM(CASE WHEN status = 'completed' AND completed_at IS NOT NULL THEN completed_at - created_at ELSE 0 END) as completion_duration_sum,
           SUM(CASE WHEN status = 'completed' AND completed_at IS NOT NULL THEN 1 ELSE 0 END) as completion_duration_count,
           SUM(CASE WHEN current_attempt IS NOT NULL THEN current_attempt ELSE 0 END) as attempt_sum,
           SUM(CASE WHEN current_attempt IS NOT NULL THEN 1 ELSE 0 END) as attempt_count,
           SUM(CASE WHEN COALESCE(current_attempt, 1) > 1 THEN 1 ELSE 0 END) as retried_tasks,
           MAX(COALESCE(current_attempt, 1)) as max_attempts
         FROM tasks
         WHERE ${wsTasks.clause}created_at >= ? AND created_at <= ?`,
      )
      .get(...wsTasks.params, periodStart, periodEnd) as
      | {
          total: number | null;
          completed: number | null;
          failed: number | null;
          cancelled: number | null;
          completion_duration_sum: number | null;
          completion_duration_count: number | null;
          attempt_sum: number | null;
          attempt_count: number | null;
          retried_tasks: number | null;
          max_attempts: number | null;
        }
      | undefined;
    acc.taskMetrics.totalCreated = taskRow?.total || 0;
    acc.taskMetrics.completed = taskRow?.completed || 0;
    acc.taskMetrics.failed = taskRow?.failed || 0;
    acc.taskMetrics.cancelled = taskRow?.cancelled || 0;
    acc.taskMetrics.completedDurationMsSum = taskRow?.completion_duration_sum || 0;
    acc.taskMetrics.completedDurationCount = taskRow?.completion_duration_count || 0;
    acc.retry.attemptSum = taskRow?.attempt_sum || 0;
    acc.retry.attemptCount = taskRow?.attempt_count || 0;
    acc.retry.retriedTasks = taskRow?.retried_tasks || 0;
    acc.retry.maxAttempts = taskRow?.max_attempts || 0;

    const createdRows = this.db
      .prepare(
        `SELECT created_at
         FROM tasks
         WHERE ${wsTasks.clause}created_at >= ? AND created_at <= ?`,
      )
      .all(...wsTasks.params, periodStart, periodEnd) as Array<{ created_at: number }>;
    for (const row of createdRows) {
      const d = new Date(row.created_at);
      acc.activity.tasksByDayOfWeek[d.getDay()] += 1;
      acc.activity.tasksByHour[d.getHours()] += 1;
    }

    const skillRows = this.db
      .prepare(
        `SELECT te.payload
         FROM task_events te
         JOIN tasks t ON te.task_id = t.id
         WHERE ${wsEvents.clause}(te.type = 'skill_used' OR te.legacy_type = 'skill_used')
           AND te.timestamp >= ? AND te.timestamp <= ?`,
      )
      .all(...wsEvents.params, periodStart, periodEnd) as Array<{ payload: string }>;
    for (const row of skillRows) {
      try {
        const payload = JSON.parse(row.payload) as { skillName?: string; name?: string };
        const skill = payload.skillName || payload.name || "unknown";
        acc.topSkills.set(skill, (acc.topSkills.get(skill) || 0) + 1);
      } catch {
        // Ignore malformed skill rows.
      }
    }

    const personaRows = this.db
      .prepare(
        `SELECT
           COALESCE(t.assigned_agent_role_id, 'unassigned') as persona_id,
           COALESCE(ar.display_name, ar.name, 'Unassigned') as persona_name,
           COUNT(*) as total,
           SUM(CASE WHEN t.status = 'completed' THEN 1 ELSE 0 END) as completed,
           SUM(CASE WHEN t.status = 'failed' THEN 1 ELSE 0 END) as failed,
           SUM(CASE WHEN t.status = 'cancelled' THEN 1 ELSE 0 END) as cancelled,
           SUM(CASE WHEN t.status = 'completed' AND t.completed_at IS NOT NULL THEN t.completed_at - t.created_at ELSE 0 END) as completion_duration_sum,
           SUM(CASE WHEN t.status = 'completed' AND t.completed_at IS NOT NULL THEN 1 ELSE 0 END) as completion_duration_count,
           SUM(CASE WHEN t.current_attempt IS NOT NULL THEN t.current_attempt ELSE 0 END) as attempt_sum,
           SUM(CASE WHEN t.current_attempt IS NOT NULL THEN 1 ELSE 0 END) as attempt_count
         FROM tasks t
         LEFT JOIN agent_roles ar ON ar.id = t.assigned_agent_role_id
         WHERE ${wsTasks.clause}t.created_at >= ? AND t.created_at <= ?
         GROUP BY COALESCE(t.assigned_agent_role_id, 'unassigned'), COALESCE(ar.display_name, ar.name, 'Unassigned')`,
      )
      .all(...wsTasks.params, periodStart, periodEnd) as Array<{
      persona_id: string;
      persona_name: string;
      total: number;
      completed: number;
      failed: number;
      cancelled: number;
      completion_duration_sum: number | null;
      completion_duration_count: number | null;
      attempt_sum: number | null;
      attempt_count: number | null;
    }>;
    for (const row of personaRows) {
      acc.persona.set(row.persona_id, {
        personaId: row.persona_id,
        personaName: row.persona_name,
        total: row.total || 0,
        completed: row.completed || 0,
        failed: row.failed || 0,
        cancelled: row.cancelled || 0,
        completionDurationMsSum: row.completion_duration_sum || 0,
        completionDurationCount: row.completion_duration_count || 0,
        attemptsSum: row.attempt_sum || 0,
        attemptsCount: row.attempt_count || 0,
        totalCost: 0,
      });
    }
    const personaCostRows = workspaceId
      ? (this.db
          .prepare(
            `SELECT
               COALESCE(t.assigned_agent_role_id, 'unassigned') as persona_id,
               COALESCE(ar.display_name, ar.name, 'Unassigned') as persona_name,
               SUM(lce.cost) as total_cost
             FROM llm_call_events lce
             LEFT JOIN tasks t ON t.id = lce.task_id
             LEFT JOIN agent_roles ar ON ar.id = t.assigned_agent_role_id
             WHERE lce.success = 1
               AND lce.workspace_id = ?
               AND lce.timestamp >= ? AND lce.timestamp <= ?
             GROUP BY COALESCE(t.assigned_agent_role_id, 'unassigned'), COALESCE(ar.display_name, ar.name, 'Unassigned')`,
          )
          .all(workspaceId, periodStart, periodEnd) as Array<{
          persona_id: string;
          persona_name: string;
          total_cost: number | null;
        }>)
      : (this.db
          .prepare(
            `SELECT
               COALESCE(t.assigned_agent_role_id, 'unassigned') as persona_id,
               COALESCE(ar.display_name, ar.name, 'Unassigned') as persona_name,
               SUM(lce.cost) as total_cost
             FROM llm_call_events lce
             LEFT JOIN tasks t ON t.id = lce.task_id
             LEFT JOIN agent_roles ar ON ar.id = t.assigned_agent_role_id
             WHERE lce.success = 1
               AND lce.timestamp >= ? AND lce.timestamp <= ?
             GROUP BY COALESCE(t.assigned_agent_role_id, 'unassigned'), COALESCE(ar.display_name, ar.name, 'Unassigned')`,
          )
          .all(periodStart, periodEnd) as Array<{
          persona_id: string;
          persona_name: string;
          total_cost: number | null;
        }>);
    for (const row of personaCostRows) {
      const current = acc.persona.get(row.persona_id) ?? {
        personaId: row.persona_id,
        personaName: row.persona_name,
        total: 0,
        completed: 0,
        failed: 0,
        cancelled: 0,
        completionDurationMsSum: 0,
        completionDurationCount: 0,
        attemptsSum: 0,
        attemptsCount: 0,
        totalCost: 0,
      };
      current.totalCost += row.total_cost || 0;
      acc.persona.set(row.persona_id, current);
    }

    const feedbackRows = this.db
      .prepare(
        `SELECT te.payload
         FROM task_events te
         JOIN tasks t ON te.task_id = t.id
         WHERE ${wsEvents.clause}(te.type = 'user_feedback' OR te.legacy_type = 'user_feedback')
           AND te.timestamp >= ? AND te.timestamp <= ?`,
      )
      .all(...wsEvents.params, periodStart, periodEnd) as Array<{ payload: string }>;
    for (const row of feedbackRows) {
      try {
        const payload = JSON.parse(row.payload) as {
          decision?: "accepted" | "rejected";
          rating?: "positive" | "negative";
          reason?: string;
        };
        const accepted = payload.decision === "accepted" || payload.rating === "positive";
        const rejected = payload.decision === "rejected" || payload.rating === "negative";
        if (accepted) acc.feedback.accepted += 1;
        if (rejected) {
          acc.feedback.rejected += 1;
          if (payload.reason) {
            acc.feedback.reasons.set(
              payload.reason,
              (acc.feedback.reasons.get(payload.reason) || 0) + 1,
            );
          }
        }
      } catch {
        // Ignore malformed feedback rows.
      }
    }

    const toolRows = this.db
      .prepare(
        `SELECT te.type, te.legacy_type as legacy_type, te.payload
         FROM task_events te
         JOIN tasks t ON te.task_id = t.id
         WHERE ${wsEvents.clause}te.timestamp >= ? AND te.timestamp <= ?
           AND (
             te.type IN ('tool_call', 'tool_result', 'tool_error', 'tool_blocked', 'tool_warning')
             OR te.legacy_type IN ('tool_call', 'tool_result', 'tool_error', 'tool_blocked', 'tool_warning')
           )`,
      )
      .all(...wsEvents.params, periodStart, periodEnd) as Array<{
      type: string;
      legacy_type?: string;
      payload: string;
    }>;
    for (const row of toolRows) {
      const eventType =
        row.type === "tool_call" ||
        row.type === "tool_result" ||
        row.type === "tool_error" ||
        row.type === "tool_blocked" ||
        row.type === "tool_warning"
          ? row.type
          : row.legacy_type === "tool_call" ||
              row.legacy_type === "tool_result" ||
              row.legacy_type === "tool_error" ||
              row.legacy_type === "tool_blocked" ||
              row.legacy_type === "tool_warning"
            ? row.legacy_type
            : null;
      if (!eventType) continue;

      let tool = "";
      try {
        const payload = JSON.parse(row.payload) as {
          tool?: string;
          name?: string;
          toolName?: string;
        };
        tool = payload.tool || payload.name || payload.toolName || "";
      } catch {
        // Ignore malformed tool rows.
      }

      if (tool && !acc.tools.toolMap.has(tool)) {
        acc.tools.toolMap.set(tool, { calls: 0, errors: 0 });
      }
      if (eventType === "tool_call") {
        acc.tools.totalToolCalls += 1;
        if (tool) acc.tools.toolMap.get(tool)!.calls += 1;
      } else if (eventType === "tool_result") {
        acc.tools.totalToolResults += 1;
      } else if (eventType === "tool_error") {
        acc.tools.toolErrors += 1;
        if (tool) acc.tools.toolMap.get(tool)!.errors += 1;
      } else if (eventType === "tool_blocked") {
        acc.tools.toolBlocked += 1;
      } else if (eventType === "tool_warning") {
        acc.tools.toolWarnings += 1;
      }
    }

    const scanned = this.collectAwuAccumulator(workspaceId, periodStart, periodEnd);
    mergeAwuInto(acc.awu, scanned);

    return acc;
  }

  /** AWU outcomes and intervention counts for a period, read from tasks and task events. */
  private collectAwuAccumulator(
    workspaceId: string | null,
    periodStart: number,
    periodEnd: number,
  ): AwuAccumulator {
    const awu = emptyAwuAccumulator();
    try {
      const wsTasks = localTaskFilter(workspaceId, "");
      const rows = this.db
        .prepare(
          `SELECT completed_at, ${awuOutcomeExpression()} as outcome
           FROM tasks
           WHERE ${wsTasks.clause}completed_at >= ? AND completed_at <= ?
             AND ${awuCompletedCondition()}`,
        )
        .all(...wsTasks.params, periodStart, periodEnd) as Array<{
        completed_at: number | null;
        outcome: string;
      }>;
      for (const row of rows) {
        if (typeof row.completed_at !== "number" || !Number.isFinite(row.completed_at)) continue;
        addAwuOutcome(awu, row.outcome);
        const dayKey = usageLocalDateKey(row.completed_at);
        addCount(awu.byDay, dayKey, 1);
        if (row.outcome === "verified_contract" || row.outcome === "verified_terminal") {
          addCount(awu.verifiedByDay, dayKey, 1);
        }
      }
      const wsEvents = wsFilter(workspaceId, "t.");
      const interventionRow = this.db
        .prepare(
          `SELECT ${interventionCountsSql("te", "t")}
           FROM task_events te
           JOIN tasks t ON te.task_id = t.id
           WHERE ${wsEvents.clause}te.timestamp >= ? AND te.timestamp <= ?`,
        )
        .get(...wsEvents.params, periodStart, periodEnd) as
        | Record<string, number | null>
        | undefined;
      addInterventionRow(awu.interventions, interventionRow);
    } catch {
      // An older profile without the contract table reports no AWU rather than failing.
    }
    return awu;
  }

  private collectCanonicalLlmUsageScan(
    workspaceId: string | null,
    periodStart: number,
    periodEnd: number,
  ): LlmUsageScanResult {
    const out = emptyLlmScan();
    try {
      const rows = workspaceId
        ? (this.db
            .prepare(
              `SELECT task_id, timestamp, provider_type, model_key, model_id, input_tokens, output_tokens, cached_tokens, cost
               FROM llm_call_events
               WHERE success = 1
                 AND workspace_id = ?
                 AND timestamp >= ? AND timestamp <= ?`,
            )
            .all(workspaceId, periodStart, periodEnd) as Array<{
            task_id: string | null;
            timestamp: number;
            provider_type: string | null;
            model_key: string | null;
            model_id: string | null;
            input_tokens: number;
            output_tokens: number;
            cached_tokens: number;
            cost: number;
          }>)
        : (this.db
            .prepare(
              `SELECT task_id, timestamp, provider_type, model_key, model_id, input_tokens, output_tokens, cached_tokens, cost
               FROM llm_call_events
               WHERE success = 1
                 AND timestamp >= ? AND timestamp <= ?`,
            )
            .all(periodStart, periodEnd) as Array<{
            task_id: string | null;
            timestamp: number;
            provider_type: string | null;
            model_key: string | null;
            model_id: string | null;
            input_tokens: number;
            output_tokens: number;
            cached_tokens: number;
            cost: number;
          }>);

      for (const row of rows) {
        this.applyUsageScanEntry(out, {
          taskId: row.task_id,
          timestamp: row.timestamp,
          providerType: row.provider_type,
          modelKey: row.model_key,
          modelId: row.model_id,
          inputTokens: row.input_tokens,
          outputTokens: row.output_tokens,
          cachedTokens: row.cached_tokens,
          cost: row.cost,
        });
      }
    } catch {
      // llm_call_events table may not exist yet.
    }
    return out;
  }

  /**
   * Successful model calls grouped by task, with each task and its parents, split by kind of
   * work. Reads `llm_call_events` in every report path, like the Jev summary.
   */
  private collectSessionUsage(
    workspaceId: string | null,
    periodStart: number,
    periodEnd: number,
  ): UsageSessionBreakdown {
    const empty: UsageSessionBreakdown = { byCategory: [], topSessions: [] };
    let groups: SessionUsageCallGroup[];
    try {
      const ws = wsFilter(workspaceId, "");
      groups = (
        this.db
          .prepare(
            `SELECT task_id, COUNT(*) AS calls, SUM(cost) AS cost,
                    SUM(input_tokens + output_tokens) AS tokens
             FROM llm_call_events
             WHERE ${ws.clause} success = 1 AND timestamp >= ? AND timestamp <= ?
             GROUP BY task_id`,
          )
          .all(...ws.params, periodStart, periodEnd) as Array<{
          task_id: string | null;
          calls: number;
          cost: number | null;
          tokens: number | null;
        }>
      ).map((row) => ({
        taskId: row.task_id,
        calls: Number(row.calls) || 0,
        cost: Number.isFinite(row.cost) ? (row.cost as number) : 0,
        tokens: Number.isFinite(row.tokens) ? (row.tokens as number) : 0,
      }));
    } catch {
      // llm_call_events table may not exist yet.
      return empty;
    }

    const tasks = new Map<string, SessionUsageTaskRow>();
    let pending = [...new Set(groups.map((g) => g.taskId).filter((id): id is string => !!id))];
    const tried = new Set<string>();
    // Load the tasks, then any parents not loaded yet, a few levels up.
    for (let level = 0; level < 8 && pending.length > 0; level += 1) {
      for (let start = 0; start < pending.length; start += 500) {
        const ids = pending.slice(start, start + 500);
        for (const id of ids) tried.add(id);
        const rows = this.db
          .prepare(
            `SELECT id, title, status, source, parent_task_id, agent_config, assigned_agent_role_id,
                    company_id, goal_id, project_id, issue_id, heartbeat_run_id
             FROM tasks WHERE id IN (${ids.map(() => "?").join(", ")})`,
          )
          .all(...ids) as Array<{
          id: string;
          title: string | null;
          status: string | null;
          source: string | null;
          parent_task_id: string | null;
          agent_config: string | null;
          assigned_agent_role_id: string | null;
          company_id: string | null;
          goal_id: string | null;
          project_id: string | null;
          issue_id: string | null;
          heartbeat_run_id: string | null;
        }>;
        for (const row of rows) {
          tasks.set(row.id, {
            id: row.id,
            title: row.title,
            status: row.status,
            source: row.source,
            parentTaskId: row.parent_task_id,
            agentConfig: this.parseJsonObject(row.agent_config),
            assignedAgentRoleId: row.assigned_agent_role_id,
            companyId: row.company_id,
            goalId: row.goal_id,
            projectId: row.project_id,
            issueId: row.issue_id,
            heartbeatRunId: row.heartbeat_run_id,
          });
        }
      }
      pending = [
        ...new Set(
          [...tasks.values()]
            .map((task) => task.parentTaskId)
            .filter((id): id is string => !!id && !tried.has(id)),
        ),
      ];
    }

    return buildSessionUsageBreakdown(groups, tasks);
  }

  private collectJevUsageSummary(
    workspaceId: string | null,
    periodStart: number,
    periodEnd: number,
  ): UsageInsightsJevSummary {
    const summary: UsageInsightsJevSummary = {
      totalJevCalls: 0,
      successfulCalls: 0,
      totalInputTokens: 0,
      totalOutputTokens: 0,
      totalReportedCost: 0,
      avgLatencyMs: null,
      cacheHitRate: null,
      distinctTaskCount: 0,
      byPurpose: [],
    };

    try {
      const rows = workspaceId
        ? (this.db
            .prepare(
              `SELECT task_id, purpose, input_tokens, output_tokens, cost, latency_ms, from_cache, success
               FROM jev_call_events
               WHERE workspace_id = ? AND timestamp >= ? AND timestamp <= ?`,
            )
            .all(workspaceId, periodStart, periodEnd) as Array<{
            task_id: string | null;
            purpose: string | null;
            input_tokens: number;
            output_tokens: number;
            cost: number;
            latency_ms: number;
            from_cache: number;
            success: number;
          }>)
        : (this.db
            .prepare(
              `SELECT task_id, purpose, input_tokens, output_tokens, cost, latency_ms, from_cache, success
               FROM jev_call_events
               WHERE timestamp >= ? AND timestamp <= ?`,
            )
            .all(periodStart, periodEnd) as Array<{
            task_id: string | null;
            purpose: string | null;
            input_tokens: number;
            output_tokens: number;
            cost: number;
            latency_ms: number;
            from_cache: number;
            success: number;
          }>);

      const taskIds = new Set<string>();
      const byPurpose = new Map<string, UsageInsightsJevPurposeRow>();
      let totalLatencyMs = 0;
      let cacheHits = 0;

      for (const row of rows) {
        const calls = 1;
        const inputTokens = Number.isFinite(row.input_tokens) ? Math.max(0, row.input_tokens) : 0;
        const outputTokens = Number.isFinite(row.output_tokens)
          ? Math.max(0, row.output_tokens)
          : 0;
        const reportedCost = Number.isFinite(row.cost) ? Math.max(0, row.cost) : 0;
        const latencyMs = Number.isFinite(row.latency_ms) ? Math.max(0, row.latency_ms) : 0;
        const purpose = String(row.purpose || "decision").slice(0, 80);

        summary.totalJevCalls += calls;
        summary.successfulCalls += row.success === 1 ? 1 : 0;
        summary.totalInputTokens += inputTokens;
        summary.totalOutputTokens += outputTokens;
        summary.totalReportedCost += reportedCost;
        totalLatencyMs += latencyMs;
        if (row.from_cache === 1) cacheHits += 1;
        if (row.task_id) taskIds.add(row.task_id);

        const purposeRow = byPurpose.get(purpose) ?? {
          purpose,
          calls: 0,
          inputTokens: 0,
          outputTokens: 0,
          reportedCost: 0,
        };
        purposeRow.calls += calls;
        purposeRow.inputTokens += inputTokens;
        purposeRow.outputTokens += outputTokens;
        purposeRow.reportedCost += reportedCost;
        byPurpose.set(purpose, purposeRow);
      }

      summary.distinctTaskCount = taskIds.size;
      summary.avgLatencyMs =
        summary.totalJevCalls > 0 ? totalLatencyMs / summary.totalJevCalls : null;
      summary.cacheHitRate =
        summary.totalJevCalls > 0 ? (cacheHits / summary.totalJevCalls) * 100 : null;
      summary.byPurpose = Array.from(byPurpose.values()).sort((a, b) => {
        if (b.calls !== a.calls) return b.calls - a.calls;
        return a.purpose.localeCompare(b.purpose);
      });
    } catch {
      // jev_call_events may not exist in an older database until schema setup runs.
    }

    return summary;
  }

  private applyCanonicalPersonaCosts(
    persona: Map<string, PersonaAccumulatorEntry>,
    workspaceId: string | null,
    periodStart: number,
    periodEnd: number,
  ): void {
    try {
      const rows = workspaceId
        ? (this.db
            .prepare(
              `SELECT
                 COALESCE(t.assigned_agent_role_id, 'unassigned') as persona_id,
                 COALESCE(ar.display_name, ar.name, 'Unassigned') as persona_name,
                 lce.model_key,
                 lce.model_id,
                 lce.input_tokens,
                 lce.output_tokens,
                 lce.cached_tokens,
                 lce.cost
               FROM llm_call_events lce
               LEFT JOIN tasks t ON t.id = lce.task_id
               LEFT JOIN agent_roles ar ON ar.id = t.assigned_agent_role_id
               WHERE lce.success = 1
                 AND lce.workspace_id = ?
                 AND lce.timestamp >= ? AND lce.timestamp <= ?`,
            )
            .all(workspaceId, periodStart, periodEnd) as Array<{
            persona_id: string;
            persona_name: string;
            model_key: string | null;
            model_id: string | null;
            input_tokens: number;
            output_tokens: number;
            cached_tokens: number;
            cost: number;
          }>)
        : (this.db
            .prepare(
              `SELECT
                 COALESCE(t.assigned_agent_role_id, 'unassigned') as persona_id,
                 COALESCE(ar.display_name, ar.name, 'Unassigned') as persona_name,
                 lce.model_key,
                 lce.model_id,
                 lce.input_tokens,
                 lce.output_tokens,
                 lce.cached_tokens,
                 lce.cost
               FROM llm_call_events lce
               LEFT JOIN tasks t ON t.id = lce.task_id
               LEFT JOIN agent_roles ar ON ar.id = t.assigned_agent_role_id
               WHERE lce.success = 1
                 AND lce.timestamp >= ? AND lce.timestamp <= ?`,
            )
            .all(periodStart, periodEnd) as Array<{
            persona_id: string;
            persona_name: string;
            model_key: string | null;
            model_id: string | null;
            input_tokens: number;
            output_tokens: number;
            cached_tokens: number;
            cost: number;
          }>);

      const totals = new Map<string, { personaName: string; totalCost: number }>();
      for (const row of rows) {
        const current = totals.get(row.persona_id) ?? {
          personaName: row.persona_name,
          totalCost: 0,
        };
        const modelKey = row.model_key || row.model_id || "unknown";
        const rawCost = typeof row.cost === "number" ? row.cost : 0;
        current.totalCost +=
          rawCost > 0
            ? rawCost
            : this.estimateCost(
                modelKey,
                null,
                row.input_tokens || 0,
                row.output_tokens || 0,
                row.cached_tokens || 0,
              );
        totals.set(row.persona_id, current);
      }

      for (const [personaId, entry] of totals.entries()) {
        const current = persona.get(personaId) ?? {
          personaId,
          personaName: entry.personaName,
          total: 0,
          completed: 0,
          failed: 0,
          cancelled: 0,
          completionDurationMsSum: 0,
          completionDurationCount: 0,
          attemptsSum: 0,
          attemptsCount: 0,
          totalCost: 0,
        };
        current.personaName = entry.personaName;
        current.totalCost = entry.totalCost;
        persona.set(personaId, current);
      }
    } catch {
      // Ignore persona cost enrichment failures.
    }
  }

  private countCanonicalLlmErrors(
    workspaceId: string | null,
    periodStart: number,
    periodEnd: number,
  ): number {
    try {
      const row = workspaceId
        ? (this.db
            .prepare(
              `SELECT COUNT(*) as c
               FROM llm_call_events
               WHERE success = 0
                 AND workspace_id = ?
                 AND timestamp >= ? AND timestamp <= ?`,
            )
            .get(workspaceId, periodStart, periodEnd) as { c: number } | undefined)
        : (this.db
            .prepare(
              `SELECT COUNT(*) as c
               FROM llm_call_events
               WHERE success = 0
                 AND timestamp >= ? AND timestamp <= ?`,
            )
            .get(periodStart, periodEnd) as { c: number } | undefined);
      return row?.c ?? 0;
    } catch {
      return 0;
    }
  }

  private buildTaskMetricsFromAccumulator(
    task: TaskMetricsAccumulator,
  ): UsageInsights["taskMetrics"] {
    return {
      totalCreated: task.totalCreated,
      completed: task.completed,
      failed: task.failed,
      cancelled: task.cancelled,
      avgCompletionTimeMs:
        task.completedDurationCount > 0
          ? task.completedDurationMsSum / task.completedDurationCount
          : null,
    };
  }

  private buildActivityPatternFromAccumulator(
    activity: ActivityAccumulator,
  ): UsageInsights["activityPattern"] {
    const dayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
    const maxDayIdx = activity.tasksByDayOfWeek.indexOf(Math.max(...activity.tasksByDayOfWeek));
    const mostActiveDay = dayNames[maxDayIdx] || "N/A";
    const mostActiveHour = activity.tasksByHour.indexOf(Math.max(...activity.tasksByHour));
    return {
      tasksByDayOfWeek: activity.tasksByDayOfWeek,
      tasksByHour: activity.tasksByHour,
      mostActiveDay,
      mostActiveHour,
    };
  }

  private buildTopSkillsFromAccumulator(
    topSkills: Map<string, number>,
  ): UsageInsights["topSkills"] {
    return Array.from(topSkills.entries())
      .map(([skill, count]) => ({ skill, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 10);
  }

  private buildPersonaMetricsFromAccumulator(
    persona: Map<string, PersonaAccumulatorEntry>,
  ): UsageInsightsPersonaMetric[] {
    return Array.from(persona.values())
      .map((entry) => ({
        personaId: entry.personaId,
        personaName: entry.personaName,
        total: entry.total,
        completed: entry.completed,
        failed: entry.failed,
        cancelled: entry.cancelled,
        successRate: entry.total > 0 ? (entry.completed / entry.total) * 100 : 0,
        avgCompletionTimeMs:
          entry.completionDurationCount > 0
            ? entry.completionDurationMsSum / entry.completionDurationCount
            : null,
        avgAttempts: entry.attemptsCount > 0 ? entry.attemptsSum / entry.attemptsCount : null,
        totalCost: entry.totalCost,
      }))
      .sort((a, b) => b.total - a.total);
  }

  private buildFeedbackMetricsFromAccumulator(
    feedback: FeedbackAccumulator,
  ): UsageInsightsFeedbackMetrics {
    const totalFeedback = feedback.accepted + feedback.rejected;
    return {
      totalFeedback,
      accepted: feedback.accepted,
      rejected: feedback.rejected,
      satisfactionRate: totalFeedback > 0 ? (feedback.accepted / totalFeedback) * 100 : null,
      topRejectionReasons: Array.from(feedback.reasons.entries())
        .map(([reason, count]) => ({ reason, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 5),
    };
  }

  private buildRetryMetricsFromAccumulator(
    retry: RetryAccumulator,
    totalTasks: number,
  ): UsageInsightsRetryMetrics {
    return {
      avgAttempts: retry.attemptCount > 0 ? retry.attemptSum / retry.attemptCount : null,
      retriedTasks: retry.retriedTasks,
      retriedRate: totalTasks > 0 ? (retry.retriedTasks / totalTasks) * 100 : null,
      maxAttempts: retry.maxAttempts,
    };
  }

  private buildExecutionMetricsFromAccumulator(
    tools: ToolAccumulator,
    taskMetrics: UsageInsights["taskMetrics"],
    llmScan: LlmUsageScanResult,
  ): UsageInsights["executionMetrics"] {
    const totalPromptTokens = llmScan.totalInputTokens;
    const totalCompletionTokens = llmScan.totalOutputTokens;
    const totalTokens = totalPromptTokens + totalCompletionTokens;
    const totalLlmCalls = llmScan.totalLlmCalls;
    const avgTokensPerLlmCall = totalLlmCalls > 0 ? Math.round(totalTokens / totalLlmCalls) : null;
    const avgTokensPerTask =
      taskMetrics.totalCreated > 0 ? Math.round(totalTokens / taskMetrics.totalCreated) : null;
    const outputInputRatio =
      totalPromptTokens > 0 ? totalCompletionTokens / totalPromptTokens : null;
    const topTools = Array.from(tools.toolMap.entries())
      .map(([tool, data]) => ({ tool, calls: data.calls, errors: data.errors }))
      .filter((tool) => tool.calls > 0 || tool.errors > 0)
      .sort((a, b) => {
        if (b.calls !== a.calls) return b.calls - a.calls;
        return b.errors - a.errors;
      })
      .slice(0, 8);
    const toolCompletionRate =
      tools.totalToolCalls > 0
        ? Math.min(100, (tools.totalToolResults / tools.totalToolCalls) * 100)
        : null;

    return {
      totalPromptTokens,
      totalCompletionTokens,
      totalTokens,
      totalLlmCalls,
      avgTokensPerLlmCall,
      avgTokensPerTask,
      outputInputRatio,
      totalToolCalls: tools.totalToolCalls,
      totalToolResults: tools.totalToolResults,
      toolErrors: tools.toolErrors,
      toolBlocked: tools.toolBlocked,
      toolWarnings: tools.toolWarnings,
      toolCompletionRate,
      uniqueTools: tools.toolMap.size,
      topTools,
    };
  }

  private buildAwuMetricsFromAccumulator(
    workspaceId: string | null,
    periodStart: number,
    periodEnd: number,
    awu: AwuAccumulator,
    llmScan: LlmUsageScanResult,
  ): UsageInsights["awuMetrics"] {
    const previousPeriodStart = periodStart - (periodEnd - periodStart);
    const previousPeriodEnd = periodStart;
    const previousAwu = this.readNonLlmAccumulatorFast(
      workspaceId,
      previousPeriodStart,
      previousPeriodEnd,
    ).awu;
    const previousScan = this.collectCanonicalLlmUsageScan(
      workspaceId,
      previousPeriodStart,
      previousPeriodEnd,
    );
    return composeAwuMetrics({
      periodStart,
      periodEnd,
      awu,
      totalTokens: llmScan.totalInputTokens + llmScan.totalOutputTokens,
      totalCost: llmScan.totalCost,
      llmByDay: llmScan.byDay,
      previousAwu,
      previousTokens: previousScan.totalInputTokens + previousScan.totalOutputTokens,
      previousCost: previousScan.totalCost,
    });
  }

  private collectLlmUsageScan(
    workspaceId: string | null,
    periodStart: number,
    periodEnd: number,
  ): LlmUsageScanResult {
    const out = emptyLlmScan();
    try {
      const ws = wsFilter(workspaceId, "t.");
      const rows = this.db
        .prepare(
          `SELECT
             te.task_id as task_id,
             te.timestamp as timestamp,
             te.payload as payload,
             t.agent_config as agent_config,
             ${routingPayloadAt("te")} as routing_payload,
             ${providerLogPayloadAt("te")} as provider_log_payload
           FROM task_events te
           JOIN tasks t ON te.task_id = t.id
           WHERE ${ws.clause}(te.type = 'llm_usage' OR te.legacy_type = 'llm_usage')
             AND te.timestamp >= ? AND te.timestamp <= ?`,
        )
        .all(...ws.params, periodStart, periodEnd) as Array<{
        task_id: string;
        timestamp: number;
        payload: string;
        agent_config: string | null;
        routing_payload: string | null;
        provider_log_payload: string | null;
      }>;

      for (const row of rows) {
        try {
          const payload = JSON.parse(row.payload) as {
            delta?: {
              cost?: number;
              inputTokens?: number;
              outputTokens?: number;
              cachedTokens?: number;
            };
            providerType?: string;
            modelKey?: string;
            modelId?: string;
          };
          const delta = payload.delta ?? {};
          this.applyUsageScanEntry(out, {
            taskId: row.task_id,
            timestamp: row.timestamp,
            providerType: this.resolveProviderType({
              providerType: payload.providerType,
              routingPayload: row.routing_payload,
              providerLogPayload: row.provider_log_payload,
              agentConfig: row.agent_config,
            }),
            modelKey: payload.modelKey,
            modelId: payload.modelId,
            inputTokens: delta.inputTokens,
            outputTokens: delta.outputTokens,
            cachedTokens: delta.cachedTokens,
            cost: delta.cost,
          });
        } catch {
          // Skip malformed payloads
        }
      }
    } catch {
      // task_events table may not exist
    }

    try {
      const rows = workspaceId
        ? (this.db
            .prepare(
              `SELECT
                 lce.task_id,
                 lce.timestamp,
                 lce.provider_type,
                 lce.model_key,
                 lce.model_id,
                 lce.input_tokens,
                 lce.output_tokens,
                 lce.cached_tokens,
                 lce.cost,
                 t.agent_config as agent_config,
                 ${routingPayloadAt("lce")} as routing_payload,
                 ${providerLogPayloadAt("lce")} as provider_log_payload
               FROM llm_call_events lce
               LEFT JOIN tasks t ON t.id = lce.task_id
               WHERE success = 1
                 AND lce.workspace_id = ?
                 AND lce.timestamp >= ? AND lce.timestamp <= ?`,
            )
            .all(workspaceId, periodStart, periodEnd) as Array<{
            task_id: string | null;
            timestamp: number;
            provider_type: string | null;
            model_key: string | null;
            model_id: string | null;
            input_tokens: number;
            output_tokens: number;
            cached_tokens: number;
            cost: number;
            agent_config: string | null;
            routing_payload: string | null;
            provider_log_payload: string | null;
          }>)
        : (this.db
            .prepare(
              `SELECT
                 lce.task_id,
                 lce.timestamp,
                 lce.provider_type,
                 lce.model_key,
                 lce.model_id,
                 lce.input_tokens,
                 lce.output_tokens,
                 lce.cached_tokens,
                 lce.cost,
                 t.agent_config as agent_config,
                 ${routingPayloadAt("lce")} as routing_payload,
                 ${providerLogPayloadAt("lce")} as provider_log_payload
               FROM llm_call_events lce
               LEFT JOIN tasks t ON t.id = lce.task_id
               WHERE success = 1
                 AND lce.timestamp >= ? AND lce.timestamp <= ?`,
            )
            .all(periodStart, periodEnd) as Array<{
            task_id: string | null;
            timestamp: number;
            provider_type: string | null;
            model_key: string | null;
            model_id: string | null;
            input_tokens: number;
            output_tokens: number;
            cached_tokens: number;
            cost: number;
            agent_config: string | null;
            routing_payload: string | null;
            provider_log_payload: string | null;
          }>);

      for (const row of rows) {
        this.applyUsageScanEntry(out, {
          taskId: row.task_id,
          timestamp: row.timestamp,
          providerType: this.resolveProviderType({
            providerType: row.provider_type,
            routingPayload: row.routing_payload,
            providerLogPayload: row.provider_log_payload,
            agentConfig: row.agent_config,
          }),
          modelKey: row.model_key,
          modelId: row.model_id,
          inputTokens: row.input_tokens,
          outputTokens: row.output_tokens,
          cachedTokens: row.cached_tokens,
          cost: row.cost,
        });
      }
    } catch {
      // llm_call_events table may not exist yet
    }
    return out;
  }

  private countLlmErrors(
    workspaceId: string | null,
    periodStart: number,
    periodEnd: number,
  ): number {
    let total = 0;
    try {
      const ws = wsFilter(workspaceId, "t.");
      const row = this.db
        .prepare(
          `SELECT COUNT(*) as c
           FROM task_events te
           JOIN tasks t ON te.task_id = t.id
           WHERE ${ws.clause}(te.type = 'llm_error' OR te.legacy_type = 'llm_error')
             AND te.timestamp >= ? AND te.timestamp <= ?`,
        )
        .get(...ws.params, periodStart, periodEnd) as { c: number } | undefined;
      total += row?.c ?? 0;
    } catch {
      // Ignore legacy event read failures.
    }

    try {
      const row = workspaceId
        ? (this.db
            .prepare(
              `SELECT COUNT(*) as c
               FROM llm_call_events
               WHERE success = 0
                 AND workspace_id = ?
                 AND timestamp >= ? AND timestamp <= ?`,
            )
            .get(workspaceId, periodStart, periodEnd) as { c: number } | undefined)
        : (this.db
            .prepare(
              `SELECT COUNT(*) as c
               FROM llm_call_events
               WHERE success = 0
                 AND timestamp >= ? AND timestamp <= ?`,
            )
            .get(periodStart, periodEnd) as { c: number } | undefined);
      total += row?.c ?? 0;
    } catch {
      // Ignore global telemetry read failures.
    }

    return total;
  }

  private costMetricsFromScan(scan: LlmUsageScanResult): UsageInsights["costMetrics"] {
    const costByModel: UsageInsightsCostByModelRow[] = Array.from(scan.byModel.entries())
      .map(([model, data]) => ({
        model,
        cost: data.cost,
        calls: data.calls,
        inputTokens: data.inputTokens,
        outputTokens: data.outputTokens,
        cachedTokens: data.cachedTokens,
        distinctTasks: data.taskIds.size,
        costKnown: data.unpricedCalls === 0,
      }))
      .sort((a, b) => {
        if (b.cost !== a.cost) return b.cost - a.cost;
        return b.calls - a.calls;
      });

    return {
      totalCost: scan.totalCost,
      totalInputTokens: scan.totalInputTokens,
      totalOutputTokens: scan.totalOutputTokens,
      costByModel,
    };
  }

  private llmSummaryFromScan(scan: LlmUsageScanResult): UsageInsightsLlmSummary {
    const totalTokens = scan.totalInputTokens + scan.totalOutputTokens;
    const avgTokensPerCall =
      scan.totalLlmCalls > 0 ? Math.round(totalTokens / scan.totalLlmCalls) : null;
    const chargeableCallRate =
      scan.totalLlmCalls > 0 ? (scan.chargeableCalls / scan.totalLlmCalls) * 100 : null;
    const cacheReadRate =
      scan.totalInputTokens > 0
        ? Math.min(100, (scan.totalCachedTokens / scan.totalInputTokens) * 100)
        : null;

    return {
      totalLlmCalls: scan.totalLlmCalls,
      totalCost: scan.totalCost,
      chargeableCallRate,
      avgTokensPerCall,
      totalInputTokens: scan.totalInputTokens,
      totalOutputTokens: scan.totalOutputTokens,
      totalCachedTokens: scan.totalCachedTokens,
      cacheReadRate,
      distinctTaskCount: scan.distinctTaskIds.size,
      unpricedCallCount: scan.unpricedCalls,
    };
  }

  private requestsByDayFromScan(
    scan: LlmUsageScanResult,
    periodStart: number,
    periodEnd: number,
  ): UsageInsightsRequestDay[] {
    const keys = collectLocalDateKeysInRange(periodStart, periodEnd);
    return keys.map((dateKey) => {
      const d = scan.byDay.get(dateKey);
      return {
        dateKey,
        llmCalls: d?.llmCalls ?? 0,
        cost: d?.cost ?? 0,
        inputTokens: d?.inputTokens ?? 0,
        outputTokens: d?.outputTokens ?? 0,
        cachedTokens: d?.cachedTokens ?? 0,
      };
    });
  }

  private providerBreakdownFromScan(scan: LlmUsageScanResult): UsageInsightsProviderSlice[] {
    const entries = Array.from(scan.byProvider.entries()).map(([provider, v]) => ({
      provider,
      calls: v.calls,
      distinctTasks: v.taskIds.size,
      cost: v.cost,
      inputTokens: v.inputTokens,
      outputTokens: v.outputTokens,
      cachedTokens: v.cachedTokens,
      percent: 0,
    }));

    if (scan.totalCost > 0) {
      for (const e of entries) {
        e.percent = (e.cost / scan.totalCost) * 100;
      }
    } else if (scan.totalLlmCalls > 0) {
      for (const e of entries) {
        e.percent = (e.calls / scan.totalLlmCalls) * 100;
      }
    }

    return entries.sort((a, b) => {
      if (scan.totalCost > 0 && b.cost !== a.cost) return b.cost - a.cost;
      return b.calls - a.calls;
    });
  }

  private getPeriodScanTotals(
    workspaceId: string | null,
    periodStart: number,
    periodEnd: number,
  ): { totalCost: number; totalInputTokens: number; totalOutputTokens: number } {
    const scan = this.collectLlmUsageScan(workspaceId, periodStart, periodEnd);
    return {
      totalCost: scan.totalCost,
      totalInputTokens: scan.totalInputTokens,
      totalOutputTokens: scan.totalOutputTokens,
    };
  }

  private getTaskMetrics(
    workspaceId: string | null,
    periodStart: number,
    periodEnd: number,
  ): UsageInsights["taskMetrics"] {
    const ws = localTaskFilter(workspaceId, "");
    const rows = this.db
      .prepare(
        `SELECT status, COUNT(*) as count,
                AVG(CASE WHEN status = 'completed' AND completed_at IS NOT NULL THEN completed_at - created_at END) as avg_time
         FROM tasks
         WHERE ${ws.clause}created_at >= ? AND created_at <= ?
         GROUP BY status`,
      )
      .all(...ws.params, periodStart, periodEnd) as Array<{
      status: string;
      count: number;
      avg_time: number | null;
    }>;

    const statusMap = new Map(rows.map((r) => [r.status, r]));
    const totalCreated = rows.reduce((sum, r) => sum + r.count, 0);
    const avgTime = statusMap.get("completed")?.avg_time ?? null;

    return {
      totalCreated,
      completed: statusMap.get("completed")?.count ?? 0,
      failed: statusMap.get("failed")?.count ?? 0,
      cancelled: statusMap.get("cancelled")?.count ?? 0,
      avgCompletionTimeMs: avgTime,
    };
  }

  private getActivityPattern(
    workspaceId: string | null,
    periodStart: number,
    periodEnd: number,
  ): UsageInsights["activityPattern"] {
    const tasksByDayOfWeek = Array.from({ length: 7 }, () => 0);
    const tasksByHour = Array.from({ length: 24 }, () => 0);

    try {
      const ws = localTaskFilter(workspaceId, "");
      const rows = this.db
        .prepare(
          `SELECT created_at FROM tasks WHERE ${ws.clause}created_at >= ? AND created_at <= ?`,
        )
        .all(...ws.params, periodStart, periodEnd) as Array<{ created_at: number }>;

      for (const row of rows) {
        const d = new Date(row.created_at);
        tasksByDayOfWeek[d.getDay()] += 1;
        tasksByHour[d.getHours()] += 1;
      }
    } catch {
      // Gracefully handle missing table
    }

    const dayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
    const maxDayIdx = tasksByDayOfWeek.indexOf(Math.max(...tasksByDayOfWeek));
    const mostActiveDay = dayNames[maxDayIdx] || "N/A";
    const mostActiveHour = tasksByHour.indexOf(Math.max(...tasksByHour));

    return { tasksByDayOfWeek, tasksByHour, mostActiveDay, mostActiveHour };
  }

  private getTopSkills(
    workspaceId: string | null,
    periodStart: number,
    periodEnd: number,
  ): UsageInsights["topSkills"] {
    try {
      const ws = wsFilter(workspaceId, "t.");
      const rows = this.db
        .prepare(
          `SELECT te.payload
           FROM task_events te
           JOIN tasks t ON te.task_id = t.id
           WHERE ${ws.clause}(te.type = 'skill_used' OR te.legacy_type = 'skill_used')
             AND te.timestamp >= ? AND te.timestamp <= ?`,
        )
        .all(...ws.params, periodStart, periodEnd) as Array<{ payload: string }>;

      const skillCounts = new Map<string, number>();
      for (const row of rows) {
        try {
          const payload = JSON.parse(row.payload);
          const skill = payload.skillName || payload.name || "unknown";
          skillCounts.set(skill, (skillCounts.get(skill) || 0) + 1);
        } catch {
          // Skip
        }
      }

      return Array.from(skillCounts.entries())
        .map(([skill, count]) => ({ skill, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 10);
    } catch {
      return [];
    }
  }

  private getPersonaMetrics(
    workspaceId: string | null,
    periodStart: number,
    periodEnd: number,
  ): UsageInsightsPersonaMetric[] {
    try {
      const ws = localTaskFilter(workspaceId, "t.");
      const rows = this.db
        .prepare(
          `SELECT
             COALESCE(t.assigned_agent_role_id, 'unassigned') as persona_id,
             COALESCE(ar.display_name, ar.name, 'Unassigned') as persona_name,
             COUNT(*) as total,
             SUM(CASE WHEN t.status = 'completed' THEN 1 ELSE 0 END) as completed,
             SUM(CASE WHEN t.status = 'failed' THEN 1 ELSE 0 END) as failed,
             SUM(CASE WHEN t.status = 'cancelled' THEN 1 ELSE 0 END) as cancelled,
             AVG(CASE WHEN t.status = 'completed' AND t.completed_at IS NOT NULL THEN t.completed_at - t.created_at END) as avg_time,
             AVG(CASE WHEN t.current_attempt IS NOT NULL THEN t.current_attempt ELSE NULL END) as avg_attempts
           FROM tasks t
           LEFT JOIN agent_roles ar ON ar.id = t.assigned_agent_role_id
           WHERE ${ws.clause}t.created_at >= ? AND t.created_at <= ?
           GROUP BY COALESCE(t.assigned_agent_role_id, 'unassigned'), COALESCE(ar.display_name, ar.name, 'Unassigned')
           ORDER BY total DESC`,
        )
        .all(...ws.params, periodStart, periodEnd) as Array<{
        persona_id: string;
        persona_name: string;
        total: number;
        completed: number;
        failed: number;
        cancelled: number;
        avg_time: number | null;
        avg_attempts: number | null;
      }>;

      const costMap = new Map<string, number>();
      const costRows = this.db
        .prepare(
          `SELECT
             COALESCE(t.assigned_agent_role_id, 'unassigned') as persona_id,
             te.payload
           FROM task_events te
           JOIN tasks t ON te.task_id = t.id
           WHERE ${ws.clause}(te.type = 'llm_usage' OR te.legacy_type = 'llm_usage')
             AND te.timestamp >= ? AND te.timestamp <= ?`,
        )
        .all(...ws.params, periodStart, periodEnd) as Array<{
        persona_id: string;
        payload: string;
      }>;
      for (const row of costRows) {
        try {
          const payload = JSON.parse(row.payload) as {
            modelKey?: string;
            delta?: {
              cost?: number;
              inputTokens?: number;
              outputTokens?: number;
              cachedTokens?: number;
            };
          };
          const delta = payload.delta ?? {};
          const cost =
            typeof delta.cost === "number" && delta.cost > 0
              ? delta.cost
              : this.estimateCost(
                  payload.modelKey || "unknown",
                  null,
                  delta.inputTokens || 0,
                  delta.outputTokens || 0,
                  delta.cachedTokens || 0,
                );
          costMap.set(row.persona_id, (costMap.get(row.persona_id) || 0) + cost);
        } catch {
          // Ignore malformed payloads.
        }
      }

      return rows.map((row) => ({
        personaId: row.persona_id,
        personaName: row.persona_name,
        total: row.total,
        completed: row.completed,
        failed: row.failed,
        cancelled: row.cancelled,
        successRate: row.total > 0 ? (row.completed / row.total) * 100 : 0,
        avgCompletionTimeMs: row.avg_time,
        avgAttempts: row.avg_attempts,
        totalCost: costMap.get(row.persona_id) || 0,
      }));
    } catch {
      return [];
    }
  }

  private getFeedbackMetrics(
    workspaceId: string | null,
    periodStart: number,
    periodEnd: number,
  ): UsageInsightsFeedbackMetrics {
    try {
      const ws = wsFilter(workspaceId, "t.");
      const rows = this.db
        .prepare(
          `SELECT te.payload
           FROM task_events te
           JOIN tasks t ON te.task_id = t.id
           WHERE ${ws.clause}(te.type = 'user_feedback' OR te.legacy_type = 'user_feedback')
             AND te.timestamp >= ? AND te.timestamp <= ?`,
        )
        .all(...ws.params, periodStart, periodEnd) as Array<{ payload: string }>;
      let accepted = 0;
      let rejected = 0;
      const rejectionReasons = new Map<string, number>();
      for (const row of rows) {
        try {
          const payload = JSON.parse(row.payload) as {
            decision?: "accepted" | "rejected";
            rating?: "positive" | "negative";
            reason?: string;
          };
          const acceptedDecision = payload.decision === "accepted" || payload.rating === "positive";
          const rejectedDecision = payload.decision === "rejected" || payload.rating === "negative";
          if (acceptedDecision) accepted += 1;
          if (rejectedDecision) rejected += 1;
          if (rejectedDecision && payload.reason) {
            rejectionReasons.set(payload.reason, (rejectionReasons.get(payload.reason) || 0) + 1);
          }
        } catch {
          // Ignore malformed payloads.
        }
      }
      const totalFeedback = accepted + rejected;
      return {
        totalFeedback,
        accepted,
        rejected,
        satisfactionRate: totalFeedback > 0 ? (accepted / totalFeedback) * 100 : null,
        topRejectionReasons: Array.from(rejectionReasons.entries())
          .map(([reason, count]) => ({ reason, count }))
          .sort((a, b) => b.count - a.count)
          .slice(0, 5),
      };
    } catch {
      return {
        totalFeedback: 0,
        accepted: 0,
        rejected: 0,
        satisfactionRate: null,
        topRejectionReasons: [],
      };
    }
  }

  private getRetryMetrics(
    workspaceId: string | null,
    periodStart: number,
    periodEnd: number,
    totalTasks: number,
  ): UsageInsightsRetryMetrics {
    try {
      const ws = localTaskFilter(workspaceId, "");
      const row = this.db
        .prepare(
          `SELECT
             AVG(CASE WHEN current_attempt IS NOT NULL THEN current_attempt ELSE NULL END) as avg_attempts,
             SUM(CASE WHEN COALESCE(current_attempt, 1) > 1 THEN 1 ELSE 0 END) as retried_tasks,
             MAX(COALESCE(current_attempt, 1)) as max_attempts
           FROM tasks
           WHERE ${ws.clause}created_at >= ? AND created_at <= ?`,
        )
        .get(...ws.params, periodStart, periodEnd) as {
        avg_attempts: number | null;
        retried_tasks: number | null;
        max_attempts: number | null;
      };
      const retriedTasks = row?.retried_tasks || 0;
      return {
        avgAttempts: row?.avg_attempts ?? null,
        retriedTasks,
        retriedRate: totalTasks > 0 ? (retriedTasks / totalTasks) * 100 : null,
        maxAttempts: row?.max_attempts || 0,
      };
    } catch {
      return {
        avgAttempts: null,
        retriedTasks: 0,
        retriedRate: null,
        maxAttempts: 0,
      };
    }
  }

  private getExecutionMetrics(
    workspaceId: string | null,
    periodStart: number,
    periodEnd: number,
    taskMetrics: UsageInsights["taskMetrics"],
    llmScan: LlmUsageScanResult,
  ): UsageInsights["executionMetrics"] {
    const totalPromptTokens = llmScan.totalInputTokens;
    const totalCompletionTokens = llmScan.totalOutputTokens;
    const totalTokens = totalPromptTokens + totalCompletionTokens;
    const totalLlmCalls = llmScan.totalLlmCalls;

    const avgTokensPerLlmCall = totalLlmCalls > 0 ? Math.round(totalTokens / totalLlmCalls) : null;
    const avgTokensPerTask =
      taskMetrics.totalCreated > 0 ? Math.round(totalTokens / taskMetrics.totalCreated) : null;
    const outputInputRatio =
      totalPromptTokens > 0 ? totalCompletionTokens / totalPromptTokens : null;

    let totalToolCalls = 0;
    let totalToolResults = 0;
    let toolErrors = 0;
    let toolBlocked = 0;
    let toolWarnings = 0;
    const toolMap = new Map<string, { calls: number; errors: number }>();

    try {
      const ws = wsFilter(workspaceId, "t.");
      const rows = this.db
        .prepare(
          `SELECT te.type, te.legacy_type as legacy_type, te.payload
           FROM task_events te
           JOIN tasks t ON te.task_id = t.id
           WHERE ${ws.clause}te.timestamp >= ? AND te.timestamp <= ?
             AND (
               te.type IN ('tool_call', 'tool_result', 'tool_error', 'tool_blocked', 'tool_warning')
               OR te.legacy_type IN ('tool_call', 'tool_result', 'tool_error', 'tool_blocked', 'tool_warning')
             )`,
        )
        .all(...ws.params, periodStart, periodEnd) as Array<{
        type: string;
        legacy_type?: string;
        payload: string;
      }>;

      for (const row of rows) {
        const eventType =
          row.type === "tool_call" ||
          row.type === "tool_result" ||
          row.type === "tool_error" ||
          row.type === "tool_blocked" ||
          row.type === "tool_warning"
            ? row.type
            : row.legacy_type === "tool_call" ||
                row.legacy_type === "tool_result" ||
                row.legacy_type === "tool_error" ||
                row.legacy_type === "tool_blocked" ||
                row.legacy_type === "tool_warning"
              ? row.legacy_type
              : null;

        if (!eventType) continue;

        let tool = "";
        try {
          const payload = JSON.parse(row.payload);
          tool =
            (typeof payload?.tool === "string" && payload.tool) ||
            (typeof payload?.name === "string" && payload.name) ||
            (typeof payload?.toolName === "string" && payload.toolName) ||
            "";
        } catch {
          // Ignore malformed payloads
        }

        if (tool && !toolMap.has(tool)) {
          toolMap.set(tool, { calls: 0, errors: 0 });
        }

        if (eventType === "tool_call") {
          totalToolCalls += 1;
          if (tool && toolMap.has(tool)) {
            const entry = toolMap.get(tool)!;
            entry.calls += 1;
            toolMap.set(tool, entry);
          }
          continue;
        }

        if (eventType === "tool_result") {
          totalToolResults += 1;
          continue;
        }

        if (eventType === "tool_error") {
          toolErrors += 1;
          if (tool && toolMap.has(tool)) {
            const entry = toolMap.get(tool)!;
            entry.errors += 1;
            toolMap.set(tool, entry);
          }
          continue;
        }

        if (eventType === "tool_blocked") {
          toolBlocked += 1;
          continue;
        }

        if (eventType === "tool_warning") {
          toolWarnings += 1;
        }
      }
    } catch {
      // Gracefully handle missing columns/table
    }

    const topTools = Array.from(toolMap.entries())
      .map(([tool, data]) => ({ tool, calls: data.calls, errors: data.errors }))
      .filter((tool) => tool.calls > 0 || tool.errors > 0)
      .sort((a, b) => {
        if (b.calls !== a.calls) return b.calls - a.calls;
        return b.errors - a.errors;
      })
      .slice(0, 8);

    const toolCompletionRate =
      totalToolCalls > 0 ? Math.min(100, (totalToolResults / totalToolCalls) * 100) : null;

    return {
      totalPromptTokens,
      totalCompletionTokens,
      totalTokens,
      totalLlmCalls,
      avgTokensPerLlmCall,
      avgTokensPerTask,
      outputInputRatio,
      totalToolCalls,
      totalToolResults,
      toolErrors,
      toolBlocked,
      toolWarnings,
      toolCompletionRate,
      uniqueTools: toolMap.size,
      topTools,
    };
  }

  private getAwuMetrics(
    workspaceId: string | null,
    periodStart: number,
    periodEnd: number,
    llmScan: LlmUsageScanResult,
  ): UsageInsights["awuMetrics"] {
    const prevStart = periodStart - (periodEnd - periodStart);
    const prevEnd = periodStart;
    const prevCost = this.getPeriodScanTotals(workspaceId, prevStart, prevEnd);
    return composeAwuMetrics({
      periodStart,
      periodEnd,
      awu: this.collectAwuAccumulator(workspaceId, periodStart, periodEnd),
      totalTokens: llmScan.totalInputTokens + llmScan.totalOutputTokens,
      totalCost: llmScan.totalCost,
      llmByDay: llmScan.byDay,
      previousAwu: this.collectAwuAccumulator(workspaceId, prevStart, prevEnd),
      previousTokens: prevCost.totalInputTokens + prevCost.totalOutputTokens,
      previousCost: prevCost.totalCost,
    });
  }

  private formatReport(
    periodDays: number,
    taskMetrics: UsageInsights["taskMetrics"],
    costMetrics: UsageInsights["costMetrics"],
    activityPattern: UsageInsights["activityPattern"],
    topSkills: UsageInsights["topSkills"],
    personaMetrics: UsageInsightsPersonaMetric[],
    feedbackMetrics: UsageInsightsFeedbackMetrics,
    retryMetrics: UsageInsightsRetryMetrics,
    executionMetrics: UsageInsights["executionMetrics"],
    awuMetrics: UsageInsights["awuMetrics"],
    llmSummary: UsageInsightsLlmSummary,
    jevSummary: UsageInsightsJevSummary,
    llmSuccessRate: number | null,
    llmErrorCount: number,
  ): string {
    const lines: string[] = [];
    const label = periodDays === 7 ? "Weekly" : `${periodDays}-Day`;

    lines.push(`**${label} Usage Insights**`, "");

    lines.push("**Tasks:**");
    lines.push(
      `- ${taskMetrics.totalCreated} created, ${taskMetrics.completed} completed, ${taskMetrics.failed} failed`,
    );
    if (taskMetrics.avgCompletionTimeMs !== null) {
      const avgMins = Math.round(taskMetrics.avgCompletionTimeMs / 60000);
      lines.push(`- Average completion time: ${avgMins} min`);
    }
    lines.push("");

    if (llmSummary.totalLlmCalls > 0 || llmErrorCount > 0) {
      lines.push("**LLM usage:**");
      lines.push(`- LLM calls: ${llmSummary.totalLlmCalls}`);
      if (llmSuccessRate !== null) {
        lines.push(
          `- LLM call success: ${llmSuccessRate.toFixed(1)}% (${llmErrorCount} logged errors)`,
        );
      }
      if (llmSummary.chargeableCallRate !== null) {
        lines.push(`- Chargeable calls: ${llmSummary.chargeableCallRate.toFixed(1)}%`);
      }
      if (llmSummary.cacheReadRate !== null && llmSummary.totalCachedTokens > 0) {
        lines.push(`- Cache read (of prompt tokens): ${llmSummary.cacheReadRate.toFixed(1)}%`);
      }
      lines.push("");
    }

    if (jevSummary.totalJevCalls > 0) {
      lines.push("**Jev usage (reported separately):**");
      lines.push(
        `- Decisions: ${jevSummary.totalJevCalls} (${jevSummary.successfulCalls} successful)`,
      );
      lines.push(
        `- Tokens: ${formatTokens(jevSummary.totalInputTokens)} input, ${formatTokens(jevSummary.totalOutputTokens)} output`,
      );
      lines.push(`- Provider-reported cost: ${jevSummary.totalReportedCost.toFixed(6)}`);
      if (jevSummary.avgLatencyMs !== null) {
        lines.push(`- Average decision latency: ${Math.round(jevSummary.avgLatencyMs)} ms`);
      }
      if (jevSummary.cacheHitRate !== null && jevSummary.cacheHitRate > 0) {
        lines.push(`- Cache hit rate: ${jevSummary.cacheHitRate.toFixed(1)}%`);
      }
      lines.push("");
    }

    if (costMetrics.totalCost > 0) {
      lines.push("**Cost & Tokens:**");
      lines.push(`- Total cost: $${costMetrics.totalCost.toFixed(4)}`);
      lines.push(
        `- Tokens: ${(costMetrics.totalInputTokens / 1000).toFixed(1)}K input, ${(costMetrics.totalOutputTokens / 1000).toFixed(1)}K output`,
      );
      if (costMetrics.costByModel.length > 0) {
        lines.push("- By model:");
        for (const m of costMetrics.costByModel.slice(0, 5)) {
          lines.push(`  - ${m.model}: $${m.cost.toFixed(4)} (${m.calls} calls)`);
        }
      }
      lines.push("");
    }

    if (executionMetrics.totalTokens > 0 || executionMetrics.totalToolCalls > 0) {
      lines.push("**Token & Tool Insights:**");
      lines.push(
        `- Tokens: ${formatTokens(executionMetrics.totalPromptTokens)} prompt, ${formatTokens(executionMetrics.totalCompletionTokens)} completion, ${formatTokens(executionMetrics.totalTokens)} total`,
      );
      if (executionMetrics.totalLlmCalls > 0) {
        lines.push(
          `- LLM calls: ${executionMetrics.totalLlmCalls} (${formatTokens(executionMetrics.avgTokensPerLlmCall || 0)} avg tokens/call)`,
        );
      }
      if (executionMetrics.totalToolCalls > 0) {
        lines.push(
          `- Tool calls: ${executionMetrics.totalToolCalls} (${executionMetrics.totalToolResults} results, ${executionMetrics.toolErrors} errors)`,
        );
      }
      if (executionMetrics.topTools.length > 0) {
        const top = executionMetrics.topTools
          .slice(0, 3)
          .map((t) => `${t.tool} (${t.calls})`)
          .join(", ");
        lines.push(`- Top tools: ${top}`);
      }
      lines.push("");
    }

    if (personaMetrics.length > 0) {
      lines.push("**Top Personas:**");
      for (const persona of personaMetrics.slice(0, 5)) {
        lines.push(
          `- ${persona.personaName}: ${persona.completed}/${persona.total} completed (${persona.successRate.toFixed(0)}%), $${persona.totalCost.toFixed(4)}`,
        );
      }
      lines.push("");
    }

    if (feedbackMetrics.totalFeedback > 0 || retryMetrics.retriedTasks > 0) {
      lines.push("**Quality Signals:**");
      if (feedbackMetrics.totalFeedback > 0 && feedbackMetrics.satisfactionRate !== null) {
        lines.push(
          `- Satisfaction: ${feedbackMetrics.satisfactionRate.toFixed(1)}% (${feedbackMetrics.accepted} positive, ${feedbackMetrics.rejected} negative)`,
        );
      }
      if (retryMetrics.retriedTasks > 0) {
        lines.push(
          `- Retried tasks: ${retryMetrics.retriedTasks}${retryMetrics.retriedRate !== null ? ` (${retryMetrics.retriedRate.toFixed(1)}%)` : ""}`,
        );
      }
      lines.push("");
    }

    if (awuMetrics.awuCount > 0) {
      lines.push("**Agent Efficiency (AWU):**");
      lines.push(
        `- Work units: ${awuMetrics.verifiedCount} verified, ${awuMetrics.partialCount} partial, ${awuMetrics.needsUserActionCount} needing action (${awuMetrics.awuCount} completed in any status)`,
      );
      if (awuMetrics.costPerVerifiedAwu !== null) {
        lines.push(
          `- Cost per verified unit (retries and escalations included): $${awuMetrics.costPerVerifiedAwu.toFixed(4)}`,
        );
      }
      if (awuMetrics.costPerAwu !== null) {
        lines.push(`- Cost per completed unit (any status): $${awuMetrics.costPerAwu.toFixed(4)}`);
      }
      if (awuMetrics.tokensPerAwu !== null) {
        lines.push(`- Tokens per AWU: ${formatTokens(awuMetrics.tokensPerAwu)}`);
      }
      const interventions = awuMetrics.interventions;
      if (interventions.perCompletedUnit !== null) {
        lines.push(
          `- Human interventions per unit: ${interventions.perCompletedUnit.toFixed(2)} (${interventions.approvalDecisions} approvals, ${interventions.inputAnswers} answers, ${interventions.steeringMessages} follow-up messages)`,
        );
      }
      if (interventions.providerEscalations > 0 || interventions.reworkRuns > 0) {
        lines.push(
          `- Provider escalations: ${interventions.providerEscalations}; re-runs: ${interventions.reworkRuns}`,
        );
      }
      if (awuMetrics.awuPerDollar !== null) {
        lines.push(`- AWUs per dollar: ${awuMetrics.awuPerDollar.toFixed(1)}`);
      }
      if (awuMetrics.trend.tokensPerAwuChange !== null) {
        const dir = awuMetrics.trend.tokensPerAwuChange <= 0 ? "improved" : "worsened";
        lines.push(
          `- Efficiency trend: ${dir} by ${Math.abs(awuMetrics.trend.tokensPerAwuChange).toFixed(0)}% vs previous period`,
        );
      }
      lines.push("");
    }

    lines.push("**Activity Pattern:**");
    lines.push(`- Most active day: ${activityPattern.mostActiveDay}`);
    lines.push(
      `- Peak hour: ${activityPattern.mostActiveHour}:00\u2013${activityPattern.mostActiveHour + 1}:00`,
    );
    lines.push("");

    if (topSkills.length > 0) {
      lines.push("**Top Skills:**");
      for (const s of topSkills.slice(0, 5)) {
        lines.push(`- ${s.skill}: ${s.count} uses`);
      }
    }

    return lines.join("\n");
  }
}
