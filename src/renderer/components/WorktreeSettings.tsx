import { useState, useEffect } from "react";
import type { WorktreeSetupRecipe } from "../../shared/worktree-recipe";
import { resolveRef, type CatalogRef } from "../i18n/catalog";
import { useTranslation } from "../i18n/useTranslation";
import { WorktreeSetupRecipeEditor } from "./WorktreeSetupRecipe/WorktreeSetupRecipeEditor";

interface WorktreeSettingsData {
  enabled: boolean;
  autoCommitOnComplete: boolean;
  autoCleanOnMerge: boolean;
  branchPrefix: string;
  commitMessagePrefix: string;
  setupRecipes?: Record<string, WorktreeSetupRecipe>;
}

type ToggleField = "enabled" | "autoCommitOnComplete" | "autoCleanOnMerge";
type TextField = "branchPrefix" | "commitMessagePrefix";
type SaveMessage = string | CatalogRef;

const DEFAULT_SETTINGS: WorktreeSettingsData = {
  enabled: false,
  autoCommitOnComplete: true,
  autoCleanOnMerge: true,
  branchPrefix: "cowork/",
  commitMessagePrefix: "[cowork] ",
};

export function WorktreeSettings() {
  const { t, language } = useTranslation();
  const [settings, setSettings] = useState<WorktreeSettingsData>(DEFAULT_SETTINGS);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState<SaveMessage | null>(null);

  useEffect(() => {
    window.electronAPI.getWorktreeSettings().then((s: WorktreeSettingsData) => {
      if (s) setSettings({ ...DEFAULT_SETTINGS, ...s });
    });
  }, []);

  const handleSave = async (updated: WorktreeSettingsData) => {
    const previous = settings;
    setSettings(updated);
    setSaveError(null);
    try {
      const result = await window.electronAPI.saveWorktreeSettings(updated);
      if (!result?.success) {
        setSettings(previous);
        setSaved(false);
        setSaveError(result?.error || { key: "settings.connectors.worktree.saveError" });
        return;
      }
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (error) {
      setSettings(previous);
      setSaved(false);
      setSaveError(
        error instanceof Error ? error.message : { key: "settings.connectors.worktree.saveError" },
      );
    }
  };

  const toggleField = (field: ToggleField) => {
    const updated = { ...settings, [field]: !settings[field] };
    void handleSave(updated);
  };

  const updateField = (field: TextField, value: string) => {
    const updated = { ...settings, [field]: value };
    void handleSave(updated);
  };

  return (
    <div className="settings-panel" lang={language}>
      <div className="settings-section">
        <h2>{t("settings.connectors.worktree.heading")}</h2>
        <p className="settings-description">{t("settings.connectors.worktree.description")}</p>

        <div className="settings-field">
          <div className="settings-field-header">
            <label>{t("settings.connectors.worktree.enableLabel")}</label>
            <p className="settings-field-description">
              {t("settings.connectors.worktree.enableDescription")}
            </p>
          </div>
          <label className="toggle-switch">
            <input
              type="checkbox"
              checked={settings.enabled}
              onChange={() => toggleField("enabled")}
            />
            <span className="toggle-slider" />
          </label>
        </div>

        <div className="settings-field">
          <div className="settings-field-header">
            <label>{t("settings.connectors.worktree.autoCommitLabel")}</label>
            <p className="settings-field-description">
              {t("settings.connectors.worktree.autoCommitDescription")}
            </p>
          </div>
          <label className="toggle-switch">
            <input
              type="checkbox"
              checked={settings.autoCommitOnComplete}
              onChange={() => toggleField("autoCommitOnComplete")}
              disabled={!settings.enabled}
            />
            <span className="toggle-slider" />
          </label>
        </div>

        <div className="settings-field">
          <div className="settings-field-header">
            <label>{t("settings.connectors.worktree.autoCleanupLabel")}</label>
            <p className="settings-field-description">
              {t("settings.connectors.worktree.autoCleanupDescription")}
            </p>
          </div>
          <label className="toggle-switch">
            <input
              type="checkbox"
              checked={settings.autoCleanOnMerge}
              onChange={() => toggleField("autoCleanOnMerge")}
              disabled={!settings.enabled}
            />
            <span className="toggle-slider" />
          </label>
        </div>

        <div className="settings-field">
          <div className="settings-field-header">
            <label>{t("settings.connectors.worktree.branchPrefixLabel")}</label>
            <p className="settings-field-description">
              {t("settings.connectors.worktree.branchPrefixDescription")}
            </p>
          </div>
          <input
            type="text"
            className="settings-input"
            value={settings.branchPrefix}
            onChange={(e) => updateField("branchPrefix", e.target.value)}
            disabled={!settings.enabled}
            placeholder="cowork/"
          />
        </div>

        <div className="settings-field">
          <div className="settings-field-header">
            <label>{t("settings.connectors.worktree.commitPrefixLabel")}</label>
            <p className="settings-field-description">
              {t("settings.connectors.worktree.commitPrefixDescription")}
            </p>
          </div>
          <input
            type="text"
            className="settings-input"
            value={settings.commitMessagePrefix}
            onChange={(e) => updateField("commitMessagePrefix", e.target.value)}
            disabled={!settings.enabled}
            placeholder="[cowork] "
          />
        </div>

        <WorktreeSetupRecipeEditor
          recipes={settings.setupRecipes ?? {}}
          disabled={!settings.enabled}
          onSave={(workspaceId, recipe) => {
            const setupRecipes = { ...settings.setupRecipes };
            if (recipe.copyFiles?.length || recipe.setupCommand) setupRecipes[workspaceId] = recipe;
            else delete setupRecipes[workspaceId];
            void handleSave({ ...settings, setupRecipes });
          }}
        />
      </div>

      {saved && (
        <div className="settings-save-indicator" lang={language}>
          {t("settings.connectors.worktree.saved")}
        </div>
      )}
      {saveError && (
        <div className="settings-save-indicator error" lang={language}>
          {typeof saveError === "string" ? saveError : resolveRef(language, saveError)}
        </div>
      )}
    </div>
  );
}
