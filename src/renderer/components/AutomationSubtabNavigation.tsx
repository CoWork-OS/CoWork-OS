import { Box, Clock, Link, ListOrdered, Sparkles, Zap } from "lucide-react";
import { getLanguage } from "../i18n";
import { translate, type CatalogStringKey } from "../i18n/catalog";
import { useTranslation } from "../i18n/useTranslation";

export type AutomationSettingsSubTab =
  | "routines"
  | "queue"
  | "subconscious"
  | "scheduled"
  | "hooks"
  | "triggers";

export const AUTOMATION_SUBTAB_METHOD_REQUIREMENTS: Record<AutomationSettingsSubTab, string[]> = {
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

const AUTOMATION_SUBTABS: Array<{
  key: AutomationSettingsSubTab;
  labelKey: CatalogStringKey;
  icon: typeof Box;
}> = [
  { key: "routines", labelKey: "automation.nav.tab.routines", icon: Box },
  { key: "queue", labelKey: "automation.nav.tab.queue", icon: ListOrdered },
  { key: "subconscious", labelKey: "automation.nav.tab.subconscious", icon: Sparkles },
  { key: "scheduled", labelKey: "automation.nav.tab.scheduled", icon: Clock },
  { key: "hooks", labelKey: "automation.nav.tab.hooks", icon: Link },
  { key: "triggers", labelKey: "automation.nav.tab.triggers", icon: Zap },
];

function automationSubtabLabel(tab: AutomationSettingsSubTab): string {
  const labelKey = AUTOMATION_SUBTABS.find((item) => item.key === tab)!.labelKey;
  // Resolved at call time (emit time), never at module load.
  return translate(getLanguage(), labelKey);
}

export interface AutomationSubtabAvailability {
  available: boolean;
  message: string;
}

export function getAutomationSubtabAvailability(
  tab: AutomationSettingsSubTab,
  isBrowserHost: boolean,
  hasMethods: (...methods: string[]) => boolean,
): AutomationSubtabAvailability {
  if (!isBrowserHost || hasMethods(...AUTOMATION_SUBTAB_METHOD_REQUIREMENTS[tab])) {
    return { available: true, message: "" };
  }
  return {
    available: false,
    message: translate(getLanguage(), "automation.nav.unavailableOnBrowserHost", {
      label: automationSubtabLabel(tab),
    }),
  };
}

export function getInitialAutomationSubtab(
  requested: string,
  isBrowserHost: boolean,
  hasMethods: (...methods: string[]) => boolean,
): AutomationSettingsSubTab {
  const candidate = AUTOMATION_SUBTABS.find((tab) => tab.key === requested)?.key;
  if (
    candidate &&
    getAutomationSubtabAvailability(candidate, isBrowserHost, hasMethods).available
  ) {
    return candidate;
  }
  if (getAutomationSubtabAvailability("routines", isBrowserHost, hasMethods).available) {
    return "routines";
  }
  return (
    AUTOMATION_SUBTABS.find(
      (tab) => getAutomationSubtabAvailability(tab.key, isBrowserHost, hasMethods).available,
    )?.key ?? "routines"
  );
}

export function AutomationSubtabNavigation({
  activeTab,
  isBrowserHost,
  hasMethods,
  onSelect,
}: {
  activeTab: AutomationSettingsSubTab;
  isBrowserHost: boolean;
  hasMethods: (...methods: string[]) => boolean;
  onSelect: (tab: AutomationSettingsSubTab) => void;
}) {
  const { t, language } = useTranslation();
  const unavailable = AUTOMATION_SUBTABS.filter(
    ({ key }) => !getAutomationSubtabAvailability(key, isBrowserHost, hasMethods).available,
  );

  return (
    <>
      <div className="more-channels-tabs" lang={language}>
        {AUTOMATION_SUBTABS.map(({ key, labelKey, icon: Icon }) => {
          const availability = getAutomationSubtabAvailability(key, isBrowserHost, hasMethods);
          return (
            <button
              key={key}
              type="button"
              className={`more-channels-tab ${activeTab === key ? "active" : ""}`}
              onClick={() => onSelect(key)}
              disabled={!availability.available}
              title={availability.message || undefined}
            >
              <Icon size={16} />
              <span>{t(labelKey)}</span>
            </button>
          );
        })}
      </div>
      {unavailable.length > 0 && (
        <p className="settings-description" role="status" lang={language}>
          {t("automation.nav.browserHostRequiresDesktop", {
            sections: unavailable.map((tab) => t(tab.labelKey)).join(", "),
          })}
        </p>
      )}
    </>
  );
}
