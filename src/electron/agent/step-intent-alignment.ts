/**
 * Step-intent alignment: asks the model whether plan steps serve the user's task.
 *
 * This is a model judgement because shared words do not measure it: a step such as "Inspect the
 * workspace and its conventions" shares none with most tasks it is right for.
 */

import type { PlanStep } from "../../shared/types";

export interface MisalignedStep {
  stepId: string;
  reason: string;
  replacements: string[];
}

export const STEP_ALIGNMENT_SYSTEM_PROMPT =
  "You check whether the steps of an agent's plan serve the user's task. " +
  "A step is misaligned only when it works on something the task did not ask for, or contradicts the task. " +
  "Inspecting, preparing, testing, fixing and summarizing are normal parts of a task, and a step need not repeat the task's words. " +
  "When in doubt, treat a step as aligned. " +
  'Output ONLY a JSON array with one object per misaligned step: {"id": string, "reason": string, "replacements": string[]}. ' +
  '"replacements" holds 1-3 concrete, executable step descriptions that serve the task instead. ' +
  "Output [] when every step is aligned.";

export function buildStepAlignmentPrompt(
  taskText: string,
  steps: Array<Pick<PlanStep, "id" | "description">>,
  observedText?: string,
): string {
  return [
    `Task:\n${taskText}`,
    `Steps to check:\n${steps.map((step) => JSON.stringify({ id: step.id, description: step.description })).join("\n")}`,
    observedText
      ? `The step has run. Judge the work it did, from this excerpt, against the task. The excerpt is partial, so missing evidence is not drift:\n${observedText}`
      : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** Misaligned steps named in the model's reply. An unreadable reply names none. */
export function parseMisalignedSteps(
  reply: string,
  steps: Array<Pick<PlanStep, "id">>,
): MisalignedStep[] {
  const json = reply.match(/\[[\s\S]*\]/)?.[0];
  if (!json) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const knownIds = new Set(steps.map((step) => step.id));
  return parsed
    .filter((item) => item && typeof item === "object" && knownIds.has(String(item.id)))
    .map((item) => ({
      stepId: String(item.id),
      reason: typeof item.reason === "string" ? item.reason.trim() : "",
      replacements: (Array.isArray(item.replacements) ? item.replacements : [])
        .filter((text: unknown): text is string => typeof text === "string")
        .map((text: string) => text.trim())
        .filter((text: string) => text.length > 8)
        .slice(0, 3),
    }));
}
