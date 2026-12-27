import { ALL_WORKSPACES_ID } from "./useMissionControlData";
import type { MissionControlData, MCTab } from "./useMissionControlData";
import { hasHostMethod, hasHostMethods } from "../../host/browser-capabilities";
import { useTranslation } from "../../i18n/useTranslation";
import type { CatalogStringKey } from "../../i18n/catalog";

const TEAM_PANEL_METHODS = [
  "listTeams",
  "listTeamMembers",
  "listTeamRuns",
  "listTeamItems",
  "onTeamRunEvent",
  "createTeam",
  "updateTeam",
  "deleteTeam",
  "addTeamMember",
  "removeTeamMember",
  "updateTeamMember",
  "reorderTeamMembers",
  "createTeamRun",
  "resumeTeamRun",
  "pauseTeamRun",
  "cancelTeamRun",
  "createTeamItem",
  "updateTeamItem",
  "deleteTeamItem",
  "moveTeamItem",
] as const;

const CORE_HARNESS_METHODS = [
  "listCoreFailureRecords",
  "listCoreFailureClusters",
  "listCoreEvalCases",
  "listCoreExperiments",
  "listCoreLearnings",
] as const;

interface MCTopBarProps {
  data: MissionControlData;
  onOpenAgents?: () => void;
  /** The agents link's label: "Bots" (formerly Agents Hub), or "Team" in Calm. */
  agentsLabel?: string;
}

const TABS: { id: MCTab; labelKey: CatalogStringKey; requiresCompany?: boolean }[] = [
  { id: "overview", labelKey: "missionControl.tabs.brief" },
  { id: "board", labelKey: "missionControl.tabs.work" },
  { id: "intelligence", labelKey: "missionControl.tabs.intelligence" },
  { id: "feed", labelKey: "missionControl.tabs.evidenceFeed" },
  { id: "ops", labelKey: "missionControl.tabs.operations", requiresCompany: true },
];

