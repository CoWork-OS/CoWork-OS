import { Briefcase, Smile, Zap, Palette, Wrench, Coffee } from "lucide-react";
import type { PersonalityConfigV2, PersonalityTrait } from "../../../shared/types";
import { TRAIT_DEFINITIONS } from "../../../shared/types";
import { useTranslation } from "../../i18n/useTranslation";
import {
  traitHighLabel,
  traitLabel,
  traitLowLabel,
  traitPresetDescription,
  traitPresetName,
} from "./personality-copy";

const PRESET_ICONS: Record<string, typeof Briefcase> = {
  professional: Briefcase,
  friendly: Smile,
  concise: Zap,
  creative: Palette,
  technical: Wrench,
  casual: Coffee,
};

interface PersonalityTraitsTabProps {
  config: PersonalityConfigV2;
  presets: Record<
    string,
    { name: string; description: string; icon: string; traits: Record<string, number> }
  >;
  onUpdate: (updates: Partial<PersonalityConfigV2>) => void;
  onSave: () => Promise<void>;
  saving: boolean;
  onToast?: (msg: string) => void;
}

export function PersonalityTraitsTab({
  config,
  presets,
  onUpdate,
  onSave,
  saving: _saving,
  onToast,
}: PersonalityTraitsTabProps) {
  const { t, language } = useTranslation();

  const applyPreset = (presetId: string) => {
    const preset = presets[presetId];
    if (!preset) return;
    const traits: PersonalityTrait[] = TRAIT_DEFINITIONS.map((def) => ({
      id: def.id,
      label: def.label,
      intensity: preset.traits[def.id] ?? def.defaultIntensity,
      description: def.description,
    }));
    onUpdate({ traits });
    onSave();
    onToast?.(
      t("settings.personality.traits.appliedToast", {
        name: traitPresetName(t, presetId, preset.name),
      }),
    );
  };

  const setTraitIntensity = (id: string, intensity: number) => {
    const traits = config.traits.map((t) => (t.id === id ? { ...t, intensity } : t));
    onUpdate({ traits });
  };

  return (
    <div className="personality-traits-tab settings-section" lang={language}>
      <h3>{t("settings.personality.traits.heading")}</h3>
      <p className="settings-description">{t("settings.personality.traits.description")}</p>

      <div className="preset-quick-start">
        <h4>{t("settings.personality.traits.quickStart")}</h4>
        <div className="preset-grid">
          {Object.entries(presets).map(([id, p]) => {
            const Icon = PRESET_ICONS[id];
            return (
              <button
                key={id}
                type="button"
                className="preset-btn"
                onClick={() => applyPreset(id)}
                title={traitPresetDescription(t, id, p.description)}
              >
                {Icon ? <Icon size={18} /> : null}
                <span>{traitPresetName(t, id, p.name)}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="trait-sliders">
        <h4>{t("settings.personality.traits.mixer")}</h4>
        {config.traits.map((trait) => {
          const def = TRAIT_DEFINITIONS.find((d) => d.id === trait.id);
          if (!def) return null;
          const label =
            trait.intensity >= 70
              ? traitHighLabel(t, def.id, def.highLabel)
              : trait.intensity <= 30
                ? traitLowLabel(t, def.id, def.lowLabel)
                : t("settings.personality.traits.balanced");
          return (
            <div key={trait.id} className="trait-row">
              <label>
                {traitLabel(t, def.id, def.label)}: {trait.intensity} — {label}
              </label>
              <input
                type="range"
                min={0}
                max={100}
                value={trait.intensity}
                onChange={(e) => setTraitIntensity(trait.id, parseInt(e.target.value, 10))}
                onMouseUp={onSave}
                onTouchEnd={onSave}
              />
            </div>
          );
        })}
      </div>

      <details className="persona-overlay-collapse">
        <summary>{t("settings.personality.traits.personaOverlay")}</summary>
        <p className="style-hint">{t("settings.personality.traits.personaOverlayHint")}</p>
      </details>
    </div>
  );
}
