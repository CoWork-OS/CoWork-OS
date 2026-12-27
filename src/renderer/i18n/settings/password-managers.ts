import { getCatalog, translate } from "../catalog";
import type { SupportedLanguage } from "../index";

// Adapter: reads from the central flat catalog. Single source of truth per language.
// Preserves the original API for consumers not yet migrated (e.g. Settings.tsx, lote 15).

const enCatalog = getCatalog("en");
const esCatalog = getCatalog("es-ES");

const en = {
  cliInstalled: (name: string) =>
    translate("en", "settings.security.passwordManagers.cliInstalled", { name }),
  cliNotFound: (name: string) =>
    translate("en", "settings.security.passwordManagers.cliNotFound", { name }),
  requestFailed: enCatalog["settings.security.passwordManagers.requestFailed"],
  bitwardenDidNotUnlock: enCatalog["settings.security.passwordManagers.bitwardenDidNotUnlock"],
  bitwardenUnlockedNotice: enCatalog["settings.security.passwordManagers.bitwardenUnlockedNotice"],
  bitwardenLockedNotice: enCatalog["settings.security.passwordManagers.bitwardenLockedNotice"],
  testFailed: enCatalog["settings.security.passwordManagers.testFailed"],
  description: enCatalog["settings.security.passwordManagers.description"],
  onePasswordHeading: enCatalog["settings.security.passwordManagers.onePasswordHeading"],
  onePasswordCliName: enCatalog["settings.security.passwordManagers.onePasswordCliName"],
  onePasswordDescriptionAfterCli:
    enCatalog["settings.security.passwordManagers.onePasswordDescriptionAfterCli"],
  serviceAccountTokenLabel:
    enCatalog["settings.security.passwordManagers.serviceAccountTokenLabel"],
  savedEnterNewToken: enCatalog["settings.security.passwordManagers.savedEnterNewToken"],
  opTokenPlaceholder: enCatalog["settings.security.passwordManagers.opTokenPlaceholder"],
  accountLabel: enCatalog["settings.security.passwordManagers.accountLabel"],
  accountPlaceholder: enCatalog["settings.security.passwordManagers.accountPlaceholder"],
  save: enCatalog["settings.security.passwordManagers.save"],
  onePasswordSaved: enCatalog["settings.security.passwordManagers.onePasswordSaved"],
  removeToken: enCatalog["settings.security.passwordManagers.removeToken"],
  serviceAccountTokenRemoved:
    enCatalog["settings.security.passwordManagers.serviceAccountTokenRemoved"],
  bwsHeading: enCatalog["settings.security.passwordManagers.bwsHeading"],
  bwsCliName: enCatalog["settings.security.passwordManagers.bwsCliName"],
  bwsDescriptionAfterCli: enCatalog["settings.security.passwordManagers.bwsDescriptionAfterCli"],
  accessTokenLabel: enCatalog["settings.security.passwordManagers.accessTokenLabel"],
  bwsTokenPlaceholder: enCatalog["settings.security.passwordManagers.bwsTokenPlaceholder"],
  serverUrlLabel: enCatalog["settings.security.passwordManagers.serverUrlLabel"],
  serverUrlPlaceholder: enCatalog["settings.security.passwordManagers.serverUrlPlaceholder"],
  bwsSaved: enCatalog["settings.security.passwordManagers.bwsSaved"],
  accessTokenRemoved: enCatalog["settings.security.passwordManagers.accessTokenRemoved"],
  bitwardenHeading: enCatalog["settings.security.passwordManagers.bitwardenHeading"],
  bitwardenCliName: enCatalog["settings.security.passwordManagers.bitwardenCliName"],
  bitwardenDescriptionAfterCli:
    enCatalog["settings.security.passwordManagers.bitwardenDescriptionAfterCli"],
  unlockedForKeys: enCatalog["settings.security.passwordManagers.unlockedForKeys"],
  lock: enCatalog["settings.security.passwordManagers.lock"],
  masterPasswordLabel: enCatalog["settings.security.passwordManagers.masterPasswordLabel"],
  unlock: enCatalog["settings.security.passwordManagers.unlock"],
  testHeading: enCatalog["settings.security.passwordManagers.testHeading"],
  testDescription: enCatalog["settings.security.passwordManagers.testDescription"],
  referenceLabel: enCatalog["settings.security.passwordManagers.referenceLabel"],
  referencePlaceholder: enCatalog["settings.security.passwordManagers.referencePlaceholder"],
  testing: enCatalog["settings.security.passwordManagers.testing"],
  test: enCatalog["settings.security.passwordManagers.test"],
  testSuccess: (length: number, source: string) =>
    translate("en", "settings.security.passwordManagers.testSuccess", { length, source }),
};

