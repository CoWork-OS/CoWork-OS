/** Whether the person turned the Claude Code runtime on, and which disclosure they accepted. */
import { CLAUDE_CODE_DISCLOSURE_VERSION } from "../../../shared/claude-code-runtime";
import { SecureSettingsRepository } from "../../database/SecureSettingsRepository";
import { createLogger } from "../../utils/logger";

const log = createLogger("ClaudeCodeSettings");
const CATEGORY = "claude-code-runtime";

interface StoredSettings {
  enabled?: unknown;
  acceptedDisclosureVersion?: unknown;
}

export class ClaudeCodeSettingsManager {
  /** Off unless the stored answer can be read and covers the current disclosure. */
  static isEnabled(): boolean {
    if (!SecureSettingsRepository.isInitialized()) return false;
    try {
      const stored =
        SecureSettingsRepository.getInstance().loadWithStatus<StoredSettings>(CATEGORY);
      return (
        stored.status === "success" &&
        stored.data?.enabled === true &&
        stored.data.acceptedDisclosureVersion === CLAUDE_CODE_DISCLOSURE_VERSION
      );
    } catch (error) {
      log.error("Failed to read the Claude Code setting:", error);
      return false;
    }
  }

  static enable(acceptedDisclosureVersion: number): void {
    if (acceptedDisclosureVersion !== CLAUDE_CODE_DISCLOSURE_VERSION) {
      throw new Error("Read and accept the current notice before turning Claude Code on.");
    }
    this.store({ enabled: true, acceptedDisclosureVersion });
  }

  static disable(): void {
    this.store({ enabled: false });
  }

  private static store(settings: StoredSettings): void {
    if (!SecureSettingsRepository.isInitialized()) {
      throw new Error("Settings storage is not available. Restart CoWork and try again.");
    }
    // It returns false, without throwing, when the settings store refuses the write.
    if (!SecureSettingsRepository.getInstance().save(CATEGORY, settings)) {
      throw new Error("The Claude Code setting could not be saved, so nothing changed. Try again.");
    }
  }
}
