import { describe, expect, it } from "vitest";
import { parsePlanStepFields } from "../plan-step-fields";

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
