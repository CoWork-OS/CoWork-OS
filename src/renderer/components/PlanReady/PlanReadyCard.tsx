import { useState } from "react";
import { getInteractionModeSelection, isPlanMode } from "../../../shared/interaction-mode";
import type { Task } from "../../../shared/types";
import { plainError } from "../PullRequestFollowUp/PullRequestWatchControl";
import { NoticeActions, NoticeMessage } from "../TaskNotice/TaskNotice";

/** Sent as the person's own message, in Do. */
export const START_PLANNED_WORK = "Go ahead and implement the plan.";

/** The person chose Plan for this session, and its last turn ended as it should. */
export const waitsForGoAhead = (task: Task): boolean =>
  isPlanMode(getInteractionModeSelection(task.agentConfig)) &&
  task.status === "completed" &&
  (!task.terminalStatus || task.terminalStatus === "ok");

/** A planned session does nothing by itself: this is the go-ahead. Typing changes the plan. */
export function PlanReadyCard({ onStart }: { onStart: () => Promise<boolean> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const start = async () => {
    setBusy(true);
    setError("");
    try {
      if (!(await onStart())) throw new Error("The work did not start. Try again.");
    } catch (reason) {
      setError(plainError(reason, "The work did not start. Try again."));
    } finally {
      setBusy(false);
    }
  };
  return (
    <NoticeMessage
      title="Start when the plan is right"
      detail="Until then this session only plans. Write below what to change in the plan."
      reason={error || undefined}
      role={error ? "alert" : undefined}
      label="Plan"
    >
      <NoticeActions>
        <button
          type="button"
          className="notice-btn primary"
          disabled={busy}
          onClick={() => void start()}
        >
          Start the work
        </button>
      </NoticeActions>
    </NoticeMessage>
  );
}
