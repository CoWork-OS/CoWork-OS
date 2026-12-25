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
});
