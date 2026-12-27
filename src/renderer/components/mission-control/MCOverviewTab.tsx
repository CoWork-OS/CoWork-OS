import type { AttentionItem } from "../../../shared/attention";
import type { MissionControlItem } from "../../../shared/types";
import type { MissionControlData } from "./useMissionControlData";
import { scrollBehavior } from "../../utils/motion";
import { useTranslation } from "../../i18n/useTranslation";
import type { CatalogStringKey, Translator } from "../../i18n/catalog";
import { missionControlCategoryLabel } from "./mission-control-state-labels";

interface MCOverviewTabProps {
  data: MissionControlData;
  /** Opens where a queue item is decided: its session, its automation, or Today. */
  onOpenAttention?: (item: AttentionItem) => void;
}

/** How many queue items the overview lists before pointing at Today. */
const NEEDS_YOU_SHOWN = 6;

/** The brief metric's class: red attention only while something is actually waiting. */
export function briefMetricClass(attentionCount: number): string {
  return attentionCount > 0 ? "mc-v2-brief-metric attention" : "mc-v2-brief-metric";
}

function itemTone(item: MissionControlItem): string {
  if (item.severity === "failed") return "danger";
  if (item.severity === "action_needed") return "attention";
  if (item.severity === "successful") return "healthy";
  return "";
}

