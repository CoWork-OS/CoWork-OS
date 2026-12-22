import type { AgentConfig, LLMProviderType, TaskModelOptions } from "../shared/types";
import {
  MAX_TASK_CONTEXT_WINDOW,
  MIN_TASK_CONTEXT_WINDOW,
  TASK_REASONING_EFFORTS,
} from "../shared/task-model-options";

/** The most output tokens `AgentConfigSchema` accepts for one task. */
const MAX_OUTPUT_TOKENS = 1_000_000;

/** Providers whose requests have no place for an effort, so asking for one would do nothing. */
const PROVIDERS_WITHOUT_EFFORT: readonly LLMProviderType[] = ["ollama", "moa"];

/**
 * The model flags of `cowork run` as typed. A flag given without a value is an empty string,
 * so it is refused instead of silently running with the default.
 */
export interface RunModelFlags {
  effort?: string;
  contextWindow?: string;
  maxOutputTokens?: string;
  replayReasoning?: boolean;
}

export type RunModelSettings = Pick<AgentConfig, "modelOptions" | "maxTokens">;

function parseTokenCount(flag: string, raw: string, min: number, max: number): number {
  const text = raw.trim();
  const value = /^\d+$/.test(text) ? Number(text) : Number.NaN;
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${flag} must be a whole number of tokens from ${min} to ${max}.`);
  }
  return value;
}

/** The task settings the model flags ask for, or undefined when none was passed. */
export function resolveRunModelSettings(flags: RunModelFlags): RunModelSettings | undefined {
  const modelOptions: TaskModelOptions = {};
  if (flags.effort !== undefined) {
    const requested = flags.effort.trim().toLowerCase();
    const effort = TASK_REASONING_EFFORTS.find((candidate) => candidate === requested);
    if (!effort) throw new Error(`--effort must be one of: ${TASK_REASONING_EFFORTS.join(", ")}.`);
    modelOptions.reasoningEffort = effort;
  }
  if (flags.contextWindow !== undefined) {
    modelOptions.contextWindow = parseTokenCount(
      "--context-window",
      flags.contextWindow,
      MIN_TASK_CONTEXT_WINDOW,
      MAX_TASK_CONTEXT_WINDOW,
    );
  }
  if (flags.replayReasoning) modelOptions.replayReasoning = true;

  const maxTokens =
    flags.maxOutputTokens === undefined
      ? undefined
      : parseTokenCount("--max-output-tokens", flags.maxOutputTokens, 1, MAX_OUTPUT_TOKENS);
  const hasModelOptions = Object.keys(modelOptions).length > 0;
  if (!hasModelOptions && maxTokens === undefined) return undefined;
  return {
    ...(hasModelOptions ? { modelOptions } : {}),
    ...(maxTokens === undefined ? {} : { maxTokens }),
  };
}

/** Refuses an effort for a provider that would ignore it. */
export function assertEffortSupported(
  settings: RunModelSettings | undefined,
  providerType: LLMProviderType,
): void {
  if (settings?.modelOptions?.reasoningEffort && PROVIDERS_WITHOUT_EFFORT.includes(providerType)) {
    throw new Error(`--effort is not supported for provider "${providerType}".`);
  }
}
