import { useState } from "react";
import type {
  CoreEvalCase,
  CoreFailureCluster,
  CoreFailureRecord,
  CoreHarnessExperiment,
  CoreLearningsEntry,
} from "../../../shared/types";
import type { MissionControlData, OpsSubTab } from "./useMissionControlData";
import { hasHostMethod, hasHostMethods } from "../../host/browser-capabilities";
import { botIconText } from "../../../shared/bot-mascots";
import { OpsHygiene } from "./MCOpsHygiene";
import { useTranslation } from "../../i18n/useTranslation";
import { translate, type CatalogStringKey } from "../../i18n/catalog";

interface MCOpsTabProps {
  data: MissionControlData;
}

const OPS_TABS: { id: OpsSubTab; labelKey: CatalogStringKey }[] = [
  { id: "overview", labelKey: "missionControl.ops.tabs.overview" },
  { id: "harness", labelKey: "missionControl.ops.tabs.harness" },
  { id: "operators", labelKey: "missionControl.ops.tabs.operators" },
  { id: "outputs", labelKey: "missionControl.ops.tabs.outputs" },
  { id: "execution", labelKey: "missionControl.ops.tabs.execution" },
  { id: "planner", labelKey: "missionControl.ops.tabs.planner" },
  { id: "automation", labelKey: "missionControl.ops.tabs.automation" },
  { id: "hygiene", labelKey: "missionControl.ops.tabs.hygiene" },
];

export function MCOpsTab({ data }: MCOpsTabProps) {
  const { t } = useTranslation();
  const {
    opsSubTab,
    setOpsSubTab,
    selectedCompany,
    commandCenterSummary,
    commandCenterOutputs,
    commandCenterReviewQueue,
    commandCenterOperators,
    commandCenterExecutionMap,
    automationOutcomes,
    automationOutcomeSummary,
    retryAutomationOutcome,
    coreFailureRecords,
    coreFailureClusters,
    coreEvalCases,
    coreExperiments,
    coreLearnings,
    plannerConfig,
    plannerRuns,
    plannerRunning,
    plannerSaving,
    plannerLoading,
    selectedPlannerRunId,
    setSelectedPlannerRunId,
    selectedPlannerRun,
    plannerRunIssues,
    setSelectedIssueId,
    setDetailPanel,
    workspaces,
    agents,
    handlePlannerConfigChange,
    handleRunPlanner,
    formatRelativeTime,
  } = data;

  // Core Harness and Hygiene cover the whole profile, not one company.
  if (!selectedCompany && opsSubTab !== "harness" && opsSubTab !== "hygiene") {
    return <div className="mc-v2-empty">{t("missionControl.ops.loading")}</div>;
  }

  return (
    <div className="mc-v2-ops">
      <nav className="mc-v2-ops-subtabs">
        {OPS_TABS.map((tab) => (
          <button
            key={tab.id}
            className={`mc-v2-ops-subtab ${opsSubTab === tab.id ? "active" : ""}`}
            onClick={() => setOpsSubTab(tab.id)}
          >
            {t(tab.labelKey)}
          </button>
        ))}
      </nav>
      <div className="mc-v2-ops-content">
        {selectedCompany && opsSubTab === "overview" && (
          <OpsOverview summary={commandCenterSummary} />
        )}
        {opsSubTab === "harness" && (
          <OpsHarness
            clusters={coreFailureClusters}
            failures={coreFailureRecords}
            evalCases={coreEvalCases}
            experiments={coreExperiments}
            learnings={coreLearnings}
            formatRelativeTime={formatRelativeTime}
          />
        )}
        {selectedCompany && opsSubTab === "operators" && (
          <OpsOperators
            operators={commandCenterOperators}
            formatRelativeTime={formatRelativeTime}
          />
        )}
        {selectedCompany && opsSubTab === "outputs" && (
          <OpsOutputs
            outputs={commandCenterOutputs}
            reviewQueue={commandCenterReviewQueue}
            setSelectedIssueId={setSelectedIssueId}
            setDetailPanel={setDetailPanel}
            formatRelativeTime={formatRelativeTime}
            selectedIssueId={data.selectedIssueId}
          />
        )}
        {selectedCompany && opsSubTab === "execution" && (
          <OpsExecutionMap
            executionMap={commandCenterExecutionMap}
            setSelectedIssueId={setSelectedIssueId}
            setDetailPanel={setDetailPanel}
            selectedIssueId={data.selectedIssueId}
          />
        )}
        {selectedCompany && opsSubTab === "planner" && (
          <OpsPlanner
            config={plannerConfig}
            runs={plannerRuns}
            canEditConfig={hasHostMethods("getPlannerConfig", "updatePlannerConfig")}
            canRun={hasHostMethod("runPlanner")}
            canReadRuns={hasHostMethod("listPlannerRuns")}
            running={plannerRunning}
            saving={plannerSaving}
            loading={plannerLoading}
            selectedRunId={selectedPlannerRunId}
            setSelectedRunId={setSelectedPlannerRunId}
            selectedRun={selectedPlannerRun}
            runIssues={plannerRunIssues}
            workspaces={workspaces}
            agents={agents}
            onConfigChange={handlePlannerConfigChange}
            onRun={handleRunPlanner}
            setSelectedIssueId={setSelectedIssueId}
            setDetailPanel={setDetailPanel}
            formatRelativeTime={formatRelativeTime}
            selectedIssueId={data.selectedIssueId}
          />
        )}
        {selectedCompany && opsSubTab === "automation" && (
          <OpsAutomation
            outcomes={automationOutcomes}
            summary={automationOutcomeSummary}
            formatRelativeTime={formatRelativeTime}
            setDetailPanel={setDetailPanel}
            retryAutomationOutcome={retryAutomationOutcome}
          />
        )}
        {opsSubTab === "hygiene" && <OpsHygiene formatRelativeTime={formatRelativeTime} />}
      </div>
    </div>
  );
}

