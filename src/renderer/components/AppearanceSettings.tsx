import type { AccentColor, ThemeMode, UiDensity, VisualTheme } from "../../shared/types";
import { ACCENT_COLORS } from "../../shared/types";
import { useText } from "../i18n";
import { appearance } from "../i18n/en/appearance";
import { SettingsRow, SettingsSwitch } from "./memory/SettingsRow";
import { TypographySettings, type TypographyProps } from "./TypographySettings";
import "./memory-hub-settings.css";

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
}: AppearanceSettingsProps) {
  const t = useText(appearance);
  const isModernVisualTheme = visualTheme === "warm" || visualTheme === "oblivion";
  const isMac = window.electronAPI?.getPlatform?.() === "darwin";

  return (
    <div className="appearance-settings">
      <div className="appearance-section">
        <h4>{t("colorMode")}</h4>
        <div className="theme-switcher">
          <button
            type="button"
            className={`theme-option ${themeMode === "light" ? "selected" : ""}`}
            aria-pressed={themeMode === "light"}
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
            <span className="theme-option-label">{t("colorModeLight")}</span>
          </button>

          <button
            type="button"
            className={`theme-option ${themeMode === "dark" ? "selected" : ""}`}
            aria-pressed={themeMode === "dark"}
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
            <span className="theme-option-label">{t("colorModeDark")}</span>
          </button>

          <button
            type="button"
            className={`theme-option ${themeMode === "system" ? "selected" : ""}`}
            aria-pressed={themeMode === "system"}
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
              {t("colorModeSystem", {
                auto: <span className="theme-option-sublabel">{t("colorModeSystemAuto")}</span>,
              })}
            </span>
          </button>
        </div>
      </div>

      <div className="appearance-section">
        <h4>{t("visualStyle")}</h4>
        <div className="theme-switcher">
          <button
            type="button"
            className={`theme-option ${visualTheme === "terminal" ? "selected" : ""}`}
            aria-pressed={visualTheme === "terminal"}
            onClick={() => onVisualThemeChange("terminal")}
          >
            <div className="theme-option-preview terminal">
              <div className="theme-option-preview-line code-line" />
              <div className="theme-option-preview-line code-line" />
              <div className="theme-option-preview-line code-line" />
            </div>
            <span className="theme-option-label">{t("visualStyleTerminal")}</span>
          </button>

          <button
            type="button"
            className={`theme-option ${isModernVisualTheme ? "selected" : ""}`}
            aria-pressed={isModernVisualTheme}
            onClick={() => onVisualThemeChange("warm")}
          >
            <div className="theme-option-preview warm">
              <div className="theme-option-preview-line ui-line" />
              <div className="theme-option-preview-line ui-line" />
              <div className="theme-option-preview-line ui-line" />
            </div>
            <span className="theme-option-label">{t("visualStyleModern")}</span>
          </button>

          <button
            type="button"
            className={`theme-option ${visualTheme === "calm" ? "selected" : ""}`}
            aria-pressed={visualTheme === "calm"}
            onClick={() => onVisualThemeChange("calm")}
          >
            <div className="theme-option-preview calm">
              <div className="theme-option-preview-line ui-line" />
              <div className="theme-option-preview-line ui-line" />
              <div className="theme-option-preview-line ui-line" />
            </div>
            <span className="theme-option-label">{t("visualStyleCalm")}</span>
          </button>
        </div>
      </div>

      <div className="appearance-section">
        <h4>{t("accentColor")}</h4>
        <div className="color-swatch-strip">
          {ACCENT_COLORS.map((color) => (
            <button
              key={color}
              className={`color-swatch-btn ${accentColor === color ? "selected" : ""}`}
              onClick={() => onAccentChange(color)}
              aria-label={t(`accent.${color}`)}
              aria-pressed={accentColor === color}
            >
              <div className={`color-swatch ${color}`}>
                {accentColor === color && (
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
        <span className="color-swatch-selected-label">{t(`accent.${accentColor}`)}</span>
      </div>

      <TypographySettings typography={typography} onTypographyChange={onTypographyChange} />

      <section className="settings-group">
        <h3>{t("interface")}</h3>
        <SettingsRow label={t("density")} hint={t("densityHint")}>
          <select
            className="settings-select"
            aria-label={t("density")}
            value={uiDensity}
            onChange={(event) => onUiDensityChange(event.target.value as UiDensity)}
          >
            <option value="focused">{t("densityFocused")}</option>
            <option value="full">{t("densityFull")}</option>
            <option value="power">{t("densityPower")}</option>
          </select>
        </SettingsRow>
        {isMac && (
          <SettingsRow label={t("transparency")} hint={t("transparencyHint")}>
            <SettingsSwitch
              label={t("transparency")}
              checked={transparencyEffectsEnabled}
              onChange={onTransparencyEffectsEnabledChange}
            />
          </SettingsRow>
        )}
      </section>
    </div>
  );
}
