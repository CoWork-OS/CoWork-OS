import { useEffect, useState } from "react";
import type { ClaudeCodeLimits } from "../../../shared/claude-code-runtime";
import { OPENROUTER_FREE_MODEL_ID } from "../../../shared/llm-provider-catalog";
import { getModelAccessDescriptor } from "../../../shared/model-access";
import type {
  GuardrailSettings,
  LLMModelInfo,
  LLMProviderInfo,
  LLMProviderType,
  TaskEvent,
} from "../../../shared/types";
import {
  currentLimitNotice,
  formatLimitAge,
  formatLimitTime,
  hasReset,
  summarizeClaudeCodeLimits,
} from "../../claude-code/limits-text";
import { isLlmUsageEvent, readLlmUsageTotals } from "../../utils/task-usage-totals";
import "./provider-capacity.css";

export interface ModelCapacity {
  summary: string;
  detail: string;
  warning: boolean;
  updatedAt?: number;
  lastCall?: string;
}

export interface BackupReview {
  label: string;
  open: () => void;
}

/** Only suggest connected sources. Browsing one never opts into sharing a task. */
export function backupSource(
  providers: LLMProviderInfo[],
  active: LLMProviderType,
  activeModel: LLMModelInfo | undefined,
  inProgram: boolean,
) {
  const configured = providers.filter((provider) => provider.configured);
  const current = inProgram && configured.find((provider) => provider.type === active);
  const alternative = configured.find((provider) => provider.type !== active);
  const source = current || alternative;
  if (!source) return;
  const model = current && activeModel?.displayName;
  return {
    type: source.type,
    label: [
      source.name,
      model,
      providerAccess(source.type, current ? activeModel : undefined).label,
    ]
      .filter(Boolean)
      .join(" · "),
  };
}

export function capacityAge(capacity: ModelCapacity, now: number): string {
  return capacity.updatedAt && !capacity.summary.includes("read ")
    ? ` · Updated ${formatLimitAge(capacity.updatedAt, now)}`
    : "";
}

const money = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 4,
});

function isFreeModel(key: string | undefined): boolean {
  return key === OPENROUTER_FREE_MODEL_ID || /:free$/i.test(key ?? "");
}

/** Account limits, local hardware costs and model-price estimates have different meanings. */
export function providerAccess(
  provider: LLMProviderType,
  model?: Partial<Pick<LLMModelInfo, "key" | "openaiAuthMethod">>,
  /** Carries out the steps when `model` only plans. */
  stepModel?: string,
) {
  const descriptor = getModelAccessDescriptor(provider);
  const kind =
    provider === "openai" && model?.openaiAuthMethod
      ? model.openaiAuthMethod === "oauth"
        ? "account"
        : "api"
      : descriptor.kind;
  switch (kind) {
    case "account":
      return { label: "Account", detail: "Your plan applies. Remaining quota is unavailable." };
    case "api":
      if (isFreeModel(model?.key) && (!stepModel || isFreeModel(stepModel))) {
        return {
          label: "Free model",
          detail: "The provider doesn't bill usage of this model. Its usage limits apply.",
        };
      }
      return {
        label: "Paid API",
        detail: "The provider bills API usage. Remaining credits are unknown.",
      };
    case "cloud":
      return { label: "Cloud account", detail: "Your cloud account is billed for usage." };
    case "local":
      return {
        label: "Local model",
        detail: "Runs locally. Hardware and hosting costs are separate.",
      };
    case "gateway":
      return { label: "Gateway", detail: "The configured endpoint controls routing and billing." };
    default:
      return { label: descriptor.label, detail: descriptor.billingNotice };
  }
}

/** Latest cumulative task metrics are model-price estimates, never a provider invoice. */
export function taskCapacity(
  events: readonly TaskEvent[],
  taskId: string,
  catalog?: {
    selected: LLMProviderType;
    providers?: readonly LLMProviderInfo[];
    models: readonly LLMModelInfo[];
  },
): ModelCapacity | undefined {
  for (let index = events.length - 1; index >= 0; index--) {
    const event = events[index];
    if (event.taskId !== taskId || !isLlmUsageEvent(event)) continue;
    const usage = readLlmUsageTotals(event);
    const payload = event.payload as {
      providerType?: unknown;
      modelId?: unknown;
      modelKey?: unknown;
      resolvedModelKey?: unknown;
      totals?: { costLimit?: unknown; cost?: unknown; totalCost?: unknown };
    };
    const limit = payload?.totals?.costLimit;
    const cap =
      typeof limit === "number" && Number.isFinite(limit) && limit > 0 ? limit : undefined;
    const hasCost = typeof (payload?.totals?.cost ?? payload?.totals?.totalCost) === "number";
    const known = hasCost && usage.costKnown;
    const price = known
      ? money.format(usage.cost)
      : usage.cost > 0
        ? `At least ${money.format(usage.cost)}`
        : "Cost unknown";
    const tokens = (usage.inputTokens + usage.outputTokens).toLocaleString("en-US");
    // Report the last actual call separately from the next choice. Only use catalog labels,
    // never endpoint addresses or unrecognized identifiers carried by a task event.
    const provider = catalog?.providers?.find((entry) => entry.type === payload?.providerType);
    const model =
      provider && catalog && provider.type === catalog.selected
        ? catalog.models.find(
            (entry) =>
              entry.key === (payload?.resolvedModelKey ?? payload?.modelKey ?? payload?.modelId),
          )
        : undefined;
    return {
      summary: `${price}${cap ? ` of ${money.format(cap)} budget` : ""}`,
      detail: `${tokens} task tokens · ${known ? "Estimated at model prices" : "Some prices are unavailable"}`,
      warning: Boolean(cap && usage.cost >= 0.8 * cap),
      updatedAt: event.timestamp,
      ...(provider && {
        lastCall: [provider.name, model?.displayName].filter(Boolean).join(" · "),
      }),
    };
  }
}

