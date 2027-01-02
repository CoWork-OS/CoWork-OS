import { useState, useEffect } from "react";
import ReactMarkdown from "react-markdown";
import { remarkGfm } from "../utils/remark-gfm";
import { Download, CheckCircle, XCircle } from "lucide-react";
import { MarkdownTable } from "./MarkdownTable";
import { transformReleaseNotesUrl } from "../utils/release-notes-markdown";
import type { UpdateInfo, UpdatePreferences, UpdateProgress } from "../../shared/types";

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
function describeUpdateCheck(info: UpdateInfo): string {
  const checked = new Date(info.provenance.checkedAt).toLocaleString();
  if (info.provenance.source === "unavailable") {
    const reason = info.provenance.networkError ? ` (${info.provenance.networkError})` : "";
    return `Couldn't verify origin/main at ${checked}${reason}. Check your Git connection and try again.`;
  }
  if (info.sourceUpdateStatus === "current" || info.sourceUpdateStatus === "new_target") {
    return `Checked ${checked} against origin/main.`;
  }
  return `Checked ${checked}.`;
}

const LATEST_RELEASE_URL = "https://github.com/CoWork-OS/CoWork-OS/releases/latest";

/** Terminal commands only for copies that came from a terminal; an installer has none of them. */
export function ManualUpdate({
  isNpmGlobal,
  isGitRepo,
}: {
  isNpmGlobal?: boolean;
  isGitRepo?: boolean;
}) {
  const fromTerminal = isNpmGlobal || isGitRepo;
  return (
    <div className="settings-section">
      <h3>Manual Update</h3>
      {fromTerminal ? (
        <>
          <p className="settings-description">
            You can also manually update by running{" "}
            {isNpmGlobal ? "this command" : "these commands"} in the terminal:
          </p>
          <div className="manual-update-commands">
            {isNpmGlobal ? (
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
          <p className="settings-hint">After updating, restart the application to apply changes.</p>
        </>
      ) : (
        <p className="settings-description">
          You can also{" "}
          <a href={LATEST_RELEASE_URL} target="_blank" rel="noopener noreferrer">
            download the latest version
          </a>{" "}
          and install it over this one. Your sessions and settings stay.
        </p>
      )}
    </div>
  );
}

export function UpdateSettings() {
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
    return <div className="settings-loading">Loading version info...</div>;
  }

  return (
    <div className="update-settings">
      <div className="settings-section">
        <h3>About CoWork OS</h3>
        <p className="settings-description">
          CoWork OS is the free, open-source AI super app for real work. Its multi-provider agent
          harness keeps tools, skills, memory, agents, approvals, artifacts, and workflows in one
          workspace while you use supported accounts, APIs, gateways, cloud credentials, or local
          models.
        </p>
        <p className="settings-description">
          CoWork OS is MIT-licensed and does not require a CoWork OS subscription. Model
          eligibility, limits, and usage charges remain with each provider.
        </p>
        <div className="update-actions">
          <a
            className="button-secondary"
            href="https://github.com/CoWork-OS/CoWork-OS"
            target="_blank"
            rel="noopener noreferrer"
          >
            View source
          </a>
          <a
            className="button-secondary"
            href="https://github.com/CoWork-OS/CoWork-OS/tree/main/docs"
            target="_blank"
            rel="noopener noreferrer"
          >
            Read documentation
          </a>
          <a
            className="button-secondary"
            href="https://github.com/CoWork-OS/CoWork-OS/blob/main/LICENSE"
            target="_blank"
            rel="noopener noreferrer"
          >
            MIT license
          </a>
        </div>
      </div>

      <div className="settings-section">
        <h3>Current Version</h3>
        <div className="version-info">
          <div className="version-number">v{versionInfo?.version || "Unknown"}</div>
          {versionInfo?.isDev && <span className="version-badge dev">Development Mode</span>}
          {versionInfo?.isNpmGlobal && <span className="version-badge npm">Installed via npm</span>}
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
        <h3>Check for Updates</h3>
        <p className="settings-description">
          {versionInfo?.isNpmGlobal
            ? "Updates will be installed via npm."
            : versionInfo?.isGitRepo
              ? "Updates will be pulled from GitHub and rebuilt automatically."
              : "Updates will be downloaded and installed automatically."}
        </p>

        <div className="update-actions">
          <button
            className="button-primary"
            onClick={handleCheckForUpdates}
            disabled={checking || updating}
          >
            {checking ? "Checking..." : "Check for Updates"}
          </button>
        </div>

        {updateInfo && (
          <div className={`update-status ${updateInfo.available ? "available" : "up-to-date"}`}>
            {updateInfo.available ? (
              <>
                <div className="update-header">
                  <Download size={20} strokeWidth={2} />
                  <span>Update Available!</span>
                </div>
                <div className="update-versions">
                  <span className="current">Current: {updateInfo.currentVersion}</span>
                  <span className="arrow">→</span>
                  <span className="latest">Latest: {updateInfo.latestVersion}</span>
                </div>
                {updateInfo.supported === false && (
                  <div className="update-error" role="alert">
                    <XCircle size={16} strokeWidth={2} />
                    <div>
                      <strong>
                        This update requires {updateInfo.minimumSystemLabel || "a newer macOS"}.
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
                    Released: {new Date(updateInfo.publishedAt).toLocaleDateString()}
                  </div>
                )}
                {updateInfo.releaseNotes && (
                  <div className="release-notes">
                    <h4>Release Notes</h4>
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
                    View on GitHub →
                  </a>
                )}
                <div className="update-mode">
                  Update method:{" "}
                  <strong>
                    {updateInfo.updateMode === "npm"
                      ? "npm update"
                      : updateInfo.updateMode === "git"
                        ? "Git Pull + Rebuild"
                        : "Auto-download"}
                  </strong>
                </div>
              </>
            ) : updateInfo.provenance.source === "unavailable" ? (
              <div className="update-header">
                <XCircle size={20} strokeWidth={2} />
                <span>Could not confirm you're up to date.</span>
              </div>
            ) : updateInfo.provenance.source === "no_release" ? (
              <div className="update-header up-to-date">
                <CheckCircle size={20} strokeWidth={2} />
                <span>No published release found.</span>
              </div>
            ) : (
              <div className="update-header up-to-date">
                <CheckCircle size={20} strokeWidth={2} />
                <span>You're up to date!</span>
              </div>
            )}
            <div className="update-date">{describeUpdateCheck(updateInfo)}</div>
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
                Cancel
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
              ? "Update Now (npm install)"
              : versionInfo?.isGitRepo
                ? "Update Now (Git Pull + Rebuild)"
                : "Download & Install Update"}
          </button>
        )}

        {updateReady && updateInfo?.supported !== false && (
          <button className="button-primary update-button restart" onClick={handleInstallUpdate}>
            Restart to Apply Update
          </button>
        )}
      </div>

      {packagedBuild && preferences && (
        <div className="settings-section">
          <h3>Automatic Updates</h3>
          <div className="settings-field">
            <div className="settings-checkbox-label">
              <span>Automatically download updates</span>
              <label className="settings-toggle">
                <input
                  type="checkbox"
                  checked={preferences.autoDownload}
                  onChange={(e) => void savePreferences({ autoDownload: e.target.checked })}
                />
                <span className="toggle-slider" />
              </label>
            </div>
            <p className="settings-hint">
              New versions download and are verified in the background. You choose when to relaunch.
            </p>
          </div>
          {preferences.skippedVersion && (
            <div className="settings-field">
              <div className="settings-checkbox-label">
                <span>Skipping version {preferences.skippedVersion}</span>
                <button
                  className="button-secondary"
                  onClick={() => void savePreferences({ skippedVersion: null })}
                >
                  Stop skipping
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      <ManualUpdate isNpmGlobal={versionInfo?.isNpmGlobal} isGitRepo={versionInfo?.isGitRepo} />
    </div>
  );
}
