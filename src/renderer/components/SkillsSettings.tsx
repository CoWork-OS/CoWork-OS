import { useState, useEffect } from "react";
import { FolderOpen, RefreshCw, Plus } from "lucide-react";
import { CustomSkill, SkillParameter } from "../../shared/types";
import { getEmojiIcon } from "../utils/emoji-icon-map";
import { announceMessageShortcutsChanged } from "../utils/message-slash-options";
import { useTranslation } from "../i18n/useTranslation";
import type { Translator } from "../i18n/catalog";

interface SkillsSettingsProps {
  onSkillSelect?: (skill: CustomSkill) => void;
}

function skillSourceLabel(source: string | undefined, t: Translator): string | undefined {
  if (!source) return undefined;
  switch (source) {
    case "bundled":
      return t("settings.extensions.skills.badges.bundled");
    case "managed":
      return t("settings.extensions.skills.badges.managed");
    case "external":
      return t("settings.extensions.skills.badges.external");
    case "workspace":
      return t("settings.extensions.skills.badges.workspace");
    default:
      return source;
  }
}

export function SkillsSettings({ onSkillSelect }: SkillsSettingsProps) {
  const { language, t } = useTranslation();
  const [skills, setSkills] = useState<CustomSkill[]>([]);
  const [externalSkillDirectories, setExternalSkillDirectories] = useState<string[]>([]);
  const [externalSkillDirectoryInput, setExternalSkillDirectoryInput] = useState("");
  const [loading, setLoading] = useState(true);
  const [editingSkill, setEditingSkill] = useState<CustomSkill | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Load skills on mount
  useEffect(() => {
    loadSkills();
  }, []);

  const loadSkills = async () => {
    try {
      setLoading(true);
      const [loadedSkills, settings] = await Promise.all([
        window.electronAPI.listCustomSkills(),
        window.electronAPI.getCustomSkillSettings(),
      ]);
      setSkills(loadedSkills);
      setExternalSkillDirectories(settings.externalSkillDirectories || []);
      setError(null);
    } catch (err) {
      setError(t("settings.extensions.skills.error.load"));
      console.error("Failed to load skills:", err);
    } finally {
      setLoading(false);
    }
  };

  const handleReload = async () => {
    try {
      const reloadedSkills = await window.electronAPI.reloadCustomSkills();
      setSkills(reloadedSkills);
      announceMessageShortcutsChanged();
      setError(null);
    } catch {
      setError(t("settings.extensions.skills.error.reload"));
    }
  };

  const handleOpenFolder = async () => {
    await window.electronAPI.openCustomSkillsFolder();
  };

  const handleAddExternalDirectory = async () => {
    const nextDir = externalSkillDirectoryInput.trim();
    if (!nextDir) return;

    try {
      const settings = await window.electronAPI.setExternalSkillDirectories([
        ...externalSkillDirectories,
        nextDir,
      ]);
      setExternalSkillDirectories(settings.externalSkillDirectories || []);
      setExternalSkillDirectoryInput("");
      await loadSkills();
    } catch (err: Any) {
      setError(err?.message || t("settings.extensions.skills.error.addDirectory"));
    }
  };

  const handleRemoveExternalDirectory = async (dir: string) => {
    try {
      const settings = await window.electronAPI.setExternalSkillDirectories(
        externalSkillDirectories.filter((entry) => entry !== dir),
      );
      setExternalSkillDirectories(settings.externalSkillDirectories || []);
      await loadSkills();
    } catch (err: Any) {
      setError(err?.message || t("settings.extensions.skills.error.removeDirectory"));
    }
  };

  const handleOpenExternalDirectory = async (dir: string) => {
    try {
      await window.electronAPI.openExternalSkillFolder(dir);
    } catch (err: Any) {
      setError(err?.message || t("settings.extensions.skills.error.openDirectory"));
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm(t("settings.extensions.skills.confirmDelete"))) return;

    try {
      await window.electronAPI.deleteCustomSkill(id);
      setSkills((prev) => prev.filter((s) => s.id !== id));
      announceMessageShortcutsChanged();
    } catch {
      setError(t("settings.extensions.skills.error.delete"));
    }
  };

  const handleEdit = (skill: CustomSkill) => {
    setEditingSkill({ ...skill });
    setIsCreating(false);
  };

  const handleCreate = () => {
    setEditingSkill({
      id: "",
      name: "",
      description: "",
      icon: "⚡",
      prompt: "",
      category: "",
      enabled: true,
      parameters: [],
    });
    setIsCreating(true);
  };

  const handleSave = async () => {
    if (!editingSkill) return;

    try {
      if (isCreating) {
        const created = await window.electronAPI.createCustomSkill(editingSkill);
        setSkills((prev) => [...prev, created]);
      } else {
        const updated = await window.electronAPI.updateCustomSkill(editingSkill.id, editingSkill);
        setSkills((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
      }
      announceMessageShortcutsChanged();
      setEditingSkill(null);
      setIsCreating(false);
      setError(null);
    } catch (err: Any) {
      setError(err.message || t("settings.extensions.skills.error.save"));
    }
  };

  const handleCancel = () => {
    setEditingSkill(null);
    setIsCreating(false);
  };

  // Group skills by category
  const groupedSkills = skills.reduce(
    (acc, skill) => {
      const category = skill.category || t("settings.extensions.skills.uncategorized");
      if (!acc[category]) acc[category] = [];
      acc[category].push(skill);
      return acc;
    },
    {} as Record<string, CustomSkill[]>,
  );

  if (loading) {
    return (
      <div className="settings-loading" lang={language}>
        {t("settings.extensions.skills.loading")}
      </div>
    );
  }

  // Edit/Create form
  if (editingSkill) {
    return (
      <SkillEditor
        skill={editingSkill}
        isCreating={isCreating}
        onChange={setEditingSkill}
        onSave={handleSave}
        onCancel={handleCancel}
        error={error}
      />
    );
  }

  return (
    <div className="skills-settings" lang={language}>
      <div className="settings-section">
        <div className="settings-section-header">
          <h3>{t("settings.channels.panel.customSkills")}</h3>
          <div className="settings-section-actions">
            <button className="btn-secondary btn-sm" onClick={handleOpenFolder}>
              <FolderOpen size={14} strokeWidth={2} />
              {t("settings.extensions.common.openFolder")}
            </button>
            <button className="btn-secondary btn-sm" onClick={handleReload}>
              <RefreshCw size={14} strokeWidth={2} />
              {t("settings.extensions.skills.actions.reload")}
            </button>
            <button className="btn-primary btn-sm" onClick={handleCreate}>
              <Plus size={14} strokeWidth={2} />
              {t("settings.extensions.skills.actions.newSkill")}
            </button>
          </div>
        </div>
        <p className="settings-description">{t("settings.extensions.skills.description")}</p>
        <div className="form-group">
          <label>{t("settings.extensions.skills.externalDirectories.label")}</label>
          <div className="settings-section-actions">
            <input
              type="text"
              value={externalSkillDirectoryInput}
              onChange={(e) => setExternalSkillDirectoryInput(e.target.value)}
              placeholder={t("settings.extensions.skills.externalDirectories.placeholder")}
            />
            <button className="btn-secondary btn-sm" onClick={handleAddExternalDirectory}>
              {t("settings.extensions.skills.externalDirectories.add")}
            </button>
          </div>
          <p className="form-hint">{t("settings.extensions.skills.externalDirectories.hint")}</p>
          {externalSkillDirectories.length > 0 && (
            <div className="parameters-list">
              {externalSkillDirectories.map((dir) => (
                <div key={dir} className="parameter-item">
                  <div className="parameter-main">
                    <div className="parameter-row">
                      <input type="text" value={dir} readOnly />
                    </div>
                  </div>
                  <div className="parameter-actions">
                    <button
                      className="btn-secondary btn-xs"
                      onClick={() => handleOpenExternalDirectory(dir)}
                    >
                      {t("settings.extensions.common.open")}
                    </button>
                    <button
                      className="btn-danger btn-xs"
                      onClick={() => handleRemoveExternalDirectory(dir)}
                    >
                      {t("settings.extensions.common.remove")}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {error && <div className="settings-error">{error}</div>}

      {skills.length === 0 ? (
        <div className="skills-empty">
          <p>{t("settings.extensions.skills.empty.title")}</p>
          <p>{t("settings.extensions.skills.empty.hint")}</p>
        </div>
      ) : (
        <div className="skills-list">
          {Object.entries(groupedSkills).map(([category, categorySkills]) => (
            <div key={category} className="skills-category">
              <h4 className="skills-category-title">{category}</h4>
              <div className="skills-grid">
                {categorySkills.map((skill) => (
                  <div
                    key={skill.id}
                    className={`skill-card ${skill.type === "guideline" ? "skill-card-guideline" : ""}`}
                  >
                    <div className="skill-card-header">
                      <span className="skill-icon">
                        {(() => {
                          const Icon = getEmojiIcon(skill.icon);
                          return <Icon size={18} strokeWidth={1.5} />;
                        })()}
                      </span>
                      <div className="skill-info">
                        <span className="skill-name">
                          {skill.name}
                          {skill.source && (
                            <span className="skill-type-badge">
                              {skillSourceLabel(skill.source, t)}
                            </span>
                          )}
                          {skill.type === "guideline" && (
                            <span className="skill-type-badge">
                              {t("settings.extensions.skills.badges.behavior")}
                            </span>
                          )}
                        </span>
                        <span className="skill-description">{skill.description}</span>
                      </div>
                      {skill.type === "guideline" &&
                        skill.source !== "bundled" &&
                        skill.source !== "external" && (
                          <label className="settings-toggle">
                            <input
                              type="checkbox"
                              checked={skill.enabled !== false}
                              onChange={async (e) => {
                                try {
                                  const updated = await window.electronAPI.updateCustomSkill(
                                    skill.id,
                                    { enabled: e.target.checked },
                                  );
                                  setSkills((prev) =>
                                    prev.map((s) => (s.id === updated.id ? updated : s)),
                                  );
                                  announceMessageShortcutsChanged();
                                } catch (err) {
                                  console.error("Failed to toggle skill:", err);
                                }
                              }}
                            />
                            <span className="toggle-slider"></span>
                          </label>
                        )}
                    </div>
                    <div className="skill-card-actions">
                      {onSkillSelect && skill.type !== "guideline" && (
                        <button className="btn-primary btn-xs" onClick={() => onSkillSelect(skill)}>
                          {t("settings.extensions.common.use")}
                        </button>
                      )}
                      {skill.source !== "bundled" && skill.source !== "external" && (
                        <button className="btn-secondary btn-xs" onClick={() => handleEdit(skill)}>
                          {t("settings.extensions.common.edit")}
                        </button>
                      )}
                      {skill.source !== "bundled" && skill.source !== "external" && (
                        <button
                          className="btn-danger btn-xs"
                          onClick={() => handleDelete(skill.id)}
                        >
                          {t("settings.extensions.common.delete")}
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// Skill Editor Component
interface SkillEditorProps {
  skill: CustomSkill;
  isCreating: boolean;
  onChange: (skill: CustomSkill) => void;
  onSave: () => void;
  onCancel: () => void;
  error: string | null;
}

function SkillEditor({ skill, isCreating, onChange, onSave, onCancel, error }: SkillEditorProps) {
  const { language, t } = useTranslation();
  const updateField = <K extends keyof CustomSkill>(field: K, value: CustomSkill[K]) => {
    onChange({ ...skill, [field]: value });
  };

  const addParameter = () => {
    const newParam: SkillParameter = {
      name: "",
      type: "string",
      description: "",
      required: false,
    };
    onChange({ ...skill, parameters: [...(skill.parameters || []), newParam] });
  };

  const updateParameter = (index: number, updates: Partial<SkillParameter>) => {
    const params = [...(skill.parameters || [])];
    params[index] = { ...params[index], ...updates };
    onChange({ ...skill, parameters: params });
  };

  const removeParameter = (index: number) => {
    const params = [...(skill.parameters || [])];
    params.splice(index, 1);
    onChange({ ...skill, parameters: params });
  };

  return (
    <div className="skill-editor" lang={language}>
      <div className="settings-section">
        <h3>
          {isCreating
            ? t("settings.extensions.skills.editor.createTitle")
            : t("settings.extensions.skills.editor.editTitle")}
        </h3>
      </div>

      {error && <div className="settings-error">{error}</div>}

      <div className="skill-editor-form">
        <div className="form-row">
          <div className="form-group form-group-icon">
            <label>{t("settings.extensions.skills.editor.icon")}</label>
            <input
              type="text"
              value={skill.icon}
              onChange={(e) => updateField("icon", e.target.value)}
              placeholder="⚡"
              maxLength={2}
            />
          </div>
          <div className="form-group form-group-flex">
            <label>{t("settings.extensions.skills.editor.nameRequired")}</label>
            <input
              type="text"
              value={skill.name}
              onChange={(e) => updateField("name", e.target.value)}
              placeholder={t("settings.extensions.skills.editor.namePlaceholder")}
            />
          </div>
        </div>

        <div className="form-row">
          <div className="form-group form-group-flex">
            <label>{t("settings.extensions.skills.editor.category")}</label>
            <input
              type="text"
              value={skill.category || ""}
              onChange={(e) => updateField("category", e.target.value)}
              placeholder={t("settings.extensions.skills.editor.categoryPlaceholder")}
            />
          </div>
        </div>

        <div className="form-group">
          <label>{t("settings.extensions.skills.editor.descriptionRequired")}</label>
          <input
            type="text"
            value={skill.description}
            onChange={(e) => updateField("description", e.target.value)}
            placeholder={t("settings.extensions.skills.editor.descriptionPlaceholder")}
          />
        </div>

        <div className="form-group">
          <label>{t("settings.extensions.skills.editor.promptRequired")}</label>
          <textarea
            value={skill.prompt}
            onChange={(e) => updateField("prompt", e.target.value)}
            placeholder={`${t("settings.extensions.skills.editor.promptPlaceholderBefore")} {{parameterName}} ${t("settings.extensions.skills.editor.promptPlaceholderAfter")}`}
            rows={8}
          />
          <p className="form-hint">
            {t("settings.extensions.skills.editor.promptHintBefore")}{" "}
            <code>{"{{parameterName}}"}</code>{" "}
            {t("settings.extensions.skills.editor.promptHintAfter")}
          </p>
        </div>

        <div className="form-section">
          <div className="form-section-header">
            <h4>{t("settings.extensions.skills.editor.parametersHeading")}</h4>
            <button className="btn-secondary btn-xs" onClick={addParameter}>
              {t("settings.extensions.skills.editor.addParameter")}
            </button>
          </div>

          {(skill.parameters || []).length === 0 ? (
            <p className="form-hint">{t("settings.extensions.skills.editor.noParameters")}</p>
          ) : (
            <div className="parameters-list">
              {(skill.parameters || []).map((param, index) => (
                <div key={index} className="parameter-item">
                  <div className="parameter-row">
                    <div className="form-group form-group-sm">
                      <label>{t("settings.extensions.skills.editor.paramName")}</label>
                      <input
                        type="text"
                        value={param.name}
                        onChange={(e) => updateParameter(index, { name: e.target.value })}
                        placeholder={t("settings.extensions.skills.editor.paramNamePlaceholder")}
                      />
                    </div>
                    <div className="form-group form-group-sm">
                      <label>{t("settings.extensions.skills.editor.paramType")}</label>
                      <select
                        value={param.type}
                        onChange={(e) =>
                          updateParameter(index, { type: e.target.value as SkillParameter["type"] })
                        }
                      >
                        <option value="string">
                          {t("settings.extensions.skills.editor.paramTypeString")}
                        </option>
                        <option value="number">
                          {t("settings.extensions.skills.editor.paramTypeNumber")}
                        </option>
                        <option value="boolean">
                          {t("settings.extensions.skills.editor.paramTypeBoolean")}
                        </option>
                        <option value="select">
                          {t("settings.extensions.skills.editor.paramTypeSelect")}
                        </option>
                      </select>
                    </div>
                    <div className="form-group form-group-sm">
                      <label>{t("settings.extensions.skills.editor.paramRequired")}</label>
                      <input
                        type="checkbox"
                        checked={param.required || false}
                        onChange={(e) => updateParameter(index, { required: e.target.checked })}
                      />
                    </div>
                    <button className="btn-danger btn-xs" onClick={() => removeParameter(index)}>
                      {t("settings.extensions.common.remove")}
                    </button>
                  </div>
                  <div className="parameter-row">
                    <div className="form-group form-group-flex">
                      <label>{t("settings.extensions.skills.editor.paramDescription")}</label>
                      <input
                        type="text"
                        value={param.description}
                        onChange={(e) => updateParameter(index, { description: e.target.value })}
                        placeholder={t(
                          "settings.extensions.skills.editor.paramDescriptionPlaceholder",
                        )}
                      />
                    </div>
                    <div className="form-group form-group-sm">
                      <label>{t("settings.extensions.skills.editor.paramDefault")}</label>
                      <input
                        type="text"
                        value={String(param.default || "")}
                        onChange={(e) => updateParameter(index, { default: e.target.value })}
                        placeholder={t("settings.extensions.skills.editor.paramDefaultPlaceholder")}
                      />
                    </div>
                  </div>
                  {param.type === "select" && (
                    <div className="parameter-row">
                      <div className="form-group form-group-flex">
                        <label>{t("settings.extensions.skills.editor.paramOptions")}</label>
                        <input
                          type="text"
                          value={(param.options || []).join(", ")}
                          onChange={(e) =>
                            updateParameter(index, {
                              options: e.target.value
                                .split(",")
                                .map((s) => s.trim())
                                .filter(Boolean),
                            })
                          }
                          placeholder={t(
                            "settings.extensions.skills.editor.paramOptionsPlaceholder",
                          )}
                        />
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="skill-editor-actions">
        <button className="btn-secondary" onClick={onCancel}>
          {t("settings.extensions.common.cancel")}
        </button>
        <button
          className="btn-primary"
          onClick={onSave}
          disabled={!skill.name || !skill.description || !skill.prompt}
        >
          {isCreating
            ? t("settings.extensions.skills.editor.createAction")
            : t("settings.extensions.skills.editor.saveAction")}
        </button>
      </div>
    </div>
  );
}
