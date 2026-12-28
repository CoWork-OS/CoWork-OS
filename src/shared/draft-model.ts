import { TASK_REASONING_EFFORTS } from "./task-model-options";
import {
  CLAUDE_CODE_EFFORTS,
  CLAUDE_CODE_MODELS,
  LLM_PROVIDER_TYPES,
  type AgentConfig,
  type ClaudeCodeEffort,
  type ClaudeCodeModel,
  type LLMModelInfo,
  type LLMProviderInfo,
  type LLMProviderType,
  type LLMReasoningEffort,
} from "./types";

/** A provider choice made in a composer. An untouched draft follows Settings. */
export interface DraftModel {
  providerType: LLMProviderType;
  modelKey: string;
  reasoningEffort?: LLMReasoningEffort;
}

/** An untouched offline draft has no route to run. Explicit selections have their own
 * reconnect notice, and installed programs use their own sign-in. */
export function needsDraftConnection(
  providers: readonly LLMProviderInfo[] | undefined,
  model: DraftModel | undefined,
  useProgram = false,
): boolean {
  if (model || useProgram || !providers?.length) return false;
  return !providers.some((provider) => provider.configured);
}

/** A restored choice stays visible until the person replaces it or reconnects its source. */
export function draftModelProblem(
  model: DraftModel | undefined,
  providers?: readonly LLMProviderInfo[],
  models?: readonly LLMModelInfo[],
): string | undefined {
  if (!model || !providers?.length) return;
  const provider = providers.find((entry) => entry.type === model.providerType);
  if (!provider?.configured)
    return `This draft’s provider is unavailable. Reconnect ${provider?.name ?? model.providerType} or choose another model.`;
  if (models?.length && !models.some((entry) => entry.key === model.modelKey))
    return "This draft’s model is no longer available. Choose another model to continue.";
}

/** Only saved program and option identifiers. Commands and credentials stay outside drafts. */
export type DraftProgram =
  | { kind: "claude-code"; model?: ClaudeCodeModel; effort?: ClaudeCodeEffort }
  | { kind: "agent"; agentId: string; choices: Record<string, string> };

export function sameDraftModel(left?: DraftModel, right?: DraftModel): boolean {
  return (
    left?.providerType === right?.providerType &&
    left?.modelKey === right?.modelKey &&
    left?.reasoningEffort === right?.reasoningEffort
  );
}

export function sameDraftProgram(left?: DraftProgram, right?: DraftProgram): boolean {
  if (!left || !right) return left === right;
  if (left.kind === "claude-code") {
    return right.kind === left.kind && left.model === right.model && left.effort === right.effort;
  }
  return (
    right.kind === left.kind &&
    left.agentId === right.agentId &&
    Object.keys(left.choices).length === Object.keys(right.choices).length &&
    Object.entries(left.choices).every(([key, value]) => value === right.choices[key])
  );
}

export function normalizeDraftModel(input: DraftModel | undefined): DraftModel | undefined {
  if (
    !input ||
    !LLM_PROVIDER_TYPES.includes(input.providerType) ||
    typeof input.modelKey !== "string" ||
    !input.modelKey.trim() ||
    input.modelKey.length > 200 ||
    (input.reasoningEffort !== undefined && !TASK_REASONING_EFFORTS.includes(input.reasoningEffort))
  )
    return undefined;
  return {
    providerType: input.providerType,
    modelKey: input.modelKey.trim(),
    ...(input.reasoningEffort ? { reasoningEffort: input.reasoningEffort } : {}),
  };
}

export function normalizeDraftProgram(input: DraftProgram | undefined): DraftProgram | undefined {
  if (input?.kind === "claude-code") {
    if (input.model !== undefined && !CLAUDE_CODE_MODELS.includes(input.model)) return undefined;
    if (input.effort !== undefined && !CLAUDE_CODE_EFFORTS.includes(input.effort)) return undefined;
    return {
      kind: input.kind,
      ...(input.model ? { model: input.model } : {}),
      ...(input.effort ? { effort: input.effort } : {}),
    };
  }
  if (
    input?.kind !== "agent" ||
    typeof input.agentId !== "string" ||
    !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(input.agentId) ||
    !input.choices ||
    typeof input.choices !== "object" ||
    Array.isArray(input.choices)
  )
    return undefined;
  const entries = Object.entries(input.choices);
  if (
    entries.length > 10 ||
    entries.some(
      ([id, value]) =>
        !id || id.length > 200 || typeof value !== "string" || !value || value.length > 200,
    )
  )
    return undefined;
  return { kind: input.kind, agentId: input.agentId, choices: Object.fromEntries(entries) };
}

/** Keep per-task settings on the selected model, never in the provider's saved settings. */
export function draftModelConfig(model: DraftModel | undefined): AgentConfig {
  if (!model) return {};
  return {
    providerType: model.providerType,
    modelKey: model.modelKey,
    modelPinned: true,
    // When this overrides another approach, remove options owned by its model as well.
    modelOptions: model.reasoningEffort ? { reasoningEffort: model.reasoningEffort } : undefined,
  };
}
