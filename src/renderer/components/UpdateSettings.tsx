import { useState, useEffect } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Download, CheckCircle, XCircle } from "lucide-react";
import { MarkdownTable } from "./MarkdownTable";
import { transformReleaseNotesUrl } from "../utils/release-notes-markdown";
import type { UpdateInfo, UpdatePreferences, UpdateProgress } from "../../shared/types";
import { translate } from "../i18n/catalog";
import type { SupportedLanguage } from "../i18n";
import { useTranslation } from "../i18n/useTranslation";

interface VersionInfo {
  version: string;
  isDev: boolean;
  isGitRepo: boolean;
  isNpmGlobal: boolean;
  gitBranch?: string;
  gitCommit?: string;
}

function ReleaseNotesLink({ href, children, ...props }: React.ComponentPropsWithoutRef<"a">) {
  if (!href) {
    return <>{children}</>;
  }

  return (
    <a href={href} target="_blank" rel="noopener noreferrer" {...props}>
      {children}
    </a>
  );
}

/** One line describing when and against what an update answer was checked. */
function describeUpdateCheck(info: UpdateInfo, language: SupportedLanguage): string {
  const checked = new Date(info.provenance.checkedAt).toLocaleString();
  if (info.provenance.source === "unavailable") {
    const reason = info.provenance.networkError ? ` (${info.provenance.networkError})` : "";
    return translate(language, "settings.system.update.couldNotVerify", { checked, reason });
  }
  if (info.sourceUpdateStatus === "current" || info.sourceUpdateStatus === "new_target") {
    return translate(language, "settings.system.update.checkedAgainstOrigin", { checked });
  }
  return translate(language, "settings.system.update.checked", { checked });
}

