import { ChevronDown, ChevronRight } from "lucide-react";
import type { StepRun } from "../MainContent/step-run-fold";
import { ACTIVITY_ICON_STROKE, ACTIVITY_ICONS, activityIconKindForLabel } from "./activity-icons";
import "./step-run-line.css";

/** A run of steps as one line: the newest step, and how many there are. Opens to all of them. */
export function StepRunLine({ run, onToggle }: { run: StepRun; onToggle: () => void }) {
  const { icon: StepIcon } = ACTIVITY_ICONS[activityIconKindForLabel(run.label)];
  const Chevron = run.expanded ? ChevronDown : ChevronRight;
  const count = `${run.steps} steps`;
  return (
    <div className="step-run">
      <button
        type="button"
        className="step-run-line"
        onClick={onToggle}
        aria-expanded={run.expanded}
        title={run.expanded ? "Show only the newest step" : `${run.label}\nShow all ${count}`}
      >
        {run.expanded ? (
          <span className="step-run-label">{count}</span>
        ) : (
          <>
            <StepIcon size={15} strokeWidth={ACTIVITY_ICON_STROKE} aria-hidden="true" />
            <span className={`step-run-label${run.isRunning ? " work-sweep" : ""}`}>
              {run.label}
            </span>
            <span className="step-run-count">{count}</span>
          </>
        )}
        <Chevron size={14} strokeWidth={2} aria-hidden="true" />
      </button>
    </div>
  );
}
