import { TypographySettings, type TypographyProps } from "./TypographySettings";
import { useState } from "react";
import { TodayPrepSetting } from "./TodayPrepSetting";
import { useComposerPredictionsEnabled } from "../hooks/useComposerPredictions";
import {
  ThemeMode,
  AccentColor,
  VisualTheme,
  UiDensity,
  CommandOutputStyle,
  ACCENT_COLORS,
  type RunningSendMode,
} from "../../shared/types";
import {
  SUPPORTED_LANGUAGES,
  LANGUAGE_NAMES,
  changeLanguage,
  type SupportedLanguage,
} from "../i18n";

interface AppearanceSettingsProps extends TypographyProps {
  themeMode: ThemeMode;
  visualTheme: VisualTheme;
  accentColor: AccentColor;
  transparencyEffectsEnabled: boolean;
  onThemeChange: (theme: ThemeMode) => void;
  onVisualThemeChange: (theme: VisualTheme) => void;
  onAccentChange: (accent: AccentColor) => void;
  onTransparencyEffectsEnabledChange: (enabled: boolean) => void;
  uiDensity: UiDensity;
  onUiDensityChange: (density: UiDensity) => void;
  commandOutputStyle: CommandOutputStyle;
  onCommandOutputStyleChange: (style: CommandOutputStyle) => void;
  devRunLoggingEnabled: boolean;
  onDevRunLoggingEnabledChange: (enabled: boolean) => void;
  homeResearchVaultEnabled: boolean;
  homeNextActionsEnabled: boolean;
  onHomeResearchVaultEnabledChange: (enabled: boolean) => void;
  onHomeNextActionsEnabledChange: (enabled: boolean) => void;
  todayFeedEnabled: boolean;
  onTodayFeedEnabledChange: (enabled: boolean) => void;
  costReceiptEnabled: boolean;
  onCostReceiptEnabledChange: (enabled: boolean) => void;
  subAgentStatsEnabled: boolean;
  onSubAgentStatsEnabledChange: (enabled: boolean) => void;
  autoOpenTurnOutput: boolean;
  onAutoOpenTurnOutputChange: (enabled: boolean) => void;
  runningSendMode: RunningSendMode;
  onRunningSendModeChange: (mode: RunningSendMode) => void;
  onShowOnboarding?: () => void;
  onboardingCompletedAt?: string;
}

