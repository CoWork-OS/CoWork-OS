/**
 * Appearance Settings Manager
 *
 * Manages user appearance preferences (theme and accent color).
 * Settings are stored encrypted in the database using SecureSettingsRepository.
 */

import { normalizeColorThemes } from "../../shared/color-themes";
import { normalizeTypography } from "../../shared/typography";
import * as fs from "fs";
import * as path from "path";
import {
  AppearanceSettings,
  ThemeMode,
  VisualTheme,
  AccentColor,
  UI_DENSITIES,
  UiDensity,
  TimelineVerbosity,
  COMMAND_OUTPUT_STYLES,
  CommandOutputStyle,
  RunningSendMode,
  RIGHT_PANEL_MODES,
  RightPanelMode,
} from "../../shared/types";
import { SecureSettingsRepository } from "../database/SecureSettingsRepository";
import { getUserDataDir } from "../utils/user-data-dir";

const LEGACY_SETTINGS_FILE = "appearance-settings.json";
const DEV_LOG_SETTINGS_FILE = path.join(".cowork", "dev-log-settings.json");

const DEFAULT_SETTINGS: AppearanceSettings = {
  themeMode: "system",
  visualTheme: "calm",
  accentColor: "cyan",
  transparencyEffectsEnabled: true,
  uiDensity: "focused",
  timelineVerbosity: "summary",
  commandOutputStyle: "terminal",
  devRunLoggingEnabled: false,
  homeResearchVaultEnabled: false,
  homeNextActionsEnabled: false,
  costReceiptEnabled: false,
  subAgentStatsEnabled: false,
  todayFeedEnabled: false,
  autoOpenTurnOutput: false,
  runningSendMode: "steer",
  rightPanelMode: "docked",
  disclaimerAccepted: false,
  onboardingCompleted: false,
  onboardingCompletedAt: undefined,
};

export class AppearanceManager {
  private static legacySettingsPath: string;
  private static cachedSettings: AppearanceSettings | null = null;
  private static migrationCompleted = false;
  private static listeners = new Set<(settings: AppearanceSettings) => void>();

  /**
   * Initialize the AppearanceManager
   */
  static initialize(): void {
    const userDataPath = getUserDataDir();
    this.legacySettingsPath = path.join(userDataPath, LEGACY_SETTINGS_FILE);
    console.log("[AppearanceManager] Initialized");

    // Migrate from legacy JSON file to encrypted database
    this.migrateFromLegacyFile();
  }

  /**
   * Migrate settings from legacy JSON file to encrypted database
   */
  private static migrateFromLegacyFile(): void {
    if (this.migrationCompleted) return;

    try {
      // Check if SecureSettingsRepository is initialized
      if (!SecureSettingsRepository.isInitialized()) {
        console.log(
          "[AppearanceManager] SecureSettingsRepository not yet initialized, skipping migration",
        );
        return;
      }

      const repository = SecureSettingsRepository.getInstance();

      // Check if already migrated to database
      if (repository.exists("appearance")) {
        this.migrationCompleted = true;
        return;
      }

      // Check if legacy file exists
      if (!fs.existsSync(this.legacySettingsPath)) {
        console.log("[AppearanceManager] No legacy settings file found");
        this.migrationCompleted = true;
        return;
      }

      console.log(
        "[AppearanceManager] Migrating settings from legacy JSON file to encrypted database...",
      );

      // Create backup before migration
      const backupPath = this.legacySettingsPath + ".migration-backup";
      fs.copyFileSync(this.legacySettingsPath, backupPath);

      try {
        // Read legacy settings
        const data = fs.readFileSync(this.legacySettingsPath, "utf-8");
        const parsed = JSON.parse(data);
        const legacySettings = { ...DEFAULT_SETTINGS, ...parsed };

        // Save to encrypted database
        repository.save("appearance", legacySettings);
        console.log("[AppearanceManager] Settings migrated to encrypted database");

        // Migration successful - delete backup and original
        fs.unlinkSync(backupPath);
        fs.unlinkSync(this.legacySettingsPath);
        console.log("[AppearanceManager] Migration complete, cleaned up legacy files");

        this.migrationCompleted = true;
      } catch (migrationError) {
        console.error("[AppearanceManager] Migration failed, backup preserved at:", backupPath);
        throw migrationError;
      }
    } catch (error) {
      console.error("[AppearanceManager] Migration failed:", error);
    }
  }

