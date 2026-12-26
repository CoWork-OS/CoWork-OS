/**
 * What the tools and sub-agents of a run returned, kept short, for the checks that decide how the
 * run ended. Only recorded results go in here, never what the agent says about them.
 *
 * The text comes from files, pages and other machines, so readers must treat it as untrusted data.
 */

import { readSubAgentReports, SUB_AGENT_CHECK_TOOLS } from "./sub-agent-reports";
import { canonicalizeToolName } from "./tool-semantics";
import type { OutcomeReviewToolResult } from "./outcome-review";

/** Look-ups and bookkeeping say nothing about the result, and would crowd out what does. */
const LEFT_OUT_OF_REVIEW: ReadonlySet<string> = new Set([
  // Listed with the commands of the run.
  "run_command",
  "get_file_info",
  "glob",
  "grep",
  "list_directory",
  "list_directory_with_sizes",
  "read_file",
  "read_files",
  "revise_plan",
  "scratchpad_read",
  "scratchpad_write",
  "search_files",
  "Skill",
  "task_list_create",
  "task_list_list",
  "task_list_update",
  "tool_search",
]);

const STARTS_SUB_AGENTS: ReadonlySet<string> = new Set(["spawn_agent", "orchestrate_agents"]);

/** Repeats the outcome, names the model, or holds bytes. */
const SKIPPED_FIELDS: ReadonlySet<string> = new Set([
  "success",
  "content_base64",
  "base64",
  "model",
  "preview_id",
  "provenance",
  "provider",
]);

const MAX_KEPT = 80;
const MAX_CALL_CHARS = 200;
const MAX_FIELD_CHARS = 300;
const MAX_RESULT_CHARS = 400;
const MAX_REPORT_CHARS = 700;
const MAX_FIELDS = 12;
const MAX_DEPTH = 3;

/** Keeps both ends: a report opens with its finding, a log closes with its result. */
function shorten(text: string, maxChars: number): string {
  const value = text.replace(/\s+/g, " ").trim();
  if (value.length <= maxChars) return value;
  const head = Math.ceil(maxChars * 0.6);
  return `${value.slice(0, head).trimEnd()} … ${value.slice(value.length - (maxChars - head)).trimStart()}`;
}

function describeFields(value: unknown, name: string, depth: number, fields: string[]): void {
  if (fields.length >= MAX_FIELDS || value === null || value === undefined) return;
  if (typeof value === "object") {
    if (depth >= MAX_DEPTH) return;
    for (const [key, entry] of Object.entries(value)) {
      if (SKIPPED_FIELDS.has(key)) continue;
      // Entries of a list go by the name of the list.
      describeFields(entry, Array.isArray(value) ? name : key, depth + 1, fields);
    }
    return;
  }
  const text = String(value).trim();
  // Encoded files say nothing to a reader.
  if (!text || /^data:[^\s,]*,/.test(text) || /^[A-Za-z0-9+/=]{200,}$/.test(text)) return;
  const short = shorten(text, MAX_FIELD_CHARS);
  fields.push(name ? `${name}: ${short}` : short);
}

function describe(value: unknown, maxChars: number): string {
  const fields: string[] = [];
  describeFields(value, "", 0, fields);
  return shorten(fields.join("; "), maxChars);
}

interface KeptResult extends OutcomeReviewToolResult {
  runId: string;
  key: string;
}

export class RunToolOutcomes {
  private kept: KeptResult[] = [];
  private readonly succeeded = new Set<string>();

  record(call: {
    runId: string;
    stepId: string;
    tool: string;
    input: unknown;
    result: unknown;
    succeeded: boolean;
  }): void {
    const { runId, stepId, result } = call;
    const tool = canonicalizeToolName(call.tool);
    const reports = readSubAgentReports(tool, call.input, result);
    for (const report of reports) {
      if (report.status === "completed") this.succeeded.add(`${runId}|${stepId}|sub-agent`);
      this.keep({
        runId,
        stepId,
        key: `sub-agent|${report.taskId}`,
        tool: "sub-agent",
        outcome: report.finished ? report.status : "still running",
        call: shorten(report.title ?? report.taskId, MAX_CALL_CHARS),
        result: shorten([report.summary, report.error].filter(Boolean).join(" "), MAX_REPORT_CHARS),
      });
    }
    const succeeded =
      call.succeeded && typeof (result as { error?: unknown } | null)?.error !== "string";
    if (succeeded) this.succeeded.add(`${runId}|${stepId}|${tool}`);
    if (reports.length > 0 || LEFT_OUT_OF_REVIEW.has(tool)) return;
    const input = describe(call.input, MAX_CALL_CHARS);
    this.keep({
      runId,
      stepId,
      key: `${tool}|${JSON.stringify(call.input ?? null)}`,
      tool,
      outcome: succeeded ? "succeeded" : "failed",
      call: input,
      result: describe(result, MAX_RESULT_CHARS),
    });
  }

  /** The result of a sub-agent that arrived as an event instead of through a tool. */
  recordSubAgentMessage(runId: string, stepId: string, handle: string, message: string): void {
    this.keep({
      runId,
      stepId,
      key: `sub-agent|${handle}`,
      tool: "sub-agent",
      outcome: "reported",
      call: "",
      result: shorten(message, MAX_REPORT_CHARS),
    });
  }

  /** Whether the step called this tool with success; for a sub-agent tool, whether one finished its work. */
  succeededIn(runId: string, stepId: string, tool: string): boolean {
    const name = canonicalizeToolName(tool);
    const needed =
      STARTS_SUB_AGENTS.has(name) || SUB_AGENT_CHECK_TOOLS.has(name) ? "sub-agent" : name;
    return this.succeeded.has(`${runId}|${stepId}|${needed}`);
  }

  /** The results of the run, oldest first. A repeated call shows only its latest result. */
  forReview(runId: string): OutcomeReviewToolResult[] {
    return this.kept
      .filter((entry) => entry.runId === runId)
      .map(({ stepId, tool, outcome, call, result }) => ({ stepId, tool, outcome, call, result }));
  }

  private keep(entry: KeptResult): void {
    const isSame = (other: KeptResult) => other.runId === entry.runId && other.key === entry.key;
    const earlier = this.kept.find(isSame);
    // Asking again after a finished sub-agent can come back without its report.
    if (entry.tool === "sub-agent" && !entry.result && earlier?.result) return;
    this.kept = [...this.kept.filter((other) => !isSame(other)), entry].slice(-MAX_KEPT);
  }
}
