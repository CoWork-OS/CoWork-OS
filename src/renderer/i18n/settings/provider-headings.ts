import { getCatalog } from "../catalog";
import type { SupportedLanguage } from "../index";

// Adapter: reads from the central flat catalog. Single source of truth per language.
// Preserves the original API for consumers not yet migrated (e.g. Settings.tsx, lote 15).

const enCatalog = getCatalog("en");
const esCatalog = getCatalog("es-ES");

const en = {
  openaiCompatible: enCatalog["settings.models.providerHeadings.openaiCompatible"],
  geminiVeo: enCatalog["settings.models.providerHeadings.geminiVeo"],
  vertexAiVeo: enCatalog["settings.models.providerHeadings.vertexAiVeo"],
  kling: enCatalog["settings.models.providerHeadings.kling"],
  claude: enCatalog["settings.models.providerHeadings.claude"],
  paretoRouter: enCatalog["settings.models.providerHeadings.paretoRouter"],
  azure: enCatalog["settings.models.providerHeadings.azure"],
  groqApiKey: enCatalog["settings.models.providerHeadings.groqApiKey"],
  groqEndpointOverride: enCatalog["settings.models.providerHeadings.groqEndpointOverride"],
  grokAuthentication: enCatalog["settings.models.providerHeadings.grokAuthentication"],
  grokAccount: enCatalog["settings.models.providerHeadings.grokAccount"],
  connectedToGrok: enCatalog["settings.models.providerHeadings.connectedToGrok"],
  xaiApiKey: enCatalog["settings.models.providerHeadings.xaiApiKey"],
  deepseekApiKey: enCatalog["settings.models.providerHeadings.deepseekApiKey"],
  deepseekEndpointOverride: enCatalog["settings.models.providerHeadings.deepseekEndpointOverride"],
  kimiApiKey: enCatalog["settings.models.providerHeadings.kimiApiKey"],
  kimiEndpointOverride: enCatalog["settings.models.providerHeadings.kimiEndpointOverride"],
  piBackendProvider: enCatalog["settings.models.providerHeadings.piBackendProvider"],
  apiKeyOptional: enCatalog["settings.models.providerHeadings.apiKeyOptional"],
  enterApiKeyForBackend: enCatalog["settings.models.providerHeadings.enterApiKeyForBackend"],
  selectModelForBackend: enCatalog["settings.models.providerHeadings.selectModelForBackend"],
  baseUrl: enCatalog["settings.models.providerHeadings.baseUrl"],
  model: enCatalog["settings.models.providerHeadings.model"],
  apiKey: enCatalog["settings.models.providerHeadings.apiKey"],
  groqModelHint: enCatalog["settings.models.providerHeadings.groqModelHint"],
  kimiModelHint: enCatalog["settings.models.providerHeadings.kimiModelHint"],
  openaiCompatModelHint: enCatalog["settings.models.providerHeadings.openaiCompatModelHint"],
};

export const settingsProviderHeadingsCopy: Record<SupportedLanguage, typeof en> = {
  en,
  "es-ES": {
    openaiCompatible: esCatalog["settings.models.providerHeadings.openaiCompatible"],
    geminiVeo: esCatalog["settings.models.providerHeadings.geminiVeo"],
    vertexAiVeo: esCatalog["settings.models.providerHeadings.vertexAiVeo"],
    kling: esCatalog["settings.models.providerHeadings.kling"],
    claude: esCatalog["settings.models.providerHeadings.claude"],
    paretoRouter: esCatalog["settings.models.providerHeadings.paretoRouter"],
    azure: esCatalog["settings.models.providerHeadings.azure"],
    groqApiKey: esCatalog["settings.models.providerHeadings.groqApiKey"],
    groqEndpointOverride: esCatalog["settings.models.providerHeadings.groqEndpointOverride"],
    grokAuthentication: esCatalog["settings.models.providerHeadings.grokAuthentication"],
    grokAccount: esCatalog["settings.models.providerHeadings.grokAccount"],
    connectedToGrok: esCatalog["settings.models.providerHeadings.connectedToGrok"],
    xaiApiKey: esCatalog["settings.models.providerHeadings.xaiApiKey"],
    deepseekApiKey: esCatalog["settings.models.providerHeadings.deepseekApiKey"],
    deepseekEndpointOverride:
      esCatalog["settings.models.providerHeadings.deepseekEndpointOverride"],
    kimiApiKey: esCatalog["settings.models.providerHeadings.kimiApiKey"],
    kimiEndpointOverride: esCatalog["settings.models.providerHeadings.kimiEndpointOverride"],
    piBackendProvider: esCatalog["settings.models.providerHeadings.piBackendProvider"],
    apiKeyOptional: esCatalog["settings.models.providerHeadings.apiKeyOptional"],
    enterApiKeyForBackend: esCatalog["settings.models.providerHeadings.enterApiKeyForBackend"],
    selectModelForBackend: esCatalog["settings.models.providerHeadings.selectModelForBackend"],
    baseUrl: esCatalog["settings.models.providerHeadings.baseUrl"],
    model: esCatalog["settings.models.providerHeadings.model"],
    apiKey: esCatalog["settings.models.providerHeadings.apiKey"],
    groqModelHint: esCatalog["settings.models.providerHeadings.groqModelHint"],
    kimiModelHint: esCatalog["settings.models.providerHeadings.kimiModelHint"],
    openaiCompatModelHint: esCatalog["settings.models.providerHeadings.openaiCompatModelHint"],
  },
};
