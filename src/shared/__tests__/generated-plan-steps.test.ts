import { describe, expect, it } from "vitest";

import {
  AGENT_DISPATCH_STEP_DESCRIPTION,
  GENERATED_HANDOFF_STEP_DESCRIPTION,
  MATCHING_OUTPUTS_VERIFICATION_STEP_DESCRIPTION,
  SOURCED_ANSWER_VERIFICATION_STEP_DESCRIPTION,
  VERIFICATION_RECHECK_STEP_DESCRIPTION,
  VERIFICATION_REPAIR_STEP_DESCRIPTION,
  generatedPlanStepLabel,
  isAgentDispatchStepDescription,
} from "../generated-plan-steps";

// As saved in the plans of tasks paused before the wording changed.
const EARLIER_DISPATCH_STEP =
  "Use orchestrate_agents to dispatch the explicitly requested independent scopes to actual child agents and collect their results. Assign public official-source research to web_researcher. Do not replace agents with serial passes; preserve the original task scope and memory exclusions.";

describe("generatedPlanStepLabel", () => {
  it("labels every step the executor writes", () => {
    expect(
      [
        GENERATED_HANDOFF_STEP_DESCRIPTION,
        VERIFICATION_REPAIR_STEP_DESCRIPTION,
        VERIFICATION_RECHECK_STEP_DESCRIPTION,
        MATCHING_OUTPUTS_VERIFICATION_STEP_DESCRIPTION,
        SOURCED_ANSWER_VERIFICATION_STEP_DESCRIPTION,
        AGENT_DISPATCH_STEP_DESCRIPTION,
      ].map(generatedPlanStepLabel),
    ).toEqual([
      "Summarize the results",
      "Fix the issues the final check found",
      "Re-check the fixes",
      "Check the files are complete and consistent",
      "Check every fact links to its source",
      "Hand the separate parts to sub-agents",
    ]);
  });

  it("leaves planner steps alone", () => {
    expect(generatedPlanStepLabel("Summarize the findings in plain language")).toBeUndefined();
    expect(generatedPlanStepLabel("Verify the build passes")).toBeUndefined();
  });

  it("still knows the dispatch step of a plan saved by an earlier version", () => {
    expect(generatedPlanStepLabel(EARLIER_DISPATCH_STEP)).toBe(
      "Hand the separate parts to sub-agents",
    );
    expect(isAgentDispatchStepDescription(EARLIER_DISPATCH_STEP)).toBe(true);
    expect(isAgentDispatchStepDescription(AGENT_DISPATCH_STEP_DESCRIPTION)).toBe(true);
    expect(isAgentDispatchStepDescription("Use orchestrate_agents to compare them.")).toBe(false);
  });
});
