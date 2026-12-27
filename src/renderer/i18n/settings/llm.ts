import { getCatalog, translate } from "../catalog";
import type { SupportedLanguage } from "../index";

// Adapter: reads from the central flat catalog. Single source of truth per language.
// Preserves the original API for consumers not yet migrated (e.g. Settings.tsx, lote 15).

const enCatalog = getCatalog("en");
const esCatalog = getCatalog("es-ES");

const en = {
  heading: enCatalog["settings.models.access.heading"],
  description: enCatalog["settings.models.access.description"],
  searchProvidersLabel: enCatalog["settings.models.access.searchProvidersLabel"],
  searchProvidersPlaceholder: enCatalog["settings.models.access.searchProvidersPlaceholder"],
  modelAccessRoutesLabel: enCatalog["settings.models.access.modelAccessRoutesLabel"],
  noProvidersMatch: (query: string) =>
    translate("en", "settings.models.access.noProvidersMatch", { query }),
  configured: enCatalog["settings.models.access.configured"],
  showFewerProviders: enCatalog["settings.models.access.showFewerProviders"],
  moreProviders: (count: number) =>
    translate(
      "en",
      count === 1
        ? "settings.models.access.moreProviders.one"
        : "settings.models.access.moreProviders.many",
      { count },
    ),
  passwordManagerNoteLead: enCatalog["settings.models.access.passwordManagerNoteLead"],
  passwordManagerNoteRemainder: enCatalog["settings.models.access.passwordManagerNoteRemainder"],
  groupAccounts: enCatalog["settings.models.access.groupAccounts"],
  groupApis: enCatalog["settings.models.access.groupApis"],
  groupGateways: enCatalog["settings.models.access.groupGateways"],
  groupLocal: enCatalog["settings.models.access.groupLocal"],
  groupOrchestration: enCatalog["settings.models.access.groupOrchestration"],
  accessAccount: enCatalog["settings.models.access.accessAccount"],
  accessApi: enCatalog["settings.models.access.accessApi"],
  accessGateway: enCatalog["settings.models.access.accessGateway"],
  accessCloud: enCatalog["settings.models.access.accessCloud"],
  accessLocal: enCatalog["settings.models.access.accessLocal"],
  accessMixed: enCatalog["settings.models.access.accessMixed"],
  accessOrchestration: enCatalog["settings.models.access.accessOrchestration"],
  billingAccount: enCatalog["settings.models.access.billingAccount"],
  billingApi: enCatalog["settings.models.access.billingApi"],
  billingGateway: enCatalog["settings.models.access.billingGateway"],
  billingCloud: enCatalog["settings.models.access.billingCloud"],
  billingLocal: enCatalog["settings.models.access.billingLocal"],
  billingMixed: enCatalog["settings.models.access.billingMixed"],
  billingOrchestration: enCatalog["settings.models.access.billingOrchestration"],
  ollamaServerUrlHeading: enCatalog["settings.models.access.ollamaServerUrlHeading"],
  ollamaServerDescription: enCatalog["settings.models.access.ollamaServerDescription"],
  loadingModels: enCatalog["settings.models.access.loadingModels"],
  refreshModels: enCatalog["settings.models.access.refreshModels"],
  ollamaModelDescription: enCatalog["settings.models.access.ollamaModelDescription"],
  selectModel: enCatalog["settings.models.access.selectModel"],
  ollamaNoModelsLead: enCatalog["settings.models.access.ollamaNoModelsLead"],
  ollamaNoModelsRemainder: enCatalog["settings.models.access.ollamaNoModelsRemainder"],
  optionalApiKeyHeading: enCatalog["settings.models.access.optionalApiKeyHeading"],
  optionalApiKeyDescription: enCatalog["settings.models.access.optionalApiKeyDescription"],
  optionalApiKeyPlaceholder: enCatalog["settings.models.access.optionalApiKeyPlaceholder"],
  metadataAutoRefresh: enCatalog["settings.models.access.metadataAutoRefresh"],
  metadataAutoRefreshHint: enCatalog["settings.models.access.metadataAutoRefreshHint"],
};