  /**
   * Load settings from encrypted database (with caching)
   */
  static loadSettings(): AppearanceSettings {
    if (this.cachedSettings) {
      syncDevLogSettingsFile(this.cachedSettings.devRunLoggingEnabled === true);
      return this.cachedSettings;
    }

    let settings: AppearanceSettings = { ...DEFAULT_SETTINGS };
    let needsWrite = false;

    try {
      // Try to load from encrypted database
      if (SecureSettingsRepository.isInitialized()) {
        const repository = SecureSettingsRepository.getInstance();
        const stored = repository.load<AppearanceSettings>("appearance");
        if (stored) {
          settings = { ...DEFAULT_SETTINGS, ...stored };
          const recoveredLifecycleSettings = this.recoverLegacyLifecycleSettings(settings);
          if (recoveredLifecycleSettings) {
            settings = recoveredLifecycleSettings;
            needsWrite = true;
          }
          // Persist defaults for newly added fields when missing/invalid.
          if (
            typeof stored.transparencyEffectsEnabled !== "boolean" ||
            !isValidUiDensity(stored.uiDensity) ||
            !isValidTimelineVerbosity(stored.timelineVerbosity) ||
            !isValidCommandOutputStyle(stored.commandOutputStyle) ||
            typeof stored.devRunLoggingEnabled !== "boolean" ||
            typeof stored.homeResearchVaultEnabled !== "boolean" ||
            typeof stored.homeNextActionsEnabled !== "boolean" ||
            typeof stored.costReceiptEnabled !== "boolean" ||
            typeof stored.subAgentStatsEnabled !== "boolean" ||
            typeof stored.todayFeedEnabled !== "boolean" ||
            typeof stored.autoOpenTurnOutput !== "boolean" ||
            !isValidRunningSendMode(stored.runningSendMode) ||
            !isValidRightPanelMode(stored.rightPanelMode)
          ) {
            needsWrite = true;
          }
        }
      }

      // Validate values
      if (!isValidThemeMode(settings.themeMode)) {
        settings.themeMode = DEFAULT_SETTINGS.themeMode;
      }
      // Also moves people off the removed Terminal style.
      if (!isValidVisualTheme(settings.visualTheme)) {
        settings.visualTheme = DEFAULT_SETTINGS.visualTheme;
      }
      // Normalize deprecated 'oblivion' theme to 'warm'
      if (settings.visualTheme === "oblivion") {
        settings.visualTheme = "warm";
      }
      if (!isValidAccentColor(settings.accentColor)) {
        settings.accentColor = DEFAULT_SETTINGS.accentColor;
      }
      if (typeof settings.transparencyEffectsEnabled !== "boolean") {
        settings.transparencyEffectsEnabled = DEFAULT_SETTINGS.transparencyEffectsEnabled;
        needsWrite = true;
      }
      if (!isValidUiDensity(settings.uiDensity)) {
        settings.uiDensity = DEFAULT_SETTINGS.uiDensity;
        needsWrite = true;
      }
      if (!isValidTimelineVerbosity(settings.timelineVerbosity)) {
        settings.timelineVerbosity = DEFAULT_SETTINGS.timelineVerbosity;
        needsWrite = true;
      }
      if (!isValidCommandOutputStyle(settings.commandOutputStyle)) {
        settings.commandOutputStyle = DEFAULT_SETTINGS.commandOutputStyle;
        needsWrite = true;
      }
      if (typeof settings.devRunLoggingEnabled !== "boolean") {
        settings.devRunLoggingEnabled = DEFAULT_SETTINGS.devRunLoggingEnabled;
        needsWrite = true;
      }
      if (typeof settings.homeResearchVaultEnabled !== "boolean") {
        settings.homeResearchVaultEnabled = DEFAULT_SETTINGS.homeResearchVaultEnabled;
        needsWrite = true;
      }
      if (typeof settings.homeNextActionsEnabled !== "boolean") {
        settings.homeNextActionsEnabled = DEFAULT_SETTINGS.homeNextActionsEnabled;
        needsWrite = true;
      }
      if (typeof settings.costReceiptEnabled !== "boolean") {
        settings.costReceiptEnabled = DEFAULT_SETTINGS.costReceiptEnabled;
        needsWrite = true;
      }
      if (typeof settings.subAgentStatsEnabled !== "boolean") {
        settings.subAgentStatsEnabled = DEFAULT_SETTINGS.subAgentStatsEnabled;
        needsWrite = true;
      }
      if (typeof settings.todayFeedEnabled !== "boolean") {
        settings.todayFeedEnabled = DEFAULT_SETTINGS.todayFeedEnabled;
        needsWrite = true;
      }
      if (typeof settings.autoOpenTurnOutput !== "boolean") {
        settings.autoOpenTurnOutput = DEFAULT_SETTINGS.autoOpenTurnOutput;
        needsWrite = true;
      }
      if (!isValidRunningSendMode(settings.runningSendMode)) {
        settings.runningSendMode = DEFAULT_SETTINGS.runningSendMode;
        needsWrite = true;
      }
      if (!isValidRightPanelMode(settings.rightPanelMode)) {
        settings.rightPanelMode = DEFAULT_SETTINGS.rightPanelMode;
        needsWrite = true;
      }
    } catch (error) {
      console.error("[AppearanceManager] Failed to load settings:", error);
      settings = { ...DEFAULT_SETTINGS };
    }

    settings.typography = normalizeTypography(settings.typography);
    settings.colorThemes = normalizeColorThemes(settings.colorThemes);
    this.cachedSettings = settings;
    syncDevLogSettingsFile(settings.devRunLoggingEnabled === true);

    // Persist defaults for newly added fields so they survive future saves
    if (needsWrite && SecureSettingsRepository.isInitialized()) {
      try {
        const repository = SecureSettingsRepository.getInstance();
        repository.save("appearance", settings);
        console.log(
          "[AppearanceManager] Persisted default appearance settings fields",
          JSON.stringify({
            uiDensity: settings.uiDensity,
            timelineVerbosity: settings.timelineVerbosity,
            commandOutputStyle: settings.commandOutputStyle,
            devRunLoggingEnabled: settings.devRunLoggingEnabled,
            homeResearchVaultEnabled: settings.homeResearchVaultEnabled,
            homeNextActionsEnabled: settings.homeNextActionsEnabled,
            costReceiptEnabled: settings.costReceiptEnabled,
            subAgentStatsEnabled: settings.subAgentStatsEnabled,
            todayFeedEnabled: settings.todayFeedEnabled,
            autoOpenTurnOutput: settings.autoOpenTurnOutput,
            runningSendMode: settings.runningSendMode,
            rightPanelMode: settings.rightPanelMode,
          }),
        );
      } catch {
        // Non-fatal: cache is correct, DB will catch up on next save
      }
    }

    console.debug("[AppearanceManager] Loaded settings → uiDensity:", settings.uiDensity);
    return settings;
  }

