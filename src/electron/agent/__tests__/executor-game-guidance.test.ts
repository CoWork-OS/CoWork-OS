import { describe, expect, it } from "vitest";
import {
  GAME_PLANNING_GUIDANCE_MAX_CHARS,
  GAME_PLANNING_VERIFICATION_CLAUSE,
  buildGameFinalReplyGuidance,
  buildGameFollowUpGuidance,
  buildGamePlanningGuidance,
  buildGameVerificationStepGuidance,
  gameEnvironmentLine,
  gameStepSkipsCanvasSession,
  gameStepToolAdditions,
  isGameCompanionMode,
  isPlayEvidence,
  previewRanGameKeyAction,
} from "../executor-game-guidance";
import { GAME_ACTIVATION_OFF, type GameActivation } from "../game/game-activation";

function activation(overrides: Partial<GameActivation> = {}): GameActivation {
  return {
    active: true,
    tier: "full",
    surface: "web",
    briefPresent: false,
    reasons: ["text:strong"],
    ...overrides,
  };
}

describe("game turn guidance", () => {
  it("keeps the planning guidance short and names two takes, $0 and NEXT.md", () => {
    const text = buildGamePlanningGuidance();
    expect(text.length).toBeLessThanOrEqual(GAME_PLANNING_GUIDANCE_MAX_CHARS);
    expect(text).toContain("GAME TASK PLANNING");
    expect(text).toMatch(/two takes/i);
    expect(text).toContain("$0");
    expect(text).toContain("NEXT.md");
    expect(text).toContain("window.__coworkGame.state()");
  });

  it("does not tell an unattended run to wait for the user before paid calls", () => {
    const text = buildGamePlanningGuidance();
    expect(text).not.toMatch(/waits? for the user/i);
    expect(text).toMatch(/no one can answer/);
    expect(text).toMatch(/listed price/);
  });

  it("states the objective verification clause", () => {
    expect(GAME_PLANNING_VERIFICATION_CLAUSE).toMatch(/two recorded takes from the same start/);
  });

  it("keeps the FAIL_BLOCKING wording in the verification guidance for every surface", () => {
    for (const surface of ["web", "native", "unknown"] as const) {
      const text = buildGameVerificationStepGuidance(surface);
      expect(text).toContain("GAME CHECK");
      expect(text).toContain("FAIL_BLOCKING");
      expect(text).toContain("evidence/run.md");
    }
    expect(buildGameVerificationStepGuidance("web")).toContain("preview_web_page");
    expect(buildGameVerificationStepGuidance("native")).not.toContain("preview_web_page");
  });

  it("asks the final reply not to state paid amounts", () => {
    expect(buildGameFinalReplyGuidance()).toContain("do not state amounts yourself");
    expect(buildGameFollowUpGuidance()).toContain("GAME FOLLOW-UP");
  });
});

describe("gameEnvironmentLine", () => {
  it("names the engine for native and web markers only", () => {
    expect(
      gameEnvironmentLine({
        marker: "native",
        engine: "Godot",
        engineEvidence: "project.godot at the workspace root",
        briefPresent: false,
        rootGuidePresent: false,
        hasRootHtml: false,
        rootEntryCount: 4,
      }),
    ).toBe("Game project: Godot (project.godot at the workspace root).");
    expect(
      gameEnvironmentLine({
        marker: "weak",
        briefPresent: false,
        rootGuidePresent: false,
        hasRootHtml: false,
        rootEntryCount: 4,
      }),
    ).toBe("");
    expect(gameEnvironmentLine(undefined)).toBe("");
  });
});

describe("gameStepToolAdditions", () => {
  const webTools = ["browser_click", "browser_press"];

  it("adds the page preview to every web step and interaction tools to verification", () => {
    expect(gameStepToolAdditions(activation(), "analysis", webTools)).toEqual(["preview_web_page"]);
    expect(gameStepToolAdditions(activation(), "mutation_required", webTools)).toEqual([
      "preview_web_page",
    ]);
    expect(gameStepToolAdditions(activation(), "verification", webTools)).toEqual([
      "preview_web_page",
      "browser_click",
      "browser_press",
    ]);
    expect(gameStepToolAdditions(activation({ surface: "unknown" }), "analysis", webTools)).toEqual(
      ["preview_web_page"],
    );
  });

  it("adds computer use to native verification only", () => {
    const native = activation({ surface: "native" });
    expect(gameStepToolAdditions(native, "analysis", webTools)).toEqual([]);
    expect(gameStepToolAdditions(native, "verification", webTools)).toEqual(
      expect.arrayContaining(["open_application", "screenshot", "keypress", "type_text"]),
    );
  });

  it("adds nothing below the full tier", () => {
    expect(gameStepToolAdditions({ ...GAME_ACTIVATION_OFF }, "verification", webTools)).toEqual([]);
    expect(gameStepToolAdditions(activation({ tier: "labels" }), "verification", webTools)).toEqual(
      [],
    );
  });
});

