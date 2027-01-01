import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  CirclePause,
  FileText,
  ListChecks,
  Loader2,
} from "lucide-react";
import { BotIcon } from "./BotGlyph";

import type {
  ActivityGroupViewModel,
  TaskImpactMetric,
  TaskStatusStripViewModel,
} from "../../shared/types";
import { failureReasonForDisplay } from "../../shared/error-diagnosis";
import { NoticeLayout, NoticeMessage, type NoticeTone } from "./TaskNotice/TaskNotice";
import { LivePlan } from "./LivePlan";
import { NEEDS_INPUT_LABEL, NeedsInputStatus } from "./NeedsInputStatus";
import { TaskStatusPlanStepDescription } from "./TaskStatusPlanStepDescription";
import { formatTaskImpactMetric } from "../utils/task-impact-metrics";
import { namedActivityLabel } from "../utils/task-status-projection";
import type { FileInfo } from "../utils/task-event-derived";
import { artifactTabLabels } from "../utils/artifact-tabs";
import { incrementRendererPerfCounter } from "../utils/renderer-perf";
import type { LivePlanItem, LivePlanModel } from "../utils/live-plan";

export { TaskStatusPlanStepDescription };

export interface TaskStatusNotice {
  tone: NoticeTone;
  icon?: ReactNode;
  message: ReactNode;
}

interface TaskStatusStripProps {
  model: TaskStatusStripViewModel;
  activityGroups: ActivityGroupViewModel[];
  outcomeMetrics: TaskImpactMetric[];
  replay?: boolean;
  telemetryEnabled?: boolean;
  onOpenOutput?: (path?: string) => void;
  /** Skip Outputs when the right panel's Files section already lists them. */
  hideOutputs?: boolean;
  /** Only host files that are still available after undo and export checks. */
  availableFiles?: readonly FileInfo[];
  markdownComponents?: unknown;
  /** Optional identity shown before the status label (calm theme agent). */
  leading?: ReactNode;
  /** Controls shown at the strip's right edge; kept outside the toggle button. */
  actions?: ReactNode;
  /** Something to tell the person about this state. The strip then becomes a card that says it. */
  notice?: TaskStatusNotice;
  /** The running task's plan, listed above the strip until the task ends. */
  livePlan?: LivePlanModel | null;
  /** Identifies the task, so a plan only folds away within the task that ran it. */
  livePlanScopeKey?: string;
  /** Sub-agents working right now; the live plan lists them under the current step. */
  workingSubAgents?: number;
  onViewSubAgents?: () => void;
  /** A question or approval card is open under the strip, whatever the run itself is doing. */
  asking?: boolean;
  /** The open card is an approval that says by itself that the task waits. */
  approvalCardOpen?: boolean;
  /** The conversation is at its newest line, which says what happens now. */
  liveLineInView?: boolean;
}

function StatusIcon({ model, still }: { model: TaskStatusStripViewModel; still: boolean }) {
  // The plan's current step already turns; a second spinner under it would only add motion.
  if (model.state === "working" && still) {
    return <ListChecks className="task-status-strip-icon is-still" aria-hidden="true" />;
  }
  if (model.state === "working") {
    return <Loader2 className="task-status-strip-icon spinning" aria-hidden="true" />;
  }
  if (model.state === "completed" && model.tone === "success") {
    return <CheckCircle2 className="task-status-strip-icon" aria-hidden="true" />;
  }
  if (model.state === "paused") {
    return <CirclePause className="task-status-strip-icon" aria-hidden="true" />;
  }
  return <AlertCircle className="task-status-strip-icon" aria-hidden="true" />;
}