  private static recoverLegacyLifecycleSettings(
    settings: AppearanceSettings,
  ): AppearanceSettings | null {
    if (!this.legacySettingsPath || !fs.existsSync(this.legacySettingsPath)) {
      return null;
    }

    try {
      const parsed = JSON.parse(
        fs.readFileSync(this.legacySettingsPath, "utf-8"),
      ) as Partial<AppearanceSettings>;
      const nextSettings = { ...settings };
      let recovered = false;

      if (parsed.onboardingCompleted === true && settings.onboardingCompleted !== true) {
        nextSettings.onboardingCompleted = true;
        recovered = true;
      }

      if (
        typeof parsed.onboardingCompletedAt === "string" &&
        parsed.onboardingCompletedAt.trim().length > 0 &&
        !settings.onboardingCompletedAt
      ) {
        nextSettings.onboardingCompletedAt = parsed.onboardingCompletedAt;
        recovered = true;
      }

      if (parsed.disclaimerAccepted === true && settings.disclaimerAccepted !== true) {
        nextSettings.disclaimerAccepted = true;
        recovered = true;
      }

      if (recovered) {
        console.log("[AppearanceManager] Recovered onboarding lifecycle state from legacy file");
      }

      return recovered ? nextSettings : null;
    } catch (error) {
      console.warn("[AppearanceManager] Failed to recover legacy onboarding state:", error);
      return null;
    }
  }