export function MCTopBar({ data, onOpenAgents, agentsLabel = "Bots" }: MCTopBarProps) {
  const { t } = useTranslation();
  const {
    workspaces,
    selectedWorkspaceId,
    setSelectedWorkspaceId,
    selectedCompanyId,
    activeAgentsCount,
    totalTasksInQueue,
    pendingMentionsCount,
    queueStatusState,
    runtimeRunningCount,
    runtimeQueuedCount,
    runtimeMaxConcurrent,
    isRefreshing,
    handleManualRefresh,
    selectedWorkspace,
    setTeamsOpen,
    activeTab,
    setActiveTab,
    selectedCompany,
    currentTime,
  } = data;
  const supportsTeams = hasHostMethods(...TEAM_PANEL_METHODS);
  const unavailableBrowserWorkflows =
    typeof window !== "undefined" && window.coworkBrowserHost === true
      ? [
          ...(!supportsTeams ? [t("missionControl.topBar.workflow.teamManagement")] : []),
          ...(!hasHostMethod("getCommandCenterSummary")
            ? [t("missionControl.topBar.workflow.commandCenterSummaries")]
            : []),
          ...(!hasHostMethods("getPlannerConfig", "updatePlannerConfig")
            ? [t("missionControl.topBar.workflow.plannerSettings")]
            : []),
          ...(!hasHostMethod("runPlanner")
            ? [t("missionControl.topBar.workflow.plannerExecution")]
            : []),
          ...(!hasHostMethod("listPlannerRuns")
            ? [t("missionControl.topBar.workflow.plannerRunHistory")]
            : []),
          ...(!hasHostMethods(...CORE_HARNESS_METHODS)
            ? [t("missionControl.topBar.workflow.coreHarnessReviewData")]
            : []),
        ]
      : [];
  const runtimeStatusValue =
    queueStatusState === "ready"
      ? runtimeMaxConcurrent
        ? `${runtimeRunningCount}/${runtimeMaxConcurrent}`
        : String(runtimeRunningCount)
      : "—";
  const runtimeStatusLabel =
    queueStatusState === "loading"
      ? t("missionControl.topBar.runtimeLoading")
      : queueStatusState === "unavailable" || queueStatusState === "error"
        ? t("missionControl.topBar.runtimeUnavailable")
        : `${t("missionControl.topBar.runtime")}${
            runtimeQueuedCount > 0
              ? t("missionControl.topBar.runtimeWaiting", { count: runtimeQueuedCount })
              : ""
          }`;

  return (
    <>
      {/* Top Bar */}
      <header className="mc-v2-topbar">
        <div className="mc-v2-topbar-left">
          <h1>{t("missionControl.title")}</h1>
          <div className="mc-v2-selector">
            <span className="mc-v2-selector-label">
              {t("missionControl.common.workspaceLabel")}
            </span>
            <select
              value={selectedWorkspaceId || ""}
              onChange={(e) => setSelectedWorkspaceId(e.target.value)}
            >
              <option value={ALL_WORKSPACES_ID}>{t("missionControl.topBar.allWorkspaces")}</option>
              {workspaces.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="mc-v2-stats">
          <span
            className="mc-v2-stat-pill"
            title={t("missionControl.topBar.stats.heartbeatAgentsTitle")}
          >
            <strong>{activeAgentsCount}</strong> {t("missionControl.topBar.stats.heartbeatAgents")}
          </span>
          <span className="mc-v2-stat-pill" title={t("missionControl.topBar.stats.runtimeTitle")}>
            <strong>{runtimeStatusValue}</strong>
            {runtimeStatusLabel}
          </span>
          <span className="mc-v2-stat-pill" title={t("missionControl.common.boardWorkTitle")}>
            <strong>{totalTasksInQueue}</strong> {t("missionControl.topBar.stats.boardWork")}
          </span>
          <span className="mc-v2-stat-pill" title={t("missionControl.topBar.stats.mentionsTitle")}>
            <strong>{pendingMentionsCount}</strong> {t("missionControl.topBar.stats.mentions")}
          </span>
        </div>
        <div className="mc-v2-topbar-right">
          <button
            className="mc-v2-icon-btn"
            onClick={handleManualRefresh}
            disabled={(!selectedWorkspaceId && !selectedCompanyId) || isRefreshing}
          >
            {isRefreshing
              ? t("missionControl.topBar.refreshing")
              : t("missionControl.topBar.refresh")}
          </button>
          <button
            className="mc-v2-icon-btn"
            onClick={() => setTeamsOpen(true)}
            disabled={!selectedWorkspace || !supportsTeams}
            title={
              !selectedWorkspace
                ? t("missionControl.topBar.teamsNeedWorkspace")
                : !supportsTeams
                  ? t("missionControl.topBar.teamsUnavailable")
                  : undefined
            }
          >
            {/* Not "Teams": in Calm the next button is "Team", the roster of agents. */}
            {t("missionControl.topBar.agentTeams")}
          </button>
          <button className="mc-v2-icon-btn" onClick={onOpenAgents}>
            {agentsLabel}
          </button>
          <span className="mc-v2-clock">
            {currentTime.toLocaleTimeString([], {
              hour: "2-digit",
              minute: "2-digit",
              second: "2-digit",
            })}
          </span>
          <span className="mc-v2-online-dot" title={t("missionControl.statusOnline")}></span>
        </div>
      </header>

      {unavailableBrowserWorkflows.length > 0 && (
        <p className="mc-v2-capability-notice" role="status">
          {unavailableBrowserWorkflows.length === 1
            ? t("missionControl.topBar.capabilityNotice.one", {
                list: unavailableBrowserWorkflows.join(", "),
              })
            : t("missionControl.topBar.capabilityNotice.many", {
                list: unavailableBrowserWorkflows.join(", "),
              })}
        </p>
      )}

      {/* Tab Bar */}
      <nav className="mc-v2-tabbar">
        {TABS.map((tab) => {
          if (tab.requiresCompany && !selectedCompany) return null;
          return (
            <button
              key={tab.id}
              className={`mc-v2-tab ${activeTab === tab.id ? "active" : ""}`}
              onClick={() => setActiveTab(tab.id)}
            >
              {t(tab.labelKey)}
            </button>
          );
        })}
      </nav>
    </>
  );
}
