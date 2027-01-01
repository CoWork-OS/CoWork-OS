import { useRef, useState, type CSSProperties } from "react";
import { X } from "lucide-react";
import {
  BUILT_IN_COLOR_THEMES,
  MAX_OWN_COLOR_THEMES,
  type ColorTheme,
  type ColorThemeMode,
  type ColorThemeSettings,
} from "../../shared/color-themes";
import type { ThemeMode } from "../../shared/types";
import { useText } from "../i18n";
import { appearance } from "../i18n/en/appearance";
import { showColorThemes, useColorThemes } from "../state/color-theme-store";
import { colorThemeVariables } from "../utils/color-theme";
import { MAX_THEME_FILE_BYTES, readVsCodeTheme } from "../utils/vscode-theme";
import { LookWindow } from "./LookWindow";

function previewColors(theme: ColorTheme): CSSProperties {
  const colors = colorThemeVariables(theme);
  return {
    "--look-frame": colors["--calm-sidebar"],
    "--look-main": colors["--calm-page"],
    "--look-line": `color-mix(in srgb, ${colors["--calm-text"]} 40%, transparent)`,
    "--look-edge": colors["--calm-border-strong"],
    "--look-button": colors["--calm-accent"],
  } as CSSProperties;
}

export function ColorThemePicker({
  themeMode,
  onThemeChange,
}: {
  themeMode: ThemeMode;
  onThemeChange: (theme: ThemeMode) => void;
}) {
  const t = useText(appearance);
  const settings = useColorThemes();
  const fileInput = useRef<HTMLInputElement>(null);
  const [notice, setNotice] = useState<{ text: string; failed: boolean } | null>(null);

  const save = async (next: ColorThemeSettings): Promise<boolean> => {
    showColorThemes(next);
    try {
      const result = await window.electronAPI.saveAppearanceSettings({ colorThemes: next });
      if (result.success) return true;
    } catch {
      // Said below.
    }
    setNotice({ text: t("colorThemeSaveFailed"), failed: true });
    return false;
  };

  const choose = (mode: ColorThemeMode, id: string | null) => {
    setNotice(null);
    void save({ ...settings, [mode]: id });
  };

  const importFile = async (file: File) => {
    const fail = (text: string) => setNotice({ text, failed: true });
    setNotice(null);
    if (file.size > MAX_THEME_FILE_BYTES) return fail(t("colorThemeTooLarge"));
    const text = await file.text().catch(() => "");
    const read = readVsCodeTheme(text, file.name, `own-${crypto.randomUUID()}`);
    if ("problem" in read) {
      return fail(
        t(
          read.problem === "needsAnotherFile"
            ? "colorThemeNeedsAnotherFile"
            : "colorThemeNotATheme",
        ),
      );
    }
    // The same theme again is a newer version of it.
    const earlier = settings.own.find(
      (theme) => theme.name === read.name && theme.mode === read.mode,
    );
    if (!earlier && settings.own.length >= MAX_OWN_COLOR_THEMES) {
      return fail(t("colorThemeTooMany", { count: MAX_OWN_COLOR_THEMES }));
    }
    const theme = earlier ? { ...read, id: earlier.id } : read;
    const own = earlier
      ? settings.own.map((entry) => (entry.id === earlier.id ? theme : entry))
      : [...settings.own, theme];
    if (await save({ ...settings, own, [theme.mode]: theme.id })) {
      setNotice({ text: t("colorThemeAdded", { name: theme.name }), failed: false });
    }
    // Show what was just imported, also when it is for the other mode.
    if (themeMode !== "system" && themeMode !== theme.mode) onThemeChange(theme.mode);
  };

  const remove = (theme: ColorTheme) => {
    setNotice(null);
    void save({
      ...settings,
      own: settings.own.filter((entry) => entry.id !== theme.id),
      [theme.mode]: settings[theme.mode] === theme.id ? null : settings[theme.mode],
    });
  };

  const modes: ColorThemeMode[] = themeMode === "system" ? ["light", "dark"] : [themeMode];

  return (
    <section className="settings-group color-themes" aria-label={t("colorThemes")}>
      <div className="typography-heading">
        <h3>{t("colorThemes")}</h3>
        <button
          type="button"
          className="typography-reset"
          onClick={() => fileInput.current?.click()}
        >
          {t("colorThemeImport")}
        </button>
        <input
          ref={fileInput}
          type="file"
          accept=".json,.jsonc,application/json"
          hidden
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void importFile(file);
          }}
        />
      </div>
      {modes.map((mode) => {
        const themes = [
          ...BUILT_IN_COLOR_THEMES.map((theme) => ({
            theme,
            name: t(`colorTheme.${theme.id}`),
            own: false,
          })),
          ...settings.own.map((theme) => ({ theme, name: theme.name, own: true })),
        ].filter(({ theme }) => theme.mode === mode);
        return (
          <div
            key={mode}
            className="look-options"
            role="group"
            aria-label={t(mode === "light" ? "colorThemesLight" : "colorThemesDark")}
          >
            <button
              type="button"
              className="look-option"
              aria-pressed={settings[mode] === null}
              onClick={() => choose(mode, null)}
            >
              <span className="look-preview" aria-hidden="true">
                <LookWindow look={mode} />
              </span>
              <span>{t("colorThemeStandard")}</span>
            </button>
            {themes.map(({ theme, name, own }) => {
              return (
                <div key={theme.id} className="color-theme">
                  <button
                    type="button"
                    className="look-option"
                    aria-pressed={settings[mode] === theme.id}
                    onClick={() => choose(mode, theme.id)}
                  >
                    <span className="look-preview" aria-hidden="true">
                      <LookWindow look={mode} style={previewColors(theme)} />
                    </span>
                    <span className="color-theme-name" title={own ? name : undefined}>
                      {name}
                    </span>
                  </button>
                  {own && (
                    <button
                      type="button"
                      className="color-theme-remove"
                      aria-label={t("colorThemeRemove", { name })}
                      title={t("colorThemeRemove", { name })}
                      onClick={() => remove(theme)}
                    >
                      <X size={12} aria-hidden="true" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        );
      })}
      <p
        className="color-theme-hint"
        role={notice ? (notice.failed ? "alert" : "status") : undefined}
        data-failed={notice?.failed || undefined}
      >
        {notice?.text ?? t("colorThemeImportHint")}
      </p>
    </section>
  );
}
