/** Whether the person turned Claude Code on, which notice they accepted and their last choice. */
import {
  CLAUDE_CODE_DISCLOSURE_VERSION,
  type ClaudeCodeNewSession,
} from "../../../shared/claude-code-runtime";
import { CLAUDE_CODE_EFFORTS, CLAUDE_CODE_MODELS } from "../../../shared/types";
import { SecureSettingsRepository } from "../../database/SecureSettingsRepository";
import { createLogger } from "../../utils/logger";

const log = createLogger("ClaudeCodeSettings");
const CATEGORY = "claude-code-runtime";

interface StoredSettings {
  enabled?: unknown;
  acceptedDisclosureVersion?: unknown;
  newSession?: unknown;
  sharesTools?: unknown;
}

export class ClaudeCodeSettingsManager {
  /** Off unless the stored answer can be read and covers the current disclosure. */
  static isEnabled(): boolean {
    return this.acceptedVersion() === CLAUDE_CODE_DISCLOSURE_VERSION;
  }

  /** On, but for a notice that has changed since; it counts as off until accepted again. */
  static needsNewConsent(): boolean {
    const accepted = this.acceptedVersion();
    return accepted !== null && accepted !== CLAUDE_CODE_DISCLOSURE_VERSION;
  }

  /** The notice the person turned it on with; null when it is off or can't be read. */
  private static acceptedVersion(): number | null {
    const stored = this.read();
    const version = stored.acceptedDisclosureVersion;
    return stored.enabled === true && typeof version === "number" ? version : null;
  }

  /** What the next new session starts with. */
  static getNewSession(): ClaudeCodeNewSession {
    const saved = (this.read().newSession ?? {}) as Record<string, unknown>;
    const model = CLAUDE_CODE_MODELS.find((name) => name === saved.model);
    const effort = CLAUDE_CODE_EFFORTS.find((name) => name === saved.effort);
    return {
      chosen: saved.chosen === true,
      ...(model ? { model } : {}),
      ...(effort ? { effort } : {}),
    };
  }

  static setNewSession(newSession: ClaudeCodeNewSession): void {
    this.store({ newSession });
  }

  /** Whether it may use the person's connectors and skills. Off until they turn it on. */
  static sharesTools(): boolean {
    return this.read().sharesTools === true;
  }

  static setSharesTools(sharesTools: boolean): void {
    this.store({ sharesTools });
  }

  private static read(): StoredSettings {
    if (!SecureSettingsRepository.isInitialized()) return {};
    try {
      const stored =
        SecureSettingsRepository.getInstance().loadWithStatus<StoredSettings>(CATEGORY);
      return (stored.status === "success" && stored.data) || {};
    } catch (error) {
      log.error("Failed to read the Claude Code setting:", error);
      return {};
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

  private static store(changes: StoredSettings): void {
    if (!SecureSettingsRepository.isInitialized()) {
      throw new Error("Settings storage is not available. Restart CoWork OS and try again.");
    }
    // It returns false, without throwing, when the settings store refuses the write.
    if (!SecureSettingsRepository.getInstance().save(CATEGORY, { ...this.read(), ...changes })) {
      throw new Error("The Claude Code setting could not be saved, so nothing changed. Try again.");
    }
  }
}