export const settingsPasswordManagersCopy: Record<SupportedLanguage, typeof en> = {
  en,
  "es-ES": {
    cliInstalled: (name: string) =>
      translate("es-ES", "settings.security.passwordManagers.cliInstalled", { name }),
    cliNotFound: (name: string) =>
      translate("es-ES", "settings.security.passwordManagers.cliNotFound", { name }),
    requestFailed: esCatalog["settings.security.passwordManagers.requestFailed"],
    bitwardenDidNotUnlock: esCatalog["settings.security.passwordManagers.bitwardenDidNotUnlock"],
    bitwardenUnlockedNotice:
      esCatalog["settings.security.passwordManagers.bitwardenUnlockedNotice"],
    bitwardenLockedNotice: esCatalog["settings.security.passwordManagers.bitwardenLockedNotice"],
    testFailed: esCatalog["settings.security.passwordManagers.testFailed"],
    description: esCatalog["settings.security.passwordManagers.description"],
    onePasswordHeading: esCatalog["settings.security.passwordManagers.onePasswordHeading"],
    onePasswordCliName: esCatalog["settings.security.passwordManagers.onePasswordCliName"],
    onePasswordDescriptionAfterCli:
      esCatalog["settings.security.passwordManagers.onePasswordDescriptionAfterCli"],
    serviceAccountTokenLabel:
      esCatalog["settings.security.passwordManagers.serviceAccountTokenLabel"],
    savedEnterNewToken: esCatalog["settings.security.passwordManagers.savedEnterNewToken"],
    opTokenPlaceholder: esCatalog["settings.security.passwordManagers.opTokenPlaceholder"],
    accountLabel: esCatalog["settings.security.passwordManagers.accountLabel"],
    accountPlaceholder: esCatalog["settings.security.passwordManagers.accountPlaceholder"],
    save: esCatalog["settings.security.passwordManagers.save"],
    onePasswordSaved: esCatalog["settings.security.passwordManagers.onePasswordSaved"],
    removeToken: esCatalog["settings.security.passwordManagers.removeToken"],
    serviceAccountTokenRemoved:
      esCatalog["settings.security.passwordManagers.serviceAccountTokenRemoved"],
    bwsHeading: esCatalog["settings.security.passwordManagers.bwsHeading"],
    bwsCliName: esCatalog["settings.security.passwordManagers.bwsCliName"],
    bwsDescriptionAfterCli: esCatalog["settings.security.passwordManagers.bwsDescriptionAfterCli"],
    accessTokenLabel: esCatalog["settings.security.passwordManagers.accessTokenLabel"],
    bwsTokenPlaceholder: esCatalog["settings.security.passwordManagers.bwsTokenPlaceholder"],
    serverUrlLabel: esCatalog["settings.security.passwordManagers.serverUrlLabel"],
    serverUrlPlaceholder: esCatalog["settings.security.passwordManagers.serverUrlPlaceholder"],
    bwsSaved: esCatalog["settings.security.passwordManagers.bwsSaved"],
    accessTokenRemoved: esCatalog["settings.security.passwordManagers.accessTokenRemoved"],
    bitwardenHeading: esCatalog["settings.security.passwordManagers.bitwardenHeading"],
    bitwardenCliName: esCatalog["settings.security.passwordManagers.bitwardenCliName"],
    bitwardenDescriptionAfterCli:
      esCatalog["settings.security.passwordManagers.bitwardenDescriptionAfterCli"],
    unlockedForKeys: esCatalog["settings.security.passwordManagers.unlockedForKeys"],
    lock: esCatalog["settings.security.passwordManagers.lock"],
    masterPasswordLabel: esCatalog["settings.security.passwordManagers.masterPasswordLabel"],
    unlock: esCatalog["settings.security.passwordManagers.unlock"],
    testHeading: esCatalog["settings.security.passwordManagers.testHeading"],
    testDescription: esCatalog["settings.security.passwordManagers.testDescription"],
    referenceLabel: esCatalog["settings.security.passwordManagers.referenceLabel"],
    referencePlaceholder: esCatalog["settings.security.passwordManagers.referencePlaceholder"],
    testing: esCatalog["settings.security.passwordManagers.testing"],
    test: esCatalog["settings.security.passwordManagers.test"],
    testSuccess: (length: number, source: string) =>
      translate("es-ES", "settings.security.passwordManagers.testSuccess", { length, source }),
  },
};
