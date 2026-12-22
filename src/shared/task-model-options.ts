import type { AgentConfig, LLMReasoningEffort, TaskModelOptions } from "./types";

/** Efforts a task can ask its model for; `extra_high` is Azure's name for `xhigh`. */
export const TASK_REASONING_EFFORTS = [
  "none",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
  "ultra",
  "extra_high",
] as const satisfies readonly LLMReasoningEffort[];

/** Below this no system prompt fits; above it a value is a typing mistake. */
export const MIN_TASK_CONTEXT_WINDOW = 4_096;
export const MAX_TASK_CONTEXT_WINDOW = 10_000_000;

/**
 * The task's request settings when `selection` is the model they were given for. A failover
 * or a later model switch runs on another model, which keeps its own defaults.
 */
export function taskModelOptionsFor(
  config:
    | Pick<AgentConfig, "providerType" | "modelKey" | "modelPinned" | "modelOptions">
    | undefined,
  selection: { providerType: string; modelKey: string },
): TaskModelOptions | undefined {
  if (config?.modelPinned !== true || !config.modelOptions) return undefined;
  return config.providerType === selection.providerType && config.modelKey === selection.modelKey
    ? config.modelOptions
    : undefined;
}
