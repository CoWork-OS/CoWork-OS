/**
 * What a tool result says about the task's sub-agents. A plan step can list `wait_for_agent` or
 * `get_agent_status` as required, but the tools report on the sub-agent, not on themselves:
 * `wait_for_agent` comes back as unsuccessful while the sub-agent still runs, or when its work is
 * only partly done. The step has asked and was told, and that is all the requirement can mean.
 */

/** Tools that only ask how a sub-agent is doing. They start nothing and change nothing. */
export const SUB_AGENT_CHECK_TOOLS: ReadonlySet<string> = new Set([
  "wait_for_agent",
  "get_agent_status",
]);

export interface SubAgentReport {
  taskId: string;
  title?: string;
  status: string;
  summary?: string;
  error?: string;
  /** The sub-agent has ended, well or badly, so nothing more will come from it. */
  finished: boolean;
}

/** `unknown`: how events of earlier versions recorded the answer "still running". */
const UNFINISHED_STATUSES = new Set([
  "unknown",
  "running",
  "active",
  "waiting",
  "pending",
  "ready",
  "queued",
  "planning",
  "executing",
  "paused",
  "timeout",
]);
/** The task ID was missing or wrong: the answer is about no sub-agent of this task. */
const NO_SUCH_AGENT = /^(?:TASK_ID_REQUIRED|TASK_NOT_FOUND|FORBIDDEN)$/;
const NO_SUCH_AGENT_STATUSES = new Set(["not_found", "forbidden"]);
/** The wait ended before the sub-agent did. A lost call is prefixed with `outcome_unknown: `. */
const WAIT_TIMED_OUT = /(?:^|: )TIMEOUT$/;

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value : undefined;
}

function readRow(row: Any): SubAgentReport[] {
  const taskId = text(row?.task_id);
  const status = text(row?.status) ?? "unknown";
  const error = text(row?.error);
  if (!taskId || NO_SUCH_AGENT_STATUSES.has(status) || NO_SUCH_AGENT.test(error ?? "")) return [];
  return [
    {
      taskId,
      title: text(row.title),
      status,
      summary: text(row.result_summary),
      error,
      finished: !UNFINISHED_STATUSES.has(status) && !WAIT_TIMED_OUT.test(error ?? ""),
    },
  ];
}

/** The sub-agents a tool result tells about. Empty for other tools and for a call that failed. */
export function readSubAgentReports(tool: string, input: Any, result: Any): SubAgentReport[] {
  switch (tool) {
    case "wait_for_agent":
      return readRow(result);
    case "get_agent_status":
      return Array.isArray(result?.agents) ? result.agents.flatMap(readRow) : [];
    case "orchestrate_agents":
      return Array.isArray(result?.results) ? result.results.flatMap(readRow) : [];
    case "spawn_agent": {
      // Only `wait: true` brings the result back, in `result`. A call that started nothing has
      // no task ID.
      const waited =
        input?.wait === true || result?.success === false || text(result?.result) !== undefined;
      const ended = result?.success === false ? "failed" : "completed";
      return readRow({
        ...result,
        status: waited ? (text(result?.status) ?? ended) : "running",
        result_summary: result?.result,
      });
    }
    default:
      return [];
  }
}

/**
 * Whether a call settles a step's required `wait_for_agent` or `get_agent_status`: the step asked
 * after a sub-agent and was told, whatever the answer, or another tool brought back the result of
 * one that has ended.
 */
export function settlesSubAgentCheck(tool: string, input: Any, result: Any): boolean {
  const reports = readSubAgentReports(tool, input, result);
  return SUB_AGENT_CHECK_TOOLS.has(tool)
    ? reports.length > 0
    : reports.some((report) => report.finished);
}

/**
 * Whether a check counts as unsuccessful only because of the sub-agent: it still runs, or it
 * failed or did part of its work. The call itself worked, so it does not count against the tool.
 */
export function isSubAgentNotDone(tool: string, input: Any, result: Any): boolean {
  return (
    result?.success === false &&
    SUB_AGENT_CHECK_TOOLS.has(tool) &&
    settlesSubAgentCheck(tool, input, result)
  );
}

/** Whether a tool result brought back what a sub-agent did, not only how it is doing. */
export function bringsSubAgentResult(tool: string, input: Any, result: Any): boolean {
  return readSubAgentReports(tool, input, result).some(
    ({ summary, status }) => summary !== undefined || status === "completed",
  );
}

/** Whether the check found only sub-agents that ended without any result to go on with. */
export function subAgentLeftNothing(tool: string, input: Any, result: Any): boolean {
  const reports = readSubAgentReports(tool, input, result);
  return reports.length > 0 && reports.every((report) => report.finished && !report.summary);
}
