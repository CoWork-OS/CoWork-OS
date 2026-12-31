import { useId, type ReactNode } from "react";
import type { AccentColor, ThemeMode, UiDensity, VisualTheme } from "../../shared/types";
import { ACCENT_COLORS } from "../../shared/types";
import { useText } from "../i18n";
import { appearance } from "../i18n/en/appearance";
import { SettingsRow, SettingsSwitch } from "./memory/SettingsRow";
import { TypographySettings, type TypographyProps } from "./TypographySettings";
import "./memory-hub-settings.css";
import "./appearance-settings.css";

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

function LookGroup({ title, children }: { title: string; children: ReactNode }) {
  const titleId = useId();
  return (
    <section className="settings-group" role="group" aria-labelledby={titleId}>
      <h3 id={titleId}>{title}</h3>
      <div className="look-options">{children}</div>
    </section>
  );
}

/** A small drawing of the app window: rail, sidebar, and a conversation with its message box. */
function LookWindow({ look }: { look: string }) {
  return (
    <span className={`look-window ${look}`}>
      <span className="look-sidebar">
        <i />
        <i />
        <i />
      </span>
      <span className="look-main">
        <i />
        <i />
        <span className="look-composer" />
      </span>
    </span>
  );
}

function LookOption(props: {
  label: string;
  look: "light" | "dark" | "system" | "calm" | "modern";
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      className="look-option"
      aria-pressed={props.selected}
      onClick={props.onSelect}
    >
      <span className="look-preview" aria-hidden="true">
        {props.look === "system" ? (
          <>
            <LookWindow look="light" />
            <LookWindow look="dark" />
          </>
        ) : (
          <LookWindow look={props.look} />
        )}
      </span>
      <span>{props.label}</span>
    </button>
  );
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
  const isMac = window.electronAPI?.getPlatform?.() === "darwin";

  return (
    <div className="appearance-settings" data-accent={accentColor}>
      <div className="appearance-looks">
        <LookGroup title={t("colorMode")}>
          <LookOption
            label={t("colorModeLight")}
            look="light"
            selected={themeMode === "light"}
            onSelect={() => onThemeChange("light")}
          />
          <LookOption
            label={t("colorModeDark")}
            look="dark"
            selected={themeMode === "dark"}
            onSelect={() => onThemeChange("dark")}
          />
          <LookOption
            label={t("colorModeSystem")}
            look="system"
            selected={themeMode === "system"}
            onSelect={() => onThemeChange("system")}
          />
        </LookGroup>
        <LookGroup title={t("visualStyle")}>
          <LookOption
            label={t("visualStyleCalm")}
            look="calm"
            selected={visualTheme === "calm"}
            onSelect={() => onVisualThemeChange("calm")}
          />
          <LookOption
            label={t("visualStyleModern")}
            look="modern"
            selected={visualTheme !== "calm"}
            onSelect={() => onVisualThemeChange("warm")}
          />
        </LookGroup>
      </div>

      <section className="settings-group">
        <SettingsRow label={t("accentColor")} hint={t(`accent.${accentColor}`)}>
          <div className="accent-swatches" role="group" aria-label={t("accentColor")}>
            {ACCENT_COLORS.map((color) => (
              <button
                key={color}
                type="button"
                className="accent-swatch"
                data-accent={color}
                onClick={() => onAccentChange(color)}
                title={t(`accent.${color}`)}
                aria-label={t(`accent.${color}`)}
                aria-pressed={accentColor === color}
              />
            ))}
          </div>
        </SettingsRow>
      </section>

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
