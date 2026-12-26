/** Shown for a `wait_for_agent` call that ended before the sub-agent did. */
export const SUB_AGENT_STILL_RUNNING_LABEL = "Sub-agent still running";

/**
 * Whether `wait_for_agent` answered that the sub-agent is still at work. The call did what it was
 * asked, so it is no failure; the sub-agent has not finished, so it is no result either. Reads the
 * tool's own answer and the one recorded for the model. The tool name comes from the host (a
 * connector's tools start with `mcp_`), so no connector can claim this.
 */
export function isSubAgentStillRunning(toolName: string | undefined, result: unknown): boolean {
  if (toolName !== "wait_for_agent" || !result || typeof result !== "object") return false;
  const answer = result as Record<string, unknown>;
  return (
    answer.status === "running" &&
    typeof answer.task_id === "string" &&
    answer.task_id.trim() !== "" &&
    !answer.error &&
    // Marked unsuccessful only by the record of a pending call.
    (answer.success === true || answer.pending === true)
  );
}