/** Whether a line says the same as a plan item, also when the line is cut short with "...". */
function repeatsLabel(line: string, label: string): boolean {
  const plain = (text: string) => text.replace(/[*`]/g, "").trim();
  const start = plain(line).replace(/(?:\.{3}|…)$/, "");
  return start === plain(line) ? start === plain(label) : plain(label).startsWith(start.trim());
}

// A failure is left out: its card is an alert, which screen readers announce themselves.
function shouldAnnounce(model: TaskStatusStripViewModel): boolean {
  return (
    model.state !== "failed" &&
    (model.state === "waiting_for_approval" ||
      model.state === "waiting_for_input" ||
      model.state === "completed" ||
      model.activeStepOrdinal !== undefined)
  );
}

/** Strip action that jumps to the right panel's Subagents section while that panel is closed. */
export function SubAgentsStripButton({ count, onOpen }: { count: number; onOpen: () => void }) {
  return (
    <button
      type="button"
      className="build-strip-preview"
      onClick={onOpen}
      title="Show the sub agents in the side panel"
    >
      <BotIcon size={12} aria-hidden="true" />
      {count === 1 ? "Agent" : "Agents"}
      <span className="build-strip-count">{count}</span>
    </button>
  );
}

export function TaskStatusStrip({
  model,
  activityGroups,
  outcomeMetrics,
  replay = false,
  telemetryEnabled = false,
  onOpenOutput,
  hideOutputs = false,
  availableFiles,
  markdownComponents,
  leading,
  actions,
  livePlan = null,
  livePlanScopeKey = "",
  workingSubAgents = 0,
  onViewSubAgents,
  notice,
  asking = false,
  approvalCardOpen = false,
  liveLineInView = false,
}: TaskStatusStripProps) {
  const [open, setOpen] = useState(false);
  const outputLabels = useMemo(() => {
    if (!open || hideOutputs || !availableFiles) return null;
    return artifactTabLabels(availableFiles.filter((file) => file.action !== "deleted"));
  }, [open, hideOutputs, availableFiles]);
  const [announcement, setAnnouncement] = useState("");
  const stripRef = useRef<HTMLButtonElement>(null);
  const announcementTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const announcementSignature = `${model.state}:${model.activeStepId ?? "none"}:${model.primaryLabel}`;
  // Phase labels can change on every tool event. Keep the live region scoped to
  // step/state transitions and actionable blocking details.
  const announcementDetail =
    model.blockingLabel || (model.tone === "warning" ? model.phaseLabel : "") || "";
  const announceable = shouldAnnounce(model);

  useEffect(() => {
    if (replay || !announceable) {
      setAnnouncement("");
      return;
    }
    if (announcementTimerRef.current) clearTimeout(announcementTimerRef.current);
    announcementTimerRef.current = setTimeout(() => {
      setAnnouncement([model.primaryLabel, announcementDetail].filter(Boolean).join(", "));
    }, 900);
    return () => {
      if (announcementTimerRef.current) clearTimeout(announcementTimerRef.current);
    };
  }, [announceable, announcementDetail, announcementSignature, replay]);

  useEffect(() => {
    if (!model.visible) setOpen(false);
  }, [model.visible]);

  const groupsByPlanStep = useMemo(() => {
    const groups = new Map<string, ActivityGroupViewModel>();
    for (const group of activityGroups) {
      if (group.planStepId) groups.set(group.planStepId, group);
    }
    return groups;
  }, [activityGroups]);

  const getLivePlanTarget = useCallback(
    (item: LivePlanItem) =>
      item.planStepId ? groupsByPlanStep.get(item.planStepId)?.id : undefined,
    [groupsByPlanStep],
  );
  const scrollToLivePlanTarget = useCallback(
    (groupId: string) => {
      document
        .getElementById(`activity-group-${groupId}`)
        ?.scrollIntoView({ block: "center", behavior: replay ? "auto" : "smooth" });
    },
    [replay],
  );

  const scrollToGroup = (groupId: string | undefined) => {
    if (!groupId) return;
    const element = document.getElementById(`activity-group-${groupId}`);
    element?.scrollIntoView({ block: "center", behavior: replay ? "auto" : "smooth" });
    incrementRendererPerfCounter("task-status-strip.drawer_closed", telemetryEnabled);
    setOpen(false);
  };

  const handleDrawerKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    incrementRendererPerfCounter("task-status-strip.drawer_closed", telemetryEnabled);
    setOpen(false);
    stripRef.current?.focus();
  };

  if (!model.visible) return null;
  const needsInput =
    asking || model.state === "waiting_for_input" || model.state === "waiting_for_approval";
  const failed = model.state === "failed";
  const card: TaskStatusNotice | undefined =
    notice ??
    (failed
      ? {
          tone: "danger",
          message: (
            <NoticeMessage
              title={model.primaryLabel}
              detail={model.phaseLabel}
              reason={failureReasonForDisplay(model.failureLabel ?? "")}
              role="alert"
            />
          ),
        }
      : undefined);
  // Only a screen reader is told then: whoever sees the window reads it right above or below.
  const saidElsewhere =
    !card && !leading && !actions && (approvalCardOpen || Boolean(model.saidByConversation));
  const announcer = (
    <span className="sr-only" aria-live="polite" aria-atomic="true">
      {announcement}
    </span>
  );
  if (saidElsewhere && !livePlan) return announcer;
  // The card shows a short message in full, so only a cut or reworded one is worth repeating.
  const failureText = failed ? (model.failureLabel ?? "") : "";
  const showFailureText =
    failureText.length > 100 || failureText !== failureReasonForDisplay(failureText);
  // The live plan above already lists the planner's steps.
  const showPlan = model.planSteps.length > 0 && livePlan?.source !== "plan";
  const latestActivity =
    model.nowLabel ?? namedActivityLabel(activityGroups.at(-1)?.latestActivityLabel);
  const hasOutputs = !hideOutputs && availableFiles?.some((file) => file.action !== "deleted");
  const hasDetails = Boolean(
    showFailureText ||
    model.verificationLabel ||
    model.blockingLabel ||
    showPlan ||
    latestActivity ||
    outcomeMetrics.length ||
    hasOutputs,
  );
  // Each thing is said in one place. The plan above names the step, and the conversation ends with
  // what happens now, so the line repeats that only for someone who has scrolled away from it.
  const currentPlanItem = livePlan?.items.find((item) => item.id === livePlan.activeId);
  const saysNow = Boolean(model.nowLabel) && model.phaseLabel === model.nowLabel;
  const phaseShownElsewhere = Boolean(
    model.phaseLabel &&
    ((saysNow && liveLineInView) ||
      (currentPlanItem && repeatsLabel(model.phaseLabel, currentPlanItem.label))),
  );
  // A narrow window has room for one of the two, and what goes on now says more than a count.
  const nowFirst = saysNow && !phaseShownElsewhere;
  // Two counts leave no room for a label, and what goes on now says more than the second one.
  const metricSlots =
    model.state === "working" && model.phaseLabel && !phaseShownElsewhere
      ? model.compactMetricSlots.slice(0, 1)
      : model.compactMetricSlots;
  const stripContent = (
    <>
      {leading}
      {needsInput ? (
        <NeedsInputStatus
          label={model.state === "waiting_for_approval" ? model.primaryLabel : NEEDS_INPUT_LABEL}
        />
      ) : (
        <>
          <StatusIcon model={model} still={Boolean(currentPlanItem)} />
          <strong className="task-status-strip-primary">{model.primaryLabel}</strong>
        </>
      )}
      {model.hasUnreadActivity && (model.newActivityCount ?? 0) > 0 && (
        <span
          className="task-status-strip-unread"
          aria-label={`${model.newActivityCount} new activities`}
        >
          {model.newActivityCount} new
        </span>
      )}
      {/* While the task waits, the card says what is asked; the rest stays in the drawer. */}
      {!needsInput && nowFirst && (
        <span className="task-status-strip-phase phase-1">{model.phaseLabel}</span>
      )}
      {!needsInput &&
        metricSlots.map((slot, index) => (
          <span
            key={slot.id}
            className={`task-status-strip-metric metric-${index + (nowFirst ? 2 : 1)}`}
          >
            {slot.label}
          </span>
        ))}
      {!needsInput &&
        !nowFirst &&
        metricSlots.length < 2 &&
        model.phaseLabel &&
        !phaseShownElsewhere && (
          <span className={`task-status-strip-phase phase-${metricSlots.length + 1}`}>
            {model.phaseLabel}
          </span>
        )}
    </>
  );
  const toggleDrawer = () => {
    const next = !open;
    incrementRendererPerfCounter(
      `task-status-strip.drawer_${next ? "opened" : "closed"}`,
      telemetryEnabled,
    );
    setOpen(next);
  };
  return (
    <div
      className={`task-status-strip-shell tone-${model.tone}${card ? " task-notice-card" : ""}`}
      onKeyDown={handleDrawerKeyDown}
    >
      {announcer}
      <LivePlan
        plan={livePlan}
        scopeKey={livePlanScopeKey}
        replay={replay}
        markdownComponents={markdownComponents}
        getItemTarget={getLivePlanTarget}
        onSelectTarget={scrollToLivePlanTarget}
        workingSubAgents={workingSubAgents}
        onViewSubAgents={onViewSubAgents}
      />
      {card && (
        <NoticeLayout
          tone={card.tone}
          icon={card.icon}
          side={
            <>
              {leading}
              {actions}
              {hasDetails && (
                <button
                  ref={stripRef}
                  type="button"
                  className="task-notice-toggle"
                  aria-expanded={open}
                  aria-controls="task-status-drawer"
                  onClick={toggleDrawer}
                >
                  Details
                  <ChevronDown size={14} aria-hidden="true" />
                </button>
              )}
            </>
          }
        >
          {card.message}
        </NoticeLayout>
      )}
      {open && hasDetails && !saidElsewhere && (
        <div id="task-status-drawer" className="task-status-drawer">
          {showFailureText && (
            <section className="task-status-drawer-section" aria-labelledby="task-status-error">
              <h3 id="task-status-error">Error message</h3>
              <p className="task-notice-raw">{failureText}</p>
            </section>
          )}
          {/* Not the state itself: the line or the card already says it. A narrow window hides the
              line's second part, so what no section below repeats is said here. */}
          {!card &&
            !needsInput &&
            model.phaseLabel &&
            !phaseShownElsewhere &&
            model.phaseLabel !== latestActivity && (
              <p className="task-status-phase">{model.phaseLabel}</p>
            )}
          {model.verificationLabel && (
            <p className="task-status-verification">{model.verificationLabel}</p>
          )}

          {model.blockingLabel && (
            <div className="task-status-blocking" role="status">
              <AlertCircle size={15} aria-hidden="true" />
              <span>{model.blockingLabel}</span>
            </div>
          )}

          {showPlan && (
            <section className="task-status-drawer-section" aria-labelledby="task-status-plan">
              <h3 id="task-status-plan">Plan</h3>
              <ol className="task-status-plan-list">
                {model.planSteps.map((step, index) => {
                  const group = groupsByPlanStep.get(step.id);
                  return (
                    <li key={step.id} className={`status-${step.status}`}>
                      <button
                        type="button"
                        onClick={() => scrollToGroup(group?.id)}
                        disabled={!group}
                        aria-current={step.id === model.activeStepId ? "step" : undefined}
                      >
                        <span className="task-status-step-index">{index + 1}</span>
                        <TaskStatusPlanStepDescription
                          description={step.description}
                          markdownComponents={markdownComponents}
                        />
                        <span className="task-status-step-state">
                          {step.status.replace("_", " ")}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ol>
            </section>
          )}

          {latestActivity && (
            <section className="task-status-drawer-section" aria-labelledby="task-status-activity">
              <h3 id="task-status-activity">Latest activity</h3>
              <button
                type="button"
                className="task-status-latest-activity"
                onClick={() => scrollToGroup(activityGroups.at(-1)?.id)}
                disabled={activityGroups.length === 0}
              >
                <span>{latestActivity}</span>
                <span>{model.nowLabel ? "running" : activityGroups.at(-1)?.status}</span>
              </button>
            </section>
          )}

          {outcomeMetrics.length > 0 && (
            <section className="task-status-drawer-section" aria-labelledby="task-status-impact">
              <h3 id="task-status-impact">Impact</h3>
              <div className="task-status-impact-grid">
                {outcomeMetrics.map((metric) => (
                  <span key={metric.id}>{formatTaskImpactMetric(metric)}</span>
                ))}
              </div>
            </section>
          )}

          {outputLabels && outputLabels.size > 0 && (
            <section className="task-status-drawer-section" aria-labelledby="task-status-outputs">
              <h3 id="task-status-outputs">Outputs</h3>
              <div className="task-status-output-list">
                {Array.from(outputLabels, ([path, label]) => (
                  <button
                    type="button"
                    key={path}
                    title={path}
                    onClick={() => {
                      setOpen(false);
                      onOpenOutput?.(path);
                    }}
                  >
                    <FileText size={14} aria-hidden="true" />
                    <span>{label}</span>
                  </button>
                ))}
              </div>
            </section>
          )}
        </div>
      )}

      {!card && !saidElsewhere && (
        <div className="task-status-strip-row">
          {hasDetails ? (
            <button
              ref={stripRef}
              type="button"
              className="task-status-strip"
              aria-expanded={open}
              aria-controls="task-status-drawer"
              onClick={toggleDrawer}
            >
              {stripContent}
            </button>
          ) : (
            <div className="task-status-strip">{stripContent}</div>
          )}
          {actions && <div className="task-status-strip-actions">{actions}</div>}
          {hasDetails && <ChevronDown className="task-status-strip-chevron" aria-hidden="true" />}
        </div>
      )}
    </div>
  );
}