export function AppearanceSettings({
  themeMode,
  visualTheme,
  accentColor,
  transparencyEffectsEnabled,
  onThemeChange,
  onVisualThemeChange,
  onAccentChange,
  onTransparencyEffectsEnabledChange,
  uiDensity,
  onUiDensityChange,
  typography,
  onTypographyChange,
  commandOutputStyle,
  onCommandOutputStyleChange,
  devRunLoggingEnabled,
  onDevRunLoggingEnabledChange,
  homeResearchVaultEnabled,
  homeNextActionsEnabled,
  onHomeResearchVaultEnabledChange,
  onHomeNextActionsEnabledChange,
  todayFeedEnabled,
  onTodayFeedEnabledChange,
  costReceiptEnabled,
  onCostReceiptEnabledChange,
  subAgentStatsEnabled,
  onSubAgentStatsEnabledChange,
  autoOpenTurnOutput,
  onAutoOpenTurnOutputChange,
  runningSendMode,
  onRunningSendModeChange,
  onShowOnboarding,
  onboardingCompletedAt,
}: AppearanceSettingsProps) {
  const [predictionsEnabled, setPredictionsEnabled] = useComposerPredictionsEnabled();
  const isMac = typeof navigator !== "undefined" && /Mac/i.test(navigator.platform);
  const [currentLanguage, setCurrentLanguage] = useState<SupportedLanguage>("en");
  const isModernVisualTheme = visualTheme === "warm" || visualTheme === "oblivion";
  const formatCompletedDate = (isoString?: string) => {
    if (!isoString) return null;
    try {
      const date = new Date(isoString);
      return date.toLocaleDateString(undefined, {
        year: "numeric",
        month: "long",
        day: "numeric",
      });
    } catch {
      return null;
    }
  };

  return (
    <div className="appearance-settings">
      {/* Onboarding Section - at the top */}
      <div className="settings-section onboarding-section">
        <h3>Setup Wizard</h3>
        <p className="settings-description">
          Re-run the initial setup wizard to configure your AI provider and messaging channels.
          {onboardingCompletedAt && (
            <span className="onboarding-completed-info">
              {" "}
              Completed on {formatCompletedDate(onboardingCompletedAt)}.
            </span>
          )}
        </p>
        <button className="button-secondary show-onboarding-btn" onClick={onShowOnboarding}>
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          >
            <path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5" />
          </svg>
          Show Setup Wizard
        </button>
      </div>

      <div className="settings-section">
        <h3>Appearance</h3>
        <p className="settings-description">Customize the look and feel of the application</p>
      </div>

      <div className="appearance-section">
        <h4>Composer</h4>
        <label className="settings-checkbox">
          <input
            type="checkbox"
            checked={predictionsEnabled}
            aria-describedby="composer-predictions-description"
            onChange={(event) => setPredictionsEnabled(event.target.checked)}
          />
          <span>Enable composer predictions</span>
        </label>
        <p id="composer-predictions-description" className="settings-description">
          Off by default. When enabled, finishing or reopening a conversation with an empty composer
          can send the initial prompt and up to 12 recent messages to the session’s provider or, if
          none is set, your default provider. Suggestions can cost tokens even when ignored. Press
          Tab to fill the draft, then review and send.
        </p>
        <p className="settings-description">When you press Enter while the agent is working:</p>
        <label className="settings-checkbox">
          <input
            type="radio"
            name="running-send-mode"
            checked={runningSendMode === "steer"}
            onChange={() => onRunningSendModeChange("steer")}
          />
          <span>Steer now: the agent reads it at its next step</span>
        </label>
        <label className="settings-checkbox">
          <input
            type="radio"
            name="running-send-mode"
            checked={runningSendMode === "queue"}
            onChange={() => onRunningSendModeChange("queue")}
          />
          <span>Send after this run: it starts a new turn once the agent finishes</span>
        </label>
        <p className="settings-description">
          {isMac ? "⌘Enter" : "Ctrl+Enter"} does the other one. Queued messages can be edited until
          they start.
        </p>
      </div>
      {/* Visual Style */}
      <div className="appearance-section">
        <h4>Visual style</h4>
        <div className="theme-switcher">
          <button
            className={`theme-option ${visualTheme === "terminal" ? "selected" : ""}`}
            onClick={() => onVisualThemeChange("terminal")}
          >
            <div className="theme-option-preview terminal">
              <div className="theme-option-preview-line code-line" />
              <div className="theme-option-preview-line code-line" />
              <div className="theme-option-preview-line code-line" />
            </div>
            <span className="theme-option-label">Terminal</span>
          </button>

          <button
            className={`theme-option ${isModernVisualTheme ? "selected" : ""}`}
            onClick={() => onVisualThemeChange("warm")}
          >
            <div className="theme-option-preview warm">
              <div className="theme-option-preview-line ui-line" />
              <div className="theme-option-preview-line ui-line" />
              <div className="theme-option-preview-line ui-line" />
            </div>
            <span className="theme-option-label">Modern</span>
          </button>

          <button
            className={`theme-option ${visualTheme === "calm" ? "selected" : ""}`}
            onClick={() => onVisualThemeChange("calm")}
          >
            <div className="theme-option-preview calm">
              <div className="theme-option-preview-line ui-line" />
              <div className="theme-option-preview-line ui-line" />
              <div className="theme-option-preview-line ui-line" />
            </div>
            <span className="theme-option-label">Calm</span>
          </button>
        </div>
      </div>

      {/* Interface Density */}
      <TypographySettings typography={typography} onTypographyChange={onTypographyChange} />

      <div className="appearance-section">
        <h4>Interface density</h4>
        <p className="settings-description">
          Controls how much of the interface is visible. Focused hides advanced settings. Full shows
          standard controls. Power unlocks everything.
        </p>
        <div className="theme-switcher">
          <button
            className={`theme-option ${uiDensity === "focused" ? "selected" : ""}`}
            onClick={() => onUiDensityChange("focused")}
          >
            <svg
              className="theme-option-icon"
              width="22"
              height="22"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <rect x="4" y="5" width="16" height="14" rx="2" />
              <line x1="4" y1="12" x2="20" y2="12" />
            </svg>
            <span className="theme-option-label">Focused</span>
          </button>

          <button
            className={`theme-option ${uiDensity === "full" ? "selected" : ""}`}
            onClick={() => onUiDensityChange("full")}
          >
            <svg
              className="theme-option-icon"
              width="22"
              height="22"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <rect x="4" y="4" width="16" height="16" rx="2" />
              <line x1="4" y1="9" x2="20" y2="9" />
              <line x1="4" y1="14" x2="20" y2="14" />
              <line x1="12" y1="4" x2="12" y2="20" />
            </svg>
            <span className="theme-option-label">Full</span>
          </button>

          <button
            className={`theme-option ${uiDensity === "power" ? "selected" : ""}`}
            onClick={() => onUiDensityChange("power")}
          >
            <svg
              className="theme-option-icon"
              width="22"
              height="22"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <rect x="3" y="3" width="18" height="18" rx="2" />
              <line x1="3" y1="8" x2="21" y2="8" />
              <line x1="3" y1="13" x2="21" y2="13" />
              <line x1="3" y1="18" x2="21" y2="18" />
              <line x1="9" y1="3" x2="9" y2="21" />
              <line x1="15" y1="3" x2="15" y2="21" />
            </svg>
            <span className="theme-option-label">Power</span>
          </button>
        </div>
      </div>

      {/* Command Output Style */}
      <div className="appearance-section">
        <h4>Command output</h4>
        <p className="settings-description">
          What opens when you click a shell command in a task. Terminal shows a full window with
          scrollback. Minimal shows a compact shell card: the command stays pinned while the output
          scrolls, and both can be copied.
        </p>
        <div className="theme-switcher">
          <button
            className={`theme-option ${commandOutputStyle === "terminal" ? "selected" : ""}`}
            onClick={() => onCommandOutputStyleChange("terminal")}
          >
            <svg
              className="theme-option-icon"
              width="22"
              height="22"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <rect x="3" y="4" width="18" height="16" rx="2" />
              <line x1="3" y1="8" x2="21" y2="8" />
              <polyline points="7 12 9.5 14 7 16" />
              <line x1="12" y1="16" x2="16" y2="16" />
            </svg>
            <span className="theme-option-label">Terminal</span>
          </button>

          <button
            className={`theme-option ${commandOutputStyle === "minimal" ? "selected" : ""}`}
            onClick={() => onCommandOutputStyleChange("minimal")}
          >
            <svg
              className="theme-option-icon"
              width="22"
              height="22"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <circle cx="5" cy="7" r="1.5" />
              <line x1="9" y1="7" x2="20" y2="7" />
              <line x1="9" y1="12" x2="18" y2="12" />
              <line x1="9" y1="17" x2="14" y2="17" />
            </svg>
            <span className="theme-option-label">Minimal</span>
          </button>
        </div>
      </div>

      {/* Theme Mode */}
      <div className="appearance-section">
        <h4>Color mode</h4>
        <div className="theme-switcher">
          <button
            className={`theme-option ${themeMode === "light" ? "selected" : ""}`}
            onClick={() => onThemeChange("light")}
          >
            <svg
              className="theme-option-icon"
              width="22"
              height="22"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <circle cx="12" cy="12" r="5" />
              <line x1="12" y1="1" x2="12" y2="3" />
              <line x1="12" y1="21" x2="12" y2="23" />
              <line x1="4.22" y1="4.22" x2="5.64" y2="5.64" />
              <line x1="18.36" y1="18.36" x2="19.78" y2="19.78" />
              <line x1="1" y1="12" x2="3" y2="12" />
              <line x1="21" y1="12" x2="23" y2="12" />
              <line x1="4.22" y1="19.78" x2="5.64" y2="18.36" />
              <line x1="18.36" y1="5.64" x2="19.78" y2="4.22" />
            </svg>
            <div className="theme-option-preview light">
              <div className="theme-option-preview-line" />
              <div className="theme-option-preview-line" />
              <div className="theme-option-preview-line" />
            </div>
            <span className="theme-option-label">Light</span>
          </button>

          <button
            className={`theme-option ${themeMode === "dark" ? "selected" : ""}`}
            onClick={() => onThemeChange("dark")}
          >
            <svg
              className="theme-option-icon"
              width="22"
              height="22"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
            </svg>
            <div className="theme-option-preview dark">
              <div className="theme-option-preview-line" />
              <div className="theme-option-preview-line" />
              <div className="theme-option-preview-line" />
            </div>
            <span className="theme-option-label">Dark</span>
          </button>

          <button
            className={`theme-option ${themeMode === "system" ? "selected" : ""}`}
            onClick={() => onThemeChange("system")}
          >
            <svg
              className="theme-option-icon"
              width="22"
              height="22"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <rect x="2" y="3" width="20" height="14" rx="2" ry="2" />
              <line x1="8" y1="21" x2="16" y2="21" />
              <line x1="12" y1="17" x2="12" y2="21" />
            </svg>
            <div className="theme-option-preview system" />
            <span className="theme-option-label">
              System <span className="theme-option-sublabel">(Auto)</span>
            </span>
          </button>
        </div>
      </div>

      {/* Accent Color */}
      <div className="appearance-section">
        <h4>Accent color</h4>
        <div className="color-swatch-strip">
          {ACCENT_COLORS.map((color) => (
            <button
              key={color.id}
              className={`color-swatch-btn ${accentColor === color.id ? "selected" : ""}`}
              onClick={() => onAccentChange(color.id)}
              aria-label={color.label}
              aria-pressed={accentColor === color.id}
            >
              <div className={`color-swatch ${color.id}`}>
                {accentColor === color.id && (
                  <svg
                    className="color-check"
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="#fff"
                    strokeWidth="3"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <polyline points="20 6 9 17 4 12" />
                  </svg>
                )}
              </div>
            </button>
          ))}
        </div>
        <span className="color-swatch-selected-label">
          {ACCENT_COLORS.find((c) => c.id === accentColor)?.label}
        </span>
      </div>

      <div className="appearance-section">
        <h4>Home widgets</h4>
        <p className="settings-description">
          Optional workspace widgets shown near the composer. Both are off by default.
        </p>
        <label className="settings-checkbox">
          <input
            type="checkbox"
            checked={homeResearchVaultEnabled}
            onChange={(event) => onHomeResearchVaultEnabledChange(event.target.checked)}
          />
          <span>Show research vault</span>
        </label>
        <label className="settings-checkbox">
          <input
            type="checkbox"
            checked={homeNextActionsEnabled}
            onChange={(event) => onHomeNextActionsEnabledChange(event.target.checked)}
          />
          <span>Show next actions</span>
        </label>
      </div>

      <div className="appearance-section">
        <h4>Today (preview)</h4>
        <p className="settings-description">
          Changes to the Calm home's Today list. Off by default.
        </p>
        <label className="settings-checkbox">
          <input
            type="checkbox"
            checked={todayFeedEnabled}
            onChange={(event) => onTodayFeedEnabledChange(event.target.checked)}
          />
          <span>
            Say what was checked, list everything waiting, start work without leaving Today, and
            rate suggestions
          </span>
        </label>
        <TodayPrepSetting disabled={!todayFeedEnabled} />
      </div>

      <div className="appearance-section">
        <h4>Task panel</h4>
        <p className="settings-description">
          Optional right-panel sections and behavior. All off by default.
        </p>
        <label className="settings-checkbox">
          <input
            type="checkbox"
            checked={costReceiptEnabled}
            onChange={(event) => onCostReceiptEnabledChange(event.target.checked)}
          />
          <span>Show cost receipt</span>
        </label>
        <label className="settings-checkbox">
          <input
            type="checkbox"
            checked={subAgentStatsEnabled}
            onChange={(event) => onSubAgentStatsEnabledChange(event.target.checked)}
          />
          <span>Show sub-agent stats</span>
        </label>
        <label className="settings-checkbox">
          <input
            type="checkbox"
            checked={autoOpenTurnOutput}
            onChange={(event) => onAutoOpenTurnOutputChange(event.target.checked)}
          />
          <span>Open a new document, sheet, deck or page when a turn finishes</span>
        </label>
      </div>

      <div className="appearance-section">
        <h4>Transparency effects</h4>
        <p className="settings-description">
          Use translucent macOS materials and blur effects. Turn this off on virtual machines or
          systems where dark mode looks washed out.
        </p>
        <label className="settings-checkbox">
          <input
            type="checkbox"
            checked={transparencyEffectsEnabled}
            onChange={(event) => onTransparencyEffectsEnabledChange(event.target.checked)}
          />
          <span>Enable translucent window materials</span>
        </label>
      </div>

      {/* Language */}
      <div className="appearance-section">
        <h4>Language</h4>
        <p className="settings-description">Choose the interface language.</p>
        <div className="theme-switcher">
          {SUPPORTED_LANGUAGES.map((lang) => (
            <button
              key={lang}
              className={`theme-option ${currentLanguage === lang ? "selected" : ""}`}
              onClick={() => {
                setCurrentLanguage(lang);
                void changeLanguage(lang);
              }}
            >
              <span className="theme-option-label">{LANGUAGE_NAMES[lang]}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="appearance-section">
        <h4>Developer logging</h4>
        <p className="settings-description">
          {window.coworkBrowserHost === true ? (
            "Configure host development logging in the desktop app. Browser appearance preferences do not change host logging."
          ) : (
            <>
              When enabled, <code>npm run dev</code> writes redacted text and structured JSONL logs
              to <code>logs/</code> with automatic cleanup.
            </>
          )}
        </p>
        <label className="settings-checkbox">
          <input
            type="checkbox"
            checked={devRunLoggingEnabled}
            disabled={window.coworkBrowserHost === true}
            title={
              window.coworkBrowserHost === true
                ? "Configure host development logging in the desktop app."
                : undefined
            }
            onChange={(event) => onDevRunLoggingEnabledChange(event.target.checked)}
          />
          <span>Capture `npm run dev` logs locally (default: off)</span>
        </label>
      </div>
    </div>
  );
}
