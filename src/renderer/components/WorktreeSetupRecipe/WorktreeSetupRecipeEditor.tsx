import { useEffect, useState } from "react";
import {
  normalizeRecipeCommand,
  normalizeRecipeCopyFiles,
  type WorktreeSetupRecipe,
} from "../../../shared/worktree-recipe";
import { renderRichTemplate } from "../../i18n/renderRichTemplate";
import { useTranslation } from "../../i18n/useTranslation";
import "./worktree-setup-recipe.css";

interface WorkspaceOption {
  id: string;
  name: string;
}

/**
 * Setup for a workspace's new task worktrees: files to copy from the main checkout, and a
 * command the agent runs first. Each field saves when it loses focus.
 */
export function WorktreeSetupRecipeEditor({
  recipes,
  disabled,
  onSave,
}: {
  recipes: Record<string, WorktreeSetupRecipe>;
  disabled?: boolean;
  onSave: (workspaceId: string, recipe: WorktreeSetupRecipe) => void;
}) {
  const { t, language } = useTranslation();
  const [workspaces, setWorkspaces] = useState<WorkspaceOption[]>([]);
  const [workspaceId, setWorkspaceId] = useState("");
  const recipe = recipes[workspaceId] ?? {};
  const [files, setFiles] = useState("");
  const [command, setCommand] = useState("");

  useEffect(() => {
    if (typeof window.electronAPI?.listWorkspaces !== "function") return;
    void Promise.resolve(window.electronAPI.listWorkspaces())
      .then((list) => {
        const options = (Array.isArray(list) ? list : [])
          .filter((workspace) => !workspace.isTemp)
          .map((workspace) => ({ id: workspace.id, name: workspace.name }));
        setWorkspaces(options);
        setWorkspaceId((current) => current || options[0]?.id || "");
      })
      .catch(() => undefined);
  }, []);

  const savedFiles = (recipe.copyFiles ?? []).join("\n");
  const savedCommand = recipe.setupCommand ?? "";
  useEffect(() => {
    setFiles(savedFiles);
    setCommand(savedCommand);
  }, [workspaceId, savedFiles, savedCommand]);

  const save = (next: { files?: string; command?: string }) => {
    if (!workspaceId) return;
    const copyFiles = normalizeRecipeCopyFiles(next.files ?? files);
    const setupCommand = normalizeRecipeCommand(next.command ?? command);
    setFiles(copyFiles.join("\n"));
    setCommand(setupCommand);
    if (copyFiles.join("\n") === savedFiles && setupCommand === savedCommand) return;
    onSave(workspaceId, {
      ...(copyFiles.length ? { copyFiles } : {}),
      ...(setupCommand ? { setupCommand } : {}),
    });
  };

  if (workspaces.length === 0) return null;

  return (
    <div className="settings-field worktree-recipe" lang={language}>
      <div className="settings-field-header">
        <label htmlFor="worktree-recipe-workspace">
          {t("settings.connectors.worktree.recipeHeading")}
        </label>
        <p className="settings-field-description">
          {renderRichTemplate(t("settings.connectors.worktree.recipeDescription"), {
            files: <code>.env</code>,
            command: <code>npm install</code>,
          })}
        </p>
      </div>
      <select
        id="worktree-recipe-workspace"
        className="settings-select"
        value={workspaceId}
        disabled={disabled}
        onChange={(event) => setWorkspaceId(event.target.value)}
      >
        {workspaces.map((workspace) => (
          <option key={workspace.id} value={workspace.id}>
            {workspace.name}
          </option>
        ))}
      </select>
      <label className="worktree-recipe-label" htmlFor="worktree-recipe-files">
        {t("settings.connectors.worktree.recipeFilesLabel")}
      </label>
      <textarea
        id="worktree-recipe-files"
        className="settings-textarea worktree-recipe-files"
        rows={3}
        placeholder={".env\napps/web/.env.local"}
        spellCheck={false}
        value={files}
        disabled={disabled}
        onChange={(event) => setFiles(event.target.value)}
        onBlur={() => save({ files })}
      />
      <label className="worktree-recipe-label" htmlFor="worktree-recipe-command">
        {t("settings.connectors.worktree.recipeCommandLabel")}
      </label>
      <input
        id="worktree-recipe-command"
        type="text"
        className="settings-input"
        placeholder="npm install"
        spellCheck={false}
        value={command}
        disabled={disabled}
        onChange={(event) => setCommand(event.target.value)}
        onBlur={() => save({ command })}
      />
    </div>
  );
}
