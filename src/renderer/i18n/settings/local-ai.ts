import { getCatalog } from "../catalog";
import type { SupportedLanguage } from "../index";

// Adapter: reads from the central flat catalog. Single source of truth per language.
// Preserves the original API for consumers not yet migrated (e.g. Settings.tsx, lote 15).

const enCatalog = getCatalog("en");
const esCatalog = getCatalog("es-ES");

const en = {
  statusHeading: enCatalog["settings.models.localAi.statusHeading"],
  detectHardware: enCatalog["settings.models.localAi.detectHardware"],
  serverControl: enCatalog["settings.models.localAi.serverControl"],
  mlxlmStatus: enCatalog["settings.models.localAi.mlxlmStatus"],
  recommendedMlxModels: enCatalog["settings.models.localAi.recommendedMlxModels"],
  checkingInstallation: enCatalog["settings.models.localAi.checkingInstallation"],
  checkingMlxlmInstallation: enCatalog["settings.models.localAi.checkingMlxlmInstallation"],
  startServer: enCatalog["settings.models.localAi.startServer"],
  stopServer: enCatalog["settings.models.localAi.stopServer"],
  starting: enCatalog["settings.models.localAi.starting"],
  stopping: enCatalog["settings.models.localAi.stopping"],
  serverRunning: enCatalog["settings.models.localAi.serverRunning"],
  serverStopped: enCatalog["settings.models.localAi.serverStopped"],
  notInstalled: enCatalog["settings.models.localAi.notInstalled"],
  installCommand: enCatalog["settings.models.localAi.installCommand"],
  modelNamePlaceholder: enCatalog["settings.models.localAi.modelNamePlaceholder"],
};

export const settingsLocalAiCopy: Record<SupportedLanguage, typeof en> = {
  en,
  "es-ES": {
    statusHeading: esCatalog["settings.models.localAi.statusHeading"],
    detectHardware: esCatalog["settings.models.localAi.detectHardware"],
    serverControl: esCatalog["settings.models.localAi.serverControl"],
    mlxlmStatus: esCatalog["settings.models.localAi.mlxlmStatus"],
    recommendedMlxModels: esCatalog["settings.models.localAi.recommendedMlxModels"],
    checkingInstallation: esCatalog["settings.models.localAi.checkingInstallation"],
    checkingMlxlmInstallation: esCatalog["settings.models.localAi.checkingMlxlmInstallation"],
    startServer: esCatalog["settings.models.localAi.startServer"],
    stopServer: esCatalog["settings.models.localAi.stopServer"],
    starting: esCatalog["settings.models.localAi.starting"],
    stopping: esCatalog["settings.models.localAi.stopping"],
    serverRunning: esCatalog["settings.models.localAi.serverRunning"],
    serverStopped: esCatalog["settings.models.localAi.serverStopped"],
    notInstalled: esCatalog["settings.models.localAi.notInstalled"],
    installCommand: esCatalog["settings.models.localAi.installCommand"],
    modelNamePlaceholder: esCatalog["settings.models.localAi.modelNamePlaceholder"],
  },
};
