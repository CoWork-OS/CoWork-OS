import { getCatalog, translate } from "../catalog";
import type { SupportedLanguage } from "../index";

// Adapter: reads from the central flat catalog. Single source of truth per language.
// Preserves the original API for consumers not yet migrated (e.g. Settings.tsx, lote 15).

const enCatalog = getCatalog("en");
const esCatalog = getCatalog("es-ES");

const en = {
  never: enCatalog["settings.security.agentSecurity.never"],
  unknown: enCatalog["settings.security.agentSecurity.unknown"],
  failedToLoadStatus: enCatalog["settings.security.agentSecurity.failedToLoadStatus"],
  securityActionFailed: enCatalog["settings.security.agentSecurity.securityActionFailed"],
  failedToUpdateFinding: enCatalog["settings.security.agentSecurity.failedToUpdateFinding"],
  hookCompleted: (verb: string, agentId: string) =>
    translate("en", "settings.security.agentSecurity.hookCompleted", { verb, agentId }),
  heading: enCatalog["settings.security.agentSecurity.heading"],
  description: enCatalog["settings.security.agentSecurity.description"],
  loading: enCatalog["settings.security.agentSecurity.loading"],
  policy: enCatalog["settings.security.agentSecurity.policy"],
  disabled: enCatalog["settings.security.agentSecurity.disabled"],
  runtime: enCatalog["settings.security.agentSecurity.runtime"],
  unavailable: enCatalog["settings.security.agentSecurity.unavailable"],
  openFindings: enCatalog["settings.security.agentSecurity.openFindings"],
  lastCheck: enCatalog["settings.security.agentSecurity.lastCheck"],
  refresh: enCatalog["settings.security.agentSecurity.refresh"],
  ruleValidationPassed: enCatalog["settings.security.agentSecurity.ruleValidationPassed"],
  checking: enCatalog["settings.security.agentSecurity.checking"],
  checkRules: enCatalog["settings.security.agentSecurity.checkRules"],
  scanCompleted: (count: number) =>
    translate(
      "en",
      count === 1
        ? "settings.security.agentSecurity.scanCompleted.one"
        : "settings.security.agentSecurity.scanCompleted.many",
      { count },
    ),
  scanning: enCatalog["settings.security.agentSecurity.scanning"],
  runScan: enCatalog["settings.security.agentSecurity.runScan"],
  recentFindings: enCatalog["settings.security.agentSecurity.recentFindings"],
  noFindings: enCatalog["settings.security.agentSecurity.noFindings"],
  severity: enCatalog["settings.security.agentSecurity.severity"],
  rule: enCatalog["settings.security.agentSecurity.rule"],
  finding: enCatalog["settings.security.agentSecurity.finding"],
  detected: enCatalog["settings.security.agentSecurity.detected"],
  status: enCatalog["settings.security.agentSecurity.status"],
  statusOpen: enCatalog["settings.security.agentSecurity.statusOpen"],
  statusAcknowledged: enCatalog["settings.security.agentSecurity.statusAcknowledged"],
  statusResolved: enCatalog["settings.security.agentSecurity.statusResolved"],
  statusFalsePositive: enCatalog["settings.security.agentSecurity.statusFalsePositive"],
  externalAgentInventory: enCatalog["settings.security.agentSecurity.externalAgentInventory"],
  noExternalAgents: enCatalog["settings.security.agentSecurity.noExternalAgents"],
  detectedLabel: enCatalog["settings.security.agentSecurity.detectedLabel"],
  notDetected: enCatalog["settings.security.agentSecurity.notDetected"],
  hookInstalled: enCatalog["settings.security.agentSecurity.hookInstalled"],
  hookNotInstalled: enCatalog["settings.security.agentSecurity.hookNotInstalled"],
  working: enCatalog["settings.security.agentSecurity.working"],
  uninstallHook: enCatalog["settings.security.agentSecurity.uninstallHook"],
  installHook: enCatalog["settings.security.agentSecurity.installHook"],
  recentDiagnostics: (count: number) =>
    translate("en", "settings.security.agentSecurity.recentDiagnostics", { count }),
};

