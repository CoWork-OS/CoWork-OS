import { describe, expect, it } from "vitest";
import {
  FINAL_TRY_HEADLINE,
  FINAL_TRY_NEXT_STEP,
  selectFinalTrySuggestion,
} from "../final-try-utils";

describe("onboarding final try prompt", () => {
  it("explains that the prompt starts a normal task after setup", () => {
    expect(`${FINAL_TRY_HEADLINE} ${FINAL_TRY_NEXT_STEP}`).not.toMatch(/instant/i);
    expect(FINAL_TRY_NEXT_STEP).toContain("saves your setup");
    expect(FINAL_TRY_NEXT_STEP).toContain("normal task");
  });

  it("fills a suggested prompt and clears voice errors without starting the task", () => {
    const calls: string[] = [];
    selectFinalTrySuggestion(
      "Create a weekly plan",
      (value) => calls.push(`input:${value}`),
      () => calls.push("clear-error"),
    );

    expect(calls).toEqual(["input:Create a weekly plan", "clear-error"]);
  });
});
