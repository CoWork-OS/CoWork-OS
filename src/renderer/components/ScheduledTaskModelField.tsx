import { useEffect, useState } from "react";
import type { DraftModel } from "../../shared/draft-model";
import { getLlmReasoningEffortOptions } from "../../shared/llm-model-selection";
import type { LLMModelInfo, LLMProviderType, LLMReasoningEffort } from "../../shared/types";

/** A choice in progress: a provider may be picked before its model. */
export type ScheduledModelChoice = Omit<DraftModel, "modelKey"> & { modelKey?: string };

export function describeScheduledModel(model: DraftModel): string {
  const effort = getLlmReasoningEffortOptions(
    model.providerType,
    undefined,
    model.reasoningEffort ? [model.reasoningEffort] : [],
  )[0]?.label;
  return effort ? `${model.modelKey} · ${effort}` : model.modelKey;
}

/** The model each run of a scheduled task uses. No choice follows Settings. */
export function ScheduledTaskModelField({
  value,
  onChange,
}: {
  value: ScheduledModelChoice | undefined;
  onChange: (value: ScheduledModelChoice | undefined) => void;
}) {
  const [providers, setProviders] = useState<Array<{ type: LLMProviderType; name: string }>>();
  const [loaded, setLoaded] = useState<{ provider: string; models: LLMModelInfo[] }>();
  const provider = value?.providerType;

  useEffect(() => {
    let cancelled = false;
    window.electronAPI
      .getLLMConfigStatus()
      .then((status) => {
        if (!cancelled) setProviders(status.providers.filter((entry) => entry.configured));
      })
      // The browser app may not offer this; the default and a saved choice still show.
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!provider) return;
    let cancelled = false;
    window.electronAPI
      .getProviderModels(provider)
      .then((models) => {
        if (!cancelled) setLoaded({ provider, models: models || [] });
      })
      .catch(() => {
        if (!cancelled) setLoaded({ provider, models: [] });
      });
    return () => {
      cancelled = true;
    };
  }, [provider]);

  const ready = loaded !== undefined && loaded.provider === provider;
  const models = ready ? loaded.models : [];
  const listed = models.find((model) => model.key === value?.modelKey);
  const efforts = getLlmReasoningEffortOptions(
    provider ?? "",
    undefined,
    listed?.reasoningEfforts ?? (value?.reasoningEffort ? [value.reasoningEffort] : []),
  );
  const connected = providers?.some((entry) => entry.type === provider);

  return (
    <>
      <div className="scheduled-task-model-row">
        <select
          className="settings-select"
          aria-label="Model provider"
          value={provider ?? ""}
          onChange={(event) =>
            onChange(
              event.target.value
                ? { providerType: event.target.value as LLMProviderType }
                : undefined,
            )
          }
        >
          <option value="">Default model</option>
          {providers?.map((entry) => (
            <option key={entry.type} value={entry.type}>
              {entry.name}
            </option>
          ))}
          {provider && !connected && (
            <option value={provider}>
              {provider}
              {providers ? " (not connected)" : ""}
            </option>
          )}
        </select>
        {value && (
          <select
            className="settings-select"
            aria-label="Model"
            value={value.modelKey ?? ""}
            onChange={(event) =>
              onChange({ providerType: value.providerType, modelKey: event.target.value })
            }
          >
            <option value="" disabled>
              {ready ? "Choose a model" : "Loading models…"}
            </option>
            {value.modelKey && !listed && <option value={value.modelKey}>{value.modelKey}</option>}
            {models.map((model) => (
              <option key={model.key} value={model.key}>
                {model.displayName || model.key}
              </option>
            ))}
          </select>
        )}
        {value?.modelKey && efforts.length > 0 && (
          <select
            className="settings-select"
            aria-label="Effort"
            value={value.reasoningEffort ?? ""}
            onChange={(event) =>
              onChange({
                providerType: value.providerType,
                modelKey: value.modelKey,
                ...(event.target.value
                  ? { reasoningEffort: event.target.value as LLMReasoningEffort }
                  : {}),
              })
            }
          >
            <option value="">Default effort</option>
            {efforts.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label} effort
              </option>
            ))}
          </select>
        )}
      </div>
      <p className="scheduled-task-model-hint">
        {value
          ? "Every run uses this model. If its provider isn’t connected when a run is due, the run doesn’t start and asks for your attention."
          : "Each run uses the model of the agent it is assigned to, the Automated Tasks Model if one is set in AI & Models, or else the model selected in CoWork OS."}
      </p>
    </>
  );
}
