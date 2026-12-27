import { getCatalog, translate } from "../catalog";
import type { SupportedLanguage } from "../index";

// Adapter: reads from the central flat catalog. Single source of truth per language.
// Preserves the original API for consumers not yet migrated (e.g. Settings.tsx, lote 15).

const enCatalog = getCatalog("en");
const esCatalog = getCatalog("es-ES");

const en = {
  directMessages: enCatalog["settings.security.contextPolicy.directMessages"],
  groupChats: enCatalog["settings.security.contextPolicy.groupChats"],
  directMessagesIn: enCatalog["settings.security.contextPolicy.directMessagesIn"],
  groupChatsIn: enCatalog["settings.security.contextPolicy.groupChatsIn"],
  howUsersAuthorized: (context: string) =>
    translate("en", "settings.security.contextPolicy.howUsersAuthorized", { context }),
  pairingRecommended: enCatalog["settings.security.contextPolicy.pairingRecommended"],
  pairingRecommendedDescription:
    enCatalog["settings.security.contextPolicy.pairingRecommendedDescription"],
  allowlist: enCatalog["settings.security.contextPolicy.allowlist"],
  allowlistDescription: enCatalog["settings.security.contextPolicy.allowlistDescription"],
  open: enCatalog["settings.security.contextPolicy.open"],
  openDescription: enCatalog["settings.security.contextPolicy.openDescription"],
  openWarning: enCatalog["settings.security.contextPolicy.openWarning"],
  toolRestrictions: enCatalog["settings.security.contextPolicy.toolRestrictions"],
  toolRestrictionsDescription:
    enCatalog["settings.security.contextPolicy.toolRestrictionsDescription"],
  memoryTools: enCatalog["settings.security.contextPolicy.memoryTools"],
  memoryToolsDescription: enCatalog["settings.security.contextPolicy.memoryToolsDescription"],
  systemTools: enCatalog["settings.security.contextPolicy.systemTools"],
  systemToolsDescription: enCatalog["settings.security.contextPolicy.systemToolsDescription"],
  networkTools: enCatalog["settings.security.contextPolicy.networkTools"],
  networkToolsDescription: enCatalog["settings.security.contextPolicy.networkToolsDescription"],
  destructiveTools: enCatalog["settings.security.contextPolicy.destructiveTools"],
  destructiveToolsDescription:
    enCatalog["settings.security.contextPolicy.destructiveToolsDescription"],
  notRecommendedForGroups: enCatalog["settings.security.contextPolicy.notRecommendedForGroups"],
  policyComparison: enCatalog["settings.security.contextPolicy.policyComparison"],
  setting: enCatalog["settings.security.contextPolicy.setting"],
  dms: enCatalog["settings.security.contextPolicy.dms"],
  groups: enCatalog["settings.security.contextPolicy.groups"],
  denied: enCatalog["settings.security.contextPolicy.denied"],
  allowed: enCatalog["settings.security.contextPolicy.allowed"],
};

export const settingsContextPolicyCopy: Record<SupportedLanguage, typeof en> = {
  en,
  "es-ES": {
    directMessages: esCatalog["settings.security.contextPolicy.directMessages"],
    groupChats: esCatalog["settings.security.contextPolicy.groupChats"],
    directMessagesIn: esCatalog["settings.security.contextPolicy.directMessagesIn"],
    groupChatsIn: esCatalog["settings.security.contextPolicy.groupChatsIn"],
    howUsersAuthorized: (context: string) =>
      translate("es-ES", "settings.security.contextPolicy.howUsersAuthorized", { context }),
    pairingRecommended: esCatalog["settings.security.contextPolicy.pairingRecommended"],
    pairingRecommendedDescription:
      esCatalog["settings.security.contextPolicy.pairingRecommendedDescription"],
    allowlist: esCatalog["settings.security.contextPolicy.allowlist"],
    allowlistDescription: esCatalog["settings.security.contextPolicy.allowlistDescription"],
    open: esCatalog["settings.security.contextPolicy.open"],
    openDescription: esCatalog["settings.security.contextPolicy.openDescription"],
    openWarning: esCatalog["settings.security.contextPolicy.openWarning"],
    toolRestrictions: esCatalog["settings.security.contextPolicy.toolRestrictions"],
    toolRestrictionsDescription:
      esCatalog["settings.security.contextPolicy.toolRestrictionsDescription"],
    memoryTools: esCatalog["settings.security.contextPolicy.memoryTools"],
    memoryToolsDescription: esCatalog["settings.security.contextPolicy.memoryToolsDescription"],
    systemTools: esCatalog["settings.security.contextPolicy.systemTools"],
    systemToolsDescription: esCatalog["settings.security.contextPolicy.systemToolsDescription"],
    networkTools: esCatalog["settings.security.contextPolicy.networkTools"],
    networkToolsDescription: esCatalog["settings.security.contextPolicy.networkToolsDescription"],
    destructiveTools: esCatalog["settings.security.contextPolicy.destructiveTools"],
    destructiveToolsDescription:
      esCatalog["settings.security.contextPolicy.destructiveToolsDescription"],
    notRecommendedForGroups: esCatalog["settings.security.contextPolicy.notRecommendedForGroups"],
    policyComparison: esCatalog["settings.security.contextPolicy.policyComparison"],
    setting: esCatalog["settings.security.contextPolicy.setting"],
    dms: esCatalog["settings.security.contextPolicy.dms"],
    groups: esCatalog["settings.security.contextPolicy.groups"],
    denied: esCatalog["settings.security.contextPolicy.denied"],
    allowed: esCatalog["settings.security.contextPolicy.allowed"],
  },
};