  /**
   * Save settings to encrypted database
   */
  static saveSettings(settings: Partial<AppearanceSettings>): void {
    try {
      if (!SecureSettingsRepository.isInitialized()) {
        throw new Error("SecureSettingsRepository not initialized");
      }

      // Load existing settings to preserve fields not being updated
      const existingSettings = this.loadSettings();

      // Validate and merge with existing settings
      // Normalize deprecated 'oblivion' to 'warm' before saving
      let normalizedVisualTheme = isValidVisualTheme(settings.visualTheme)
        ? settings.visualTheme
        : existingSettings.visualTheme;
      if (normalizedVisualTheme === "oblivion") {
        normalizedVisualTheme = "warm";
      }
      const validatedSettings: AppearanceSettings = {
        themeMode: isValidThemeMode(settings.themeMode)
          ? settings.themeMode
          : existingSettings.themeMode,
        visualTheme: normalizedVisualTheme,
        typography: normalizeTypography(settings.typography, existingSettings.typography),
        colorThemes: normalizeColorThemes(settings.colorThemes, existingSettings.colorThemes),
        accentColor: isValidAccentColor(settings.accentColor)
          ? settings.accentColor
          : existingSettings.accentColor,
        transparencyEffectsEnabled:
          typeof settings.transparencyEffectsEnabled === "boolean"
            ? settings.transparencyEffectsEnabled
            : existingSettings.transparencyEffectsEnabled,
        language: settings.language ?? existingSettings.language,
        disclaimerAccepted: settings.disclaimerAccepted ?? existingSettings.disclaimerAccepted,
        onboardingCompleted: settings.onboardingCompleted ?? existingSettings.onboardingCompleted,
        onboardingCompletedAt:
          settings.onboardingCompletedAt ?? existingSettings.onboardingCompletedAt,
        assistantName: settings.assistantName ?? existingSettings.assistantName,
        uiDensity: isValidUiDensity(settings.uiDensity)
          ? settings.uiDensity
          : existingSettings.uiDensity,
        timelineVerbosity: isValidTimelineVerbosity(settings.timelineVerbosity)
          ? settings.timelineVerbosity
          : existingSettings.timelineVerbosity,
        commandOutputStyle: isValidCommandOutputStyle(settings.commandOutputStyle)
          ? settings.commandOutputStyle
          : existingSettings.commandOutputStyle,
        devRunLoggingEnabled:
          typeof settings.devRunLoggingEnabled === "boolean"
            ? settings.devRunLoggingEnabled
            : existingSettings.devRunLoggingEnabled,
        homeResearchVaultEnabled:
          typeof settings.homeResearchVaultEnabled === "boolean"
            ? settings.homeResearchVaultEnabled
            : existingSettings.homeResearchVaultEnabled,
        homeNextActionsEnabled:
          typeof settings.homeNextActionsEnabled === "boolean"
            ? settings.homeNextActionsEnabled
            : existingSettings.homeNextActionsEnabled,
        costReceiptEnabled:
          typeof settings.costReceiptEnabled === "boolean"
            ? settings.costReceiptEnabled
            : existingSettings.costReceiptEnabled,
        subAgentStatsEnabled:
          typeof settings.subAgentStatsEnabled === "boolean"
            ? settings.subAgentStatsEnabled
            : existingSettings.subAgentStatsEnabled,
        todayFeedEnabled:
          typeof settings.todayFeedEnabled === "boolean"
            ? settings.todayFeedEnabled
            : existingSettings.todayFeedEnabled,
        autoOpenTurnOutput:
          typeof settings.autoOpenTurnOutput === "boolean"
            ? settings.autoOpenTurnOutput
            : existingSettings.autoOpenTurnOutput,
        runningSendMode: isValidRunningSendMode(settings.runningSendMode)
          ? settings.runningSendMode
          : existingSettings.runningSendMode,
        rightPanelMode: isValidRightPanelMode(settings.rightPanelMode)
          ? settings.rightPanelMode
          : existingSettings.rightPanelMode,
      };

      const repository = SecureSettingsRepository.getInstance();
      repository.save("appearance", validatedSettings);
      syncDevLogSettingsFile(validatedSettings.devRunLoggingEnabled === true);
      this.cachedSettings = validatedSettings;
      console.log("[AppearanceManager] Settings saved to encrypted database");
      for (const listener of this.listeners) {
        try {
          listener(validatedSettings);
        } catch {
          // One listener failing must not block the others.
        }
      }
    } catch (error) {
      console.error("[AppearanceManager] Failed to save settings:", error);
      throw error;
    }
  }

