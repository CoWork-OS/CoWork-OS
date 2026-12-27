import { getCatalog, translate } from "../catalog";
import type { SupportedLanguage } from "../index";

// Adapter: reads from the central flat catalog. Single source of truth per language.
// Preserves the original API for consumers not yet migrated (e.g. Settings.tsx, lote 15).

const enCatalog = getCatalog("en");
const esCatalog = getCatalog("es-ES");

const en = {
  loading: enCatalog["settings.security.guardrail.loading"],
  tokenBudgetHeading: enCatalog["settings.security.guardrail.tokenBudgetHeading"],
  tokenBudgetDescription: enCatalog["settings.security.guardrail.tokenBudgetDescription"],
  maxTokensPerTurn: enCatalog["settings.security.guardrail.maxTokensPerTurn"],
  tokenBudgetHint: (defaultValue: string) =>
    translate("en", "settings.security.guardrail.tokenBudgetHint", { defaultValue }),
  costBudgetHeading: enCatalog["settings.security.guardrail.costBudgetHeading"],
  costBudgetDescription: enCatalog["settings.security.guardrail.costBudgetDescription"],
  maxCostPerTask: enCatalog["settings.security.guardrail.maxCostPerTask"],
  costBudgetHint: enCatalog["settings.security.guardrail.costBudgetHint"],
  iterationLimitHeading: enCatalog["settings.security.guardrail.iterationLimitHeading"],
  iterationLimitDescription: enCatalog["settings.security.guardrail.iterationLimitDescription"],
  maxIterationsPerWindow: enCatalog["settings.security.guardrail.maxIterationsPerWindow"],
  iterationLimitHint: (defaultValue: string) =>
    translate("en", "settings.security.guardrail.iterationLimitHint", { defaultValue }),
  executionContinuationHeading:
    enCatalog["settings.security.guardrail.executionContinuationHeading"],
  executionContinuationDescription:
    enCatalog["settings.security.guardrail.executionContinuationDescription"],
  maxAutoContinuations: enCatalog["settings.security.guardrail.maxAutoContinuations"],
  minProgressScore: enCatalog["settings.security.guardrail.minProgressScore"],
  continuationCompaction: enCatalog["settings.security.guardrail.continuationCompaction"],
  compactionThresholdRatio: enCatalog["settings.security.guardrail.compactionThresholdRatio"],
  loopWarningThreshold: enCatalog["settings.security.guardrail.loopWarningThreshold"],
  loopCriticalThreshold: enCatalog["settings.security.guardrail.loopCriticalThreshold"],
  noProgressBreaker: enCatalog["settings.security.guardrail.noProgressBreaker"],
  sideChannelDuringExecution: enCatalog["settings.security.guardrail.sideChannelDuringExecution"],
  sideChannelPaused: enCatalog["settings.security.guardrail.sideChannelPaused"],
  sideChannelLimited: enCatalog["settings.security.guardrail.sideChannelLimited"],
  sideChannelEnabled: enCatalog["settings.security.guardrail.sideChannelEnabled"],
  sideChannelMaxCalls: enCatalog["settings.security.guardrail.sideChannelMaxCalls"],
  lifetimeTurnCap: enCatalog["settings.security.guardrail.lifetimeTurnCap"],
  defaultLifetimeTurnCap: enCatalog["settings.security.guardrail.defaultLifetimeTurnCap"],
  continuationDefaults: (maxWindows: string, minScore: string, lifetimeCap: string) =>
    translate("en", "settings.security.guardrail.continuationDefaults", {
      maxWindows,
      minScore,
      lifetimeCap,
    }),
  dangerousCommandsHeading: enCatalog["settings.security.guardrail.dangerousCommandsHeading"],
  dangerousCommandsDescription:
    enCatalog["settings.security.guardrail.dangerousCommandsDescription"],
  builtInBlockedPatterns: enCatalog["settings.security.guardrail.builtInBlockedPatterns"],
  customBlockedPatterns: enCatalog["settings.security.guardrail.customBlockedPatterns"],
  customBlockedPatternsDescription:
    enCatalog["settings.security.guardrail.customBlockedPatternsDescription"],
  customBlockedPatternsPlaceholder:
    enCatalog["settings.security.guardrail.customBlockedPatternsPlaceholder"],
  add: enCatalog["settings.security.guardrail.add"],
  removePattern: enCatalog["settings.security.guardrail.removePattern"],
  noCustomBlockedPatterns: enCatalog["settings.security.guardrail.noCustomBlockedPatterns"],
  autoApproveTrustedHeading: enCatalog["settings.security.guardrail.autoApproveTrustedHeading"],
  autoApproveTrustedDescription:
    enCatalog["settings.security.guardrail.autoApproveTrustedDescription"],
  builtInTrustedPatterns: enCatalog["settings.security.guardrail.builtInTrustedPatterns"],
  builtInTrustedPatternsDescription:
    enCatalog["settings.security.guardrail.builtInTrustedPatternsDescription"],
  morePatterns: (count: number) =>
    translate("en", "settings.security.guardrail.morePatterns", { count }),
  customTrustedPatterns: enCatalog["settings.security.guardrail.customTrustedPatterns"],
  customTrustedPatternsDescription:
    enCatalog["settings.security.guardrail.customTrustedPatternsDescription"],
  customTrustedPatternsPlaceholder:
    enCatalog["settings.security.guardrail.customTrustedPatternsPlaceholder"],
  noCustomTrustedPatterns: enCatalog["settings.security.guardrail.noCustomTrustedPatterns"],
  blockedPriorityHint: enCatalog["settings.security.guardrail.blockedPriorityHint"],
  fileSizeLimitHeading: enCatalog["settings.security.guardrail.fileSizeLimitHeading"],
  fileSizeLimitDescription: enCatalog["settings.security.guardrail.fileSizeLimitDescription"],
  maxFileSize: enCatalog["settings.security.guardrail.maxFileSize"],
  fileSizeLimitHint: enCatalog["settings.security.guardrail.fileSizeLimitHint"],
  webSearchPolicyHeading: enCatalog["settings.security.guardrail.webSearchPolicyHeading"],
  webSearchPolicyDescription: enCatalog["settings.security.guardrail.webSearchPolicyDescription"],
  mode: enCatalog["settings.security.guardrail.mode"],
  modeDisabled: enCatalog["settings.security.guardrail.modeDisabled"],
  modeCached: enCatalog["settings.security.guardrail.modeCached"],
  modeLive: enCatalog["settings.security.guardrail.modeLive"],
  maxUsesPerTask: enCatalog["settings.security.guardrail.maxUsesPerTask"],
  maxUsesPerStep: enCatalog["settings.security.guardrail.maxUsesPerStep"],
  webSearchDefaultsHint: (perTask: string, perStep: string) =>
    translate("en", "settings.security.guardrail.webSearchDefaultsHint", { perTask, perStep }),
  allowedDomains: enCatalog["settings.security.guardrail.allowedDomains"],
  allowedDomainsDescription: enCatalog["settings.security.guardrail.allowedDomainsDescription"],
  allowedDomainsPlaceholder: enCatalog["settings.security.guardrail.allowedDomainsPlaceholder"],
  noAllowlist: enCatalog["settings.security.guardrail.noAllowlist"],
  blockedDomains: enCatalog["settings.security.guardrail.blockedDomains"],
  blockedDomainsDescription: enCatalog["settings.security.guardrail.blockedDomainsDescription"],
  blockedDomainsPlaceholder: enCatalog["settings.security.guardrail.blockedDomainsPlaceholder"],
  removeDomain: enCatalog["settings.security.guardrail.removeDomain"],
  noBlockedDomains: enCatalog["settings.security.guardrail.noBlockedDomains"],
  domainPrecedenceHint: enCatalog["settings.security.guardrail.domainPrecedenceHint"],
  networkAllowlistHeading: enCatalog["settings.security.guardrail.networkAllowlistHeading"],
  networkAllowlistDescription: enCatalog["settings.security.guardrail.networkAllowlistDescription"],
  networkAllowlistPlaceholder: enCatalog["settings.security.guardrail.networkAllowlistPlaceholder"],
  noDomainsWarning: enCatalog["settings.security.guardrail.noDomainsWarning"],
  networkAllowlistHint: enCatalog["settings.security.guardrail.networkAllowlistHint"],
  behaviorAdaptationHeading: enCatalog["settings.security.guardrail.behaviorAdaptationHeading"],
  behaviorAdaptationDescription:
    enCatalog["settings.security.guardrail.behaviorAdaptationDescription"],
  adaptiveStyle: enCatalog["settings.security.guardrail.adaptiveStyle"],
  adaptiveStyleHint: enCatalog["settings.security.guardrail.adaptiveStyleHint"],
  maxStyleDrift: enCatalog["settings.security.guardrail.maxStyleDrift"],
  resetLearnedStyle: enCatalog["settings.security.guardrail.resetLearnedStyle"],
  channelPersona: enCatalog["settings.security.guardrail.channelPersona"],
  channelPersonaHint: enCatalog["settings.security.guardrail.channelPersonaHint"],
  resetToDefaults: enCatalog["settings.security.guardrail.resetToDefaults"],
};

