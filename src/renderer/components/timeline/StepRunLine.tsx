import { ChevronDown, ChevronRight } from "lucide-react";
import type { StepRun } from "../MainContent/step-run-fold";
import { ACTIVITY_ICON_STROKE, ACTIVITY_ICONS, activityIconKindForLabel } from "./activity-icons";
import "./step-run-line.css";

/** A run of steps as one line: what they did, or the newest one while they go on. Opens to all. */
export function StepRunLine({ run, onToggle }: { run: StepRun; onToggle: () => void }) {
  const { icon: StepIcon } = ACTIVITY_ICONS[run.icon ?? activityIconKindForLabel(run.label)];
  const Chevron = run.expanded ? ChevronDown : ChevronRight;
  const count = `${run.steps} steps`;
  return (
    <div className="step-run">
      <button
        type="button"
        className="step-run-line"
        onClick={onToggle}
        aria-expanded={run.expanded}
        title={run.expanded ? "Hide the steps" : `${run.label}\nShow all ${count}`}
      >
        {run.expanded && run.namesNewest ? (
          <span className="step-run-label">{count}</span>
        ) : (
          <>
            <StepIcon strokeWidth={ACTIVITY_ICON_STROKE} aria-hidden="true" />
            <span className={`step-run-label${run.isRunning ? " work-sweep" : ""}`}>
              {run.label}
            </span>
            {run.namesNewest && <span className="step-run-count">{count}</span>}
          </>
        )}
        <Chevron className="step-run-chevron" strokeWidth={2} aria-hidden="true" />
      </button>
    </div>
  );
}
