/** How downloaded models appear in the saved model settings, where every model menu reads them. */
import { LOCAL_MODELS_PROVIDER } from "../../shared/local-models";
import type { LLMProviderType } from "../../shared/types";
import { LLMProviderFactory, type LLMSettings } from "../agent/llm/provider-factory";
import type { LocalModelEntry } from "./catalogue";

type MenuEntry = Pick<LocalModelEntry, "id" | "name" | "summary">;

/** One model does all the work of a task: changing models would load each of them anew. */
const useOnly = (id: string) => ({ model: id, strongModelKey: id, cheapModelKey: id });

export function withLocalModel(settings: LLMSettings, model: MenuEntry): LLMSettings {
  const saved = settings.customProviders?.[LOCAL_MODELS_PROVIDER];
  const others = (saved?.cachedModels ?? []).filter((entry) => entry.key !== model.id);
  return {
    ...settings,
    providerType: LOCAL_MODELS_PROVIDER,
    customProviders: {
      ...settings.customProviders,
      [LOCAL_MODELS_PROVIDER]: {
        ...saved,
        ...useOnly(model.id),
        cachedModels: [
          ...others,
          { key: model.id, displayName: model.name, description: model.summary },
        ],
      },
    },
  };
}

/**
 * Without the removed model. When it was the selected one, another downloaded model takes its
 * place, else a provider the person has set up, else none is ready and CoWork asks for one.
 */
export function withoutLocalModel(
  settings: LLMSettings,
  id: string,
  otherProvider: (settings: LLMSettings) => LLMProviderType | null,
): LLMSettings {
  const saved = settings.customProviders?.[LOCAL_MODELS_PROVIDER];
  if (!saved) return settings;
  const left = (saved.cachedModels ?? []).filter((entry) => entry.key !== id);
  const others = { ...settings.customProviders };
  delete others[LOCAL_MODELS_PROVIDER];
  if (left.length > 0) {
    return {
      ...settings,
      customProviders: {
        ...others,
        [LOCAL_MODELS_PROVIDER]: {
          ...saved,
          ...(saved.model === id ? useOnly(left[0].key) : {}),
          cachedModels: left,
        },
      },
    };
  }
  const next = { ...settings, customProviders: others };
  if (settings.providerType !== LOCAL_MODELS_PROVIDER) return next;
  return { ...next, providerType: otherProvider(next) ?? settings.providerType };
}

export const localModelSelection = {
  get: (): string | null => {
    const settings = LLMProviderFactory.loadSettings();
    return settings.providerType === LOCAL_MODELS_PROVIDER
      ? (settings.customProviders?.[LOCAL_MODELS_PROVIDER]?.model ?? null)
      : null;
  },
  add: (model: MenuEntry) =>
    LLMProviderFactory.saveSettings(withLocalModel(LLMProviderFactory.loadSettings(), model)),
  remove: (id: string) =>
    LLMProviderFactory.saveSettings(
      withoutLocalModel(LLMProviderFactory.loadSettings(), id, (settings) =>
        LLMProviderFactory.findConfiguredProvider(settings),
      ),
    ),
};
