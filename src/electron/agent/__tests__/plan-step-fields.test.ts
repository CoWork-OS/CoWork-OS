import { describe, expect, it } from "vitest";
import {
  PLAN_STEP_FIELD_SCHEMA,
  PLAN_STEP_FIELDS_GUIDANCE,
  parsePlanStepFields,
} from "../plan-step-fields";

describe("what the planner is told about outputs", () => {
  // The same rule for the first plan and for revise_plan.
  it.each([
    ["the planner", PLAN_STEP_FIELDS_GUIDANCE],
    ["revise_plan", PLAN_STEP_FIELD_SCHEMA.outputs.description],
  ])("tells %s to leave out files that stay on a remote machine", (_who, text) => {
    expect(text).toMatch(/stays on a GPU machine or another remote computer .* is not an output/);
    expect(text).toContain(
      "A file the user is to receive is an output of the step that downloads it",
    );
  });
});

describe("parsePlanStepFields", () => {
  it("keeps the facts a plan states", () => {
    expect(
      parsePlanStepFields({
        kind: "verification",
        outputs: [" report.md ", "report.md"],
        requiredTools: ["run_command"],
      }),
    ).toEqual({
      kind: "verification",
      outputs: ["report.md"],
      requiredTools: ["run_command"],
    });
  });

  it("tells an empty list from a missing one", () => {
    expect(parsePlanStepFields({ outputs: [] })).toEqual({ outputs: [] });
    expect(parsePlanStepFields({ description: "Look around" })).toEqual({});
  });

  it("leaves malformed fields out", () => {
    expect(
      parsePlanStepFields({ kind: "check", outputs: "report.md", requiredTools: [null, 3] }),
    ).toEqual({});
    expect(parsePlanStepFields(null)).toEqual({});
  });
});
