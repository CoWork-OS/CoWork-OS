import {
  describeSessionHeaderAgents,
  formatSessionHeaderAgentCount,
  type SessionHeaderStatus as SessionHeaderStatusModel,
} from "../../utils/session-header-status";
import "./session-header-status.css";

/**
 * The quiet line beside a session's title: its state and how many subagents it started.
 * The count opens the subagents in the side panel when that is available.
 */
export function SessionHeaderStatus({
  status,
  onViewSubAgents,
}: {
  status: SessionHeaderStatusModel | null;
  onViewSubAgents?: () => void;
}) {
  if (!status) return null;
  const { state, agents } = status;
  const count = agents ? formatSessionHeaderAgentCount(agents.total) : null;
  return (
    <span className="main-header-status" data-testid="session-header-status">
      {state && (
        <span
          className={`main-header-status-state${state.needsYou ? " needs-you" : ""}`}
          title={state.label}
        >
          {state.label}
        </span>
      )}
      {state && agents && (
        <span className="main-header-status-sep" aria-hidden="true">
          ·
        </span>
      )}
      {agents &&
        (onViewSubAgents ? (
          <button
            type="button"
            className="main-header-status-agents"
            onClick={onViewSubAgents}
            title={describeSessionHeaderAgents(agents)}
            aria-label={describeSessionHeaderAgents(agents)}
          >
            {count}
          </button>
        ) : (
          <span className="main-header-status-agents" title={describeSessionHeaderAgents(agents)}>
            {count}
          </span>
        ))}
    </span>
  );
}