  /** Called after every save, e.g. so browser pages can follow the app's theme. */
  static onChange(listener: (settings: AppearanceSettings) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /**
   * Clear the settings cache
   */
  static clearCache(): void {
    this.cachedSettings = null;
  }
}

export function getDevLogCaptureEnabled(): boolean {
  if (process.env.NODE_ENV !== "development") {
    return false;
  }

  try {
    const configPath = path.resolve(process.cwd(), DEV_LOG_SETTINGS_FILE);
    if (!fs.existsSync(configPath)) {
      return false;
    }

    const raw = fs.readFileSync(configPath, "utf-8");
    const parsed = JSON.parse(raw) as { captureEnabled?: boolean };
    return parsed.captureEnabled === true;
  } catch {
    return false;
  }
}

function isValidThemeMode(value: unknown): value is ThemeMode {
  return value === "light" || value === "dark" || value === "system";
}

function isValidVisualTheme(value: unknown): value is VisualTheme {
  return value === "warm" || value === "oblivion" || value === "calm";
}

function isValidAccentColor(value: unknown): value is AccentColor {
  const validColors: AccentColor[] = [
    "cyan",
    "blue",
    "purple",
    "pink",
    "rose",
    "orange",
    "green",
    "teal",
    "coral",
  ];
  return validColors.includes(value as AccentColor);
}

function isValidUiDensity(value: unknown): value is UiDensity {
  return UI_DENSITIES.includes(value as UiDensity);
}

function isValidTimelineVerbosity(value: unknown): value is TimelineVerbosity {
  return value === "summary" || value === "verbose";
}

function isValidCommandOutputStyle(value: unknown): value is CommandOutputStyle {
  return COMMAND_OUTPUT_STYLES.includes(value as CommandOutputStyle);
}

function isValidRunningSendMode(value: unknown): value is RunningSendMode {
  return value === "steer" || value === "queue";
}

function isValidRightPanelMode(value: unknown): value is RightPanelMode {
  return RIGHT_PANEL_MODES.includes(value as RightPanelMode);
}

function syncDevLogSettingsFile(captureEnabled: boolean): void {
  if (process.env.NODE_ENV !== "development") {
    return;
  }
  try {
    const configPath = path.resolve(process.cwd(), DEV_LOG_SETTINGS_FILE);
    fs.mkdirSync(path.dirname(configPath), { recursive: true });
    fs.writeFileSync(
      configPath,
      JSON.stringify(
        {
          captureEnabled,
          updatedAt: new Date().toISOString(),
        },
        null,
        2,
      ),
      "utf-8",
    );
  } catch (error) {
    console.warn("[AppearanceManager] Failed to sync dev-log settings file:", error);
  }
}