describe("gameStepSkipsCanvasSession", () => {
  it("skips the canvas for native games unless the step names the canvas", () => {
    const native = activation({ surface: "native" });
    expect(gameStepSkipsCanvasSession(native, "Verify gameplay: play Run A and Run B")).toBe(true);
    expect(gameStepSkipsCanvasSession(native, "Verify the gameplay in the app canvas")).toBe(false);
    expect(gameStepSkipsCanvasSession(activation(), "Verify gameplay")).toBe(false);
    expect(gameStepSkipsCanvasSession({ ...GAME_ACTIVATION_OFF }, "Verify gameplay")).toBe(false);
  });
});

describe("isPlayEvidence", () => {
  const ok = (type: string) => ({ action: { type }, ok: true });

  it("rejects a preview with no actions or only waits", () => {
    expect(isPlayEvidence("preview_web_page", {}, { success: true })).toBe(false);
    expect(isPlayEvidence("preview_web_page", {}, { success: true, actions: [] })).toBe(false);
    expect(
      isPlayEvidence("preview_web_page", {}, { success: true, actions: [ok("wait"), ok("state")] }),
    ).toBe(false);
  });

  const state = (value: string) => ({ action: { type: "state" }, ok: true, state: value });

  it("rejects an ok key, click or type action with no state read after it", () => {
    for (const type of ["key", "click", "type"]) {
      expect(isPlayEvidence("preview_web_page", {}, { success: true, actions: [ok(type)] })).toBe(
        false,
      );
    }
    expect(
      isPlayEvidence("preview_web_page", {}, { success: true, actions: [ok("key"), ok("state")] }),
    ).toBe(false);
    expect(
      isPlayEvidence(
        "preview_web_page",
        {},
        { success: true, actions: [ok("key"), state("missing")] },
      ),
    ).toBe(false);
  });

  it("accepts input followed by a readable state read", () => {
    for (const type of ["key", "click", "type"]) {
      expect(
        isPlayEvidence(
          "preview_web_page",
          {},
          { success: true, actions: [ok(type), state('{"x":3}')] },
        ),
      ).toBe(true);
    }
  });

  it("requires the state to change when the take read it before the input", () => {
    expect(
      isPlayEvidence(
        "preview_web_page",
        {},
        { success: true, actions: [state('{"x":0}'), ok("key"), state('{"x":0}')] },
      ),
    ).toBe(false);
    expect(
      isPlayEvidence(
        "preview_web_page",
        {},
        { success: true, actions: [state('{"x":0}'), ok("key"), state('{"x":4}')] },
      ),
    ).toBe(true);
  });

  it("does not count a state read that came before any input", () => {
    expect(
      isPlayEvidence(
        "preview_web_page",
        {},
        { success: true, actions: [state('{"x":0}'), ok("key")] },
      ),
    ).toBe(false);
  });

  it("rejects failed previews and failed actions", () => {
    expect(isPlayEvidence("preview_web_page", {}, { success: false, actions: [ok("key")] })).toBe(
      false,
    );
    expect(
      isPlayEvidence(
        "preview_web_page",
        {},
        { success: true, actions: [{ action: { type: "key" }, ok: false }] },
      ),
    ).toBe(false);
  });

  it("lets only a preview that sent a working key stand in for page inspection", () => {
    expect(previewRanGameKeyAction("preview_web_page", { success: true })).toBe(false);
    expect(
      previewRanGameKeyAction("preview_web_page", { success: true, actions: [ok("click")] }),
    ).toBe(false);
    expect(
      previewRanGameKeyAction("preview_web_page", {
        success: true,
        actions: [{ action: { type: "key" }, ok: false }],
      }),
    ).toBe(false);
    expect(
      previewRanGameKeyAction("preview_web_page", { success: false, actions: [ok("key")] }),
    ).toBe(false);
    expect(
      previewRanGameKeyAction("preview_web_page", { success: true, actions: [ok("key")] }),
    ).toBe(true);
    expect(previewRanGameKeyAction("browser_press", { success: true, actions: [ok("key")] })).toBe(
      false,
    );
  });

  it("accepts browser input calls that did not fail", () => {
    expect(isPlayEvidence("browser_press", {}, { success: true })).toBe(true);
    expect(isPlayEvidence("browser_click", {}, {})).toBe(true);
    expect(isPlayEvidence("browser_fill", {}, { success: false })).toBe(false);
    expect(isPlayEvidence("browser_navigate", {}, { success: true })).toBe(false);
  });
});

describe("isGameCompanionMode", () => {
  it("covers explicit chat, chat/think conversations and chat/thinking intents", () => {
    expect(isGameCompanionMode({ explicitChatMode: true })).toBe(true);
    expect(isGameCompanionMode({ explicitChatMode: false, conversationMode: "think" })).toBe(true);
    expect(isGameCompanionMode({ explicitChatMode: false, taskIntent: "thinking" })).toBe(true);
    expect(isGameCompanionMode({ explicitChatMode: false, conversationMode: "task" })).toBe(false);
  });
});
