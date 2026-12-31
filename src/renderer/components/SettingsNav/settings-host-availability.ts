import { hasHostMethods } from "../../host/browser-capabilities";
import type { SettingsTab } from "../Settings";
import {
  findSettingsPage,
  type AutomationSettingsSubTab,
  type SettingsSubTab,
  type SettingsTarget,
} from "./settings-pages";

/**
 * What the browser version can show. The host lists the methods it offers; a missing service
 * should produce an explanation, never an endless loading panel. The desktop app has them all.
 */

const TAB_METHODS: Partial<Record<SettingsTab, string[]>> = {
  general: [],
  appearance: [],
  shortcuts: [],
  browser: ["getBrowserSettings", "saveBrowserSettings"],
  personality: ["getPersonalityConfigV2", "getRelationshipStats", "savePersonalityConfigV2"],
  aimodels: ["getLLMSettings", "saveLLMSettings"],
  jev: ["testJevProvider"],
  skills: [
    "listSkills",
    "getSkill",
    "getSkillStatus",
    "listQuarantinedImports",
    "searchSkillRegistry",
    "searchClawHubSkills",
  ],
  suggestions: ["listSuggestions", "dismissSuggestion"],
  mcp: ["getMCPSettings", "saveMCPSettings"],
  memory: ["getMemorySettings", "getMemoryFeaturesSettings", "getRecentMemories"],
  import: ["detectAgentImports", "applyAgentImport", "listWorkspaces"],
  storage: ["getStorageBreakdown"],
  secrets: ["listProtectedCredentials", "addProtectedCredential"],
  tools: ["getBuiltinToolsSettings", "saveBuiltinToolsSettings"],
  integrations: ["getConnectorSettings"],
  customize: ["listPluginPacks"],
  addtools: [
    "listPluginPacks",
    "getMCPSettings",
    "getSkillStatus",
    "getMCPStatus",
    "searchPackRegistry",
    "searchSkillRegistry",
    "searchClawHubSkills",
    "fetchMCPRegistry",
  ],
  access: ["getControlPlaneSettings", "getWebAccessStatus"],
  insights: ["getUsageInsights", "getUsageInsightsEarliest"],
};

const PART_METHODS: Partial<Record<SettingsSubTab, string[]>> = {
  custom: ["listCustomSkills", "getCustomSkillSettings"],
  image: ["getImageSettings", "saveImageSettings"],
  video: ["getVideoSettings", "saveVideoSettings"],
  search: ["getSearchSettings", "saveSearchSettings"],
};

const AUTOMATION_METHODS: Record<AutomationSettingsSubTab, string[]> = {
  routines: [
    "listRoutines",
    "listWorkspaces",
    "getRoutineWorkflowCapabilities",
    "createRoutine",
    "updateRoutine",
    "removeRoutine",
    "runRoutineNow",
  ],
  queue: ["getQueueSettings", "saveQueueSettings"],
  subconscious: [
    "getSubconsciousSettings",
    "getSubconsciousBrain",
    "getSubconsciousTargetDetail",
    "saveSubconsciousSettings",
    "runSubconsciousNow",
    "refreshSubconsciousTargets",
    "dismissSubconsciousTarget",
    "resetSubconsciousHistory",
  ],
  scheduled: [
    "getCronStatus",
    "listCronJobs",
    "listWorkspaces",
    "onCronEvent",
    "getCronRunHistory",
    "updateCronJob",
    "removeCronJob",
    "runCronJob",
    "clearCronRunHistory",
    "getGatewayChannels",
    "getGatewayChats",
    "addCronJob",
    "sendGatewayTestMessage",
  ],
  hooks: [
    "getHooksSettings",
    "getHooksStatus",
    "getGmailHooksStatus",
    "enableHooks",
    "disableHooks",
    "regenerateHookToken",
    "configureGmailHooks",
    "saveHooksSettings",
    "startGmailWatcher",
    "stopGmailWatcher",
  ],
  triggers: ["listTriggers", "addTrigger", "updateTrigger", "removeTrigger", "getTriggerHistory"],
};

/** Undefined for a tab the browser version does not offer at all. */
function requiredMethods({ tab, sub }: SettingsTarget): string[] | undefined {
  if (tab === "automations") return AUTOMATION_METHODS[sub as AutomationSettingsSubTab];
  const methods = TAB_METHODS[tab];
  const partMethods = sub ? PART_METHODS[sub] : undefined;
  return methods && partMethods ? [...methods, ...partMethods] : methods;
}

export interface SettingsHost {
  isBrowserHost: boolean;
  hasMethods: (...methods: string[]) => boolean;
}

const currentHost = (): SettingsHost => ({
  isBrowserHost: window.coworkBrowserHost === true,
  hasMethods: hasHostMethods,
});

export function isSettingsTargetAvailable(target: SettingsTarget, host = currentHost()): boolean {
  if (!host.isBrowserHost) return true;
  const methods = requiredMethods(target);
  return methods !== undefined && host.hasMethods(...methods);
}

export function unavailableTargetReason(target: SettingsTarget): string | undefined {
  return isSettingsTargetAvailable(target)
    ? undefined
    : "Not available on this browser host. Open the desktop app to use it.";
}

/** The target itself or, where the host can't show it, the first tab of its page that works. */
export function availableSettingsTarget(
  target: SettingsTarget,
  host = currentHost(),
): SettingsTarget {
  if (isSettingsTargetAvailable(target, host)) return target;
  const tabs = findSettingsPage(target)?.page.tabs ?? [];
  return tabs.find((tab) => isSettingsTargetAvailable(tab.target, host))?.target ?? target;
}
