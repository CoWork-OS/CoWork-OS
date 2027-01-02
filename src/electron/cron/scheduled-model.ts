/**
 * The model a scheduled task runs on. A job without one follows Settings (or its bot's own
 * model) at the time of each run.
 */
import type { DraftModel } from "../../shared/draft-model";
import { getLlmModelReasoningEfforts } from "../../shared/llm-model-selection";
import type { LLMProviderType, LLMReasoningEffort } from "../../shared/types";
import { LLMProviderFactory } from "../agent/llm/provider-factory";

/** How many models an error names, so a large catalog does not fill the agent's context. */
const MAX_SUGGESTIONS = 12;

/**
 * Why a due run must not start, or undefined when it may. A task whose chosen provider is
 * gone would otherwise run on the global model without anyone having picked that.
 */
export function scheduledModelProblem(model: DraftModel): string | undefined {
  const provider = LLMProviderFactory.getAvailableProviders().find(
    (entry) => entry.type === model.providerType,
  );
  if (provider?.configured) return undefined;
  return (
    `${provider?.name ?? model.providerType} isn't connected, so ${model.modelKey} can't run. ` +
    "Connect it in Settings > AI & Models, or edit this scheduled task and choose another model."
  );
}

interface CatalogModel {
  providerType: LLMProviderType;
  key: string;
  displayName: string;
  efforts: readonly LLMReasoningEffort[];
}

function connectedModels(): { current: LLMProviderType; models: CatalogModel[] } {
  const settings = LLMProviderFactory.loadSettings();
  const models = LLMProviderFactory.getAvailableProviders()
    .filter((provider) => provider.configured)
    .flatMap(({ type }) =>
      LLMProviderFactory.getProviderModelStatus({ ...settings, providerType: type }).models.map(
        (model) => ({
          providerType: type,
          key: model.key,
          displayName: model.displayName,
          efforts:
            model.reasoningEfforts ??
            getLlmModelReasoningEfforts(type, model.key, settings.openai?.authMethod),
        }),
      ),
    );
  return { current: settings.providerType, models };
}

const fullName = (model: CatalogModel) => `${model.providerType}/${model.key}`;

/**
 * The connected model an agent named: its key, its display name or "provider/key". A name that
 * several providers offer means the current provider's. Throws with what to pass instead.
 */
export function findScheduledModel(name: string, effort?: string): DraftModel {
  const wanted = name.trim().toLowerCase();
  const { current, models } = connectedModels();
  const matches = models.filter((model) =>
    [model.key, model.displayName, fullName(model)].some((text) => text?.toLowerCase() === wanted),
  );
  const match =
    matches.length > 1 ? matches.find((model) => model.providerType === current) : matches[0];
  if (!match) {
    const near = matches.length
      ? matches
      : models.filter((model) => fullName(model).toLowerCase().includes(wanted));
    const offered = (near.length ? near : models).slice(0, MAX_SUGGESTIONS).map(fullName);
    throw new Error(
      (matches.length
        ? `Several providers offer "${name}". Pass one of: `
        : `No connected provider offers "${name}". ${near.length ? "Close matches" : "Some that are available"}: `) +
        (offered.join(", ") || "none"),
    );
  }
  const reasoningEffort = effort?.trim().toLowerCase() as LLMReasoningEffort | undefined;
  if (reasoningEffort && !match.efforts.includes(reasoningEffort)) {
    throw new Error(
      match.efforts.length
        ? `${fullName(match)} doesn't offer the effort "${effort}". It offers: ${match.efforts.join(", ")}.`
        : `${fullName(match)} has no effort setting. Leave effort out.`,
    );
  }
  return {
    providerType: match.providerType,
    modelKey: match.key,
    ...(reasoningEffort ? { reasoningEffort } : {}),
  };
}
