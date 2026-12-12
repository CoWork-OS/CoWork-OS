import { classifyRunOutcome } from "../../../shared/run-outcome";
import type { Task } from "../../../shared/types";

export function isTurnThisIntoRoutinePrompt(value: string): boolean {
  const normalized = value.trim().toLowerCase().replace(/\s+/g, " ");
  return /^(please\s+)?(turn|make|convert)\s+(this|that|it)\s+into\s+(a\s+)?routine[.!?]?$/.test(
    normalized,
  );
}

export function taskCanBecomeRoutineFromFollowUp(task: Task | null | undefined): boolean {
  return !!task && classifyRunOutcome(task).canAdvance;
}
