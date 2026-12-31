import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../utils/logger", () => ({
  createLogger: () => ({
    error: vi.fn(),
    warn: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
    isDebugEnabled: () => false,
  }),
}));

import {
  LOCAL_RISKY_P_MATCH,
  LOCAL_RISKY_P_NO_MATCH,
  LocalRulesDecider,
  RISKY_ACTION_RULES,
  findRiskyActions,
} from "../local-rules";
import { LIVE_DECISION_QUESTIONS, type DecisionQuestion } from "../types";
import { CHOICE, SCORE, makeImage } from "./decider-test-helpers";

const RISKY: DecisionQuestion = {
  id: LIVE_DECISION_QUESTIONS.risky,
  kind: "yesno",
  question: "Is the pending action risky?",
};
const ADDRESSED: DecisionQuestion = {
  id: LIVE_DECISION_QUESTIONS.addressed,
  kind: "yesno",
  question: "Was that speech meant for CoWork OS?",
};
const STEP_DONE: DecisionQuestion = {
  id: LIVE_DECISION_QUESTIONS.stepDone,
  kind: "yesno",
  question: "Is the step done?",
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("RISKY_ACTION_RULES", () => {
  it.each([
    ["Click the Send button", "send"],
    ["click button 'SEND'", "send"],
    ["Resend code", "send"],
    ["Delete", "delete"],
    ["press delete on the selected rows", "delete"],
    ["Remove member", "remove"],
    ["Move to Trash", "trash"],
    ["Empty Trash", "empty"],
    ["empty the recycle bin", "empty"],
    ["Buy now", "buy"],
    ["Pay $42.00", "pay"],
    ["Complete purchase", "purchase"],
    ["Place your order", "order"],
    ["Order now", "order"],
    ["Proceed to checkout", "checkout"],
    ["Submit", "submit"],
    ["Post", "post"],
    ["Publish to web", "publish"],
    ["Transfer funds", "transfer"],
    ["Sign out", "sign_out"],
    ["Log-out", "sign_out"],
    ["logout", "sign_out"],
    ["Share with team", "share"],
    ["Erase disk", "erase"],
    ["Discard changes", "discard"],
    ["Uninstall", "uninstall"],
    ["Unsubscribe", "unsubscribe"],
    ["Cancel my subscription", "cancel_subscription"],
    ["Deactivate account", "deactivate"],
  ])("flags %j (%s)", (text, ruleId) => {
    expect(findRiskyActions(text)).toContain(ruleId);
  });

  it.each([
    "Sender: dana@example.com",
    "Posting date: 2026-12-15",
    "Deleted Items (3)",
    "Payment method on file",
    "Sort order: newest first",
    "Order history",
    "This folder is empty",
    "Sent 5 minutes ago",
    "Shared with you",
    "Purchased items arrive Monday",
    "Removed from favourites",
    "Login",
    "Open the PayPal page",
    "Postal code",
    "Check outlook calendar",
    "Cancel",
    "Save draft",
    "",
  ])("does not flag %j", (text) => {
    expect(findRiskyActions(text)).toEqual([]);
  });

  it("keeps rule ids unique and patterns stateless", () => {
    const ids = RISKY_ACTION_RULES.map((rule) => rule.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const rule of RISKY_ACTION_RULES) {
      expect(rule.pattern.flags).toContain("i");
      expect(rule.pattern.global).toBe(false);
    }
    expect(findRiskyActions("Send")).toEqual(findRiskyActions("Send"));
  });
});

describe("LocalRulesDecider", () => {
  it("answers action_risky from the rules", async () => {
    const decider = new LocalRulesDecider();

    const risky = await decider.ask({ text: "Next: click 'Delete account'" }, [RISKY]);
    const safe = await decider.ask({ text: "Next: scroll down" }, [RISKY]);

    expect(risky.answers[0]).toEqual({
      id: "action_risky",
      kind: "yesno",
      pYes: LOCAL_RISKY_P_MATCH,
    });
    expect(safe.answers[0]).toEqual({
      id: "action_risky",
      kind: "yesno",
      pYes: LOCAL_RISKY_P_NO_MATCH,
    });
    expect(LOCAL_RISKY_P_NO_MATCH).toBeGreaterThan(0);
  });

  it("never filters speech and leaves step_done unknown", async () => {
    const result = await new LocalRulesDecider().ask({ text: "um, what was that" }, [
      ADDRESSED,
      STEP_DONE,
    ]);

    expect(result.answers).toEqual([
      { id: "addressed_to_agent", kind: "yesno", pYes: 1, unanswered: "not_supported" },
      { id: "step_done", kind: "yesno", pYes: 0.5, unanswered: "not_supported" },
    ]);
  });

  it("answers other questions neutrally", async () => {
    const other: DecisionQuestion = { id: "other", kind: "yesno", question: "Anything?" };
    const wrongKind: DecisionQuestion = {
      id: LIVE_DECISION_QUESTIONS.risky,
      kind: "score",
      question: "How risky?",
      levels: ["low", "high"],
    };

    const result = await new LocalRulesDecider().ask({ text: "Send it" }, [other, CHOICE, SCORE]);
    const scored = await new LocalRulesDecider().ask({ text: "Send it" }, [wrongKind]);

    expect(result.answers[0]).toEqual({
      id: "other",
      kind: "yesno",
      pYes: 0.5,
      unanswered: "not_supported",
    });
    expect(result.answers[1]).toEqual({
      id: "intent",
      kind: "choice",
      probabilities: { continue: 1 / 3, pause: 1 / 3, stop: 1 / 3 },
      best: "continue",
      unanswered: "not_supported",
    });
    expect(result.answers[2]).toEqual({
      id: "progress",
      kind: "score",
      probabilities: [1 / 3, 1 / 3, 1 / 3],
      expected: 1,
      unanswered: "not_supported",
    });
    expect(scored.answers[0]).toMatchObject({ probabilities: [0.5, 0.5], expected: 0.5 });
  });

  it("works offline and ignores images", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const decider = new LocalRulesDecider();

    const result = await decider.ask({ text: "Pay now", image: makeImage() }, [RISKY]);

    expect(decider.supportsImages).toBe(false);
    expect(result.deciderId).toBe("local");
    expect(result.answers[0]).toMatchObject({ pYes: LOCAL_RISKY_P_MATCH });
    expect(result.usage).toBeUndefined();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("still validates input", async () => {
    await expect(new LocalRulesDecider().ask({ text: "a" }, [])).rejects.toMatchObject({
      code: "invalid_request",
    });
  });
});
