import { useRef, useState } from "react";
import {
  DEFAULT_TYPOGRAPHY,
  INTERFACE_FONTS,
  INTERFACE_SIZES,
  MONOSPACE_FONTS,
  MONOSPACE_SIZES,
  type Typography,
} from "../../shared/typography";
import { useText } from "../i18n";
import { appearance } from "../i18n/en/appearance";
import { SettingsSwitch } from "./memory/SettingsRow";
import "./typography-settings.css";

export interface TypographyProps {
  typography: Typography;
  onTypographyChange: (value: Typography) => void;
}

export function TypographySettings({ typography, onTypographyChange }: TypographyProps) {
  const t = useText(appearance);
  const [error, setError] = useState(false);
  const lastSave = useRef(0);
  const mac = /Mac/i.test(navigator.platform);
  const windows = /Win/i.test(navigator.platform);
  const save = async (value: Typography) => {
    const request = ++lastSave.current;
    setError(false);
    onTypographyChange(value);
    try {
      const result = await window.electronAPI.saveAppearanceSettings({ typography: value });
      if (request === lastSave.current) setError(!result.success);
    } catch {
      if (request === lastSave.current) setError(true);
    }
  };

  /** Not every choice is the name of a font. */
  const fontName = (id: string, name: string, ui: boolean): string => {
    if (id === "theme") return t("fontTheme");
    if (id !== "system") return name;
    if (!ui) return t("fontSystemMonospace");
    return mac ? "SF Pro" : t("fontSystem");
  };

  return (
    <section className="appearance-section typography-settings" aria-label={t("typography")}>
      <div className="typography-heading">
        <h4>{t("typography")}</h4>
        <button
          type="button"
          className="button-secondary"
          onClick={() => void save(DEFAULT_TYPOGRAPHY)}
        >
          {t("typographyReset")}
        </button>
      </div>
      {(["interface", "monospace"] as const).map((kind) => {
        const ui = kind === "interface";
        const label = t(ui ? "interfaceFont" : "monospaceFont");
        const families = ui ? INTERFACE_FONTS : MONOSPACE_FONTS;
        const sizes = ui ? INTERFACE_SIZES : MONOSPACE_SIZES;
        const fontKey = `${kind}Font` as const;
        const sizeKey = `${kind}Size` as const;
        return (
          <div className="typography-row" key={kind}>
            <div className="typography-controls">
              <div>
                <strong>{label}</strong>
                <p className="settings-description">
                  {ui
                    ? t("interfaceFontHint", {
                        size: Number((typography.interfaceSize * 0.875).toFixed(1)),
                      })
                    : t("monospaceFontHint")}
                </p>
              </div>
              <select
                aria-label={label}
                value={typography[fontKey]}
                onChange={(e) => void save({ ...typography, [fontKey]: e.target.value })}
              >
                {Object.entries(families).map(([id, name]) => {
                  if (
                    id !== typography[fontKey] &&
                    ((!mac && ["sfMono", "menlo"].includes(id)) ||
                      (!windows && id === "consolas") ||
                      ((windows || mac) && id === "dejavu"))
                  )
                    return null;
                  return (
                    <option key={id} value={id}>
                      {fontName(id, name, ui)}
                    </option>
                  );
                })}
              </select>
              <select
                aria-label={t(ui ? "interfaceFontSize" : "monospaceFontSize")}
                value={typography[sizeKey]}
                onChange={(e) => void save({ ...typography, [sizeKey]: Number(e.target.value) })}
              >
                {sizes.map((size) => (
                  <option key={size} value={size}>
                    {t("fontSizeOption", { size })}
                  </option>
                ))}
              </select>
            </div>
            {ui ? (
              <div className="typography-preview">
                {t("interfaceFontPreview", {
                  report: <strong>{t("interfaceFontPreviewReport")}</strong>,
                })}
              </div>
            ) : (
              <pre className="typography-preview">
                <span>const</span> total = orders.length;{"\n"}
                <span>$</span> npm run build
              </pre>
            )}
          </div>
        );
      })}
      <div className="typography-row typography-wrap">
        <div>
          <strong>{t("wordWrap")}</strong>
          <p className="settings-description">{t("wordWrapHint")}</p>
        </div>
        <SettingsSwitch
          label={t("wordWrap")}
          checked={typography.wordWrap}
          onChange={(wordWrap) => void save({ ...typography, wordWrap })}
        />
      </div>
      {error && <p role="alert">{t("typographySaveFailed")}</p>}
    </section>
  );
}