function BriefItem({
  item,
  formatRelativeTime,
  onOpenTask,
}: {
  item: MissionControlItem;
  formatRelativeTime: MissionControlData["formatRelativeTime"];
  onOpenTask: (taskId: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <article
      className={`mc-v2-brief-item ${itemTone(item)}`}
      onClick={() => {
        if (item.taskId) onOpenTask(item.taskId);
      }}
      style={item.taskId ? { cursor: "pointer" } : undefined}
    >
      <div className="mc-v2-brief-item-top">
        <span className="mc-v2-brief-kicker">{missionControlCategoryLabel(t, item.category)}</span>
        <span className="mc-v2-feed-time">{formatRelativeTime(item.timestamp)}</span>
      </div>
      <h3>{item.title}</h3>
      <p>{item.summary}</p>
      {(item.decision || item.nextStep) && (
        <div className="mc-v2-brief-disposition">
          {item.decision && <span>{item.decision}</span>}
          {item.nextStep && <strong>{item.nextStep}</strong>}
        </div>
      )}
    </article>
  );
}

function BriefSection({
  title,
  items,
  empty,
  formatRelativeTime,
  onOpenTask,
}: {
  title: string;
  items: MissionControlItem[];
  empty: string;
  formatRelativeTime: MissionControlData["formatRelativeTime"];
  onOpenTask: (taskId: string) => void;
}) {
  return (
    <section className="mc-v2-brief-section">
      <div className="mc-v2-brief-section-header">
        <h2>{title}</h2>
        <span>{items.length}</span>
      </div>
      {items.length === 0 ? (
        <div className="mc-v2-empty mc-v2-empty-compact">{empty}</div>
      ) : (
        <div className="mc-v2-brief-list">
          {items.map((item) => (
            <BriefItem
              key={item.id}
              item={item}
              formatRelativeTime={formatRelativeTime}
              onOpenTask={onOpenTask}
            />
          ))}
        </div>
      )}
    </section>
  );
}

/** The shared queue's decisions in this scope, each opening where it is decided. */
function NeedsYouSection({
  items,
  formatRelativeTime,
  onOpen,
}: {
  items: AttentionItem[];
  formatRelativeTime: MissionControlData["formatRelativeTime"];
  onOpen?: (item: AttentionItem) => void;
}) {
  const { t } = useTranslation();
  const shown = items.slice(0, NEEDS_YOU_SHOWN);
  return (
    <section id="mc-v2-needs-you" className="mc-v2-brief-section">
      <div className="mc-v2-brief-section-header">
        <h2>{t("missionControl.overview.needsYou")}</h2>
        <span>{items.length}</span>
      </div>
      {items.length === 0 ? (
        <div className="mc-v2-empty mc-v2-empty-compact">
          {t("missionControl.overview.needsYouEmpty")}
        </div>
      ) : (
        <div className="mc-v2-brief-list">
          {shown.map((item) => (
            <button
              key={item.id}
              type="button"
              className="mc-v2-brief-item attention mc-v2-needs-you-item"
              disabled={!onOpen}
              onClick={() => onOpen?.(item)}
            >
              <div className="mc-v2-brief-item-top">
                <span className="mc-v2-brief-kicker">{item.state}</span>
                <span className="mc-v2-feed-time">{formatRelativeTime(item.createdAt)}</span>
              </div>
              <h3>{item.title}</h3>
              <p>{item.detail ?? item.actor.name}</p>
            </button>
          ))}
          {items.length > shown.length && (
            <p className="mc-v2-runtime-more">
              {t("missionControl.overview.moreInToday", { count: items.length - shown.length })}
            </p>
          )}
        </div>
      )}
    </section>
  );
}

function formatRuntimeQueueValue(
  state: MissionControlData["queueStatusState"],
  running: number,
  waiting: number,
  maxConcurrent: number,
  t: Translator,
): string {
  if (state === "loading") return t("missionControl.overview.queueLoading");
  if (state === "unavailable" || state === "error")
    return t("missionControl.overview.queueUnavailable");
  if (running === 0 && waiting === 0) return t("missionControl.overview.queueAllClear");
  const runningLabel =
    maxConcurrent > 0
      ? t("missionControl.overview.queueRunningMax", { running, max: maxConcurrent })
      : t("missionControl.overview.queueRunning", { running });
  return waiting > 0
    ? t("missionControl.overview.queueWaiting", { runningLabel, waiting })
    : runningLabel;
}

function RuntimeTaskList({
  titleKey,
  numbered,
  taskIds,
  tasks,
  formatRelativeTime,
  onOpenTask,
}: {
  /** Catalog key for the group heading; the numbered marker below keys off `numbered`. */
  titleKey: CatalogStringKey;
  /** The waiting group numbers its tasks; the running group does not. */
  numbered: boolean;
  taskIds: string[];
  tasks: MissionControlData["runtimeRunningTasks"];
  formatRelativeTime: MissionControlData["formatRelativeTime"];
  onOpenTask: (taskId: string) => void;
}) {
  const { t } = useTranslation();
  if (taskIds.length === 0) return null;
  const taskById = new Map(tasks.map((task) => [task.id, task] as const));

  return (
    <div className="mc-v2-runtime-list-group">
      <h3>{t(titleKey)}</h3>
      <div className="mc-v2-runtime-list">
        {taskIds.slice(0, 4).map((taskId, index) => {
          const task = taskById.get(taskId);
          return (
            <button
              key={taskId}
              className="mc-v2-runtime-task"
              onClick={() => {
                if (task) onOpenTask(task.id);
              }}
              disabled={!task}
              title={
                task
                  ? t("missionControl.overview.openTaskDetails")
                  : t("missionControl.overview.taskOutsideFilter")
              }
            >
              <span>
                {numbered ? `${index + 1}. ` : ""}
                {task?.title ||
                  t("missionControl.overview.taskFallback", { id: taskId.slice(0, 8) })}
              </span>
              {task ? (
                <em>{formatRelativeTime(task.updatedAt || task.createdAt)}</em>
              ) : (
                <em>{t("missionControl.overview.outsideScope")}</em>
              )}
            </button>
          );
        })}
      </div>
      {taskIds.length > 4 && (
        <p className="mc-v2-runtime-more">
          {t("missionControl.overview.moreInChatQueue", { count: taskIds.length - 4 })}
        </p>
      )}
    </div>
  );
}

export function MCOverviewTab({ data, onOpenAttention }: MCOverviewTabProps) {
  const { t } = useTranslation();
  const {
    needsYouItems,
    missionControlBrief,
    missionControlItems,
    activeAgentsCount,
    totalTasksInQueue,
    pendingMentionsCount,
    queueStatusState,
    runtimeRunningCount,
    runtimeQueuedCount,
    runtimeQueueTotal,
    runtimeMaxConcurrent,
    runtimeRunningTaskIds,
    runtimeQueuedTaskIds,
    runtimeRunningTasks,
    runtimeQueuedTasks,
    commandCenterReviewQueue,
    formatRelativeTime,
    setActiveTab,
    setDetailPanel,
    loadMissionControlIntelligence,
    selectedWorkspaceId,
  } = data;

  const brief = missionControlBrief;
  const attention =
    brief?.sections.find((section) => section.title === "Needs attention")?.items || [];
  const decisions = brief?.latestDecisions || [];
  const learnings = brief?.learningChanges || [];
  const awareness = brief?.awarenessClusters || [];
  const work = brief?.activeWork || [];
  const reviews = brief?.upcomingReviews || [];

  const openTask = (taskId: string) => setDetailPanel({ kind: "task", taskId });
  const runtimeQueueReady = queueStatusState === "ready";
  const runtimeQueueValue = formatRuntimeQueueValue(
    queueStatusState,
    runtimeRunningCount,
    runtimeQueuedCount,
    runtimeMaxConcurrent,
    t,
  );
  const focusNeedsYou = () => {
    document.getElementById("mc-v2-needs-you")?.scrollIntoView({
      block: "start",
      behavior: scrollBehavior(),
    });
  };
  const focusRuntimeQueue = () => {
    document.getElementById("mc-v2-runtime-queue-card")?.scrollIntoView({
      block: "start",
      behavior: scrollBehavior(),
    });
  };

  return (
    <div className="mc-v2-brief">
      <div className="mc-v2-brief-hero">
        <div>
          <h1>{t("missionControl.overview.title")}</h1>
          <p>
            {brief
              ? t("missionControl.overview.updated", {
                  time: formatRelativeTime(brief.generatedAt),
                })
              : t("missionControl.overview.preparing")}
          </p>
        </div>
        <div className="mc-v2-brief-actions">
          <button
            className="mc-v2-icon-btn"
            onClick={() => void loadMissionControlIntelligence(selectedWorkspaceId)}
          >
            {t("missionControl.overview.refreshBrief")}
          </button>
          <button className="mc-v2-icon-btn" onClick={() => setActiveTab("feed")}>
            {t("missionControl.tabs.evidenceFeed")}
          </button>
        </div>
      </div>

      <div className="mc-v2-brief-metrics">
        <button
          className="mc-v2-brief-metric"
          onClick={focusRuntimeQueue}
          title={t("missionControl.overview.metricGlobalRuntimeTitle")}
        >
          <strong>{runtimeQueueReady ? runtimeQueueTotal : "—"}</strong>
          <span>{t("missionControl.overview.metricGlobalRuntime")}</span>
          <small>{runtimeQueueValue}</small>
        </button>
        {needsYouItems ? (
          <button
            className={briefMetricClass(needsYouItems.length)}
            onClick={focusNeedsYou}
            title={t("missionControl.overview.metricNeedYouTitle")}
          >
            <strong>{needsYouItems.length}</strong>
            <span>{t("missionControl.overview.metricNeedYou")}</span>
          </button>
        ) : (
          <button
            className={briefMetricClass(brief?.attentionCount ?? 0)}
            onClick={() => setActiveTab("feed")}
          >
            <strong>{brief?.attentionCount ?? 0}</strong>
            <span>{t("missionControl.overview.metricNeedAttention")}</span>
          </button>
        )}
        <button
          className="mc-v2-brief-metric"
          onClick={() => setActiveTab("board")}
          title={t("missionControl.common.boardWorkTitle")}
        >
          <strong>{brief?.activeWorkCount ?? totalTasksInQueue}</strong>
          <span>{t("missionControl.overview.metricOpenBoardWork")}</span>
        </button>
        <button className="mc-v2-brief-metric" onClick={() => setActiveTab("intelligence")}>
          <strong>{brief?.learningCount ?? 0}</strong>
          <span>{t("missionControl.overview.metricLearnings")}</span>
        </button>
        <button className="mc-v2-brief-metric" onClick={() => setActiveTab("intelligence")}>
          <strong>{brief?.awarenessCount ?? 0}</strong>
          <span>{t("missionControl.overview.metricAwareness")}</span>
        </button>
        <button className="mc-v2-brief-metric" onClick={() => setActiveTab("feed")}>
          <strong>{brief?.evidenceCount ?? 0}</strong>
          <span>{t("missionControl.overview.metricEvidenceRows")}</span>
        </button>
      </div>

      <div className="mc-v2-brief-system-row">
        <span title={t("missionControl.overview.heartbeatAgentsTitle")}>
          {t("missionControl.overview.heartbeatAgents", { count: activeAgentsCount })}
        </span>
        <span title={t("missionControl.overview.globalRuntimeTitle")}>
          {t("missionControl.overview.globalRuntime", { value: runtimeQueueValue })}
        </span>
        <span>{t("missionControl.overview.pendingMentions", { count: pendingMentionsCount })}</span>
        <span>
          {t("missionControl.overview.outputReviews", { count: commandCenterReviewQueue.length })}
        </span>
        <span>
          {t("missionControl.overview.groupedItems", { count: missionControlItems.length })}
        </span>
      </div>

      <section id="mc-v2-runtime-queue-card" className="mc-v2-runtime-card">
        <div>
          <h2>{t("missionControl.overview.runtimeCardTitle")}</h2>
          <p>
            {queueStatusState === "loading"
              ? t("missionControl.overview.runtimeLoading")
              : queueStatusState === "unavailable" || queueStatusState === "error"
                ? t("missionControl.overview.runtimeUnavailable")
                : runtimeQueueTotal === 0
                  ? t("missionControl.overview.runtimeEmpty")
                  : t("missionControl.overview.runtimeSummary", {
                      running: runtimeRunningCount,
                      waiting: runtimeQueuedCount,
                    })}
          </p>
        </div>
        <div className="mc-v2-runtime-groups">
          <RuntimeTaskList
            titleKey="sidebar.activityLabels.Running"
            numbered={false}
            taskIds={runtimeRunningTaskIds}
            tasks={runtimeRunningTasks}
            formatRelativeTime={formatRelativeTime}
            onOpenTask={openTask}
          />
          <RuntimeTaskList
            titleKey="sidebar.activityLabels.Waiting"
            numbered
            taskIds={runtimeQueuedTaskIds}
            tasks={runtimeQueuedTasks}
            formatRelativeTime={formatRelativeTime}
            onOpenTask={openTask}
          />
        </div>
      </section>

      {runtimeQueueReady && totalTasksInQueue === 0 && runtimeQueueTotal > 0 && (
        <div className="mc-v2-context-empty">
          <strong>{t("missionControl.overview.noBoardWork")}</strong>
          <span>
            {t("missionControl.overview.noBoardWorkDetail", {
              running: runtimeRunningCount,
              waiting: runtimeQueuedCount,
            })}
          </span>
        </div>
      )}

      {runtimeQueueReady &&
        totalTasksInQueue === 0 &&
        runtimeQueueTotal === 0 &&
        activeAgentsCount > 0 && (
          <div className="mc-v2-context-empty">
            <strong>{t("missionControl.overview.idleAgents", { count: activeAgentsCount })}</strong>
            <span>{t("missionControl.overview.idleAgentsDetail")}</span>
          </div>
        )}

      <div className="mc-v2-brief-grid">
        {needsYouItems && (
          <NeedsYouSection
            items={needsYouItems}
            formatRelativeTime={formatRelativeTime}
            onOpen={onOpenAttention}
          />
        )}
        {/* With the queue, decisions live in Needs You; this keeps Mission Control's own flags,
            such as failed runs and blocked work. */}
        <BriefSection
          title={
            needsYouItems
              ? t("missionControl.overview.flagged")
              : t("missionControl.overview.needsAttentionHeading")
          }
          items={attention}
          empty={
            needsYouItems
              ? t("missionControl.overview.flaggedEmpty")
              : t("missionControl.overview.noActionNeeded")
          }
          formatRelativeTime={formatRelativeTime}
          onOpenTask={openTask}
        />
        <BriefSection
          title={t("missionControl.overview.latestDecisions")}
          items={decisions}
          empty={t("missionControl.overview.latestDecisionsEmpty")}
          formatRelativeTime={formatRelativeTime}
          onOpenTask={openTask}
        />
        <BriefSection
          title={t("missionControl.categories.learnings")}
          items={learnings}
          empty={t("missionControl.overview.learningsEmpty")}
          formatRelativeTime={formatRelativeTime}
          onOpenTask={openTask}
        />
        <BriefSection
          title={t("missionControl.categories.awareness")}
          items={awareness}
          empty={t("missionControl.overview.awarenessEmpty")}
          formatRelativeTime={formatRelativeTime}
          onOpenTask={openTask}
        />
        <BriefSection
          title={t("missionControl.overview.activeWork")}
          items={work}
          empty={t("missionControl.overview.activeWorkEmpty")}
          formatRelativeTime={formatRelativeTime}
          onOpenTask={openTask}
        />
        <BriefSection
          title={t("missionControl.overview.upcomingReviews")}
          items={reviews}
          empty={t("missionControl.overview.upcomingReviewsEmpty")}
          formatRelativeTime={formatRelativeTime}
          onOpenTask={openTask}
        />
      </div>
    </div>
  );
}
