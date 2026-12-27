import { useEffect, useRef, useState } from "react";
import type { SpaceSandboxConfig, Workspace } from "../../shared/types";
import { isSpaceRelativePath, isSpaceTemplate } from "../../shared/space-sandbox";
import { translate } from "../i18n/catalog";
import { getLanguage } from "../i18n/index";
import { useTranslation } from "../i18n/useTranslation";
import "./space-sandbox-settings.css";

export function SpaceSandboxSettings({ workspaceId }: { workspaceId?: string }) {
  const { t, language } = useTranslation();
  const selection = useRef(0);
  const [workspace, setWorkspace] = useState<Workspace>();
  const [enabled, setEnabled] = useState(false);
  const [template, setTemplate] = useState("");
  const [inputs, setInputs] = useState("");
  const [outputs, setOutputs] = useState("");
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    const generation = ++selection.current;
    let active = true;
    setWorkspace(undefined);
    setSaving(false);
    setMessage("");
    if (workspaceId && window.coworkBrowserHost !== true)
      void window.electronAPI
        .listWorkspaces()
        .then((workspaces: Workspace[]) => {
          if (!active || generation !== selection.current) return;
          const current = workspaces.find((item) => item.id === workspaceId);
          setWorkspace(current);
          setEnabled(current?.permissions.sandboxType === "space");
          setTemplate(current?.permissions.spaceConfig?.template || "");
          setInputs((current?.permissions.spaceConfig?.inputPaths || []).join("\n"));
          setOutputs((current?.permissions.spaceConfig?.outputPaths || []).join("\n"));
        })
        .catch(() => {
          if (active)
            setMessage(translate(getLanguage(), "settings.security.spaceSandbox.couldNotLoad"));
        });
    return () => {
      active = false;
    };
  }, [workspaceId]);

  const save = async () => {
    if (
      !workspace ||
      workspace.id !== workspaceId ||
      (!enabled && workspace.permissions.sandboxType !== "space")
    )
      return;
    const generation = selection.current;
    setSaving(true);
    setMessage("");
    try {
      const lines = (text: string) =>
        text
          .split("\n")
          .map((item) => item.trim())
          .filter(Boolean);
      const spaceConfig: SpaceSandboxConfig = {
        template: template.trim(),
        inputPaths: lines(inputs),
        outputPaths: lines(outputs),
      };
      if (enabled && !isSpaceTemplate(spaceConfig.template))
        throw new Error(
          translate(getLanguage(), "settings.security.spaceSandbox.chooseValidTemplate"),
        );
      if (
        enabled &&
        [...spaceConfig.inputPaths!, ...spaceConfig.outputPaths!].some(
          (file) => !isSpaceRelativePath(file),
        )
      ) {
        throw new Error(
          translate(getLanguage(), "settings.security.spaceSandbox.useRelativePaths"),
        );
      }
      const updated = await window.electronAPI.updateWorkspacePermissions(
        workspace.id,
        enabled ? { sandboxType: "space", spaceConfig } : { sandboxType: "auto" },
      );
      if (selection.current !== generation) return;
      if (!updated || updated.id !== workspace.id)
        throw new Error(
          translate(getLanguage(), "settings.security.spaceSandbox.noLongerAvailable"),
        );
      setWorkspace(updated);
      setMessage(translate(getLanguage(), "settings.security.spaceSandbox.savedMessage"));
    } catch (error) {
      if (selection.current === generation)
        setMessage(
          error instanceof Error
            ? error.message
            : translate(getLanguage(), "settings.security.spaceSandbox.couldNotSave"),
        );
    } finally {
      if (selection.current === generation) setSaving(false);
    }
  };

  if (window.coworkBrowserHost === true)
    return (
      <p className="settings-description" lang={language}>
        {t("settings.security.spaceSandbox.browserHostMessage")}
      </p>
    );
  if (!workspace || workspace.id !== workspaceId)
    return (
      <p className="settings-description" lang={language}>
        {t("settings.security.spaceSandbox.selectWorkspace")} {message}
      </p>
    );
  return (
    <div className="settings-section space-sandbox-settings" lang={language}>
      <p className="settings-description">{t("settings.security.spaceSandbox.description")}</p>
      <div className="space-sandbox-enable">
        <span>
          {t("settings.security.spaceSandbox.useSpaceFor", {
            workspaceName: workspace.name,
          })}
        </span>
        <label className="settings-toggle">
          <input
            type="checkbox"
            aria-label={t("settings.security.spaceSandbox.useSpaceFor", {
              workspaceName: workspace.name,
            })}
            checked={enabled}
            disabled={saving}
            onChange={(event) => setEnabled(event.target.checked)}
          />
          <span className="toggle-slider" />
        </label>
      </div>
      {enabled && (
        <>
          <label>
            {t("settings.security.spaceSandbox.publishedTemplate")}
            <input
              className="settings-input"
              aria-label={t("settings.security.spaceSandbox.publishedTemplateAria")}
              value={template}
              disabled={saving}
              onChange={(event) => setTemplate(event.target.value)}
              placeholder={t("settings.security.spaceSandbox.publishedTemplatePlaceholder")}
            />
          </label>
          <label>
            {t("settings.security.spaceSandbox.inputFiles")}
            <textarea
              className="settings-input"
              rows={3}
              aria-label={t("settings.security.spaceSandbox.inputFilesAria")}
              value={inputs}
              disabled={saving}
              onChange={(event) => setInputs(event.target.value)}
              placeholder={t("settings.security.spaceSandbox.inputFilesPlaceholder")}
            />
          </label>
          <label>
            {t("settings.security.spaceSandbox.outputFiles")}
            <textarea
              className="settings-input"
              rows={3}
              aria-label={t("settings.security.spaceSandbox.outputFilesAria")}
              value={outputs}
              disabled={saving}
              onChange={(event) => setOutputs(event.target.value)}
              placeholder={t("settings.security.spaceSandbox.outputFilesPlaceholder")}
            />
          </label>
          <p className="settings-description">{t("settings.security.spaceSandbox.filesHint")}</p>
        </>
      )}
      <div className="settings-actions">
        <button
          className="button-primary"
          disabled={saving || (!enabled && workspace.permissions.sandboxType !== "space")}
          onClick={() => void save()}
        >
          {saving
            ? t("settings.security.spaceSandbox.saving")
            : t("settings.security.spaceSandbox.saveSelection")}
        </button>
      </div>
      {message && <p role="status">{message}</p>}
    </div>
  );
}
