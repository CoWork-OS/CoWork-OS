import { CircleCheckBig } from "lucide-react";
import type {
  PersonalityConfigV2,
  PersonaDefinition,
  EmojiUsage,
  ResponseLength,
  CodeCommentStyle,
  ExplanationDepth,
} from "../../../shared/types";
import { ANALOGY_DOMAINS } from "../../../shared/types";
import { useTranslation } from "../../i18n/useTranslation";
import {
  analogyDomainName,
  personaDescription,
  personaName,
  styleOptionLabel,
} from "./personality-copy";

interface PersonalityStyleTabProps {
  config: PersonalityConfigV2;
  personas: PersonaDefinition[];
  onUpdate: (updates: Partial<PersonalityConfigV2>) => void;
  onSave: () => Promise<void>;
  saving: boolean;
}

export function PersonalityStyleTab({
  config,
  personas,
  onUpdate,
  onSave,
  saving: _saving,
}: PersonalityStyleTabProps) {
  const style = config.style;
  const quirks = config.quirks ?? {};
  const { t, language } = useTranslation();
  const optionLabel = (group: string, option: string) =>
    styleOptionLabel(t, group, option, option.charAt(0).toUpperCase() + option.slice(1));

  const setStyle = <K extends keyof typeof style>(key: K, value: (typeof style)[K]) => {
    onUpdate({ style: { ...style, [key]: value } });
    onSave();
  };

  const setQuirk = <K extends keyof typeof quirks>(key: K, value: (typeof quirks)[K]) => {
    onUpdate({ quirks: { ...quirks, [key]: value } });
    onSave();
  };

  const setPersona = (id: string) => {
    onUpdate({ activePersona: id as PersonalityConfigV2["activePersona"] });
    onSave();
  };

  return (
    <div className="personality-style-tab settings-section" lang={language}>
      <h3>{t("settings.personality.style.heading")}</h3>
      <p className="settings-description">{t("settings.personality.style.description")}</p>

      <div className="style-controls">
        <div className="style-control">
          <label>{t("settings.personality.style.emojiUsage")}</label>
          <div className="style-options">
            {(["none", "minimal", "moderate", "expressive"] as EmojiUsage[]).map((opt) => (
              <button
                key={opt}
                type="button"
                className={`style-option ${style.emojiUsage === opt ? "selected" : ""}`}
                onClick={() => setStyle("emojiUsage", opt)}
              >
                {optionLabel("emojiUsage", opt)}
              </button>
            ))}
          </div>
        </div>

        <div className="style-control">
          <label>{t("settings.personality.style.responseLength")}</label>
          <div className="style-options">
            {(["terse", "balanced", "detailed"] as ResponseLength[]).map((opt) => (
              <button
                key={opt}
                type="button"
                className={`style-option ${style.responseLength === opt ? "selected" : ""}`}
                onClick={() => setStyle("responseLength", opt)}
              >
                {optionLabel("responseLength", opt)}
              </button>
            ))}
          </div>
        </div>

        <div className="style-control">
          <label>{t("settings.personality.style.codeComments")}</label>
          <div className="style-options">
            {(["minimal", "moderate", "verbose"] as CodeCommentStyle[]).map((opt) => (
              <button
                key={opt}
                type="button"
                className={`style-option ${style.codeCommentStyle === opt ? "selected" : ""}`}
                onClick={() => setStyle("codeCommentStyle", opt)}
              >
                {optionLabel("codeComments", opt)}
              </button>
            ))}
          </div>
        </div>

        <div className="style-control">
          <label>{t("settings.personality.style.explanationDepth")}</label>
          <div className="style-options">
            {(["expert", "balanced", "teaching"] as ExplanationDepth[]).map((opt) => (
              <button
                key={opt}
                type="button"
                className={`style-option ${style.explanationDepth === opt ? "selected" : ""}`}
                onClick={() => setStyle("explanationDepth", opt)}
              >
                {optionLabel("explanationDepth", opt)}
              </button>
            ))}
          </div>
        </div>

        <div className="style-control">
          <label>{t("settings.personality.style.formality")}</label>
          <div className="style-options">
            {(["casual", "balanced", "formal"] as const).map((opt) => (
              <button
                key={opt}
                type="button"
                className={`style-option ${style.formality === opt ? "selected" : ""}`}
                onClick={() => setStyle("formality", opt)}
              >
                {optionLabel("formality", opt)}
              </button>
            ))}
          </div>
        </div>

        <div className="style-control">
          <label>{t("settings.personality.style.structure")}</label>
          <div className="style-options">
            {(["freeform", "bullets", "structured", "headers"] as const).map((opt) => (
              <button
                key={opt}
                type="button"
                className={`style-option ${style.structurePreference === opt ? "selected" : ""}`}
                onClick={() => setStyle("structurePreference", opt)}
              >
                {optionLabel("structure", opt)}
              </button>
            ))}
          </div>
        </div>

        <div className="style-control">
          <label>{t("settings.personality.style.proactivity")}</label>
          <div className="style-options">
            {(["reactive", "balanced", "proactive"] as const).map((opt) => (
              <button
                key={opt}
                type="button"
                className={`style-option ${style.proactivity === opt ? "selected" : ""}`}
                onClick={() => setStyle("proactivity", opt)}
              >
                {optionLabel("proactivity", opt)}
              </button>
            ))}
          </div>
        </div>

        <div className="style-control">
          <label>{t("settings.personality.style.errorHandling")}</label>
          <div className="style-options">
            {(["gentle", "direct", "detailed"] as const).map((opt) => (
              <button
                key={opt}
                type="button"
                className={`style-option ${style.errorHandling === opt ? "selected" : ""}`}
                onClick={() => setStyle("errorHandling", opt)}
              >
                {optionLabel("errorHandling", opt)}
              </button>
            ))}
          </div>
        </div>
      </div>

      <details className="quirks-collapse">
        <summary>{t("settings.personality.style.quirks")}</summary>
        <div className="quirks-controls">
          <div className="form-group">
            <label htmlFor="catchphrase">{t("settings.personality.style.quirksCatchphrase")}</label>
            <input
              id="catchphrase"
              type="text"
              className="settings-input"
              placeholder={t("settings.personality.style.quirksCatchphrasePlaceholder")}
              value={quirks.catchphrase ?? ""}
              onChange={(e) => setQuirk("catchphrase", e.target.value)}
              maxLength={100}
            />
          </div>
          <div className="form-group">
            <label htmlFor="signoff">{t("settings.personality.style.quirksSignoff")}</label>
            <input
              id="signoff"
              type="text"
              className="settings-input"
              placeholder={t("settings.personality.style.quirksSignoffPlaceholder")}
              value={quirks.signOff ?? ""}
              onChange={(e) => setQuirk("signOff", e.target.value)}
              maxLength={100}
            />
          </div>
          <div className="form-group">
            <label>{t("settings.personality.style.quirksAnalogyDomain")}</label>
            <div className="analogy-grid">
              {(Object.keys(ANALOGY_DOMAINS) as (keyof typeof ANALOGY_DOMAINS)[]).map((d) => (
                <button
                  key={d}
                  type="button"
                  className={`analogy-option ${quirks.analogyDomain === d ? "selected" : ""}`}
                  onClick={() => setQuirk("analogyDomain", d)}
                >
                  {analogyDomainName(t, d, ANALOGY_DOMAINS[d].name)}
                </button>
              ))}
            </div>
          </div>
        </div>
      </details>

      <details className="persona-collapse">
        <summary>{t("settings.personality.style.personaOverlay")}</summary>
        <div className="persona-grid">
          {personas.map((p) => (
            <div
              key={p.id}
              role="button"
              tabIndex={0}
              className={`persona-card ${config.activePersona === p.id ? "selected" : ""}`}
              onClick={() => setPersona(p.id)}
              onKeyDown={(e) => e.key === "Enter" && setPersona(p.id)}
            >
              <div className="persona-card-icon">{p.icon}</div>
              <div className="persona-card-content">
                <div className="persona-card-name">{personaName(t, p.id, p.name)}</div>
                <div className="persona-card-description">
                  {personaDescription(t, p.id, p.description)}
                </div>
              </div>
              {config.activePersona === p.id && (
                <div className="persona-card-check">
                  <CircleCheckBig size={20} strokeWidth={1.5} />
                </div>
              )}
            </div>
          ))}
        </div>
      </details>
    </div>
  );
}
