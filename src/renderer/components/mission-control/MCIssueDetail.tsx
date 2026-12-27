import { useEffect } from "react";
import type { MissionControlData } from "./useMissionControlData";
import { useTranslation } from "../../i18n/useTranslation";

interface MCIssueDetailProps {
  data: MissionControlData;
  issueId: string;
}

export function MCIssueDetail({ data, issueId }: MCIssueDetailProps) {
  const {
    issues,
    goals,
    projects,
    issueComments,
    issueRuns,
    issueContextStatus,
    runEvents,
    runTimelineStatus,
    selectedIssueRunId,
    setSelectedIssueRunId,
    selectedIssueRun,
    setDetailPanel,
    getAgent,
    formatRelativeTime,
    setSelectedIssueId,
  } = data;
  const { t } = useTranslation();

  const issue = issues.find((i) => i.id === issueId && i.companyId === data.selectedCompanyId);
  const issueLoading = data.selectedIssueId !== issueId || issueContextStatus === "loading";

  useEffect(() => {
    if (issue && issueId !== data.selectedIssueId) {
      setSelectedIssueId(issueId);
    }
  }, [data.selectedIssueId, issue, issueId, setSelectedIssueId]);

  if (!issue) return <div className="mc-v2-empty">{t("missionControl.issue.notFound")}</div>;

  const goalName = issue.goalId
    ? goals.find((g) => g.id === issue.goalId)?.title
    : t("missionControl.issue.noGoal");
  const projectName = issue.projectId
    ? projects.find((p) => p.id === issue.projectId)?.name
    : t("missionControl.issue.noProject");
  const sourceLabel =
    issue.metadata?.source === "mailbox_handoff"
      ? t("missionControl.issue.sourceInbox")
      : issue.metadata?.source === "strategic_planner"
        ? t("missionControl.issue.sourcePlanner")
        : null;

  return (
    <>
      <div>
        <div className="mc-v2-task-detail-title">
          <h3>{issue.title}</h3>
          {sourceLabel && <span className="mc-v2-ops-pill">{sourceLabel}</span>}
          {/* issue.status is a protocol identifier; it also drives the status CSS class. */}
          <span className={`mc-v2-ops-pill status-${issue.status}`}>{issue.status}</span>
        </div>
        <div className="mc-v2-detail-updated">
          {goalName || t("missionControl.issue.noGoal")} &middot;{" "}
          {projectName || t("missionControl.issue.noProject")}
        </div>
      </div>

      {issue.description && (
        <div className="mc-v2-detail-section">
          <h4>{t("missionControl.issue.description")}</h4>
          <p className="mc-v2-detail-brief">{issue.description}</p>
        </div>
      )}

      {issue.taskId && (
        <button
          className="mc-v2-icon-btn"
          onClick={async () => {
            const task = await window.electronAPI.getTask(issue.taskId!);
            if (task) setDetailPanel({ kind: "task", taskId: task.id });
          }}
        >
          {t("missionControl.issue.openLinkedTask")}
        </button>
      )}

      {issueLoading ? (
        <p role="status" className="mc-v2-empty">
          {t("missionControl.issue.loading")}
        </p>
      ) : issueContextStatus === "error" ? (
        <p role="alert" className="mc-v2-empty">
          {t("missionControl.issue.loadError")}
        </p>
      ) : (
        <>
          <div className="mc-v2-detail-section">
            <h4>{t("missionControl.issue.comments", { count: issueComments.length })}</h4>
            <div className="mc-v2-ops-list">
              {issueComments.length === 0 ? (
                <div className="mc-v2-empty" style={{ padding: "12px 0" }}>
                  {t("missionControl.issue.noComments")}
                </div>
              ) : (
                issueComments.slice(-6).map((c) => (
                  <div key={c.id} className="mc-v2-ops-row">
                    <div>
                      <div className="mc-v2-ops-row-title">
                        {c.authorType === "agent"
                          ? getAgent(c.authorAgentRoleId)?.displayName ||
                            t("missionControl.issue.agentAuthor")
                          : c.authorType}
                      </div>
                      <div className="mc-v2-ops-row-subtitle">{c.body}</div>
                    </div>
                    <span className="mc-v2-ops-pill">{formatRelativeTime(c.createdAt)}</span>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="mc-v2-detail-section">
            <h4>{t("missionControl.issue.recentRuns", { count: issueRuns.length })}</h4>
            <div className="mc-v2-ops-list">
              {issueRuns.length === 0 ? (
                <div className="mc-v2-empty" style={{ padding: "12px 0" }}>
                  {t("missionControl.issue.noRuns")}
                </div>
              ) : (
                issueRuns.slice(0, 6).map((run) => (
                  <button
                    key={run.id}
                    type="button"
                    className={`mc-v2-ops-row mc-v2-ops-row-btn ${selectedIssueRunId === run.id ? "selected" : ""}`}
                    aria-pressed={selectedIssueRunId === run.id}
                    onClick={() => setSelectedIssueRunId(run.id)}
                  >
                    <div>
                      <div className="mc-v2-ops-row-title">
                        {run.summary ||
                          t("missionControl.issue.runFallback", { id: run.id.slice(0, 8) })}
                      </div>
                      <div className="mc-v2-ops-row-subtitle">
                        {formatRelativeTime(run.updatedAt)}
                        {run.taskId ? ` · ${t("missionControl.issue.taskLinked")}` : ""}
                      </div>
                    </div>
                    {/* run.status is a protocol identifier; it also drives the status CSS class. */}
                    <span className={`mc-v2-ops-pill status-${run.status}`}>{run.status}</span>
                  </button>
                ))
              )}
            </div>
          </div>

          {selectedIssueRun && (
            <div className="mc-v2-detail-section">
              <h4>{t("missionControl.issue.runTimeline")}</h4>
              <div className="mc-v2-planner-run-metrics">
                <span>
                  {selectedIssueRun.taskId
                    ? t("missionControl.issue.taskLinkedLabel")
                    : t("missionControl.issue.noTask")}
                </span>
                <span>
                  {selectedIssueRun.agentRoleId
                    ? t("missionControl.issue.agentAssigned")
                    : t("missionControl.common.unassigned")}
                </span>
              </div>
              <div className="mc-v2-ops-list">
                {runTimelineStatus === "loading" ? (
                  <div role="status" className="mc-v2-empty" style={{ padding: "12px 0" }}>
                    {t("missionControl.issue.loadingEvents")}
                  </div>
                ) : runTimelineStatus === "error" ? (
                  <div role="alert" className="mc-v2-empty" style={{ padding: "12px 0" }}>
                    {t("missionControl.issue.eventsError")}
                  </div>
                ) : runEvents.length === 0 ? (
                  <div className="mc-v2-empty" style={{ padding: "12px 0" }}>
                    {t("missionControl.issue.noEvents")}
                  </div>
                ) : (
                  runEvents.slice(-8).map((ev) => (
                    <div key={ev.id} className="mc-v2-ops-row">
                      <div>
                        {/* ev.type and payload values are protocol data; they stay raw. */}
                        <div className="mc-v2-ops-row-title">{ev.type}</div>
                        <div className="mc-v2-ops-row-subtitle">
                          {Object.entries(ev.payload || {})
                            .slice(0, 2)
                            .map(([k, v]) => `${k}: ${String(v)}`)
                            .join(" · ")}
                        </div>
                      </div>
                      <span className="mc-v2-ops-pill">{formatRelativeTime(ev.timestamp)}</span>
                    </div>
                  ))
                )}
              </div>
              {selectedIssueRun.error && (
                <div className="mc-v2-ops-row">
                  <div>
                    <div className="mc-v2-ops-row-title">{t("missionControl.issue.error")}</div>
                    <div className="mc-v2-ops-row-subtitle">{selectedIssueRun.error}</div>
                  </div>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </>
  );
}
