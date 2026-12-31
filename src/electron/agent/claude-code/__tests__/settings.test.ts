import { afterEach, describe, expect, it, vi } from "vitest";
import { CLAUDE_CODE_DISCLOSURE_VERSION } from "../../../../shared/claude-code-runtime";
import { SecureSettingsRepository } from "../../../database/SecureSettingsRepository";
import { ClaudeCodeSettingsManager } from "../settings";

describe("saving the Claude Code setting", () => {
  afterEach(() => vi.restoreAllMocks());

  it("reports a refused write instead of seeming to work", () => {
    const save = vi.fn(() => false);
    vi.spyOn(SecureSettingsRepository, "isInitialized").mockReturnValue(true);
    vi.spyOn(SecureSettingsRepository, "getInstance").mockReturnValue({ save } as never);
    expect(() => ClaudeCodeSettingsManager.disable()).toThrow("could not be saved");
    expect(() => ClaudeCodeSettingsManager.enable(CLAUDE_CODE_DISCLOSURE_VERSION)).toThrow();
    save.mockReturnValue(true);
    expect(() => ClaudeCodeSettingsManager.disable()).not.toThrow();
  });

  it("keeps the last choice next to the consent, and drops anything unknown", () => {
    let data: Record<string, unknown> | undefined;
    const save = (_category: string, next: Record<string, unknown>) => Boolean((data = next));
    const loadWithStatus = () => ({ status: data ? "success" : "missing", data });
    vi.spyOn(SecureSettingsRepository, "isInitialized").mockReturnValue(true);
    vi.spyOn(SecureSettingsRepository, "getInstance").mockReturnValue({
      save,
      loadWithStatus,
    } as never);
    const manager = ClaudeCodeSettingsManager;
    expect(manager.getNewSession()).toEqual({ chosen: false });
    expect(manager.sharesTools()).toBe(false);
    manager.setSharesTools(true);
    manager.enable(CLAUDE_CODE_DISCLOSURE_VERSION);
    manager.setNewSession({ chosen: true, model: "opus", effort: "high" });
    expect(manager.isEnabled()).toBe(true);
    expect(manager.sharesTools()).toBe(true);
    manager.disable();
    expect(manager.isEnabled()).toBe(false);
    expect(manager.getNewSession()).toEqual({ chosen: true, model: "opus", effort: "high" });
    data = {
      newSession: { chosen: "yes", model: "--resume", effort: "low" },
      sharesTools: "yes",
    };
    expect(manager.sharesTools()).toBe(false);
    expect(manager.getNewSession()).toEqual({ chosen: false, effort: "low" });
  });

  it.each([
    [
      "the current notice",
      { enabled: true, acceptedDisclosureVersion: CLAUDE_CODE_DISCLOSURE_VERSION },
      true,
      false,
    ],
    ["an earlier notice", { enabled: true, acceptedDisclosureVersion: 1 }, false, true],
    ["no notice", { enabled: true }, false, false],
    ["nothing, turned off", { enabled: false }, false, false],
  ])("after accepting %s", (_name, data, enabled, again) => {
    const loadWithStatus = vi.fn(() => ({ status: "success", data }));
    vi.spyOn(SecureSettingsRepository, "isInitialized").mockReturnValue(true);
    vi.spyOn(SecureSettingsRepository, "getInstance").mockReturnValue({ loadWithStatus } as never);
    expect(ClaudeCodeSettingsManager.isEnabled()).toBe(enabled);
    expect(ClaudeCodeSettingsManager.needsNewConsent()).toBe(again);
  });
});
