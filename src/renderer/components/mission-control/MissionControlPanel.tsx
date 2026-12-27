import { hasHostMethod } from "../../host/browser-capabilities";
import type { AttentionItem } from "../../../shared/attention";
import "./mission-control.css";
import { useTranslation } from "../../i18n/useTranslation";
import { useMissionControlData } from "./useMissionControlData";
import { MCTopBar } from "./MCTopBar";
import { MCOverviewTab } from "./MCOverviewTab";
import { MCBoardTab } from "./MCBoardTab";
import { MCFeedTab } from "./MCFeedTab";
import { MCIntelligenceTab } from "./MCIntelligenceTab";
import { MCOpsTab } from "./MCOpsTab";
import { MCDetailPanel } from "./MCDetailPanel";
import { AgentTeamsPanel } from "../AgentTeamsPanel";

interface MissionControlPanelProps {
  onOpenTask?: (id: string) => void;
  onClose?: () => void;
  onOpenAgents?: () => void;
  initialCompanyId?: string | null;
  /** When opening from Inbox Agent (or elsewhere), focus this issue in Ops. */
  initialIssueId?: string | null;
  /** Opens where a needs-you queue item is decided. */
  onOpenAttention?: (item: AttentionItem) => void;
  /** What the agents link says: "Team" in Calm, where Team lists the agents. */
  agentsLabel?: string;
}

export function MissionControlPanel({
  onClose: _onClose,
  onOpenAgents,
  initialCompanyId = null,
  initialIssueId = null,
  onOpenAttention,
  onOpenTask,
  agentsLabel,
}: MissionControlPanelProps) {
  const { t, language } = useTranslation();
  const data = useMissionControlData(initialCompanyId, initialIssueId);

  const {
    loading,
    activeTab,
    selectedWorkspace,
    teamsOpen,
    setTeamsOpen,
    agents,
    tasks,
    setDetailPanel,
    detailPanel,
  } = data;

  if (loading) {
    return (
      <div className="mc-v2" lang={language}>
        <div className="mc-v2-loading">{t("missionControl.loading")}</div>
      </div>
    );
  }

  return (
    <div className="mc-v2" lang={language}>
      <MCTopBar data={data} onOpenAgents={onOpenAgents} agentsLabel={agentsLabel} />
      {!hasHostMethod("getAllHeartbeatStatus") && (
        <p role="status" className="settings-description">
          {t("missionControl.heartbeatUnavailable")}
        </p>
      )}

      <div className="mc-v2-body">
        <div className="mc-v2-tab-content">
          {activeTab === "overview" && (
            <MCOverviewTab data={data} onOpenAttention={onOpenAttention} />
          )}
          {activeTab === "board" && <MCBoardTab data={data} />}
          {activeTab === "intelligence" && <MCIntelligenceTab data={data} />}
          {activeTab === "feed" && <MCFeedTab data={data} />}
          {activeTab === "ops" && <MCOpsTab data={data} />}
        </div>
        {detailPanel && <MCDetailPanel data={data} onOpenTask={onOpenTask} />}
      </div>

      {/* Modals */}
      {teamsOpen && selectedWorkspace && (
        <div className="mc-v2-editor-overlay">
          <div className="mc-v2-editor-modal mc-v2-wide-modal">
            <AgentTeamsPanel
              workspaceId={selectedWorkspace.id}
              agents={agents}
              tasks={tasks}
              onOpenTask={(taskId) => {
                setDetailPanel({ kind: "task", taskId });
                setTeamsOpen(false);
              }}
            />
            <div
              style={{
                marginTop: 10,
                display: "flex",
                justifyContent: "flex-end",
                padding: "0 16px 16px",
              }}
            >
              <button className="mc-v2-icon-btn" onClick={() => setTeamsOpen(false)}>
                {t("missionControl.close")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
