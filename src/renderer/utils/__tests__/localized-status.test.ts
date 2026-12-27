import { describe, expect, it } from "vitest";
import { localizeOutcomeFollowUp } from "../localized-status";

const FOLLOW_UP_MESSAGES = [
  "Review this older result before relying on it.",
  "Check whether the change took effect before trying again.",
  "Review the evidence and retry verification.",
  "Review the last step before resuming.",
  "Review the pending approval.",
  "Respond in the task to continue.",
  "A change was recorded before the task stopped. Check it, then send a follow-up for any remaining work.",
  "The approval is closed. Review the request before starting again.",
  "Review what happened before continuing.",
  "Review the model's response before continuing.",
  "The model returned no answer. Check the last step.",
  "The model returned an invalid answer. Review the last step.",
  "The provider connection failed. Check the last step before retrying.",
  "The required change was not confirmed. Check the target before retrying.",
  "The run reached its limit. Review the available work before continuing.",
  "Check the model provider's usage limit before retrying.",
  "Check the unavailable dependency before retrying.",
  "Review the missing requirements.",
  "Review the outstanding verification checks.",
  "Review the available work and remaining steps.",
  "Review the task for details.",
];

describe("localizeOutcomeFollowUp", () => {
  it("translates every shared follow-up message for es-ES and keeps English unchanged", () => {
    for (const message of FOLLOW_UP_MESSAGES) {
      expect(localizeOutcomeFollowUp("en", message)).toBe(message);
      const spanish = localizeOutcomeFollowUp("es-ES", message);
      expect(spanish).not.toBe(message);
      expect(spanish.trim().length).toBeGreaterThan(0);
    }
    expect(
      localizeOutcomeFollowUp(
        "es-ES",
        "A change was recorded before the task stopped. Check it, then send a follow-up for any remaining work.",
      ),
    ).toContain("Se registró un cambio");
  });

  it("leaves empty messages empty and passes through unknown wording", () => {
    expect(localizeOutcomeFollowUp("es-ES", "")).toBe("");
    expect(localizeOutcomeFollowUp("es-ES", undefined)).toBe("");
    expect(localizeOutcomeFollowUp("es-ES", "External diagnostic")).toBe("External diagnostic");
  });
});
