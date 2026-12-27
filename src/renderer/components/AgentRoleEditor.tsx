import { useState } from "react";
import { AgentRoleData, AgentCapability } from "../../electron/preload";
import { type CatalogStringKey } from "../i18n/catalog";
import { useTranslation } from "../i18n/useTranslation";
import { localizedBotIconLabel } from "../utils/twin-icons";
import { BOT_COLOR_PRESETS } from "../utils/bot-colors";
import { resolveBotMascot } from "../../shared/bot-mascots";
import { BotMascot } from "./bot-mascot/BotMascot";
import { BotIconPicker } from "./bot-mascot/BotIconPicker";

// Alias for UI usage
type AgentRole = AgentRoleData;

interface AgentRoleEditorProps {
  role: AgentRole;
  isCreating: boolean;
  onSave: (role: AgentRole) => void;
  onCancel: () => void;
  error: string | null;
}

const ALL_CAPABILITIES: {
  value: AgentCapability;
  labelKey: CatalogStringKey;
  icon: string;
  descriptionKey: CatalogStringKey;
}[] = [
  {
    value: "code",
    labelKey: "bots.roleEditor.capability.code.label",
    icon: "💻",
    descriptionKey: "bots.roleEditor.capability.code.description",
  },
  {
    value: "review",
    labelKey: "bots.roleEditor.capability.review.label",
    icon: "🔍",
    descriptionKey: "bots.roleEditor.capability.review.description",
  },
  {
    value: "research",
    labelKey: "bots.roleEditor.capability.research.label",
    icon: "📚",
    descriptionKey: "bots.roleEditor.capability.research.description",
  },
  {
    value: "test",
    labelKey: "bots.roleEditor.capability.test.label",
    icon: "🧪",
    descriptionKey: "bots.roleEditor.capability.test.description",
  },
  {
    value: "document",
    labelKey: "bots.roleEditor.capability.document.label",
    icon: "📝",
    descriptionKey: "bots.roleEditor.capability.document.description",
  },
  {
    value: "plan",
    labelKey: "bots.roleEditor.capability.plan.label",
    icon: "📋",
    descriptionKey: "bots.roleEditor.capability.plan.description",
  },
  {
    value: "design",
    labelKey: "bots.roleEditor.capability.design.label",
    icon: "🎨",
    descriptionKey: "bots.roleEditor.capability.design.description",
  },
  {
    value: "analyze",
    labelKey: "bots.roleEditor.capability.analyze.label",
    icon: "📊",
    descriptionKey: "bots.roleEditor.capability.analyze.description",
  },
];

/**
 * Seniority paces the agent's background check-ins and decides who leads a team. It is not a
 * permission: what an agent may do comes from its sessions' access and its access limit.
 */
const AUTONOMY_LEVELS = [
  {
    value: "intern",
    labelKey: "bots.roleEditor.autonomy.intern.label",
    descriptionKey: "bots.roleEditor.autonomy.intern.description",
  },
  {
    value: "specialist",
    labelKey: "bots.roleEditor.autonomy.specialist.label",
    descriptionKey: "bots.roleEditor.autonomy.specialist.description",
  },
  {
    value: "lead",
    labelKey: "bots.roleEditor.autonomy.lead.label",
    descriptionKey: "bots.roleEditor.autonomy.lead.description",
  },
] as const;

const COLOR_LABEL_KEYS: Record<string, CatalogStringKey> = {
  "#6D28D9": "bots.colors.violet",
  "#1E40AF": "bots.colors.navy",
  "#0F766E": "bots.colors.teal",
  "#3F6212": "bots.colors.moss",
  "#854D0E": "bots.colors.gold",
  "#9A3412": "bots.colors.rust",
  "#9F1239": "bots.colors.wine",
  "#475569": "bots.colors.slate",
};

