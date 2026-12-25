import type { PlanStep } from "../../shared/types";

/** The facts about a step that whoever writes the plan states, instead of code guessing them. */
export type PlanStepFields = Pick<PlanStep, "kind" | "outputs" | "requiredTools">;
export type NewPlanStep = { description: string } & PlanStepFields;

const MAX_LIST_ENTRIES = 24;

// The step is held until its outputs exist on this computer, so a file that is only needed on a
// remote machine must not be listed: the agent would have to download it to finish the step.
const OUTPUTS_DESCRIPTION =
  "Workspace paths, on the user's computer, of every file this step creates or changes there. " +
  "A file that stays on a GPU machine or another remote computer (a program built there, frames, checkpoints) is not an output: name it in the description instead. " +
  "A file the user is to receive is an output of the step that downloads it. " +
  "Use [] when no workspace file changes. Never list files it only reads.";
const REQUIRED_TOOLS_DESCRIPTION =
  "Exact names of tools the step cannot succeed without; the step fails if one is never used. Use [] when several tools could do the job.";

/** Input schema for a step's fields, used by the revise_plan tool. */
export const PLAN_STEP_FIELD_SCHEMA = {
  kind: {
    type: "string",
    enum: ["primary", "verification"],
    description: '"verification" when the step only checks earlier work, otherwise "primary".',
  },
  outputs: { type: "array", items: { type: "string" }, description: OUTPUTS_DESCRIPTION },
  requiredTools: {
    type: "array",
    items: { type: "string" },
    description: REQUIRED_TOOLS_DESCRIPTION,
  },
};

/** The same fields, explained to the planner. */
export const PLAN_STEP_FIELDS_GUIDANCE = `STEP FIELDS (the app reads these, the user does not see them; include all of them on every step):
- kind: ${PLAN_STEP_FIELD_SCHEMA.kind.description}
- outputs: ${OUTPUTS_DESCRIPTION}
- requiredTools: ${REQUIRED_TOOLS_DESCRIPTION} Tool names belong here, never in the description.`;

function stringList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const entries = value
    .filter((entry): entry is string => typeof entry === "string")
    .map((entry) => entry.trim())
    .filter(Boolean);
  // A list with nothing usable in it states nothing; only a literal [] means "none".
  if (value.length > 0 && entries.length === 0) return undefined;
  return Array.from(new Set(entries)).slice(0, MAX_LIST_ENTRIES);
}

/** Reads the fields from model output. A missing or malformed field is left out, not guessed. */
export function parsePlanStepFields(raw: unknown): PlanStepFields {
  const step = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const fields: PlanStepFields = {};
  if (step.kind === "primary" || step.kind === "verification" || step.kind === "recovery") {
    fields.kind = step.kind;
  }
  const outputs = stringList(step.outputs);
  if (outputs) fields.outputs = outputs;
  const requiredTools = stringList(step.requiredTools);
  if (requiredTools) fields.requiredTools = requiredTools;
  return fields;
}