interface OpsHarnessProps {
  failures: CoreFailureRecord[];
  clusters: CoreFailureCluster[];
  evalCases: CoreEvalCase[];
  experiments: CoreHarnessExperiment[];
  learnings: CoreLearningsEntry[];
  formatRelativeTime: MissionControlData["formatRelativeTime"];
}

function OpsHarness({
  failures,
  clusters,
  evalCases,
  experiments,
  learnings,
  formatRelativeTime,
}: OpsHarnessProps) {
  const { t } = useTranslation();
  return (
    <div className="mc-v2-ops-stack">
      <div className="mc-v2-ops-stats">
        {[
          {
            labelKey: "missionControl.ops.harness.failureRecords" as const,
            value: failures.length,
          },
          {
            labelKey: "missionControl.ops.harness.failureClusters" as const,
            value: clusters.length,
          },
          { labelKey: "missionControl.ops.harness.livingEvals" as const, value: evalCases.length },
          {
            labelKey: "missionControl.ops.harness.experiments" as const,
            value: experiments.length,
          },
          // "Learnings" here is the category label, not a harness-specific string.
          { labelKey: "missionControl.categories.learnings" as const, value: learnings.length },
        ].map((stat) => (
          <div key={stat.labelKey} className="mc-v2-ops-stat-card">
            <span className="mc-v2-ops-stat-value">{stat.value}</span>
            <span className="mc-v2-ops-stat-label">{t(stat.labelKey)}</span>
          </div>
        ))}
      </div>
      <div>
        <h3 className="mc-v2-ops-heading">{t("missionControl.ops.harness.recurringFailures")}</h3>
        <div className="mc-v2-ops-list">
          {clusters.length === 0 ? (
            <div className="mc-v2-empty mc-v2-empty-compact">
              {t("missionControl.ops.harness.noClusters")}
            </div>
          ) : (
            clusters.slice(0, 8).map((cluster) => (
              <div key={cluster.id} className="mc-v2-ops-row">
                <div>
                  <div className="mc-v2-ops-row-title">{cluster.rootCauseSummary}</div>
                  <div className="mc-v2-ops-row-subtitle">
                    {t("missionControl.ops.harness.recurred", {
                      category: cluster.category,
                      count: cluster.recurrenceCount,
                    })}
                  </div>
                </div>
                {/* cluster.status is a protocol identifier; it stays raw. */}
                <span className="mc-v2-ops-pill">{cluster.status}</span>
              </div>
            ))
          )}
        </div>
      </div>
      <div>
        <h3 className="mc-v2-ops-heading">{t("missionControl.ops.harness.recentRecords")}</h3>
        <div className="mc-v2-ops-list">
          {failures.length === 0 ? (
            <div className="mc-v2-empty mc-v2-empty-compact">
              {t("missionControl.ops.harness.noRecords")}
            </div>
          ) : (
            failures.slice(0, 6).map((failure) => (
              <div key={failure.id} className="mc-v2-ops-row">
                <div>
                  <div className="mc-v2-ops-row-title">{failure.summary}</div>
                  <div className="mc-v2-ops-row-subtitle">
                    {/* category, severity and sourceSurface are protocol identifiers; raw. */}
                    {failure.category} · {failure.severity} · {failure.sourceSurface}
                  </div>
                </div>
                <span className="mc-v2-ops-pill">{formatRelativeTime(failure.createdAt)}</span>
              </div>
            ))
          )}
        </div>
      </div>
      <div>
        <h3 className="mc-v2-ops-heading">{t("missionControl.ops.harness.evalActivity")}</h3>
        <div className="mc-v2-ops-list">
          {[...evalCases.slice(0, 4), ...experiments.slice(0, 4)].length === 0 ? (
            <div className="mc-v2-empty mc-v2-empty-compact">
              {t("missionControl.ops.harness.noEvalActivity")}
            </div>
          ) : (
            <>
              {evalCases.slice(0, 4).map((item) => (
                <div key={item.id} className="mc-v2-ops-row">
                  <div>
                    <div className="mc-v2-ops-row-title">{item.title}</div>
                    <div className="mc-v2-ops-row-subtitle">
                      {t("missionControl.ops.harness.passesFails", {
                        passes: item.passCount,
                        fails: item.failCount,
                      })}
                    </div>
                  </div>
                  {/* item.status is a protocol identifier; it stays raw. */}
                  <span className="mc-v2-ops-pill">{item.status}</span>
                </div>
              ))}
              {experiments.slice(0, 4).map((item) => (
                <div key={item.id} className="mc-v2-ops-row">
                  <div>
                    <div className="mc-v2-ops-row-title">{item.summary || item.changeKind}</div>
                    {/* changeKind is a protocol identifier; it stays raw. */}
                    <div className="mc-v2-ops-row-subtitle">{item.changeKind}</div>
                  </div>
                  <span className="mc-v2-ops-pill">{item.status}</span>
                </div>
              ))}
            </>
          )}
        </div>
      </div>
      <div>
        <h3 className="mc-v2-ops-heading">{t("missionControl.ops.harness.recentLearnings")}</h3>
        <div className="mc-v2-ops-list">
          {learnings.length === 0 ? (
            <div className="mc-v2-empty mc-v2-empty-compact">
              {t("missionControl.ops.harness.noLearnings")}
            </div>
          ) : (
            learnings.slice(0, 8).map((entry) => (
              <div key={entry.id} className="mc-v2-ops-row">
                <div>
                  <div className="mc-v2-ops-row-title">{entry.summary}</div>
                  {/* entry.kind is a protocol identifier; it stays raw. */}
                  <div className="mc-v2-ops-row-subtitle">{entry.kind}</div>
                </div>
                <span className="mc-v2-ops-pill">{formatRelativeTime(entry.createdAt)}</span>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

// ── Ops Overview ──
function OpsOverview({ summary }: { summary: MissionControlData["commandCenterSummary"] }) {
  const { t } = useTranslation();
  if (!summary) return <div className="mc-v2-empty">{t("missionControl.ops.loadingData")}</div>;
  return (
    <div className="mc-v2-ops-kpis">
      <div className="mc-v2-ops-stats">
        {[
          {
            labelKey: "missionControl.ops.overview.activeGoals" as const,
            value: summary.overview.activeGoalCount,
          },
          {
            labelKey: "missionControl.ops.overview.activeProjects" as const,
            value: summary.overview.activeProjectCount,
          },
          {
            labelKey: "missionControl.ops.overview.openIssues" as const,
            value: summary.overview.openIssueCount,
          },
          {
            labelKey: "missionControl.ops.overview.pendingReview" as const,
            value: summary.overview.pendingReviewCount,
          },
          {
            labelKey: "missionControl.ops.overview.valuableOutputs" as const,
            value: summary.overview.valuableOutputCount,
          },
        ].map((stat) => (
          <div key={stat.labelKey} className="mc-v2-ops-stat-card">
            <span className="mc-v2-ops-stat-value">{stat.value}</span>
            <span className="mc-v2-ops-stat-label">{t(stat.labelKey)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function OpsAutomation({
  outcomes,
  summary,
  formatRelativeTime,
  setDetailPanel,
  retryAutomationOutcome,
}: {
  outcomes: MissionControlData["automationOutcomes"];
  summary: MissionControlData["automationOutcomeSummary"];
  formatRelativeTime: (t?: number) => string;
  setDetailPanel: MissionControlData["setDetailPanel"];
  retryAutomationOutcome: MissionControlData["retryAutomationOutcome"];
}) {
  const [retryingOutcomeId, setRetryingOutcomeId] = useState<string | null>(null);
  const [retryError, setRetryError] = useState<string | null>(null);
  const { t, language } = useTranslation();
  const stats = summary || { total: 0, actionable: 0, informational: 0, lowValue: 0, failed: 0 };

  const retry = async (outcomeId: string) => {
    if (retryingOutcomeId) return;
    setRetryingOutcomeId(outcomeId);
    setRetryError(null);
    try {
      await retryAutomationOutcome(outcomeId);
    } catch (cause) {
      // Resolve the localized fallback when the async error surfaces.
      setRetryError(
        cause instanceof Error
          ? cause.message
          : translate(language, "missionControl.ops.automation.retryFailed"),
      );
    } finally {
      setRetryingOutcomeId(null);
    }
  };

  return (
    <div className="mc-v2-ops-stack">
      <div className="mc-v2-ops-stats">
        {[
          { labelKey: "missionControl.ops.automation.runs" as const, value: stats.total },
          {
            labelKey: "missionControl.ops.automation.actionable" as const,
            value: stats.actionable,
          },
          {
            labelKey: "missionControl.ops.automation.informational" as const,
            value: stats.informational,
          },
          { labelKey: "missionControl.ops.automation.lowValue" as const, value: stats.lowValue },
          // "Failed" here is the run outcome label, not an automation-specific string.
          {
            labelKey: "conversationFlow.activityLabels.failed" as const,
            value: stats.failed,
          },
        ].map((stat) => (
          <div key={stat.labelKey} className="mc-v2-ops-stat-card">
            <span className="mc-v2-ops-stat-value">{stat.value}</span>
            <span className="mc-v2-ops-stat-label">{t(stat.labelKey)}</span>
          </div>
        ))}
      </div>
      <div>
        <h3 className="mc-v2-ops-heading">{t("missionControl.ops.automation.recentOutcomes")}</h3>
        <div className="mc-v2-ops-list">
          {outcomes.length === 0 ? (
            <div className="mc-v2-empty mc-v2-empty-compact">
              {t("missionControl.ops.automation.noOutcomes")}
            </div>
          ) : (
            outcomes.map((outcome) => {
              const clickable = Boolean(outcome.taskId);
              const canRetry = Boolean(
                outcome.notificationRecommended && !outcome.notificationDeliveredAt,
              );
              return (
                <div key={outcome.id} className="mc-v2-ops-row">
                  {clickable ? (
                    <button
                      type="button"
                      className="mc-v2-ops-row-main"
                      onClick={() => {
                        if (outcome.taskId)
                          setDetailPanel({ kind: "task", taskId: outcome.taskId });
                      }}
                    >
                      <div className="mc-v2-ops-row-title">{outcome.title}</div>
                      <div className="mc-v2-ops-row-subtitle">
                        {/* outcome.source is protocol data; it stays raw. */}
                        {outcome.source} · {formatRelativeTime(outcome.createdAt)}
                      </div>
                      <div className="mc-v2-ops-row-subtitle">{outcome.summary}</div>
                      {outcome.nextAction && (
                        <div className="mc-v2-ops-row-subtitle">
                          {t("missionControl.ops.automation.nextAction", {
                            action: outcome.nextAction,
                          })}
                        </div>
                      )}
                    </button>
                  ) : (
                    <div className="mc-v2-ops-row-main">
                      <div className="mc-v2-ops-row-title">{outcome.title}</div>
                      <div className="mc-v2-ops-row-subtitle">
                        {outcome.source} · {formatRelativeTime(outcome.createdAt)}
                      </div>
                      <div className="mc-v2-ops-row-subtitle">{outcome.summary}</div>
                      {outcome.nextAction && (
                        <div className="mc-v2-ops-row-subtitle">
                          {t("missionControl.ops.automation.nextAction", {
                            action: outcome.nextAction,
                          })}
                        </div>
                      )}
                    </div>
                  )}
                  <div className="mc-v2-ops-row-actions">
                    {/* usefulness is wired protocol data; the label stays raw. */}
                    <span className={`mc-v2-ops-pill status-${outcome.usefulness}`}>
                      {String(outcome.usefulness).replace("_", " ")}
                    </span>
                    {outcome.notificationSkippedAt ? (
                      <span className="mc-v2-ops-row-subtitle">
                        {t("missionControl.ops.automation.notificationSkipped")}
                      </span>
                    ) : null}
                    {canRetry ? (
                      <button
                        type="button"
                        className="mc-v2-ops-retry"
                        onClick={() => void retry(outcome.id)}
                        disabled={Boolean(retryingOutcomeId)}
                      >
                        {retryingOutcomeId === outcome.id
                          ? t("missionControl.ops.automation.retrying")
                          : t("missionControl.ops.automation.retryNotification")}
                      </button>
                    ) : null}
                  </div>
                </div>
              );
            })
          )}
        </div>
        {retryError ? <div className="mc-v2-empty mc-v2-empty-compact">{retryError}</div> : null}
      </div>
    </div>
  );
}

// ── Ops Operators ──
function OpsOperators({
  operators,
  formatRelativeTime,
}: {
  operators: MissionControlData["commandCenterOperators"];
  formatRelativeTime: (t?: number) => string;
}) {
  const { t } = useTranslation();
  if (operators.length === 0)
    return <div className="mc-v2-empty">{t("missionControl.ops.operators.empty")}</div>;
  return (
    <div className="mc-v2-ops-operators">
      {operators.map((op) => (
        <div key={op.agentRoleId} className="mc-v2-ops-row">
          <div>
            <div className="mc-v2-ops-row-title">
              <span style={{ color: op.color }}>
                {botIconText(op.icon)} {op.displayName}
              </span>
            </div>
            <div className="mc-v2-ops-row-subtitle">
              {(op.operatorMandate || t("missionControl.ops.operators.noMandate")) +
                (op.currentBottleneck
                  ? t("missionControl.ops.operators.bottleneck", { value: op.currentBottleneck })
                  : "")}
            </div>
            <div className="mc-v2-ops-row-subtitle">
              {t("missionControl.ops.operators.lastUsefulOutput", {
                time: op.lastUsefulOutputAt
                  ? formatRelativeTime(op.lastUsefulOutputAt)
                  : t("missionControl.ops.operators.never"),
              })}{" "}
              {/* heartbeatStatus is wired protocol data; the value stays raw. */}
              {t("missionControl.ops.operators.heartbeat", {
                status: op.heartbeatStatus || "idle",
              })}
            </div>
          </div>
          <span className="mc-v2-ops-pill">
            {typeof op.operatorHealthScore === "number"
              ? t("missionControl.ops.operators.health", {
                  count: Math.round(op.operatorHealthScore * 100),
                })
              : // activeLoop is wired protocol data; the value stays raw.
                op.activeLoop || "idle"}
          </span>
        </div>
      ))}
    </div>
  );
}

// ── Ops Outputs & Review ──
function OpsOutputs({
  outputs,
  reviewQueue,
  setSelectedIssueId,
  setDetailPanel,
  formatRelativeTime,
  selectedIssueId,
}: {
  outputs: MissionControlData["commandCenterOutputs"];
  reviewQueue: MissionControlData["commandCenterReviewQueue"];
  setSelectedIssueId: MissionControlData["setSelectedIssueId"];
  setDetailPanel: MissionControlData["setDetailPanel"];
  formatRelativeTime: MissionControlData["formatRelativeTime"];
  selectedIssueId: MissionControlData["selectedIssueId"];
}) {
  const { t } = useTranslation();
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>
      <div>
        <h3
          style={{
            margin: "0 0 10px",
            fontSize: 11,
            fontWeight: 600,
            letterSpacing: 0.5,
            color: "var(--color-text-secondary)",
            textTransform: "uppercase" as const,
          }}
        >
          {t("missionControl.ops.outputs.feedTitle")}
        </h3>
        <div className="mc-v2-ops-list">
          {outputs.length === 0 ? (
            <div className="mc-v2-empty" style={{ padding: "12px 0" }}>
              {t("missionControl.ops.outputs.empty")}
            </div>
          ) : (
            outputs.map((output) => (
              <button
                key={output.id}
                type="button"
                className={`mc-v2-ops-row mc-v2-ops-row-btn ${selectedIssueId === output.issueId ? "selected" : ""}`}
                onClick={() => {
                  if (output.issueId) {
                    setSelectedIssueId(output.issueId);
                    setDetailPanel({ kind: "issue", issueId: output.issueId });
                  }
                }}
              >
                <div>
                  <div className="mc-v2-ops-row-title">
                    {output.title}
                    {output.originLabel && (
                      <span style={{ marginLeft: 8 }} className="mc-v2-ops-pill">
                        {output.originLabel}
                      </span>
                    )}
                  </div>
                  <div className="mc-v2-ops-row-subtitle">
                    {/* outputType and valueReason are protocol data; they stay raw. */}
                    {output.outputType} · {output.valueReason}
                  </div>
                  {(output.whatChanged || output.nextStep) && (
                    <div className="mc-v2-ops-row-subtitle">
                      {[output.whatChanged, output.nextStep].filter(Boolean).join(" · ")}
                    </div>
                  )}
                </div>
                <span className={`mc-v2-ops-pill status-${output.status || "idle"}`}>
                  {output.reviewRequired
                    ? t("missionControl.ops.outputs.reviewPill")
                    : output.outputType}
                </span>
              </button>
            ))
          )}
        </div>
      </div>
      <div>
        <h3
          style={{
            margin: "0 0 10px",
            fontSize: 11,
            fontWeight: 600,
            letterSpacing: 0.5,
            color: "var(--color-text-secondary)",
            textTransform: "uppercase" as const,
          }}
        >
          {t("missionControl.ops.reviewQueue.title")}
        </h3>
        <div className="mc-v2-ops-list">
          {reviewQueue.length === 0 ? (
            <div className="mc-v2-empty" style={{ padding: "12px 0" }}>
              {t("missionControl.ops.reviewQueue.empty")}
            </div>
          ) : (
            reviewQueue.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`mc-v2-ops-row mc-v2-ops-row-btn ${selectedIssueId === item.issueId ? "selected" : ""}`}
                onClick={() => {
                  if (item.issueId) {
                    setSelectedIssueId(item.issueId);
                    setDetailPanel({ kind: "issue", issueId: item.issueId });
                  }
                }}
              >
                <div>
                  <div className="mc-v2-ops-row-title">
                    {item.title}
                    {item.originLabel && (
                      <span style={{ marginLeft: 8 }} className="mc-v2-ops-pill">
                        {item.originLabel}
                      </span>
                    )}
                  </div>
                  <div className="mc-v2-ops-row-subtitle">
                    {item.reviewReason} · {item.outputType || item.sourceType}
                  </div>
                  {item.summary && <div className="mc-v2-ops-row-subtitle">{item.summary}</div>}
                </div>
                <span className="mc-v2-ops-pill">{formatRelativeTime(item.createdAt)}</span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

// ── Ops Execution Map ──
function OpsExecutionMap({
  executionMap,
  setSelectedIssueId,
  setDetailPanel,
  selectedIssueId,
}: {
  executionMap: MissionControlData["commandCenterExecutionMap"];
  setSelectedIssueId: MissionControlData["setSelectedIssueId"];
  setDetailPanel: MissionControlData["setDetailPanel"];
  selectedIssueId: MissionControlData["selectedIssueId"];
}) {
  const { t } = useTranslation();
  if (executionMap.length === 0)
    return <div className="mc-v2-empty">{t("missionControl.ops.execution.empty")}</div>;
  return (
    <div className="mc-v2-ops-execution-map">
      {executionMap.slice(0, 20).map((entry) => (
        <button
          key={entry.issueId}
          type="button"
          className={`mc-v2-ops-row mc-v2-ops-row-btn ${selectedIssueId === entry.issueId ? "selected" : ""}`}
          onClick={() => {
            setSelectedIssueId(entry.issueId);
            setDetailPanel({ kind: "issue", issueId: entry.issueId });
          }}
        >
          <div>
            <div className="mc-v2-ops-row-title">
              {entry.issueTitle}
              {entry.originLabel && (
                <span style={{ marginLeft: 8 }} className="mc-v2-ops-pill">
                  {entry.originLabel}
                </span>
              )}
            </div>
            <div className="mc-v2-ops-row-subtitle">
              {[
                entry.goalTitle,
                entry.projectName,
                // outputType and taskStatus are protocol data; they stay raw.
                entry.outputType,
                entry.taskStatus ? `task:${entry.taskStatus}` : undefined,
              ]
                .filter(Boolean)
                .join(" · ")}
            </div>
          </div>
          <span className={`mc-v2-ops-pill status-${entry.issueStatus}`}>
            {entry.stale ? t("missionControl.ops.execution.stalePill") : entry.issueStatus}
          </span>
        </button>
      ))}
    </div>
  );
}

// ── Ops Planner ──
function OpsPlanner({
  config,
  runs,
  canEditConfig,
  canRun,
  canReadRuns,
  running,
  saving,
  loading,
  selectedRunId,
  setSelectedRunId,
  selectedRun,
  runIssues,
  workspaces,
  agents,
  onConfigChange,
  onRun,
  setSelectedIssueId,
  setDetailPanel,
  formatRelativeTime,
  selectedIssueId,
}: {
  config: MissionControlData["plannerConfig"];
  runs: MissionControlData["plannerRuns"];
  running: MissionControlData["plannerRunning"];
  saving: MissionControlData["plannerSaving"];
  loading: MissionControlData["plannerLoading"];
  selectedRunId: MissionControlData["selectedPlannerRunId"];
  setSelectedRunId: MissionControlData["setSelectedPlannerRunId"];
  selectedRun: MissionControlData["selectedPlannerRun"];
  runIssues: MissionControlData["plannerRunIssues"];
  workspaces: MissionControlData["workspaces"];
  agents: MissionControlData["agents"];
  onConfigChange: MissionControlData["handlePlannerConfigChange"];
  onRun: MissionControlData["handleRunPlanner"];
  setSelectedIssueId: MissionControlData["setSelectedIssueId"];
  setDetailPanel: MissionControlData["setDetailPanel"];
  formatRelativeTime: MissionControlData["formatRelativeTime"];
  selectedIssueId: MissionControlData["selectedIssueId"];
  canEditConfig: boolean;
  canRun: boolean;
  canReadRuns: boolean;
}) {
  const { t } = useTranslation();
  return (
    <div className="mc-v2-planner-config">
      <div className="mc-v2-planner-status-row">
        <h3 style={{ margin: 0, fontSize: 13, fontWeight: 600 }}>
          {t("missionControl.ops.planner.title")}
        </h3>
        <span className={`mc-v2-planner-status-badge ${config?.enabled ? "enabled" : "disabled"}`}>
          {config?.enabled
            ? t("missionControl.ops.planner.enabled")
            : t("missionControl.ops.planner.disabled")}
        </span>
        {saving && (
          <span style={{ fontSize: 11, color: "var(--color-text-muted)" }}>
            {t("missionControl.ops.planner.saving")}
          </span>
        )}
        {loading && (
          <span style={{ fontSize: 11, color: "var(--color-text-muted)" }}>
            {t("missionControl.ops.planner.loading")}
          </span>
        )}
      </div>

      {!canEditConfig && (
        <div className="mc-v2-empty" role="status">
          {t("missionControl.ops.planner.settingsUnavailable")}
        </div>
      )}

      {config && (
        <div className="mc-v2-planner-fields">
          <label className="mc-v2-planner-field checkbox">
            <input
              type="checkbox"
              disabled={!canEditConfig || saving}
              checked={config.enabled}
              onChange={(e) => void onConfigChange({ enabled: e.target.checked })}
            />
            <span>{t("missionControl.ops.planner.scheduleRuns")}</span>
          </label>
          <label className="mc-v2-planner-field checkbox">
            <input
              type="checkbox"
              disabled={!canEditConfig || saving}
              checked={config.autoDispatch}
              onChange={(e) => void onConfigChange({ autoDispatch: e.target.checked })}
            />
            <span>{t("missionControl.ops.planner.autoDispatch")}</span>
          </label>
          <label className="mc-v2-planner-field">
            <span>{t("missionControl.ops.planner.interval")}</span>
            <input
              type="number"
              disabled={!canEditConfig || saving}
              min={5}
              step={5}
              value={config.intervalMinutes}
              onChange={(e) =>
                void onConfigChange({ intervalMinutes: Math.max(5, Number(e.target.value) || 5) })
              }
            />
          </label>
          <label className="mc-v2-planner-field">
            <span>{t("missionControl.common.workspaceLabel")}</span>
            <select
              disabled={!canEditConfig || saving}
              value={config.planningWorkspaceId || ""}
              onChange={(e) => void onConfigChange({ planningWorkspaceId: e.target.value || null })}
            >
              <option value="">{t("missionControl.ops.planner.noWorkspace")}</option>
              {workspaces.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          </label>
          <label className="mc-v2-planner-field">
            <span>{t("missionControl.ops.planner.agent")}</span>
            <select
              disabled={!canEditConfig || saving}
              value={config.plannerAgentRoleId || ""}
              onChange={(e) => void onConfigChange({ plannerAgentRoleId: e.target.value || null })}
            >
              <option value="">{t("missionControl.ops.planner.autoPick")}</option>
              {agents
                .filter((a) => a.isActive)
                .map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.displayName}
                  </option>
                ))}
            </select>
          </label>
          <label className="mc-v2-planner-field">
            <span>{t("missionControl.ops.planner.approval")}</span>
            <select
              disabled={!canEditConfig || saving}
              value={config.approvalPreset}
              onChange={(e) => {
                const value = e.target.value;
                if (value === "manual" || value === "safe_autonomy" || value === "founder_edge")
                  void onConfigChange({ approvalPreset: value });
              }}
            >
              <option value="manual">{t("missionControl.ops.planner.approvalManual")}</option>
              <option value="safe_autonomy">{t("missionControl.ops.planner.approvalSafe")}</option>
              <option value="founder_edge">
                {t("missionControl.ops.planner.approvalFounder")}
              </option>
            </select>
          </label>
          <button
            className="mc-v2-icon-btn"
            onClick={() => void onRun()}
            disabled={running || !canRun}
            title={!canRun ? t("missionControl.ops.planner.runUnavailable") : undefined}
          >
            {running
              ? t("missionControl.ops.planner.running")
              : t("missionControl.ops.planner.runPlanner")}
          </button>
        </div>
      )}

      <div className="mc-v2-detail-section">
        <h4>{t("missionControl.ops.planner.recentRuns")}</h4>
        <div className="mc-v2-planner-runs">
          {!canReadRuns ? (
            <div className="mc-v2-empty" style={{ padding: "12px 0" }} role="status">
              {t("missionControl.ops.planner.historyUnavailable")}
            </div>
          ) : runs.length === 0 ? (
            <div className="mc-v2-empty" style={{ padding: "12px 0" }}>
              {t("missionControl.ops.planner.noRuns")}
            </div>
          ) : (
            runs.map((run) => (
              <button
                key={run.id}
                className={`mc-v2-planner-run ${selectedRunId === run.id ? "selected" : ""}`}
                onClick={() => {
                  setSelectedRunId(run.id);
                  const md = run.metadata;
                  const created = Array.isArray(md?.createdIssueIds) ? md.createdIssueIds : [];
                  const updated = Array.isArray(md?.updatedIssueIds) ? md.updatedIssueIds : [];
                  const nextId = [...created, ...updated].find(
                    (id): id is string => typeof id === "string" && id.length > 0,
                  );
                  if (nextId) {
                    setSelectedIssueId(nextId);
                    setDetailPanel({ kind: "issue", issueId: nextId });
                  }
                }}
                type="button"
              >
                <div className="mc-v2-planner-run-main">
                  {/* run.status is a protocol identifier; it also drives the CSS class. */}
                  <span className={`mc-v2-planner-run-status ${run.status}`}>{run.status}</span>
                  <span className="mc-v2-planner-run-summary">
                    {run.summary ||
                      t("missionControl.ops.planner.runSummary", {
                        created: run.createdIssueCount,
                        dispatched: run.dispatchedTaskCount,
                      })}
                  </span>
                </div>
                <span className="mc-v2-planner-run-time">
                  {new Date(run.createdAt).toLocaleString([], {
                    month: "short",
                    day: "numeric",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </span>
              </button>
            ))
          )}
        </div>
      </div>

      {selectedRun && (
        <div className="mc-v2-planner-run-detail">
          <div className="mc-v2-ops-row">
            <div>
              <div className="mc-v2-ops-row-title">
                {selectedRun.summary || t("missionControl.ops.planner.cycle")}
              </div>
              <div className="mc-v2-ops-row-subtitle">
                {/* trigger is protocol data; it stays raw. */}
                {selectedRun.trigger} · {formatRelativeTime(selectedRun.createdAt)}
              </div>
            </div>
            <span className={`mc-v2-ops-pill status-${selectedRun.status}`}>
              {selectedRun.status}
            </span>
          </div>
          <div className="mc-v2-planner-run-metrics">
            <span>
              {t("missionControl.ops.planner.created", { count: selectedRun.createdIssueCount })}
            </span>
            <span>
              {t("missionControl.ops.planner.updated", { count: selectedRun.updatedIssueCount })}
            </span>
            <span>
              {t("missionControl.ops.planner.dispatched", {
                count: selectedRun.dispatchedTaskCount,
              })}
            </span>
          </div>
          <div className="mc-v2-ops-list">
            {runIssues.length === 0 ? (
              <div className="mc-v2-empty" style={{ padding: "8px 0" }}>
                {t("missionControl.ops.planner.noIssueDetails")}
              </div>
            ) : (
              runIssues.map((issue) => (
                <button
                  key={issue.id}
                  type="button"
                  className={`mc-v2-ops-row mc-v2-ops-row-btn ${selectedIssueId === issue.id ? "selected" : ""}`}
                  onClick={() => {
                    setSelectedIssueId(issue.id);
                    setDetailPanel({ kind: "issue", issueId: issue.id });
                  }}
                >
                  <div>
                    <div className="mc-v2-ops-row-title">{issue.title}</div>
                    <div className="mc-v2-ops-row-subtitle">
                      {issue.projectId
                        ? t("missionControl.ops.planner.projectLinked")
                        : t("missionControl.ops.planner.goalLinked")}
                    </div>
                  </div>
                  {/* issue.status is a protocol identifier; it also drives the CSS class. */}
                  <span className={`mc-v2-ops-pill status-${issue.status}`}>{issue.status}</span>
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
