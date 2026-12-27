import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { GAME_BRIEF_REL_PATH } from "../../../shared/game-brief";
import type { Workspace, WorkspaceKitFileStatus, WorkspaceKitStatus } from "../../../shared/types";
import { translate } from "../../i18n/catalog";
import { getLanguage, type SupportedLanguage } from "../../i18n/index";
import { renderRichTemplate } from "../../i18n/renderRichTemplate";
import { useTranslation } from "../../i18n/useTranslation";
import { isBrowserHost } from "../../host/browser-capabilities";
import { FileViewer } from "../FileViewer";
import { GameBriefRow } from "./GameBriefRow";
import { SettingsBadge, SettingsRow } from "./SettingsRow";

function formatTimestamp(
  timestamp: number | undefined,
  language: SupportedLanguage,
): string | null {
  if (!timestamp) return null;
  try {
    return new Date(timestamp).toLocaleString(language);
  } catch {
    return null;
  }
}

function formatBytes(bytes?: number): string | null {
  if (!bytes || bytes <= 0) return null;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function errorText(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

const KIT_FILES = [".cowork/USER.md", ".cowork/MEMORY.md", ".cowork/DESIGN.md"] as const;

/**
 * The files the list shows: an optional kit file (GAME.md) appears only once it exists, so
 * a workspace without one never sees it as "Missing".
 */
export function visibleKitFiles(files: WorkspaceKitFileStatus[]): WorkspaceKitFileStatus[] {
  return files.filter((file) => !(file.optional && !file.exists));
}

/** The role badges next to a kit file's path. */
export function KitFileRoleBadges({
  file,
  language = getLanguage(),
}: {
  file: WorkspaceKitFileStatus;
  language?: SupportedLanguage;
}) {
  return (
    <>
      {file.specialHandling === "heartbeat" && (
        <SettingsBadge tone="warning">
          {translate(language, "settings.memory.kit.role.heartbeat")}
        </SettingsBadge>
      )}
      {file.specialHandling === "bootstrap" && (
        <SettingsBadge tone="neutral">
          {translate(language, "settings.memory.kit.role.bootstrap")}
        </SettingsBadge>
      )}
      {file.specialHandling === "design-system" && (
        <SettingsBadge tone="neutral">
          {translate(language, "settings.memory.kit.role.design")}
        </SettingsBadge>
      )}
      {file.specialHandling === "game-brief" && (
        <SettingsBadge tone="neutral">
          {translate(language, "settings.memory.kit.role.game")}
        </SettingsBadge>
      )}
    </>
  );
}

export interface GameBriefSetUpApi {
  openWorkspaceKitFile: (data: { workspaceId: string; relPath: string }) => Promise<boolean>;
}

/**
 * "Set up GAME.md": the existing kit open flow seeds the template when the file is absent and
 * opens it; then the status is read again so the row shows the new file.
 */
export async function setUpGameBrief(
  api: GameBriefSetUpApi,
  workspaceId: string,
  refresh: () => Promise<void>,
): Promise<void> {
  const opened = await api.openWorkspaceKitFile({ workspaceId, relPath: GAME_BRIEF_REL_PATH });
  if (!opened) throw new Error(translate(getLanguage(), "settings.memory.gameBrief.setUpFailed"));
  await refresh();
}

type RefreshEventTarget = Pick<EventTarget, "addEventListener" | "removeEventListener">;

/**
 * Re-reads the kit status when the window regains focus or the page becomes visible, so a
 * brief edited in another app shows up without pressing Refresh. Returns the cleanup.
 */
export function subscribeKitRefreshOnReturn(
  win: RefreshEventTarget,
  doc: RefreshEventTarget & { visibilityState?: string },
  refresh: () => void,
): () => void {
  const onFocus = () => refresh();
  const onVisibility = () => {
    if (doc.visibilityState === undefined || doc.visibilityState === "visible") refresh();
  };
  win.addEventListener("focus", onFocus);
  doc.addEventListener("visibilitychange", onVisibility);
  return () => {
    win.removeEventListener("focus", onFocus);
    doc.removeEventListener("visibilitychange", onVisibility);
  };
}

/**
 * Advanced → Workspace kit: the recommended `.cowork/` files of the workspace (preset,
 * status, initialize, projects) and opening its USER.md, MEMORY.md and DESIGN.md.
 */
export function WorkspaceKitPanel({
  workspace,
  onError,
}: {
  workspace: Workspace;
  onError: (message: string) => void;
}) {
  const { t, language } = useTranslation();
  const workspaceId = workspace.id;
  const [status, setStatus] = useState<WorkspaceKitStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [preset, setPreset] = useState<"default" | "venture_operator">("default");
  const [newProjectId, setNewProjectId] = useState("");
  const [previewPath, setPreviewPath] = useState<string | null>(null);
  const alive = useRef(true);
  const report = useRef(onError);
  report.current = onError;

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const health = useMemo(() => {
    const files = status?.files || [];
    return {
      staleCount: files.filter((file) => file.stale).length,
      warningCount: status?.lintWarningCount || 0,
      errorCount: status?.lintErrorCount || 0,
    };
  }, [status]);

  const refresh = useCallback(async () => {
    try {
      setLoading(true);
      const next = await window.electronAPI.getWorkspaceKitStatus(workspaceId);
      if (alive.current) setStatus(next);
    } catch (error) {
      if (alive.current)
        report.current(
          errorText(error, translate(getLanguage(), "settings.memory.kit.statusLoadFailed")),
        );
    } finally {
      if (alive.current) setLoading(false);
    }
  }, [workspaceId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (typeof window === "undefined" || typeof document === "undefined") return undefined;
    return subscribeKitRefreshOnReturn(window, document, () => void refresh());
  }, [refresh]);

  const setUpGame = async () => {
    try {
      setBusy(true);
      await setUpGameBrief(window.electronAPI, workspaceId, refresh);
    } catch (error) {
      if (alive.current)
        report.current(
          errorText(error, translate(getLanguage(), "settings.memory.gameBrief.setUpFailed")),
        );
    } finally {
      if (alive.current) setBusy(false);
    }
  };

  const initialize = async () => {
    try {
      setBusy(true);
      const next = await window.electronAPI.initWorkspaceKit({
        workspaceId,
        mode: "missing",
        templatePreset: preset,
      });
      if (alive.current) setStatus(next);
    } catch (error) {
      if (alive.current)
        report.current(
          errorText(error, translate(getLanguage(), "settings.memory.kit.initializeFailed")),
        );
    } finally {
      if (alive.current) setBusy(false);
    }
  };

  const createProject = async () => {
    const projectId = newProjectId.trim();
    if (!projectId) return;
    try {
      setBusy(true);
      await window.electronAPI.createWorkspaceKitProject({ workspaceId, projectId });
      if (alive.current) setNewProjectId("");
      await refresh();
    } catch (error) {
      if (alive.current)
        report.current(
          errorText(error, translate(getLanguage(), "settings.memory.kit.createProjectFailed")),
        );
    } finally {
      if (alive.current) setBusy(false);
    }
  };

  const openFile = async (relPath: string) => {
    if (isBrowserHost()) {
      setPreviewPath(relPath);
      return;
    }
    try {
      if (!(await window.electronAPI.openWorkspaceKitFile({ workspaceId, relPath })))
        throw new Error(translate(getLanguage(), "settings.memory.kit.openFailed"));
    } catch (error) {
      if (alive.current)
        report.current(
          errorText(error, translate(getLanguage(), "settings.memory.kit.openFailed")),
        );
    }
  };

  const onboarding = status?.onboarding;

  return (
    <div className="workspace-kit-panel" lang={language}>
      {previewPath && (
        <FileViewer
          filePath={previewPath}
          workspacePath={workspace.path}
          onClose={() => setPreviewPath(null)}
        />
      )}
      <SettingsRow
        label={t("settings.memory.kit.presetLabel")}
        htmlFor="memory-kit-preset"
        hint={t("settings.memory.kit.presetHint")}
      >
        <select
          id="memory-kit-preset"
          className="settings-select"
          value={preset}
          onChange={(event) =>
            setPreset(event.target.value === "venture_operator" ? "venture_operator" : "default")
          }
        >
          <option value="default">{t("settings.memory.kit.presetDefault")}</option>
          <option value="venture_operator">{t("settings.memory.kit.presetVenture")}</option>
        </select>
      </SettingsRow>

      <SettingsRow
        label={t("settings.memory.kit.workspaceKit")}
        hint={renderRichTemplate(t("settings.memory.kit.workspaceKitHint"), {
          path: <code>.cowork/</code>,
        })}
        below={
          status && (
            <div className="workspace-kit-status">
              <div className="memory-hub-stack-wrap">
                <SettingsBadge tone={status.hasKitDir ? "success" : "warning"}>
                  {status.hasKitDir
                    ? t("settings.memory.kit.readyBadge")
                    : t("settings.memory.kit.missingBadge")}
                </SettingsBadge>
                <SettingsBadge tone={status.missingCount > 0 ? "error" : "success"}>
                  {t("settings.memory.kit.missingCount", { count: status.missingCount })}
                </SettingsBadge>
                <SettingsBadge tone={health.errorCount > 0 ? "error" : "neutral"}>
                  {health.errorCount === 1
                    ? t("settings.memory.kit.lintErrors.one")
                    : t("settings.memory.kit.lintErrors.many", { count: health.errorCount })}
                </SettingsBadge>
                <SettingsBadge tone={health.warningCount > 0 ? "warning" : "neutral"}>
                  {health.warningCount === 1
                    ? t("settings.memory.kit.warnings.one")
                    : t("settings.memory.kit.warnings.many", { count: health.warningCount })}
                </SettingsBadge>
                <SettingsBadge tone={health.staleCount > 0 ? "warning" : "neutral"}>
                  {t("settings.memory.kit.staleCount", { count: health.staleCount })}
                </SettingsBadge>
                {onboarding && (
                  <SettingsBadge
                    tone={
                      onboarding.onboardingCompletedAt
                        ? "success"
                        : onboarding.bootstrapPresent
                          ? "warning"
                          : "neutral"
                    }
                  >
                    {onboarding.onboardingCompletedAt
                      ? t("settings.memory.kit.onboardingCompleted")
                      : onboarding.bootstrapPresent
                        ? t("settings.memory.kit.bootstrapActive")
                        : t("settings.memory.kit.bootstrapMissing")}
                  </SettingsBadge>
                )}
              </div>
              <p className="settings-form-hint">
                {status.workspacePath ? `${status.workspacePath} · ` : ""}
                {onboarding?.bootstrapSeededAt
                  ? t("settings.memory.kit.bootstrapSeeded", {
                      when: formatTimestamp(onboarding.bootstrapSeededAt, language) ?? "",
                    })
                  : t("settings.memory.kit.bootstrapNotSeeded")}
              </p>
              {visibleKitFiles(status.files).length > 0 && (
                <details className="memory-settings-details">
                  <summary>{t("settings.memory.kit.showKitFiles")}</summary>
                  <ul className="memory-sources-list">
                    {visibleKitFiles(status.files).map((file) => {
                      const warningCount =
                        file.issues?.filter((issue) => issue.level === "warning").length || 0;
                      const errorCount =
                        file.issues?.filter((issue) => issue.level === "error").length || 0;
                      const modifiedAt = formatTimestamp(file.modifiedAt, language);
                      const sizeLabel = formatBytes(file.sizeBytes);
                      const metadata = [
                        file.title,
                        modifiedAt ? t("settings.memory.kit.updated", { when: modifiedAt }) : null,
                        sizeLabel,
                        typeof file.revisionCount === "number"
                          ? file.revisionCount === 1
                            ? t("settings.memory.kit.revisions.one")
                            : t("settings.memory.kit.revisions.many", {
                                count: file.revisionCount,
                              })
                          : null,
                      ].filter(Boolean);
                      return (
                        <li key={file.relPath} className="memory-sources-item">
                          <div className="memory-sources-item-text">
                            <div className="memory-sources-item-title">
                              <code>{file.relPath}</code>{" "}
                              <KitFileRoleBadges file={file} language={language} />
                            </div>
                            {metadata.length > 0 && (
                              <div className="memory-sources-item-meta">{metadata.join(" · ")}</div>
                            )}
                            {file.issues && file.issues.length > 0 && (
                              <ul className="workspace-kit-issues">
                                {file.issues.map((issue) => (
                                  <li key={`${file.relPath}:${issue.code}:${issue.message}`}>
                                    <strong
                                      className={
                                        issue.level === "error"
                                          ? "workspace-kit-issue-error"
                                          : "workspace-kit-issue-warning"
                                      }
                                    >
                                      {issue.code}
                                    </strong>{" "}
                                    {issue.message}
                                  </li>
                                ))}
                              </ul>
                            )}
                          </div>
                          <div className="memory-sources-item-actions">
                            <SettingsBadge tone={file.exists ? "success" : "error"}>
                              {file.exists
                                ? t("settings.memory.kit.fileOk")
                                : t("settings.memory.kit.fileMissing")}
                            </SettingsBadge>
                            {file.stale && (
                              <SettingsBadge tone="warning">
                                {t("settings.memory.kit.fileStale")}
                              </SettingsBadge>
                            )}
                            {errorCount > 0 && (
                              <SettingsBadge tone="error">
                                {errorCount === 1
                                  ? t("settings.memory.kit.fileErrors.one")
                                  : t("settings.memory.kit.fileErrors.many", {
                                      count: errorCount,
                                    })}
                              </SettingsBadge>
                            )}
                            {warningCount > 0 && (
                              <SettingsBadge tone="warning">
                                {warningCount === 1
                                  ? t("settings.memory.kit.fileWarnings.one")
                                  : t("settings.memory.kit.fileWarnings.many", {
                                      count: warningCount,
                                    })}
                              </SettingsBadge>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </details>
              )}
            </div>
          )
        }
      >
        <button
          type="button"
          className="settings-button"
          onClick={() => void refresh()}
          disabled={loading || busy}
        >
          {loading ? t("settings.memory.kit.refreshing") : t("settings.memory.common.refresh")}
        </button>
        <button
          type="button"
          className="settings-button"
          onClick={() => void initialize()}
          disabled={busy}
        >
          {busy ? t("settings.memory.kit.working") : t("settings.memory.kit.initialize")}
        </button>
      </SettingsRow>

      <SettingsRow
        label={t("settings.memory.kit.projectsLabel")}
        htmlFor="memory-kit-project"
        hint={t("settings.memory.kit.projectsHint")}
        below={
          <div className="memory-settings-inline-field">
            <input
              id="memory-kit-project"
              className="settings-input"
              value={newProjectId}
              onChange={(event) => setNewProjectId(event.target.value)}
              placeholder={t("settings.memory.kit.projectPlaceholder")}
            />
            <button
              type="button"
              className="settings-button"
              onClick={() => void createProject()}
              disabled={busy || !newProjectId.trim()}
            >
              {t("settings.memory.kit.createProject")}
            </button>
          </div>
        }
      />

      <SettingsRow
        label={t("settings.memory.kit.kitFilesLabel")}
        hint={t("settings.memory.kit.kitFilesHint")}
      >
        {KIT_FILES.map((relPath) => (
          <button
            key={relPath}
            type="button"
            className="settings-button"
            onClick={() => void openFile(relPath)}
            disabled={busy}
          >
            {t("settings.memory.kit.openFile", { file: relPath.replace(".cowork/", "") })}
          </button>
        ))}
      </SettingsRow>

      <GameBriefRow
        gameBrief={status?.gameBrief}
        busy={busy}
        browserHost={isBrowserHost()}
        language={language}
        onSetUp={setUpGame}
        onOpen={() => void openFile(GAME_BRIEF_REL_PATH)}
      />
    </div>
  );
}
