import type { PlanStep, TaskEvent } from "../../shared/types";
import { isVisualAnalysisTool } from "../../shared/visual-consent";
import { parseVerificationVerdict } from "./runtime/worker-role-registry";

/**
 * A verifier that passed the work and only noted something small. Its own run would otherwise
 * end as partly done, like the run of a task that delivered work with an open issue, and the
 * task that asked for the check would be told that it did not succeed.
 */
export interface WarnedCheck {
  workerRole?: string;
  /** The final answer the verifier gives to the task that asked. */
  answer: string;
  steps: readonly Pick<PlanStep, "status" | "checkFindings">[];
  /** The runtime refused to run one of the checks. */
  hasRefusedCheck: boolean;
  /** This run's tool events, oldest first. */
  events: readonly TaskEvent[];
}

/** The verifier says it did not get to look at something. */
const COULD_NOT_CHECK =
  /\b(?:(?:could|did|was|were)(?:\s+not|n['\u2019]t)|can(?:not|\s+not|['\u2019]t)|unable\s+to|not\s+able\s+to|failed\s+to)\s+(?:be\s+)?(?:access|check|confirm|examin|inspect|load|look|open|read|see|verif|view)\w*\b(?!\s+(?:any\s+|an?\s+)?(?:\w+\s+)?(?:artifact|defect|difference|error|fault|flaw|glitch|issue|mismatch|problem)(?:e?s)?\b)|\b(?:not|never)\s+(?:been\s+)?(?:checked|inspected|opened|verified|viewed)\b/i;

const MINOR_ISSUE_LABEL = "Minor issue: ";
const MAX_LISTED_WARNINGS = 4;

function samePicture(left: string, right: string): boolean {
  const [a, b] = [left, right].map((name) => name.replace(/\\/g, "/").replace(/^(?:\.\/)+/, ""));
  return a === b || a.endsWith(`/${b}`) || b.endsWith(`/${a}`);
}

/**
 * Whether a picture or PDF page the verifier asked to look at was never shown to it. A later
 * look at the same file settles a failed one, also when it names the file by a longer path.
 */
export function hasUnseenPicture(events: readonly TaskEvent[]): boolean {
  const calls = new Map<string, { path: string; pages: string }>();
  let unseen: { path: string; pages: string }[] = [];
  // A refused call can end before it is recorded as a call, so nothing says what it was for.
  let refusedLook = false;
  for (const event of events) {
    const payload = event.payload ?? {};
    if (!isVisualAnalysisTool(payload.tool)) continue;
    const type = event.legacyType ?? event.type;
    const id = String(payload.toolUseId ?? "");
    if (type === "tool_call") {
      const look = {
        path: String(payload.input?.path ?? "").trim(),
        pages: String(payload.input?.pages ?? ""),
      };
      calls.set(id, look);
      unseen.push(look);
    } else if (type === "tool_error" && !calls.has(id)) {
      refusedLook = true;
    } else if (type === "tool_result" && payload.result && payload.result.success !== false) {
      const seen = calls.get(id);
      if (!seen) continue;
      unseen = unseen.filter(
        (look) => look.pages !== seen.pages || !samePicture(look.path, seen.path),
      );
    }
  }
  return refusedLook || unseen.length > 0;
}

/**
 * Whether the check passed although one of its steps noted a non-blocking issue: the verifier
 * states PASS, every step of the check ran, and nothing says that it could not look at
 * something. In doubt the run stays partly done, and its report still reaches the parent.
 */
export function isWarnedPass(check: WarnedCheck): boolean {
  if (check.workerRole !== "verifier" || check.hasRefusedCheck) return false;
  if (parseVerificationVerdict(check.answer) !== "PASS") return false;
  if (!check.steps.length || check.steps.some((step) => step.status !== "completed")) return false;
  const statements = [check.answer, ...check.steps.map((step) => step.checkFindings ?? "")];
  return !statements.some((text) => COULD_NOT_CHECK.test(text)) && !hasUnseenPicture(check.events);
}

/** What the steps of a passed check noted, one line each, for the summary the parent reads. */
export function listCheckWarnings(steps: readonly Pick<PlanStep, "checkFindings">[]): string[] {
  return steps
    .map((step) => step.checkFindings ?? "")
    .filter((findings) => findings.startsWith(MINOR_ISSUE_LABEL))
    .map((findings) => findings.slice(MINOR_ISSUE_LABEL.length))
    .slice(0, MAX_LISTED_WARNINGS);
}
