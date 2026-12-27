import { getCatalog } from "../catalog";
import type { SupportedLanguage } from "../index";

// Adapter: reads from the central flat catalog. Single source of truth per language.
// Preserves the original API for consumers not yet migrated (e.g. Settings.tsx, lote 15).

const enCatalog = getCatalog("en");
const esCatalog = getCatalog("es-ES");

const en = {
  profileBasedRouting: enCatalog["settings.models.routing.profileBasedRouting"],
  profileBasedRoutingDescription:
    enCatalog["settings.models.routing.profileBasedRoutingDescription"],
  enableProfileBasedRouting: enCatalog["settings.models.routing.enableProfileBasedRouting"],
  strongPlanningModel: enCatalog["settings.models.routing.strongPlanningModel"],
  cheapExecutionModel: enCatalog["settings.models.routing.cheapExecutionModel"],
  automatedTasksModel: enCatalog["settings.models.routing.automatedTasksModel"],
  liveRouting: enCatalog["settings.models.routing.liveRouting"],
  activeProvider: enCatalog["settings.models.routing.activeProvider"],
  activeModel: enCatalog["settings.models.routing.activeModel"],
  routeReason: enCatalog["settings.models.routing.routeReason"],
  preferStrongForVerification: enCatalog["settings.models.routing.preferStrongForVerification"],
  providerFailover: enCatalog["settings.models.routing.providerFailover"],
  retryPrimaryAfter: enCatalog["settings.models.routing.retryPrimaryAfter"],
  retryPrimaryAfterPlaceholder: enCatalog["settings.models.routing.retryPrimaryAfterPlaceholder"],
  backupProvider: enCatalog["settings.models.routing.backupProvider"],
  fallbackModel: enCatalog["settings.models.routing.fallbackModel"],
  useProviderDefault: enCatalog["settings.models.routing.useProviderDefault"],
};

export const settingsRoutingCopy: Record<SupportedLanguage, typeof en> = {
  en,
  "es-ES": {
    profileBasedRouting: esCatalog["settings.models.routing.profileBasedRouting"],
    profileBasedRoutingDescription:
      esCatalog["settings.models.routing.profileBasedRoutingDescription"],
    enableProfileBasedRouting: esCatalog["settings.models.routing.enableProfileBasedRouting"],
    strongPlanningModel: esCatalog["settings.models.routing.strongPlanningModel"],
    cheapExecutionModel: esCatalog["settings.models.routing.cheapExecutionModel"],
    automatedTasksModel: esCatalog["settings.models.routing.automatedTasksModel"],
    liveRouting: esCatalog["settings.models.routing.liveRouting"],
    activeProvider: esCatalog["settings.models.routing.activeProvider"],
    activeModel: esCatalog["settings.models.routing.activeModel"],
    routeReason: esCatalog["settings.models.routing.routeReason"],
    preferStrongForVerification: esCatalog["settings.models.routing.preferStrongForVerification"],
    providerFailover: esCatalog["settings.models.routing.providerFailover"],
    retryPrimaryAfter: esCatalog["settings.models.routing.retryPrimaryAfter"],
    retryPrimaryAfterPlaceholder: esCatalog["settings.models.routing.retryPrimaryAfterPlaceholder"],
    backupProvider: esCatalog["settings.models.routing.backupProvider"],
    fallbackModel: esCatalog["settings.models.routing.fallbackModel"],
    useProviderDefault: esCatalog["settings.models.routing.useProviderDefault"],
  },
};
