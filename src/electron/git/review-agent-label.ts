import { CLAUDE_CODE_MODEL_LABELS } from "../../shared/claude-code-runtime";
import {
  CLAUDE_5_6_MODELS,
  FABLE_5_2_MODEL,
  getBundledModelInfo,
  GPT_6_FIXED_EFFORT_MODELS,
} from "../../shared/llm-provider-catalog";
import { getModelAccessDescriptor } from "../../shared/model-access";
import { taskAgentLabel } from "../../shared/task-agent-label";
import type { Task } from "../../shared/types";

function modelName(key: string) {
  const claude = CLAUDE_5_6_MODELS.find((model) =>
    [model.key, model.id, model.gatewayId, model.bedrockId].some((id) => id === key),
  );
  const listed = [...GPT_6_FIXED_EFFORT_MODELS, FABLE_5_2_MODEL].find((model) => model.id === key);
  // An unlisted model keeps its ID. A guessed name could point at a different model.
  return claude?.name ?? listed?.name ?? getBundledModelInfo(key)?.displayName ?? key;
}

/** Who wrote a candidate, using the names a person sees when choosing a model. */
export function reviewAgentLabel(task: Task): string | undefined {
  const { externalRuntime: runtime, providerType, modelKey } = task.agentConfig ?? {};
  if (runtime) {
    const agent = taskAgentLabel(task);
    if (!agent || runtime.kind !== "acpx" || runtime.agent !== "claude") return agent;
    const model = runtime.model ? CLAUDE_CODE_MODEL_LABELS[runtime.model] : "default model";
    return `${agent} · ${model}`;
  }
  const model = modelKey && modelName(modelKey);
  const provider = providerType && getModelAccessDescriptor(providerType).name;
  if (model && provider && model.startsWith(provider)) return model;
  return [model, provider].filter(Boolean).join(" · ") || taskAgentLabel(task);
}
