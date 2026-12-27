import { getCatalog } from "../catalog";
import type { SupportedLanguage } from "../index";

// Adapter: reads from the central flat catalog. Single source of truth per language.
// Preserves the original API for consumers not yet migrated (e.g. Settings.tsx, lote 15).

const enCatalog = getCatalog("en");
const esCatalog = getCatalog("es-ES");

const en = {
  description: enCatalog["settings.security.system.description"],
  tray: enCatalog["settings.security.system.tray"],
  profilesDescription: enCatalog["settings.security.system.profilesDescription"],
  trayDescription: enCatalog["settings.security.system.trayDescription"],
  safetyLimitsDescription: enCatalog["settings.security.system.safetyLimitsDescription"],
  permissionsDescription: enCatalog["settings.security.system.permissionsDescription"],
  passwordManagersDescription: enCatalog["settings.security.system.passwordManagersDescription"],
  spaceSandboxDescription: enCatalog["settings.security.system.spaceSandboxDescription"],
  adminPoliciesDescription: enCatalog["settings.security.system.adminPoliciesDescription"],
  lifecycleHooksDescription: enCatalog["settings.security.system.lifecycleHooksDescription"],
  heading: enCatalog["settings.security.system.heading"],
  profiles: enCatalog["settings.security.system.profiles"],
  safetyLimits: enCatalog["settings.security.system.safetyLimits"],
  permissions: enCatalog["settings.security.system.permissions"],
  passwordManagers: enCatalog["settings.security.system.passwordManagers"],
  spaceSandbox: enCatalog["settings.security.system.spaceSandbox"],
  adminPolicies: enCatalog["settings.security.system.adminPolicies"],
  agentSecurity: enCatalog["settings.security.system.agentSecurity"],
  agentSecurityDescription: enCatalog["settings.security.system.agentSecurityDescription"],
  lifecycleHooks: enCatalog["settings.security.system.lifecycleHooks"],
};

export const settingsSystemSecurityCopy: Record<SupportedLanguage, typeof en> = {
  en,
  "es-ES": {
    description: esCatalog["settings.security.system.description"],
    tray: esCatalog["settings.security.system.tray"],
    profilesDescription: esCatalog["settings.security.system.profilesDescription"],
    trayDescription: esCatalog["settings.security.system.trayDescription"],
    safetyLimitsDescription: esCatalog["settings.security.system.safetyLimitsDescription"],
    permissionsDescription: esCatalog["settings.security.system.permissionsDescription"],
    passwordManagersDescription: esCatalog["settings.security.system.passwordManagersDescription"],
    spaceSandboxDescription: esCatalog["settings.security.system.spaceSandboxDescription"],
    adminPoliciesDescription: esCatalog["settings.security.system.adminPoliciesDescription"],
    lifecycleHooksDescription: esCatalog["settings.security.system.lifecycleHooksDescription"],
    heading: esCatalog["settings.security.system.heading"],
    profiles: esCatalog["settings.security.system.profiles"],
    safetyLimits: esCatalog["settings.security.system.safetyLimits"],
    permissions: esCatalog["settings.security.system.permissions"],
    passwordManagers: esCatalog["settings.security.system.passwordManagers"],
    spaceSandbox: esCatalog["settings.security.system.spaceSandbox"],
    adminPolicies: esCatalog["settings.security.system.adminPolicies"],
    agentSecurity: esCatalog["settings.security.system.agentSecurity"],
    agentSecurityDescription: esCatalog["settings.security.system.agentSecurityDescription"],
    lifecycleHooks: esCatalog["settings.security.system.lifecycleHooks"],
  },
};
