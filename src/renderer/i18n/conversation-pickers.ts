import { createTranslator, type Translator } from "./catalog";
import type { SupportedLanguage } from "./index";
import type { LLMReasoningEffort } from "../../shared/types";
import type { ModelAccessKind } from "../../shared/model-access";

/**
 * Copy for the composer's model and folder pickers: the quick model controls, the full model
 * source picker and the workspace folder menu. English stays verbatim; es-ES mirrors every
 * key. Provider names, model names and descriptions, folder names and paths, and external
 * error text shown literally are content and deliberately absent. The reasoning-effort and
 * access-kind labels mirror the shared catalogs (llm-model-selection.ts,
 * model-access.ts) and are mapped here by value/kind so shared stays untouched.
 */

function conversationPickerText(t: Translator) {
  return {
    reasoningEffort: {
      labels: {
        none: t("conversationPicker.reasoningEffort.labels.none"),
        low: t("conversationPicker.reasoningEffort.labels.low"),
        medium: t("conversationPicker.reasoningEffort.labels.medium"),
        high: t("conversationPicker.reasoningEffort.labels.high"),
        xhigh: t("conversationPicker.reasoningEffort.labels.xhigh"),
        extra_high: t("conversationPicker.reasoningEffort.labels.extra_high"),
        max: t("conversationPicker.reasoningEffort.labels.max"),
        ultra: t("conversationPicker.reasoningEffort.labels.ultra"),
      },
      lightLow: t("conversationPicker.reasoningEffort.lightLow"),
      descriptions: {
        low: t("conversationPicker.reasoningEffort.descriptions.low"),
        medium: t("conversationPicker.reasoningEffort.descriptions.medium"),
        high: t("conversationPicker.reasoningEffort.descriptions.high"),
        extra_high: t("conversationPicker.reasoningEffort.descriptions.extra_high"),
        xhigh: t("conversationPicker.reasoningEffort.descriptions.xhigh"),
        max: t("conversationPicker.reasoningEffort.descriptions.max"),
        ultra: t("conversationPicker.reasoningEffort.descriptions.ultra"),
      } as Partial<Record<LLMReasoningEffort, string>>,
      chooseHowMuch: t("conversationPicker.reasoningEffort.chooseHowMuch"),
      depthForNext: t("conversationPicker.reasoningEffort.depthForNext"),
      noControl: t("conversationPicker.reasoningEffort.noControl"),
      effort: t("conversationPicker.reasoningEffort.effort"),
      default: t("conversationPicker.reasoningEffort.default"),
      openCustomPicker: t("conversationPicker.reasoningEffort.openCustomPicker"),
      custom: t("conversationPicker.reasoningEffort.custom"),
      selectModel: t("conversationPicker.reasoningEffort.selectModel"),
      controlsAria: (providerLabel: string, accessLabel: string) =>
        t("conversationPicker.reasoningEffort.controlsAria", { accessLabel, providerLabel }),
      changeModelAria: (providerLabel: string, modelLabel: string) =>
        t("conversationPicker.reasoningEffort.changeModelAria", { modelLabel, providerLabel }),
      depth: t("conversationPicker.reasoningEffort.depth"),
    },
    accessKind: {
      labels: {
        account: t("conversationPicker.accessKind.labels.account"),
        api: t("conversationPicker.accessKind.labels.api"),
        gateway: t("conversationPicker.accessKind.labels.gateway"),
        cloud: t("conversationPicker.accessKind.labels.cloud"),
        local: t("conversationPicker.accessKind.labels.local"),
        mixed: t("conversationPicker.accessKind.labels.mixed"),
        orchestration: t("conversationPicker.accessKind.labels.orchestration"),
      },
    },
    modelSource: {
      chooseModel: t("conversationPicker.modelSource.chooseModel"),
      backToQuickControls: t("conversationPicker.modelSource.backToQuickControls"),
      back: t("conversationPicker.modelSource.back"),
      manageSources: t("conversationPicker.modelSource.manageSources"),
      sources: t("conversationPicker.modelSource.sources"),
      inUse: t("conversationPicker.modelSource.inUse"),
      searchModels: (browsingLabel: string) =>
        t("conversationPicker.modelSource.searchModels", { browsingLabel }),
      modelsAria: (browsingLabel: string) =>
        t("conversationPicker.modelSource.modelsAria", { browsingLabel }),
      loading: t("conversationPicker.modelSource.loading"),
      loadError: t("conversationPicker.modelSource.loadError"),
      retry: t("conversationPicker.modelSource.retry"),
      noMatch: (query: string) => t("conversationPicker.modelSource.noMatch", { query }),
      noneAvailable: t("conversationPicker.modelSource.noneAvailable"),
    },
    workspaceMenu: {
      chooseFolder: t("conversationPicker.workspaceMenu.chooseFolder"),
      filterPlaceholder: (count: number) =>
        t("conversationPicker.workspaceMenu.filterPlaceholder", { count }),
      filterAria: t("conversationPicker.workspaceMenu.filterAria"),
      recentFolders: t("conversationPicker.workspaceMenu.recentFolders"),
      noMatch: (query: string) => t("conversationPicker.workspaceMenu.noMatch", { query }),
      removeConfirmTitle: (name: string) =>
        t("conversationPicker.workspaceMenu.removeConfirmTitle", { name }),
      removeConfirmBody: t("conversationPicker.workspaceMenu.removeConfirmBody"),
      cancel: t("conversationPicker.workspaceMenu.cancel"),
      removing: t("conversationPicker.workspaceMenu.removing"),
      remove: t("conversationPicker.workspaceMenu.remove"),
      removeAria: (name: string) => t("conversationPicker.workspaceMenu.removeAria", { name }),
      removeTitle: t("conversationPicker.workspaceMenu.removeTitle"),
      removeFailed: t("conversationPicker.workspaceMenu.removeFailed"),
      anotherFolder: t("conversationPicker.workspaceMenu.anotherFolder"),
      withoutFolder: t("conversationPicker.workspaceMenu.withoutFolder"),
    },
  };
}

export const conversationPickerCopy = {
  en: conversationPickerText(createTranslator("en")),
  "es-ES": conversationPickerText(createTranslator("es-ES")),
};

/**
 * Localized reasoning-effort label. English returns the shared option's label verbatim
 * (including the openai+oauth "Light" override); es-ES maps by value.
 */
export function getReasoningEffortLabel(
  option: { value: LLMReasoningEffort; label: string },
  language: SupportedLanguage = "en",
): string {
  if (language === "en") return option.label;
  const copy = conversationPickerCopy[language].reasoningEffort;
  if (option.value === "low" && option.label === "Light") return copy.lightLow;
  return copy.labels[option.value] ?? option.label;
}

/** Localized model-access label, mapped from the shared descriptor's kind. */
export function getAccessKindLabel(
  kind: ModelAccessKind,
  language: SupportedLanguage = "en",
): string {
  return conversationPickerCopy[language].accessKind.labels[kind];
}