export function UpdateSettings() {
  const { t, language } = useTranslation();
  const [versionInfo, setVersionInfo] = useState<VersionInfo | null>(null);
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
  const [progress, setProgress] = useState<UpdateProgress | null>(null);
  const [loading, setLoading] = useState(true);
  const [checking, setChecking] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [updateReady, setUpdateReady] = useState(false);
  const [preferences, setPreferences] = useState<UpdatePreferences | null>(null);

  useEffect(() => {
    loadVersionInfo();
    window.electronAPI
      .getUpdatePreferences?.()
      .then(setPreferences)
      .catch(() => setPreferences(null));

    // Subscribe to update events
    const unsubProgress = window.electronAPI.onUpdateProgress((prog) => {
      if (prog.phase === "cancelled") {
        setProgress(null);
        setUpdating(false);
        return;
      }
      // The update window can start a download too; reflect it here.
      if (prog.phase === "downloading" || prog.phase === "verifying") setUpdating(true);
      setProgress(prog);
      if (prog.phase === "error") {
        setError(prog.message);
        setUpdating(false);
      }
    });

    const unsubDownloaded = window.electronAPI.onUpdateDownloaded(() => {
      setUpdateReady(true);
      setUpdating(false);
    });

    const unsubError = window.electronAPI.onUpdateError((err) => {
      setError(err.error);
      setUpdating(false);
    });

    return () => {
      unsubProgress();
      unsubDownloaded();
      unsubError();
    };
  }, []);

  const loadVersionInfo = async () => {
    try {
      setLoading(true);
      const info = await window.electronAPI.getAppVersion();
      setVersionInfo(info);
    } catch (err: Any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleCheckForUpdates = async () => {
    try {
      setChecking(true);
      setError(null);
      setUpdateInfo(null);
      const info = await window.electronAPI.checkForUpdates("manual");
      setUpdateInfo(info);
    } catch (err: Any) {
      setError(err.message);
    } finally {
      setChecking(false);
    }
  };

  const handleDownloadUpdate = async () => {
    if (!updateInfo) return;

    try {
      setUpdating(true);
      setError(null);
      await window.electronAPI.downloadUpdate(updateInfo);
    } catch (err: Any) {
      // A cancelled download is not an error; the progress event already reset the view.
      if (!/cancelled/i.test(err?.message ?? "")) setError(err.message);
      setUpdating(false);
    }
  };

  const handleCancelDownload = async () => {
    try {
      await window.electronAPI.cancelUpdate();
    } catch (err: Any) {
      setError(err.message);
    }
  };

  const savePreferences = async (patch: {
    autoDownload?: boolean;
    skippedVersion?: string | null;
  }) => {
    try {
      setPreferences(await window.electronAPI.setUpdatePreferences(patch));
    } catch (err: Any) {
      setError(err.message);
    }
  };

  const packagedBuild = Boolean(versionInfo && !versionInfo.isGitRepo && !versionInfo.isNpmGlobal);

  const handleInstallUpdate = async () => {
    try {
      await window.electronAPI.installUpdate();
    } catch (err: Any) {
      setError(err.message);
    }
  };

  if (loading) {
    return (
      <div className="settings-loading" lang={language}>
        {t("settings.system.update.loadingVersionInfo")}
      </div>
    );
  }

  return (
    <div className="update-settings" lang={language}>
      <div className="settings-section">
        <h3>{t("settings.system.update.aboutHeading")}</h3>
        <p className="settings-description">{t("settings.system.update.aboutDescription1")}</p>
        <p className="settings-description">{t("settings.system.update.aboutDescription2")}</p>
        <div className="update-actions">
          <a
            className="button-secondary"
            href="https://github.com/CoWork-OS/CoWork-OS"
            target="_blank"
            rel="noopener noreferrer"
          >
            {t("settings.system.update.viewSource")}
          </a>
          <a
            className="button-secondary"
            href="https://github.com/CoWork-OS/CoWork-OS/tree/main/docs"
            target="_blank"
            rel="noopener noreferrer"
          >
            {t("settings.system.update.readDocumentation")}
          </a>
          <a
            className="button-secondary"
            href="https://github.com/CoWork-OS/CoWork-OS/blob/main/LICENSE"
            target="_blank"
            rel="noopener noreferrer"
          >
            {t("settings.system.update.mitLicense")}
          </a>
        </div>
      </div>

      <div className="settings-section">
        <h3>{t("settings.system.update.currentVersionHeading")}</h3>
        <div className="version-info">
          <div className="version-number">
            v{versionInfo?.version || t("settings.system.update.unknown")}
          </div>
          {versionInfo?.isDev && (
            <span className="version-badge dev">{t("settings.system.update.developmentMode")}</span>
          )}
          {versionInfo?.isNpmGlobal && (
            <span className="version-badge npm">{t("settings.system.update.installedViaNpm")}</span>
          )}
          {versionInfo?.isGitRepo && (
            <div className="git-info">
              <span className="git-branch">{versionInfo.gitBranch}</span>
              {versionInfo.gitCommit && (
                <span className="git-commit">@ {versionInfo.gitCommit}</span>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="settings-section">
        <h3>{t("settings.system.update.checkForUpdatesHeading")}</h3>
        <p className="settings-description">
          {versionInfo?.isNpmGlobal
            ? t("settings.system.update.updatesViaNpm")
            : versionInfo?.isGitRepo
              ? t("settings.system.update.updatesViaGit")
              : t("settings.system.update.updatesAuto")}
        </p>

        <div className="update-actions">
          <button
            className="button-primary"
            onClick={handleCheckForUpdates}
            disabled={checking || updating}
          >
            {checking
              ? t("settings.system.update.checking")
              : t("settings.system.update.checkForUpdates")}
          </button>
        </div>

        {updateInfo && (
          <div className={`update-status ${updateInfo.available ? "available" : "up-to-date"}`}>
            {updateInfo.available ? (
              <>
                <div className="update-header">
                  <Download size={20} strokeWidth={2} />
                  <span>{t("settings.system.update.updateAvailable")}</span>
                </div>
                <div className="update-versions">
                  <span className="current">
                    {t("settings.system.update.current")} {updateInfo.currentVersion}
                  </span>
                  <span className="arrow">→</span>
                  <span className="latest">
                    {t("settings.system.update.latest")} {updateInfo.latestVersion}
                  </span>
                </div>
                {updateInfo.supported === false && (
                  <div className="update-error" role="alert">
                    <XCircle size={16} strokeWidth={2} />
                    <div>
                      <strong>
                        {t("settings.system.update.requiresNewer", {
                          minimumSystemLabel:
                            updateInfo.minimumSystemLabel ||
                            t("settings.system.update.aNewerMacOS"),
                        })}
                      </strong>
                      <div>{updateInfo.unsupportedReason}</div>
                      {updateInfo.recoveryCommand && (
                        <div className="manual-update-commands">
                          <code>{updateInfo.recoveryCommand}</code>
                        </div>
                      )}
                    </div>
                  </div>
                )}
                {updateInfo.publishedAt && (
                  <div className="update-date">
                    {t("settings.system.update.released")}{" "}
                    {new Date(updateInfo.publishedAt).toLocaleDateString()}
                  </div>
                )}
                {updateInfo.releaseNotes && (
                  <div className="release-notes">
                    <h4>{t("settings.system.update.releaseNotes")}</h4>
                    <div className="release-notes-content markdown-content">
                      <ReactMarkdown
                        remarkPlugins={[remarkGfm]}
                        urlTransform={(url) => transformReleaseNotesUrl(url, updateInfo.releaseUrl)}
                        components={{ a: ReleaseNotesLink, table: MarkdownTable }}
                      >
                        {updateInfo.releaseNotes}
                      </ReactMarkdown>
                    </div>
                  </div>
                )}
                {updateInfo.releaseUrl && (
                  <a
                    href={updateInfo.releaseUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="release-link"
                  >
                    {t("settings.system.update.viewOnGitHub")}
                  </a>
                )}
                <div className="update-mode">
                  {t("settings.system.update.updateMethod")}{" "}
                  <strong>
                    {updateInfo.updateMode === "npm"
                      ? t("settings.system.update.updateModeNpm")
                      : updateInfo.updateMode === "git"
                        ? t("settings.system.update.updateModeGit")
                        : t("settings.system.update.updateModeAuto")}
                  </strong>
                </div>
              </>
            ) : updateInfo.provenance.source === "unavailable" ? (
              <div className="update-header">
                <XCircle size={20} strokeWidth={2} />
                <span>{t("settings.system.update.couldNotConfirm")}</span>
              </div>
            ) : updateInfo.provenance.source === "no_release" ? (
              <div className="update-header up-to-date">
                <CheckCircle size={20} strokeWidth={2} />
                <span>{t("settings.system.update.noReleaseFound")}</span>
              </div>
            ) : (
              <div className="update-header up-to-date">
                <CheckCircle size={20} strokeWidth={2} />
                <span>{t("settings.system.update.upToDate")}</span>
              </div>
            )}
            <div className="update-date">{describeUpdateCheck(updateInfo, language)}</div>
          </div>
        )}

        {progress && (
          <div className="update-progress">
            <div className="progress-message">{progress.message}</div>
            {progress.percent !== undefined && (
              <div className="progress-bar">
                <div className="progress-fill" style={{ width: `${progress.percent}%` }} />
              </div>
            )}
            {updating && packagedBuild && progress.phase === "downloading" && (
              <button className="button-secondary" onClick={handleCancelDownload}>
                {t("settings.system.update.cancel")}
              </button>
            )}
          </div>
        )}

        {error && (
          <div className="update-error">
            <XCircle size={16} strokeWidth={2} />
            {error}
          </div>
        )}

        {updateInfo?.available && updateInfo.supported !== false && !updating && !updateReady && (
          <button
            className="button-primary update-button"
            onClick={handleDownloadUpdate}
            disabled={updating}
          >
            {versionInfo?.isNpmGlobal
              ? t("settings.system.update.updateNowNpm")
              : versionInfo?.isGitRepo
                ? t("settings.system.update.updateNowGit")
                : t("settings.system.update.downloadAndInstall")}
          </button>
        )}

        {updateReady && updateInfo?.supported !== false && (
          <button className="button-primary update-button restart" onClick={handleInstallUpdate}>
            {t("settings.system.update.restartToApply")}
          </button>
        )}
      </div>

      {packagedBuild && preferences && (
        <div className="settings-section">
          <h3>{t("settings.system.update.automaticUpdatesHeading")}</h3>
          <div className="settings-field">
            <div className="settings-checkbox-label">
              <span>{t("settings.system.update.autoDownloadLabel")}</span>
              <label className="settings-toggle">
                <input
                  type="checkbox"
                  checked={preferences.autoDownload}
                  onChange={(e) => void savePreferences({ autoDownload: e.target.checked })}
                />
                <span className="toggle-slider" />
              </label>
            </div>
            <p className="settings-hint">{t("settings.system.update.autoDownloadHint")}</p>
          </div>
          {preferences.skippedVersion && (
            <div className="settings-field">
              <div className="settings-checkbox-label">
                <span>
                  {t("settings.system.update.skippingVersion", {
                    version: preferences.skippedVersion,
                  })}
                </span>
                <button
                  className="button-secondary"
                  onClick={() => void savePreferences({ skippedVersion: null })}
                >
                  {t("settings.system.update.stopSkipping")}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      <div className="settings-section">
        <h3>{t("settings.system.update.manualUpdateHeading")}</h3>
        <p className="settings-description">
          {t("settings.system.update.manualUpdateDescriptionBefore")}
          {versionInfo?.isNpmGlobal
            ? t("settings.system.update.manualUpdateThisCommand")
            : t("settings.system.update.manualUpdateTheseCommands")}
          {t("settings.system.update.manualUpdateDescriptionAfter")}
        </p>
        <div className="manual-update-commands">
          {versionInfo?.isNpmGlobal ? (
            <code>npm update -g cowork-os</code>
          ) : (
            <code>
              git fetch origin{"\n"}
              git pull origin main{"\n"}
              npm install{"\n"}
              npm run build
            </code>
          )}
        </div>
        <p className="settings-hint">{t("settings.system.update.afterUpdatingHint")}</p>
      </div>
    </div>
  );
}