export const settingsAgentSecurityCopy: Record<SupportedLanguage, typeof en> = {
  en,
  "es-ES": {
    never: esCatalog["settings.security.agentSecurity.never"],
    unknown: esCatalog["settings.security.agentSecurity.unknown"],
    failedToLoadStatus: esCatalog["settings.security.agentSecurity.failedToLoadStatus"],
    securityActionFailed: esCatalog["settings.security.agentSecurity.securityActionFailed"],
    failedToUpdateFinding: esCatalog["settings.security.agentSecurity.failedToUpdateFinding"],
    hookCompleted: (verb: string, agentId: string) =>
      translate("es-ES", "settings.security.agentSecurity.hookCompleted", { verb, agentId }),
    heading: esCatalog["settings.security.agentSecurity.heading"],
    description: esCatalog["settings.security.agentSecurity.description"],
    loading: esCatalog["settings.security.agentSecurity.loading"],
    policy: esCatalog["settings.security.agentSecurity.policy"],
    disabled: esCatalog["settings.security.agentSecurity.disabled"],
    runtime: esCatalog["settings.security.agentSecurity.runtime"],
    unavailable: esCatalog["settings.security.agentSecurity.unavailable"],
    openFindings: esCatalog["settings.security.agentSecurity.openFindings"],
    lastCheck: esCatalog["settings.security.agentSecurity.lastCheck"],
    refresh: esCatalog["settings.security.agentSecurity.refresh"],
    ruleValidationPassed: esCatalog["settings.security.agentSecurity.ruleValidationPassed"],
    checking: esCatalog["settings.security.agentSecurity.checking"],
    checkRules: esCatalog["settings.security.agentSecurity.checkRules"],
    scanCompleted: (count: number) =>
      translate(
        "es-ES",
        count === 1
          ? "settings.security.agentSecurity.scanCompleted.one"
          : "settings.security.agentSecurity.scanCompleted.many",
        { count },
      ),
    scanning: esCatalog["settings.security.agentSecurity.scanning"],
    runScan: esCatalog["settings.security.agentSecurity.runScan"],
    recentFindings: esCatalog["settings.security.agentSecurity.recentFindings"],
    noFindings: esCatalog["settings.security.agentSecurity.noFindings"],
    severity: esCatalog["settings.security.agentSecurity.severity"],
    rule: esCatalog["settings.security.agentSecurity.rule"],
    finding: esCatalog["settings.security.agentSecurity.finding"],
    detected: esCatalog["settings.security.agentSecurity.detected"],
    status: esCatalog["settings.security.agentSecurity.status"],
    statusOpen: esCatalog["settings.security.agentSecurity.statusOpen"],
    statusAcknowledged: esCatalog["settings.security.agentSecurity.statusAcknowledged"],
    statusResolved: esCatalog["settings.security.agentSecurity.statusResolved"],
    statusFalsePositive: esCatalog["settings.security.agentSecurity.statusFalsePositive"],
    externalAgentInventory: esCatalog["settings.security.agentSecurity.externalAgentInventory"],
    noExternalAgents: esCatalog["settings.security.agentSecurity.noExternalAgents"],
    detectedLabel: esCatalog["settings.security.agentSecurity.detectedLabel"],
    notDetected: esCatalog["settings.security.agentSecurity.notDetected"],
    hookInstalled: esCatalog["settings.security.agentSecurity.hookInstalled"],
    hookNotInstalled: esCatalog["settings.security.agentSecurity.hookNotInstalled"],
    working: esCatalog["settings.security.agentSecurity.working"],
    uninstallHook: esCatalog["settings.security.agentSecurity.uninstallHook"],
    installHook: esCatalog["settings.security.agentSecurity.installHook"],
    recentDiagnostics: (count: number) =>
      translate("es-ES", "settings.security.agentSecurity.recentDiagnostics", { count }),
  },
};
