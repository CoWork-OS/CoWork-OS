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

/** Records of the looks a verifier asked for. */
export const PICTURE_LOOK_EVENT_TYPES = ["tool_call", "tool_result", "tool_error", "tool_blocked"];
/** `reason` of the `tool_blocked` record of a look that got no consent on a card. */
export const PICTURE_LOOK_REFUSED = "picture_look_refused";

/** Blocked because the same look was asked for before, so that look's outcome counts. */
const REPEATED_LOOK_REASONS = new Set(["duplicate_call", "loop_critical_threshold"]);

/**
 * Whether a picture or PDF page the verifier asked to look at was never shown to it. A later
 * look at the same file settles a failed one, also when it names the file by a longer path.
 *
 * One look is recorded twice: by the runtime, with the call's ID, input and result, and in
 * between by the tool itself (`VisionTools`), without any of them. Only the runtime's records
 * say which look they belong to, so only they count. It gives each error an ID, also one for a
 * call it never recorded (`enrichToolEventPayload`).
 */
export function hasUnseenPicture(events: readonly TaskEvent[]): boolean {
  const calls = new Map<string, { path: string; pages: string }>();
  let unseen: { path: string; pages: string }[] = [];
  // A call refused before it was recorded as one: nothing says which file it was for.
  let refusedLook = false;
  for (const event of events) {
    const payload = event.payload ?? {};
    if (!isVisualAnalysisTool(payload.tool)) continue;
    const type = event.legacyType ?? event.type;
    const id = String(payload.toolUseId ?? "");
    if ((type === "tool_call" && id) || payload.reason === PICTURE_LOOK_REFUSED) {
      const look = {
        path: String(payload.input?.path ?? "").trim(),
        pages: String(payload.input?.pages ?? ""),
      };
      if (id) calls.set(id, look);
      unseen.push(look);
    } else if (type === "tool_error" && id && !calls.has(id)) {
      refusedLook = true;
    } else if (type === "tool_blocked") {
      refusedLook ||= !REPEATED_LOOK_REASONS.has(payload.reason);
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
