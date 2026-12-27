import type { SupportedLanguage } from "../index";
import { translate, type CatalogStringKey } from "../catalog";

/**
 * Read-only adapter for settings copy still consumed by modules owned by other lots
 * (AI/security, automations and channels). New code reads the flat catalog through
 * `useTranslation()` / `translate()`; remove this adapter once those consumers migrate.
 */
export type SettingsCommonCopy = {
  loading: string;
  unavailableHeading: string;
  unavailableDescription: string;
  testing: string;
  testConnection: string;
  connectionSuccessful: string;
  connectionFailed: string;
  resetting: string;
  resetProviderCredentials: string;
  saving: string;
  saveSettings: string;
  selectPlaceholder: string;
  searchModels: string;
  useCustomModelId: string;
  noModelsFound: string;
  baseUrl: string;
  defaultModel: string;
  none: string;
  autoRecommended: string;
  apiKey: string;
  model: string;
  defaultDurationSeconds: string;
  defaultAspectRatio: string;
  aspectLandscape: string;
  aspectPortrait: string;
  aspectSquare: string;
  fallbackProvider: string;
  fallbackHint: string;
  fallbackModel: string;
  localModel: string;
  modelDefault: string;
  loadingShort: string;
  refreshModels: string;
  fetchModels: string;
  startingDownloading: string;
  loadingModelMemory: string;
  startingServer: string;
  startMlxServer: string;
};

const SETTINGS_COMMON_KEYS = {
  loading: "settings.common.loading",
  unavailableHeading: "settings.common.unavailableHeading",
  unavailableDescription: "settings.common.unavailableDescription",
  testing: "settings.common.testing",
  testConnection: "settings.common.testConnection",
  connectionSuccessful: "settings.common.connectionSuccessful",
  connectionFailed: "settings.common.connectionFailed",
  resetting: "settings.common.resetting",
  resetProviderCredentials: "settings.common.resetProviderCredentials",
  saving: "settings.common.saving",
  saveSettings: "settings.common.saveSettings",
  selectPlaceholder: "settings.common.selectPlaceholder",
  searchModels: "settings.common.searchModels",
  useCustomModelId: "settings.common.useCustomModelId",
  noModelsFound: "settings.common.noModelsFound",
  baseUrl: "settings.common.baseUrl",
  defaultModel: "settings.common.defaultModel",
  none: "settings.common.none",
  autoRecommended: "settings.common.autoRecommended",
  apiKey: "settings.common.apiKey",
  model: "settings.common.model",
  defaultDurationSeconds: "settings.common.defaultDurationSeconds",
  defaultAspectRatio: "settings.common.defaultAspectRatio",
  aspectLandscape: "settings.common.aspectLandscape",
  aspectPortrait: "settings.common.aspectPortrait",
  aspectSquare: "settings.common.aspectSquare",
  fallbackProvider: "settings.common.fallbackProvider",
  fallbackHint: "settings.common.fallbackHint",
  fallbackModel: "settings.common.fallbackModel",
  localModel: "settings.common.localModel",
  modelDefault: "settings.common.modelDefault",
  loadingShort: "settings.common.loadingShort",
  refreshModels: "settings.common.refreshModels",
  fetchModels: "settings.common.fetchModels",
  startingDownloading: "settings.common.startingDownloading",
  loadingModelMemory: "settings.common.loadingModelMemory",
  startingServer: "settings.common.startingServer",
  startMlxServer: "settings.common.startMlxServer",
} as const satisfies Record<keyof SettingsCommonCopy, CatalogStringKey>;

function commonCopyFor(language: SupportedLanguage): SettingsCommonCopy {
  const entries = Object.entries(SETTINGS_COMMON_KEYS).map(([field, key]) => [
    field,
    translate(language, key),
  ]);
  return Object.fromEntries(entries) as SettingsCommonCopy;
}

export const settingsCommonCopy: Record<SupportedLanguage, SettingsCommonCopy> = {
  en: commonCopyFor("en"),
  "es-ES": commonCopyFor("es-ES"),
};