export const settingsLlmCopy: Record<SupportedLanguage, typeof en> = {
  en,
  "es-ES": {
    heading: esCatalog["settings.models.access.heading"],
    description: esCatalog["settings.models.access.description"],
    searchProvidersLabel: esCatalog["settings.models.access.searchProvidersLabel"],
    searchProvidersPlaceholder: esCatalog["settings.models.access.searchProvidersPlaceholder"],
    modelAccessRoutesLabel: esCatalog["settings.models.access.modelAccessRoutesLabel"],
    noProvidersMatch: (query: string) =>
      translate("es-ES", "settings.models.access.noProvidersMatch", { query }),
    configured: esCatalog["settings.models.access.configured"],
    showFewerProviders: esCatalog["settings.models.access.showFewerProviders"],
    moreProviders: (count: number) =>
      translate(
        "es-ES",
        count === 1
          ? "settings.models.access.moreProviders.one"
          : "settings.models.access.moreProviders.many",
        { count },
      ),
    passwordManagerNoteLead: esCatalog["settings.models.access.passwordManagerNoteLead"],
    passwordManagerNoteRemainder: esCatalog["settings.models.access.passwordManagerNoteRemainder"],
    groupAccounts: esCatalog["settings.models.access.groupAccounts"],
    groupApis: esCatalog["settings.models.access.groupApis"],
    groupGateways: esCatalog["settings.models.access.groupGateways"],
    groupLocal: esCatalog["settings.models.access.groupLocal"],
    groupOrchestration: esCatalog["settings.models.access.groupOrchestration"],
    accessAccount: esCatalog["settings.models.access.accessAccount"],
    accessApi: esCatalog["settings.models.access.accessApi"],
    accessGateway: esCatalog["settings.models.access.accessGateway"],
    accessCloud: esCatalog["settings.models.access.accessCloud"],
    accessLocal: esCatalog["settings.models.access.accessLocal"],
    accessMixed: esCatalog["settings.models.access.accessMixed"],
    accessOrchestration: esCatalog["settings.models.access.accessOrchestration"],
    billingAccount: esCatalog["settings.models.access.billingAccount"],
    billingApi: esCatalog["settings.models.access.billingApi"],
    billingGateway: esCatalog["settings.models.access.billingGateway"],
    billingCloud: esCatalog["settings.models.access.billingCloud"],
    billingLocal: esCatalog["settings.models.access.billingLocal"],
    billingMixed: esCatalog["settings.models.access.billingMixed"],
    billingOrchestration: esCatalog["settings.models.access.billingOrchestration"],
    ollamaServerUrlHeading: esCatalog["settings.models.access.ollamaServerUrlHeading"],
    ollamaServerDescription: esCatalog["settings.models.access.ollamaServerDescription"],
    loadingModels: esCatalog["settings.models.access.loadingModels"],
    refreshModels: esCatalog["settings.models.access.refreshModels"],
    ollamaModelDescription: esCatalog["settings.models.access.ollamaModelDescription"],
    selectModel: esCatalog["settings.models.access.selectModel"],
    ollamaNoModelsLead: esCatalog["settings.models.access.ollamaNoModelsLead"],
    ollamaNoModelsRemainder: esCatalog["settings.models.access.ollamaNoModelsRemainder"],
    optionalApiKeyHeading: esCatalog["settings.models.access.optionalApiKeyHeading"],
    optionalApiKeyDescription: esCatalog["settings.models.access.optionalApiKeyDescription"],
    optionalApiKeyPlaceholder: esCatalog["settings.models.access.optionalApiKeyPlaceholder"],
    metadataAutoRefresh: esCatalog["settings.models.access.metadataAutoRefresh"],
    metadataAutoRefreshHint: esCatalog["settings.models.access.metadataAutoRefreshHint"],
  },
};
