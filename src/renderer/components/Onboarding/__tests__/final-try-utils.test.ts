import { describe, expect, it } from "vitest";
import { translate } from "../../../i18n/catalog";
import { selectFinalTrySuggestion } from "../final-try-utils";

describe("onboarding final try prompt", () => {
  it("explains that the prompt starts a normal task after setup", () => {
    const headline = translate("en", "onboarding.finalTry.headline");
    const nextStep = translate("en", "onboarding.finalTry.nextStep");
    expect(`${headline} ${nextStep}`).not.toMatch(/instant/i);
    expect(nextStep).toContain("saves your setup");
    expect(nextStep).toContain("normal task");
  });

  it("keeps the Spanish copy equivalent", () => {
    const nextStep = translate("es-ES", "onboarding.finalTry.nextStep");
    expect(nextStep).toContain("guarda tu configuración");
    expect(nextStep).toContain("tarea normal");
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