export const settingsGuardrailCopy: Record<SupportedLanguage, typeof en> = {
  en,
  "es-ES": {
    loading: esCatalog["settings.security.guardrail.loading"],
    tokenBudgetHeading: esCatalog["settings.security.guardrail.tokenBudgetHeading"],
    tokenBudgetDescription: esCatalog["settings.security.guardrail.tokenBudgetDescription"],
    maxTokensPerTurn: esCatalog["settings.security.guardrail.maxTokensPerTurn"],
    tokenBudgetHint: (defaultValue: string) =>
      translate("es-ES", "settings.security.guardrail.tokenBudgetHint", { defaultValue }),
    costBudgetHeading: esCatalog["settings.security.guardrail.costBudgetHeading"],
    costBudgetDescription: esCatalog["settings.security.guardrail.costBudgetDescription"],
    maxCostPerTask: esCatalog["settings.security.guardrail.maxCostPerTask"],
    costBudgetHint: esCatalog["settings.security.guardrail.costBudgetHint"],
    iterationLimitHeading: esCatalog["settings.security.guardrail.iterationLimitHeading"],
    iterationLimitDescription: esCatalog["settings.security.guardrail.iterationLimitDescription"],
    maxIterationsPerWindow: esCatalog["settings.security.guardrail.maxIterationsPerWindow"],
    iterationLimitHint: (defaultValue: string) =>
      translate("es-ES", "settings.security.guardrail.iterationLimitHint", { defaultValue }),
    executionContinuationHeading:
      esCatalog["settings.security.guardrail.executionContinuationHeading"],
    executionContinuationDescription:
      esCatalog["settings.security.guardrail.executionContinuationDescription"],
    maxAutoContinuations: esCatalog["settings.security.guardrail.maxAutoContinuations"],
    minProgressScore: esCatalog["settings.security.guardrail.minProgressScore"],
    continuationCompaction: esCatalog["settings.security.guardrail.continuationCompaction"],
    compactionThresholdRatio: esCatalog["settings.security.guardrail.compactionThresholdRatio"],
    loopWarningThreshold: esCatalog["settings.security.guardrail.loopWarningThreshold"],
    loopCriticalThreshold: esCatalog["settings.security.guardrail.loopCriticalThreshold"],
    noProgressBreaker: esCatalog["settings.security.guardrail.noProgressBreaker"],
    sideChannelDuringExecution: esCatalog["settings.security.guardrail.sideChannelDuringExecution"],
    sideChannelPaused: esCatalog["settings.security.guardrail.sideChannelPaused"],
    sideChannelLimited: esCatalog["settings.security.guardrail.sideChannelLimited"],
    sideChannelEnabled: esCatalog["settings.security.guardrail.sideChannelEnabled"],
    sideChannelMaxCalls: esCatalog["settings.security.guardrail.sideChannelMaxCalls"],
    lifetimeTurnCap: esCatalog["settings.security.guardrail.lifetimeTurnCap"],
    defaultLifetimeTurnCap: esCatalog["settings.security.guardrail.defaultLifetimeTurnCap"],
    continuationDefaults: (maxWindows: string, minScore: string, lifetimeCap: string) =>
      translate("es-ES", "settings.security.guardrail.continuationDefaults", {
        maxWindows,
        minScore,
        lifetimeCap,
      }),
    dangerousCommandsHeading: esCatalog["settings.security.guardrail.dangerousCommandsHeading"],
    dangerousCommandsDescription:
      esCatalog["settings.security.guardrail.dangerousCommandsDescription"],
    builtInBlockedPatterns: esCatalog["settings.security.guardrail.builtInBlockedPatterns"],
    customBlockedPatterns: esCatalog["settings.security.guardrail.customBlockedPatterns"],
    customBlockedPatternsDescription:
      esCatalog["settings.security.guardrail.customBlockedPatternsDescription"],
    customBlockedPatternsPlaceholder:
      esCatalog["settings.security.guardrail.customBlockedPatternsPlaceholder"],
    add: esCatalog["settings.security.guardrail.add"],
    removePattern: esCatalog["settings.security.guardrail.removePattern"],
    noCustomBlockedPatterns: esCatalog["settings.security.guardrail.noCustomBlockedPatterns"],
    autoApproveTrustedHeading: esCatalog["settings.security.guardrail.autoApproveTrustedHeading"],
    autoApproveTrustedDescription:
      esCatalog["settings.security.guardrail.autoApproveTrustedDescription"],
    builtInTrustedPatterns: esCatalog["settings.security.guardrail.builtInTrustedPatterns"],
    builtInTrustedPatternsDescription:
      esCatalog["settings.security.guardrail.builtInTrustedPatternsDescription"],
    morePatterns: (count: number) =>
      translate("es-ES", "settings.security.guardrail.morePatterns", { count }),
    customTrustedPatterns: esCatalog["settings.security.guardrail.customTrustedPatterns"],
    customTrustedPatternsDescription:
      esCatalog["settings.security.guardrail.customTrustedPatternsDescription"],
    customTrustedPatternsPlaceholder:
      esCatalog["settings.security.guardrail.customTrustedPatternsPlaceholder"],
    noCustomTrustedPatterns: esCatalog["settings.security.guardrail.noCustomTrustedPatterns"],
    blockedPriorityHint: esCatalog["settings.security.guardrail.blockedPriorityHint"],
    fileSizeLimitHeading: esCatalog["settings.security.guardrail.fileSizeLimitHeading"],
    fileSizeLimitDescription: esCatalog["settings.security.guardrail.fileSizeLimitDescription"],
    maxFileSize: esCatalog["settings.security.guardrail.maxFileSize"],
    fileSizeLimitHint: esCatalog["settings.security.guardrail.fileSizeLimitHint"],
    webSearchPolicyHeading: esCatalog["settings.security.guardrail.webSearchPolicyHeading"],
    webSearchPolicyDescription: esCatalog["settings.security.guardrail.webSearchPolicyDescription"],
    mode: esCatalog["settings.security.guardrail.mode"],
    modeDisabled: esCatalog["settings.security.guardrail.modeDisabled"],
    modeCached: esCatalog["settings.security.guardrail.modeCached"],
    modeLive: esCatalog["settings.security.guardrail.modeLive"],
    maxUsesPerTask: esCatalog["settings.security.guardrail.maxUsesPerTask"],
    maxUsesPerStep: esCatalog["settings.security.guardrail.maxUsesPerStep"],
    webSearchDefaultsHint: (perTask: string, perStep: string) =>
      translate("es-ES", "settings.security.guardrail.webSearchDefaultsHint", { perTask, perStep }),
    allowedDomains: esCatalog["settings.security.guardrail.allowedDomains"],
    allowedDomainsDescription: esCatalog["settings.security.guardrail.allowedDomainsDescription"],
    allowedDomainsPlaceholder: esCatalog["settings.security.guardrail.allowedDomainsPlaceholder"],
    noAllowlist: esCatalog["settings.security.guardrail.noAllowlist"],
    blockedDomains: esCatalog["settings.security.guardrail.blockedDomains"],
    blockedDomainsDescription: esCatalog["settings.security.guardrail.blockedDomainsDescription"],
    blockedDomainsPlaceholder: esCatalog["settings.security.guardrail.blockedDomainsPlaceholder"],
    removeDomain: esCatalog["settings.security.guardrail.removeDomain"],
    noBlockedDomains: esCatalog["settings.security.guardrail.noBlockedDomains"],
    domainPrecedenceHint: esCatalog["settings.security.guardrail.domainPrecedenceHint"],
    networkAllowlistHeading: esCatalog["settings.security.guardrail.networkAllowlistHeading"],
    networkAllowlistDescription:
      esCatalog["settings.security.guardrail.networkAllowlistDescription"],
    networkAllowlistPlaceholder:
      esCatalog["settings.security.guardrail.networkAllowlistPlaceholder"],
    noDomainsWarning: esCatalog["settings.security.guardrail.noDomainsWarning"],
    networkAllowlistHint: esCatalog["settings.security.guardrail.networkAllowlistHint"],
    behaviorAdaptationHeading: esCatalog["settings.security.guardrail.behaviorAdaptationHeading"],
    behaviorAdaptationDescription:
      esCatalog["settings.security.guardrail.behaviorAdaptationDescription"],
    adaptiveStyle: esCatalog["settings.security.guardrail.adaptiveStyle"],
    adaptiveStyleHint: esCatalog["settings.security.guardrail.adaptiveStyleHint"],
    maxStyleDrift: esCatalog["settings.security.guardrail.maxStyleDrift"],
    resetLearnedStyle: esCatalog["settings.security.guardrail.resetLearnedStyle"],
    channelPersona: esCatalog["settings.security.guardrail.channelPersona"],
    channelPersonaHint: esCatalog["settings.security.guardrail.channelPersonaHint"],
    resetToDefaults: esCatalog["settings.security.guardrail.resetToDefaults"],
  },
};
