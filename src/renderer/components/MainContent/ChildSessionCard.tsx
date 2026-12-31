import { useContext } from "react";
import { ChevronRight } from "lucide-react";
import { taskAgentLabel } from "../../../shared/task-agent-label";
import { useChildSession } from "../../hooks/useChildSession";
import { childSessionStatus } from "./child-sessions";
import { SuggestedTasksContext } from "./suggested-tasks-context";
import "./child-sessions.css";

/** A session started from this conversation: what it is, how it is going, and a way in. */
export function ChildSessionCard({ taskId, title }: { taskId: string; title: string }) {
  // The transcript's way to open another session, shared with the suggested-task cards.
  const context = useContext(SuggestedTasksContext);
  const { task, step, modelKey } = useChildSession(taskId);
  const status = childSessionStatus(task, step);
  const name = task?.title || title;
  const agent = (task && taskAgentLabel(task)) ?? modelKey;
  const model =
    context?.optionsContext.models.find((item) => item.key === agent)?.displayName ?? agent;
  const open = task === null ? undefined : context?.onOpenTask;
  const body = (
    <>
      <span className="child-session-head">
        <span className="child-session-title">{name}</span>
        {model && <span className="child-session-model">{model}</span>}
        <span className={`child-session-dot ${status.tone}`} role="img" aria-label={status.label} />
        {open && (
          <ChevronRight
            className="child-session-chevron"
            size={15}
            strokeWidth={1.75}
            aria-hidden="true"
          />
        )}
      </span>
      <span className={`child-session-line ${status.tone}`}>{status.line}</span>
    </>
  );
  return open ? (
    <button
      type="button"
      className="child-session-card"
      title={`Open ${name}`}
      onClick={() => open(taskId)}
    >
      {body}
    </button>
  ) : (
    <div className="child-session-card">{body}</div>
  );
}