export function AgentRoleEditor({
  role,
  isCreating,
  onSave,
  onCancel,
  error,
}: AgentRoleEditorProps) {
  const { t, language } = useTranslation();
  const [editedRole, setEditedRole] = useState<AgentRole>(role);
  const [showIconPicker, setShowIconPicker] = useState(false);
  const [showColorPicker, setShowColorPicker] = useState(false);
  const [activeTab, setActiveTab] = useState<"basic" | "capabilities" | "mission" | "advanced">(
    "basic",
  );

  const editedMascot = resolveBotMascot(editedRole.icon);

  const handleChange = <K extends keyof AgentRole>(key: K, value: AgentRole[K]) => {
    setEditedRole((prev) => ({ ...prev, [key]: value }));
  };

  const handleCapabilityToggle = (cap: AgentCapability) => {
    const newCapabilities = editedRole.capabilities.includes(cap)
      ? editedRole.capabilities.filter((c) => c !== cap)
      : [...editedRole.capabilities, cap];
    handleChange("capabilities", newCapabilities);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSave(editedRole);
  };

  const isValid =
    editedRole.name.trim() && editedRole.displayName.trim() && editedRole.capabilities.length > 0;

  return (
    <div className="agent-role-editor" lang={language}>
      <form onSubmit={handleSubmit}>
        <div className="editor-header">
          <button type="button" className="btn-back" onClick={onCancel}>
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <path d="M19 12H5M12 19l-7-7 7-7" />
            </svg>
            {t("bots.roleEditor.back")}
          </button>
          <h3>
            {isCreating ? t("bots.roleEditor.title.create") : t("bots.roleEditor.title.edit")}
          </h3>
          <button type="submit" className="btn-primary" disabled={!isValid}>
            {isCreating ? t("bots.roleEditor.submit.create") : t("bots.roleEditor.submit.save")}
          </button>
        </div>

        {error && <div className="settings-error">{error}</div>}

        <div className="editor-tabs">
          <button
            type="button"
            className={`editor-tab ${activeTab === "basic" ? "active" : ""}`}
            onClick={() => setActiveTab("basic")}
          >
            {t("bots.roleEditor.tab.basic")}
          </button>
          <button
            type="button"
            className={`editor-tab ${activeTab === "capabilities" ? "active" : ""}`}
            onClick={() => setActiveTab("capabilities")}
          >
            {t("bots.roleEditor.tab.capabilities")}
          </button>
          <button
            type="button"
            className={`editor-tab ${activeTab === "mission" ? "active" : ""}`}
            onClick={() => setActiveTab("mission")}
          >
            {t("bots.roleEditor.tab.automation")}
          </button>
          <button
            type="button"
            className={`editor-tab ${activeTab === "advanced" ? "active" : ""}`}
            onClick={() => setActiveTab("advanced")}
          >
            {t("bots.roleEditor.tab.advanced")}
          </button>
        </div>

        <div className="editor-content">
          {activeTab === "basic" && (
            <div className="editor-section">
              <div className="form-row icon-color-row">
                <div className="icon-picker-container">
                  <label>{t("bots.roleEditor.icon")}</label>
                  <button
                    type="button"
                    className="icon-button icon-button-mascot"
                    onClick={() => setShowIconPicker(!showIconPicker)}
                    aria-label={t("bots.roleEditor.iconAria", {
                      label: localizedBotIconLabel(language, editedRole.icon),
                    })}
                    title={localizedBotIconLabel(language, editedRole.icon)}
                  >
                    <BotMascot mascot={editedMascot} size={42} />
                  </button>
                  {showIconPicker && (
                    <div className="picker-dropdown icon-picker-dropdown">
                      <BotIconPicker
                        value={editedRole.icon}
                        onChange={(icon) => {
                          handleChange("icon", icon);
                          setShowIconPicker(false);
                        }}
                      />
                    </div>
                  )}
                </div>

                <div className="color-picker-container">
                  <label>{t("bots.roleEditor.color")}</label>
                  <button
                    type="button"
                    className="color-button"
                    style={{ backgroundColor: editedRole.color }}
                    onClick={() => setShowColorPicker(!showColorPicker)}
                  />
                  {showColorPicker && (
                    <div className="picker-dropdown">
                      <div className="picker-grid">
                        {BOT_COLOR_PRESETS.map((preset) => (
                          <button
                            key={preset.value}
                            type="button"
                            aria-label={t(COLOR_LABEL_KEYS[preset.value] ?? "bots.colors.violet")}
                            title={t(COLOR_LABEL_KEYS[preset.value] ?? "bots.colors.violet")}
                            className={`picker-item color ${editedRole.color === preset.value ? "selected" : ""}`}
                            style={{ backgroundColor: preset.value }}
                            onClick={() => {
                              handleChange("color", preset.value);
                              setShowColorPicker(false);
                            }}
                          />
                        ))}
                      </div>
                      <input
                        type="color"
                        value={editedRole.color}
                        onChange={(e) => handleChange("color", e.target.value)}
                        className="custom-color-input"
                      />
                    </div>
                  )}
                </div>
              </div>

              <div className="form-row">
                <label>
                  {t("bots.roleEditor.internalName")} <span className="required">*</span>
                </label>
                <input
                  type="text"
                  value={editedRole.name}
                  onChange={(e) =>
                    handleChange("name", e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "-"))
                  }
                  placeholder={t("bots.roleEditor.namePlaceholder")}
                  disabled={!isCreating}
                  className={!isCreating ? "disabled" : ""}
                />
                <span className="form-hint">{t("bots.roleEditor.nameHint")}</span>
              </div>

              <div className="form-row">
                <label>
                  {t("bots.roleEditor.displayName")} <span className="required">*</span>
                </label>
                <input
                  type="text"
                  value={editedRole.displayName}
                  onChange={(e) => handleChange("displayName", e.target.value)}
                  placeholder={t("bots.roleEditor.displayNamePlaceholder")}
                />
              </div>

              <div className="form-row">
                <label>{t("bots.roleEditor.description")}</label>
                <textarea
                  value={editedRole.description || ""}
                  onChange={(e) => handleChange("description", e.target.value)}
                  placeholder={t("bots.roleEditor.descriptionPlaceholder")}
                  rows={3}
                />
              </div>
            </div>
          )}

          {activeTab === "capabilities" && (
            <div className="editor-section">
              <p className="section-description">{t("bots.roleEditor.capabilitiesHint")}</p>
              <div className="capabilities-grid">
                {ALL_CAPABILITIES.map((cap) => (
                  <label
                    key={cap.value}
                    className={`capability-option ${editedRole.capabilities.includes(cap.value) ? "selected" : ""}`}
                  >
                    <input
                      type="checkbox"
                      checked={editedRole.capabilities.includes(cap.value)}
                      onChange={() => handleCapabilityToggle(cap.value)}
                    />
                    <span className="capability-icon">{cap.icon}</span>
                    <div className="capability-info">
                      <span className="capability-label">{t(cap.labelKey)}</span>
                      <span className="capability-description">{t(cap.descriptionKey)}</span>
                    </div>
                  </label>
                ))}
              </div>
            </div>
          )}

          {activeTab === "mission" && (
            <div className="editor-section">
              <p className="section-description">{t("bots.roleEditor.automationHint")}</p>

              <div className="form-row">
                <label>{t("team.model.fact.seniority")}</label>
                <div className="autonomy-options">
                  {AUTONOMY_LEVELS.map((level) => (
                    <label
                      key={level.value}
                      className={`autonomy-option ${editedRole.autonomyLevel === level.value ? "selected" : ""}`}
                    >
                      <input
                        type="radio"
                        name="autonomyLevel"
                        value={level.value}
                        checked={editedRole.autonomyLevel === level.value}
                        onChange={(e) =>
                          handleChange(
                            "autonomyLevel",
                            e.target.value as "intern" | "specialist" | "lead",
                          )
                        }
                      />
                      <span className="autonomy-label">{t(level.labelKey)}</span>
                      <span className="autonomy-description">{t(level.descriptionKey)}</span>
                    </label>
                  ))}
                </div>
                <p className="section-description">{t("bots.roleEditor.seniorityNote")}</p>
              </div>

              <div className="form-row">
                <label>{t("bots.roleEditor.soul")}</label>
                <textarea
                  value={editedRole.soul || ""}
                  onChange={(e) => handleChange("soul", e.target.value || undefined)}
                  placeholder={`{
  "communicationStyle": "concise and technical",
  "focusAreas": ["performance", "architecture"],
  "preferences": {
    "codeStyle": "functional",
    "testingApproach": "TDD"
  },
  "avoids": ["over-engineering", "premature optimization"]
}`}
                  rows={8}
                  className="code-textarea"
                />
                <span className="form-hint">{t("bots.roleEditor.soulHint")}</span>
              </div>

              <div className="heartbeat-section">
                <div className="section-header">
                  <h4>{t("bots.roleEditor.coreAutomation")}</h4>
                </div>
                <p className="section-description">{t("bots.roleEditor.coreAutomationNote")}</p>
              </div>
            </div>
          )}

          {activeTab === "advanced" && (
            <div className="editor-section">
              <div className="form-row">
                <label>{t("bots.roleEditor.systemPrompt")}</label>
                <textarea
                  value={editedRole.systemPrompt || ""}
                  onChange={(e) => handleChange("systemPrompt", e.target.value)}
                  placeholder={t("bots.roleEditor.systemPromptPlaceholder")}
                  rows={6}
                />
                <span className="form-hint">{t("bots.roleEditor.systemPromptHint")}</span>
              </div>

              <div className="form-row">
                <label>{t("bots.roleEditor.modelOverride")}</label>
                <input
                  type="text"
                  value={editedRole.modelKey || ""}
                  onChange={(e) => handleChange("modelKey", e.target.value || undefined)}
                  placeholder={t("bots.roleEditor.modelPlaceholder")}
                />
                <span className="form-hint">{t("bots.roleEditor.modelHint")}</span>
              </div>

              <div className="form-row">
                <label>{t("bots.roleEditor.sortOrder")}</label>
                <input
                  type="number"
                  value={editedRole.sortOrder}
                  onChange={(e) => handleChange("sortOrder", parseInt(e.target.value) || 100)}
                  min={1}
                  max={999}
                />
                <span className="form-hint">{t("bots.roleEditor.sortOrderHint")}</span>
              </div>
            </div>
          )}
        </div>
      </form>

      <style>{`
        .agent-role-editor {
          padding: 16px;
          max-width: 800px;
        }

        .editor-header {
          display: flex;
          align-items: center;
          gap: 16px;
          margin-bottom: 20px;
        }

        .editor-header h3 {
          flex: 1;
          margin: 0;
          font-size: 18px;
        }

        .btn-back {
          display: flex;
          align-items: center;
          gap: 6px;
          background: transparent;
          border: none;
          color: var(--color-text-secondary);
          cursor: pointer;
          padding: 8px;
          border-radius: 6px;
          font-size: 14px;
        }

        .btn-back:hover {
          background: var(--color-bg-secondary);
          color: var(--color-text-primary);
        }

        .editor-tabs {
          display: flex;
          gap: 4px;
          border-bottom: 1px solid var(--color-border);
          margin-bottom: 20px;
        }

        .editor-tab {
          background: transparent;
          border: none;
          padding: 10px 16px;
          color: var(--color-text-secondary);
          cursor: pointer;
          font-size: 14px;
          border-bottom: 2px solid transparent;
          margin-bottom: -1px;
          transition: color 0.15s ease, border-color 0.15s ease;
        }

        .editor-tab:hover {
          color: var(--color-text-primary);
        }

        .editor-tab.active {
          color: var(--color-accent);
          border-bottom-color: var(--color-accent);
        }

        .editor-content {
          background: var(--color-bg-secondary);
          border-radius: 8px;
          padding: 20px;
        }

        .editor-section {
          display: flex;
          flex-direction: column;
          gap: 16px;
        }

        .section-description {
          color: var(--color-text-secondary);
          font-size: 13px;
          margin: 0 0 8px 0;
        }

        .form-row {
          display: flex;
          flex-direction: column;
          gap: 6px;
        }

        .form-row label {
          font-size: 13px;
          font-weight: 500;
          color: var(--color-text-primary);
        }

        .required {
          color: var(--color-error);
        }

        .form-row input,
        .form-row textarea,
        .form-row select {
          padding: 10px 12px;
          border: 1px solid var(--color-border);
          border-radius: 6px;
          background: var(--color-bg-primary);
          color: var(--color-text-primary);
          font-size: 14px;
        }

        .form-row input:focus,
        .form-row textarea:focus,
        .form-row select:focus {
          outline: none;
          border-color: var(--color-accent);
        }

        .form-row input.disabled {
          opacity: 0.6;
          cursor: not-allowed;
        }

        .form-hint {
          font-size: 11px;
          color: var(--color-text-muted);
        }

        .icon-color-row {
          flex-direction: row;
          gap: 20px;
        }

        .icon-picker-container,
        .color-picker-container {
          position: relative;
        }

        .icon-button {
          width: 48px;
          height: 48px;
          border: none;
          border-radius: 10px;
          font-size: 24px;
          cursor: pointer;
          display: flex;
          align-items: center;
          justify-content: center;
        }

        .icon-button-mascot {
          background: var(--color-bg-secondary);
        }

        .icon-picker-dropdown {
          width: 320px;
        }

        .color-button {
          width: 48px;
          height: 48px;
          border: 2px solid var(--color-border);
          border-radius: 10px;
          cursor: pointer;
        }

        .picker-dropdown {
          position: absolute;
          top: 100%;
          left: 0;
          background: var(--color-bg-primary);
          border: 1px solid var(--color-border);
          border-radius: 8px;
          padding: 8px;
          z-index: 100;
          box-shadow: 0 4px 12px rgba(0, 0, 0, 0.2);
          margin-top: 4px;
        }

        .picker-grid {
          display: grid;
          grid-template-columns: repeat(4, 1fr);
          gap: 4px;
        }

        .picker-item {
          width: 32px;
          height: 32px;
          border: 2px solid transparent;
          border-radius: 6px;
          cursor: pointer;
          font-size: 16px;
          background: var(--color-bg-secondary);
          display: flex;
          align-items: center;
          justify-content: center;
        }

        .picker-item:hover {
          background: var(--color-bg-tertiary);
        }

        .picker-item.selected {
          border-color: var(--color-accent);
        }

        .picker-item.color {
          border-width: 2px;
        }

        .custom-color-input {
          width: 100%;
          height: 32px;
          margin-top: 8px;
          cursor: pointer;
        }

        .capabilities-grid {
          display: grid;
          grid-template-columns: repeat(auto-fill, minmax(250px, 1fr));
          gap: 8px;
        }

        .capability-option {
          display: flex;
          align-items: center;
          gap: 10px;
          padding: 12px;
          background: var(--color-bg-primary);
          border: 2px solid var(--color-border);
          border-radius: 8px;
          cursor: pointer;
          transition: background-color 0.15s ease, border-color 0.15s ease;
        }

        .capability-option:hover {
          border-color: var(--color-text-muted);
        }

        .capability-option.selected {
          border-color: var(--color-accent);
          background: var(--color-bg-tertiary);
        }

        .capability-option input {
          display: none;
        }

        .capability-icon {
          font-size: 20px;
          width: 32px;
          height: 32px;
          display: flex;
          align-items: center;
          justify-content: center;
          background: var(--color-bg-secondary);
          border-radius: 6px;
        }

        .capability-info {
          flex: 1;
        }

        .capability-label {
          display: block;
          font-weight: 600;
          font-size: 14px;
          color: var(--color-text-primary);
        }

        .capability-description {
          display: block;
          font-size: 11px;
          color: var(--color-text-secondary);
          margin-top: 2px;
        }

        /* Mission Control Styles */
        .autonomy-options {
          display: flex;
          flex-direction: column;
          gap: 8px;
        }

        .autonomy-option {
          display: flex;
          flex-direction: column;
          padding: 12px 16px;
          background: var(--color-bg-primary);
          border: 2px solid var(--color-border);
          border-radius: 8px;
          cursor: pointer;
          transition: background-color 0.15s ease, border-color 0.15s ease;
        }

        .autonomy-option:hover {
          border-color: var(--color-text-muted);
        }

        .autonomy-option.selected {
          border-color: var(--color-accent);
          background: var(--color-bg-tertiary);
        }

        .autonomy-option input {
          display: none;
        }

        .autonomy-label {
          font-weight: 600;
          font-size: 14px;
          color: var(--color-text-primary);
        }

        .autonomy-description {
          font-size: 12px;
          color: var(--color-text-secondary);
          margin-top: 4px;
        }

        .code-textarea {
          font-family: var(--font-mono);
          font-size: 12px;
          line-height: 1.5;
        }

        .heartbeat-section {
          background: var(--color-bg-primary);
          border: 1px solid var(--color-border);
          border-radius: 8px;
          padding: 16px;
          margin-top: 8px;
        }

        .section-header {
          display: flex;
          align-items: center;
          justify-content: space-between;
          margin-bottom: 8px;
        }

        .section-header h4 {
          margin: 0;
          font-size: 14px;
          font-weight: 600;
          color: var(--color-text-primary);
        }

        .toggle-switch {
          position: relative;
          width: 44px;
          height: 24px;
          cursor: pointer;
        }

        .toggle-switch input {
          opacity: 0;
          width: 0;
          height: 0;
        }

        .toggle-slider {
          position: absolute;
          top: 0;
          left: 0;
          right: 0;
          bottom: 0;
          background-color: var(--color-bg-tertiary);
          border-radius: 24px;
          transition: background-color 0.2s var(--ease-out), transform 0.2s var(--ease-out);
        }

        .toggle-slider:before {
          position: absolute;
          content: "";
          height: 18px;
          width: 18px;
          left: 3px;
          bottom: 3px;
          background-color: var(--color-text-secondary);
          border-radius: 50%;
          transition: background-color 0.2s var(--ease-out), transform 0.2s var(--ease-out);
        }

        .toggle-switch input:checked + .toggle-slider {
          background-color: var(--color-accent);
        }

        .toggle-switch input:checked + .toggle-slider:before {
          transform: translateX(20px);
          background-color: white;
        }

        .heartbeat-options {
          display: flex;
          flex-direction: column;
          gap: 16px;
          margin-top: 16px;
          padding-top: 16px;
          border-top: 1px solid var(--color-border);
        }
      `}</style>
    </div>
  );
}