/** Use existing, account-scoped readings only. Never infer percentages from notices or old windows. */
export function planCapacity(
  limits: ClaudeCodeLimits,
  now: number,
  name = "Claude Code",
): ModelCapacity | undefined {
  const summary = summarizeClaudeCodeLimits(limits, now);
  if (!summary) return;
  const notice = currentLimitNotice(limits, now);
  const activeNotice = notice && (notice.usingExtraUsage || notice.status !== "allowed");
  const fullest = limits.windows
    .filter((entry) => !hasReset(entry, now))
    .sort((a, b) => b.percent - a.percent)[0];
  const reset =
    !activeNotice && fullest?.resetsAt ? ` · Resets ${formatLimitTime(fullest.resetsAt, now)}` : "";
  return {
    summary: summary.text,
    detail: `${name} plan${reset}${limits.failedAt ? " · Refresh failed" : ""}`,
    warning: summary.tone === "warning",
    updatedAt: activeNotice ? notice.observedAt : limits.checkedAt,
  };
}

type Budget = Pick<GuardrailSettings, "costBudgetEnabled" | "maxCostPerTask">;
type Estimate = { medianCost: number; sampleSize: number };
export function draftCapacity(settings?: Budget, estimate?: Estimate | null): ModelCapacity {
  const cap =
    settings?.costBudgetEnabled && Number.isFinite(settings.maxCostPerTask)
      ? settings.maxCostPerTask
      : undefined;
  const priced =
    estimate &&
    Number.isFinite(estimate.medianCost) &&
    estimate.medianCost > 0 &&
    estimate.sampleSize > 0;
  return {
    summary:
      cap !== undefined
        ? `${money.format(cap)} task budget`
        : settings?.costBudgetEnabled === false
          ? "No task cost limit"
          : "Budget unavailable",
    detail: priced
      ? `Median estimate ${money.format(estimate.medianCost)} from ${estimate.sampleSize} recent tasks on this model.`
      : "No reliable cost estimate yet.",
    warning: Boolean(priced && cap !== undefined && estimate.medianCost >= 0.8 * cap),
  };
}

export function CapacityDetails({
  capacity,
  onBackup,
  backup,
}: {
  capacity: ModelCapacity;
  onBackup: () => void;
  backup?: BackupReview;
}) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!capacity.updatedAt) return;
    const timer = window.setInterval(() => setNow(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, [capacity.updatedAt]);
  return (
    <div className="picker-capacity">
      {capacity.lastCall && <span>Last call · {capacity.lastCall}</span>}
      <strong>{capacity.summary}</strong>
      <span>
        {capacity.detail}
        {capacityAge(capacity, now)}
      </span>
      {capacity.warning && (
        <button type="button" className="picker-backup" onClick={backup?.open ?? onBackup}>
          {backup ? `Review backup · ${backup.label}` : "Choose a backup model"}
        </button>
      )}
    </div>
  );
}

export function DraftCapacity({
  modelKey,
  providerType,
  onBackup,
  backup,
}: {
  modelKey: string;
  providerType: LLMProviderType;
  onBackup: () => void;
  backup?: BackupReview;
}) {
  const [reading, setReading] = useState<ModelCapacity>();
  useEffect(() => {
    let current = true;
    setReading(undefined);
    const api = window.electronAPI;
    void Promise.all([
      api?.getGuardrailSettings?.().catch(() => undefined),
      api?.getTaskCostEstimate?.(modelKey, providerType).catch(() => undefined),
    ]).then(([settings, estimate]) => {
      if (current) setReading(draftCapacity(settings, estimate));
    });
    return () => {
      current = false;
    };
  }, [modelKey, providerType]);
  return reading ? (
    <CapacityDetails capacity={reading} onBackup={onBackup} backup={backup} />
  ) : null;
}
