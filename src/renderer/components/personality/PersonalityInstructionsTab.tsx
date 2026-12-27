import { useState } from "react";
import type { PersonalityConfigV2, BehavioralRule, ExpertiseArea } from "../../../shared/types";
import { useTranslation } from "../../i18n/useTranslation";
import { expertiseLevelLabel, ruleTypeLabel } from "./personality-copy";

interface PersonalityInstructionsTabProps {
  config: PersonalityConfigV2;
  onUpdate: (updates: Partial<PersonalityConfigV2>) => void;
  onSave: () => Promise<void>;
  saving: boolean;
}

const RULE_TYPES: BehavioralRule["type"][] = ["always", "never", "prefer", "avoid"];

export function PersonalityInstructionsTab({
  config,
  onUpdate,
  onSave,
  saving,
}: PersonalityInstructionsTabProps) {
  const { t, language } = useTranslation();
  const [newRuleType, setNewRuleType] = useState<BehavioralRule["type"]>("always");
  const [newRuleText, setNewRuleText] = useState("");
  const [newExpertiseDomain, setNewExpertiseDomain] = useState("");
  const [newExpertiseLevel, setNewExpertiseLevel] = useState<ExpertiseArea["level"]>("proficient");

  // A rule or area already in the list is not added again: each copy went into the
  // system prompt ("- ALWAYS: Use metric units" twice).
  const sameText = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

  const addRule = () => {
    if (!newRuleText.trim()) return;
    const rules = [...(config.rules ?? [])];
    if (rules.some((r) => r.type === newRuleType && sameText(r.rule, newRuleText))) {
      setNewRuleText("");
      return;
    }
    rules.push({
      id: `rule-${Date.now()}`,
      type: newRuleType,
      rule: newRuleText.trim(),
      enabled: true,
    });
    onUpdate({ rules });
    setNewRuleText("");
    onSave();
  };

  const removeRule = (id: string) => {
    onUpdate({
      rules: (config.rules ?? []).filter((r) => r.id !== id),
    });
    onSave();
  };

  const toggleRule = (id: string) => {
    onUpdate({
      rules: (config.rules ?? []).map((r) => (r.id === id ? { ...r, enabled: !r.enabled } : r)),
    });
    onSave();
  };

  const addExpertise = () => {
    if (!newExpertiseDomain.trim()) return;
    const expertise = [...(config.expertise ?? [])];
    if (expertise.some((e) => sameText(e.domain, newExpertiseDomain))) {
      setNewExpertiseDomain("");
      return;
    }
    expertise.push({
      id: `ex-${Date.now()}`,
      domain: newExpertiseDomain.trim(),
      level: newExpertiseLevel,
    });
    onUpdate({ expertise });
    setNewExpertiseDomain("");
    onSave();
  };

  const removeExpertise = (id: string) => {
    onUpdate({
      expertise: (config.expertise ?? []).filter((e) => e.id !== id),
    });
    onSave();
  };

  return (
    <div className="personality-instructions-tab settings-section" lang={language}>
      <h3>{t("settings.personality.instructions.heading")}</h3>
      <p className="settings-description">{t("settings.personality.instructions.description")}</p>

      <div className="form-group">
        <label htmlFor="about-user">{t("settings.personality.instructions.aboutUser")}</label>
        <p className="style-hint">{t("settings.personality.instructions.aboutUserHint")}</p>
        <textarea
          id="about-user"
          className="settings-textarea"
          placeholder={t("settings.personality.instructions.aboutUserPlaceholder")}
          value={config.customInstructions?.aboutUser ?? ""}
          onChange={(e) =>
            onUpdate({
              customInstructions: {
                ...config.customInstructions,
                aboutUser: e.target.value,
              },
            })
          }
          rows={3}
        />
      </div>

      <div className="form-group">
        <label htmlFor="response-guidance">
          {t("settings.personality.instructions.responseGuidance")}
        </label>
        <p className="style-hint">{t("settings.personality.instructions.responseGuidanceHint")}</p>
        <textarea
          id="response-guidance"
          className="settings-textarea"
          placeholder={t("settings.personality.instructions.responseGuidancePlaceholder")}
          value={config.customInstructions?.responseGuidance ?? ""}
          onChange={(e) =>
            onUpdate({
              customInstructions: {
                ...config.customInstructions,
                responseGuidance: e.target.value,
              },
            })
          }
          rows={3}
        />
      </div>

      <div className="form-group">
        <button className="button-primary" onClick={onSave} disabled={saving}>
          {saving
            ? t("settings.personality.instructions.saving")
            : t("settings.personality.instructions.saveInstructions")}
        </button>
      </div>

      <div className="behavioral-rules">
        <h4>{t("settings.personality.instructions.behavioralRules")}</h4>
        <div className="rules-list">
          {(config.rules ?? []).map((r) => (
            <div key={r.id} className="rule-item">
              <input type="checkbox" checked={r.enabled} onChange={() => toggleRule(r.id)} />
              <span className="rule-type">{ruleTypeLabel(t, r.type, r.type.toUpperCase())}:</span>
              <span className="rule-text">{r.rule}</span>
              <button
                type="button"
                className="button-small rule-remove"
                onClick={() => removeRule(r.id)}
              >
                {t("settings.personality.instructions.remove")}
              </button>
            </div>
          ))}
        </div>
        <div className="add-rule-row">
          <select
            value={newRuleType}
            onChange={(e) => setNewRuleType(e.target.value as BehavioralRule["type"])}
          >
            {RULE_TYPES.map((ruleType) => (
              <option key={ruleType} value={ruleType}>
                {ruleTypeLabel(t, ruleType, ruleType.toUpperCase())}
              </option>
            ))}
          </select>
          <input
            type="text"
            className="settings-input"
            placeholder={t("settings.personality.instructions.newRulePlaceholder")}
            value={newRuleText}
            onChange={(e) => setNewRuleText(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && addRule()}
          />
          <button
            type="button"
            className="button-primary"
            onClick={addRule}
            disabled={!newRuleText.trim()}
          >
            {t("settings.personality.instructions.add")}
          </button>
        </div>
      </div>

      <div className="expertise-tags">
        <h4>{t("settings.personality.instructions.expertiseAreas")}</h4>
        <div className="expertise-tag-list">
          {(config.expertise ?? []).map((e) => (
            <span key={e.id} className="expertise-tag">
              {e.domain} ({expertiseLevelLabel(t, e.level, e.level)})
              <button type="button" className="tag-remove" onClick={() => removeExpertise(e.id)}>
                ×
              </button>
            </span>
          ))}
        </div>
        <div className="add-expertise-row">
          <input
            type="text"
            className="settings-input"
            placeholder={t("settings.personality.instructions.expertisePlaceholder")}
            value={newExpertiseDomain}
            onChange={(e) => setNewExpertiseDomain(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && addExpertise()}
          />
          <select
            value={newExpertiseLevel}
            onChange={(e) => setNewExpertiseLevel(e.target.value as ExpertiseArea["level"])}
          >
            <option value="familiar">{expertiseLevelLabel(t, "familiar", "Familiar")}</option>
            <option value="proficient">{expertiseLevelLabel(t, "proficient", "Proficient")}</option>
            <option value="expert">{expertiseLevelLabel(t, "expert", "Expert")}</option>
          </select>
          <button
            type="button"
            className="button-primary"
            onClick={addExpertise}
            disabled={!newExpertiseDomain.trim()}
          >
            {t("settings.personality.instructions.add")}
          </button>
        </div>
      </div>
    </div>
  );
}
