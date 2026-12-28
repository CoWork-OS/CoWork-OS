import { useRef, useState } from "react";
import {
  DEFAULT_TYPOGRAPHY,
  INTERFACE_FONTS,
  INTERFACE_SIZES,
  MONOSPACE_FONTS,
  MONOSPACE_SIZES,
  type Typography,
} from "../../shared/typography";
import { SettingsSwitch } from "./memory/SettingsRow";
import "./typography-settings.css";

export interface TypographyProps {
  typography: Typography;
  onTypographyChange: (value: Typography) => void;
}

export function TypographySettings({ typography, onTypographyChange }: TypographyProps) {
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

  return (
    <section className="appearance-section typography-settings" aria-label="Typography">
      <div className="typography-heading">
        <h4>Typography</h4>
        <button
          type="button"
          className="button-secondary"
          onClick={() => void save(DEFAULT_TYPOGRAPHY)}
        >
          Reset typography
        </button>
      </div>
      {(["interface", "monospace"] as const).map((kind) => {
        const ui = kind === "interface";
        const label = ui ? "Interface" : "Monospace";
        const families = ui ? INTERFACE_FONTS : MONOSPACE_FONTS;
        const sizes = ui ? INTERFACE_SIZES : MONOSPACE_SIZES;
        const fontKey = `${kind}Font` as const;
        const sizeKey = `${kind}Size` as const;
        return (
          <div className="typography-row" key={kind}>
            <div className="typography-controls">
              <div>
                <strong>{label} font</strong>
                <p className="settings-description">
                  {ui
                    ? "Menus and controls scale with this size. Chat uses " +
                      Number((typography.interfaceSize * 0.875).toFixed(1)) +
                      " px."
                    : "Code blocks, diffs, plain text previews and the terminal."}
                </p>
              </div>
              <select
                aria-label={`${label} font`}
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
                      {ui && mac && id === "system" ? "SF Pro" : name}
                    </option>
                  );
                })}
              </select>
              <select
                aria-label={`${label} font size`}
                value={typography[sizeKey]}
                onChange={(e) => void save({ ...typography, [sizeKey]: Number(e.target.value) })}
              >
                {sizes.map((size) => (
                  <option key={size} value={size}>
                    {size} px
                  </option>
                ))}
              </select>
            </div>
            {ui ? (
              <div className="typography-preview">
                Review the <strong>April report</strong> and summarize the changes for the team.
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
          <strong>Word wrap</strong>
          <p className="settings-description">
            Wrap long lines in code blocks, diffs and file previews.
          </p>
        </div>
        <SettingsSwitch
          label="Word wrap"
          checked={typography.wordWrap}
          onChange={(wordWrap) => void save({ ...typography, wordWrap })}
        />
      </div>
      {error && <p role="alert">Couldn’t save typography. Changes apply to this window only.</p>}
    </section>
  );
}
