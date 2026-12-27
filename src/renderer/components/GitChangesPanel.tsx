import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { Check, GitBranch, RefreshCw } from "lucide-react";
import "./GitChangesPanel.css";
import type {
  BrowserGitApi,
  BrowserGitDiffSummary,
  BrowserGitFileStatus,
  BrowserGitStatusSummary,
} from "../../shared/host-api/git";
import type { Workspace } from "../../shared/types";
import { getHostCapabilityReason, hasHostCapability } from "../host/browser-capabilities";
import { getLanguage } from "../i18n";
import { useTranslation } from "../i18n/useTranslation";
import { resolveRef, translate, type CatalogRef, type Translator } from "../i18n/catalog";
import { TruncatedText } from "./TruncatedText";

interface GitChangesPanelProps {
  workspace: Workspace | null;
  /** Test seam: server-rendered tests pass a fixture status instead of waiting for IPC. */
  initialStatus?: BrowserGitStatusSummary | null;
}

type GitDiffRequest = Parameters<BrowserGitApi["diff"]>[0];
type GitDiffState = { request: GitDiffRequest } & (
  | { result: BrowserGitDiffSummary }
  | { error: string }
);

/**
 * External errors keep their own words literally; only the local fallback is resolved, in
 * the language current when the failure is emitted (async completions must not reuse the
 * translator captured when the operation started).
 */
export function errorMessage(error: unknown): string {
  return error instanceof Error
    ? error.message
    : translate(getLanguage(), "gitChanges.requestFailed");
}

/** Language-independent ref for the stage/unstage confirmation, resolved when rendered. */
export function stageNoticeRef(action: "stage" | "unstage", path: string): CatalogRef {
  return action === "stage"
    ? { key: "gitChanges.stagedNotice", params: { path } }
    : { key: "gitChanges.unstagedNotice", params: { path } };
}

/** Language-independent ref for the commit confirmation, resolved when rendered. */
export function commitNoticeRef(commitSha: string | undefined): CatalogRef {
  return commitSha
    ? { key: "gitChanges.commitCreated", params: { sha: commitSha.slice(0, 8) } }
    : { key: "gitChanges.commitCompleted" };
}

/**
 * Renders a stored notice ref in the language current at render time, so a confirmation
 * emitted while another language was selected still reads correctly after a switch.
 */
export function GitChangesNotice({ notice }: { notice: CatalogRef }) {
  const { language } = useTranslation();
  return (
    <div className="git-changes-message success" role="status" lang={language}>
      {resolveRef(language, notice)}
    </div>
  );
}

export function fileStatusLabel(file: BrowserGitFileStatus, t: Translator): string {
  if (file.conflicted) return t("gitChanges.status.conflict");
  if (file.untracked) return t("gitChanges.status.untracked");
  if (file.staged && file.unstaged) return t("gitChanges.status.stagedAndModified");
  if (file.staged) return t("gitChanges.status.staged");
  return t("gitChanges.status.modified");
}

export function GitChangesPanel({ workspace, initialStatus = null }: GitChangesPanelProps) {
  const { language, t } = useTranslation();
  const api = window.coworkBrowserGit;
  if (!workspace) {
    return (
      <main className="main-content git-changes-view">
        <div className="git-changes-empty" lang={language}>
          {t("gitChanges.chooseProject")}
        </div>
      </main>
    );
  }
  if (!hasHostCapability("git.read") || !api) {
    return (
      <main className="main-content git-changes-view">
        <header className="git-changes-header">
          <GitBranch size={20} aria-hidden="true" />
          <div>
            <span lang={language}>{t("gitChanges.workspaceLabel")}</span>
            <h1 lang={language}>{t("sidebarRail.destinations.gitChanges")}</h1>
          </div>
        </header>
        <div className="git-changes-empty" role="status" lang={language}>
          {getHostCapabilityReason("git.read", language) ?? t("gitChanges.unavailable")}
        </div>
      </main>
    );
  }
  return (
    <GitWorkspaceChanges
      key={workspace.id}
      workspace={workspace}
      api={api}
      initialStatus={initialStatus}
    />
  );
}

function GitWorkspaceChanges({
  workspace,
  api,
  initialStatus = null,
}: {
  workspace: Workspace;
  api: BrowserGitApi;
  /** Test seam: server-rendered tests pass a fixture status instead of waiting for IPC. */
  initialStatus?: BrowserGitStatusSummary | null;
}) {
  const { language, t } = useTranslation();
  const workspaceId = workspace.id;
  const [status, setStatus] = useState<BrowserGitStatusSummary | null>(initialStatus);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [showStagedDiff, setShowStagedDiff] = useState(false);
  const [diff, setDiff] = useState<GitDiffState | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyPath, setBusyPath] = useState<string | null>(null);
  const [committing, setCommitting] = useState(false);
  const [commitMessage, setCommitMessage] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<CatalogRef | null>(null);
  const statusRequestId = useRef(0);
  const active = useRef(false);

  const writeAvailable = hasHostCapability("git.write") && workspace.permissions.write === true;
  const writeReason =
    workspace.permissions.write === true
      ? getHostCapabilityReason("git.write", language)
      : t("gitChanges.readOnly");

  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      statusRequestId.current++;
    };
  }, []);

  const refresh = useCallback(async () => {
    if (!active.current) return;
    const requestId = ++statusRequestId.current;
    setLoading(true);
    setError(null);
    try {
      const next = await api.status(workspaceId);
      if (next.workspaceId !== workspaceId) {
        throw new Error(translate(getLanguage(), "gitChanges.otherWorkspace"));
      }
      if (requestId !== statusRequestId.current) return;
      setStatus(next);
      setSelectedPath((current) =>
        next.files.some((file) => file.path === current) ? current : (next.files[0]?.path ?? null),
      );
    } catch (refreshError) {
      if (requestId === statusRequestId.current) setError(errorMessage(refreshError));
    } finally {
      if (requestId === statusRequestId.current) setLoading(false);
    }
  }, [api, workspaceId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const selectedFile = useMemo(
    () => status?.files.find((file) => file.path === selectedPath) ?? null,
    [selectedPath, status?.files],
  );
  const diffRequest = useMemo(
    () =>
      selectedFile && (!selectedFile.untracked || showStagedDiff)
        ? { workspaceId, relativePath: selectedFile.path, staged: showStagedDiff }
        : null,
    [selectedFile, showStagedDiff, workspaceId],
  );
  const selectedDiff = diff?.request === diffRequest ? diff : null;

  useEffect(() => {
    if (!diffRequest) return;
    let current = true;
    void api
      .diff(diffRequest)
      .then((result) => {
        if (current) setDiff({ request: diffRequest, result });
      })
      .catch((diffError: unknown) => {
        if (current) setDiff({ request: diffRequest, error: errorMessage(diffError) });
      });
    return () => {
      current = false;
    };
  }, [api, diffRequest]);

  const mutateFile = async (action: "stage" | "unstage", file: BrowserGitFileStatus) => {
    if (!status?.revision || !writeAvailable || busyPath !== null || committing) return;
    setBusyPath(file.path);
    setError(null);
    setNotice(null);
    try {
      await api[action]({
        workspaceId,
        expectedRevision: status.revision,
        relativePaths: [file.path],
      });
      if (!active.current) return;
      setNotice(stageNoticeRef(action, file.path));
      await refresh();
    } catch (mutationError) {
      if (!active.current) return;
      setError(errorMessage(mutationError));
      if (/repository changed|refresh git changes/i.test(errorMessage(mutationError))) {
        await refresh();
      }
    } finally {
      if (active.current) setBusyPath(null);
    }
  };

  const commit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!status?.revision || !writeAvailable || committing || busyPath !== null) return;
    setCommitting(true);
    setError(null);
    setNotice(null);
    try {
      const result = await api.commit({
        workspaceId,
        expectedRevision: status.revision,
        message: commitMessage.trim(),
      });
      if (!active.current) return;
      setCommitMessage("");
      setNotice(commitNoticeRef(result.commitSha));
      await refresh();
    } catch (commitError) {
      if (!active.current) return;
      setError(errorMessage(commitError));
      if (/repository changed|refresh git changes/i.test(errorMessage(commitError))) {
        await refresh();
      }
    } finally {
      if (active.current) setCommitting(false);
    }
  };

  const stagedFiles = status?.files.filter((file) => file.staged) ?? [];
  const commitDisabled =
    !writeAvailable ||
    committing ||
    busyPath !== null ||
    !commitMessage.trim() ||
    !status?.stagedChanges ||
    Boolean(status.filesTruncated) ||
    Boolean(status.conflictedFiles);

  return (
    <main className="main-content git-changes-view">
      <header className="git-changes-header">
        <GitBranch size={20} aria-hidden="true" />
        <div>
          <span>{workspace.name}</span>
          <h1 lang={language}>{t("sidebarRail.destinations.gitChanges")}</h1>
        </div>
        {status?.branch && <code className="git-changes-branch">{status.branch}</code>}
        <button
          type="button"
          className="git-refresh-button"
          onClick={() => void refresh()}
          disabled={loading}
          lang={language}
        >
          <RefreshCw size={15} className={loading ? "spinning" : ""} aria-hidden="true" />
          {t("gitChanges.refresh")}
        </button>
      </header>

      {error && (
        <div className="git-changes-message error" role="alert">
          {error}
        </div>
      )}
      {notice && <GitChangesNotice notice={notice} />}
      {writeReason && (
        <div className="git-changes-message muted" role="status">
          {writeReason}
        </div>
      )}
      {status?.filesTruncated && (
        <div className="git-changes-message muted" role="status" lang={language}>
          {t("gitChanges.showingFirst", { count: status.files.length })}
        </div>
      )}

      {status && !status.isRepository ? (
        <section className="git-changes-empty" role="status" lang={language}>
          <GitBranch size={22} aria-hidden="true" />
          <strong>{t("gitChanges.notARepository")}</strong>
          <span>{t("gitChanges.notARepositoryHint")}</span>
        </section>
      ) : (
        <div className="git-changes-layout">
          <section className="git-changes-files" aria-label={t("gitChanges.changedFilesAria")}>
            <div className="git-changes-section-title">
              <h2 lang={language}>{t("gitChanges.changesHeading")}</h2>
              <span>{status?.changedFiles ?? 0}</span>
            </div>
            {loading && !status ? (
              <div className="git-changes-empty" lang={language}>
                {t("gitChanges.loadingRepository")}
              </div>
            ) : !status ? (
              <div className="git-changes-empty" lang={language}>
                {error ? t("gitChanges.statusLoadFailed") : t("gitChanges.loadingRepository")}
              </div>
            ) : status.files.length ? (
              <ul>
                {status.files.map((file) => (
                  <li key={`${file.path}:${file.status}`}>
                    <button
                      type="button"
                      className={`git-changes-file${selectedPath === file.path ? " selected" : ""}`}
                      onClick={() => setSelectedPath(file.path)}
                      aria-pressed={selectedPath === file.path}
                      title={file.oldPath ? `${file.oldPath} → ${file.path}` : file.path}
                    >
                      <span className="git-changes-file-state" aria-hidden="true">
                        {file.status.trim() || "?"}
                      </span>
                      <TruncatedText
                        className="git-changes-file-name"
                        mode="start"
                        text={file.path}
                      />
                      <span className="git-changes-file-label" lang={language}>
                        {fileStatusLabel(file, t)}
                      </span>
                    </button>
                    {file.conflicted ? (
                      <span
                        className="git-changes-action-reason"
                        title={t("gitChanges.resolveInDesktopTitle")}
                        lang={language}
                      >
                        {t("gitChanges.resolveInDesktop")}
                      </span>
                    ) : file.staged ? (
                      <button
                        type="button"
                        className="git-changes-inline-action"
                        onClick={() => void mutateFile("unstage", file)}
                        disabled={!writeAvailable || committing || busyPath !== null}
                        title={writeReason ?? t("gitChanges.unstageTitle")}
                        lang={language}
                      >
                        {busyPath === file.path ? t("gitChanges.working") : t("gitChanges.unstage")}
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="git-changes-inline-action"
                        onClick={() => void mutateFile("stage", file)}
                        disabled={!writeAvailable || committing || busyPath !== null}
                        title={writeReason ?? t("gitChanges.stageTitle")}
                        lang={language}
                      >
                        {busyPath === file.path ? t("gitChanges.working") : t("gitChanges.stage")}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <div className="git-changes-empty" lang={language}>
                {t("gitChanges.workingTreeClean")}
              </div>
            )}
          </section>

          <section className="git-changes-detail" aria-label={t("gitChanges.selectedChangeAria")}>
            {selectedFile ? (
              <>
                <div className="git-changes-detail-header">
                  <div>
                    <span lang={language}>{fileStatusLabel(selectedFile, t)}</span>
                    <h2>{selectedFile.path}</h2>
                  </div>
                  <div
                    className="git-changes-diff-tabs"
                    role="tablist"
                    aria-label={t("gitChanges.diffVersionAria")}
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={!showStagedDiff}
                      onClick={() => setShowStagedDiff(false)}
                      lang={language}
                    >
                      {t("gitChanges.workingTreeTab")}
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={showStagedDiff}
                      onClick={() => setShowStagedDiff(true)}
                      lang={language}
                    >
                      {t("gitChanges.stagedTab")}
                    </button>
                  </div>
                </div>
                {selectedFile.untracked && !showStagedDiff ? (
                  <pre className="git-changes-diff-empty" lang={language}>
                    {t("gitChanges.stageToReview")}
                  </pre>
                ) : selectedDiff && "error" in selectedDiff ? (
                  <div className="git-changes-message error" role="alert">
                    {selectedDiff.error}
                  </div>
                ) : selectedDiff ? (
                  <pre className="git-changes-diff">
                    {selectedDiff.result.diff || t("gitChanges.noDiffChanges")}
                  </pre>
                ) : (
                  <pre className="git-changes-diff-empty" lang={language}>
                    {t("gitChanges.loadingDiff")}
                  </pre>
                )}
              </>
            ) : (
              <div className="git-changes-empty" lang={language}>
                <Check size={20} aria-hidden="true" />
                {t("gitChanges.selectFile")}
              </div>
            )}
          </section>

          <form className="git-changes-commit" onSubmit={(event) => void commit(event)}>
            <div className="git-changes-section-title">
              <h2 lang={language}>{t("gitChanges.commitStagedChanges")}</h2>
              <span lang={language}>
                {t("gitChanges.stagedFilesCount", { count: status?.stagedChanges ?? 0 })}
              </span>
            </div>
            <label htmlFor="git-commit-message" lang={language}>
              {t("gitChanges.commitMessageLabel")}
            </label>
            <textarea
              id="git-commit-message"
              value={commitMessage}
              onChange={(event) => setCommitMessage(event.target.value)}
              maxLength={4000}
              placeholder={t("gitChanges.commitMessagePlaceholder")}
              disabled={!writeAvailable || committing}
            />
            <button type="submit" disabled={commitDisabled} title={writeReason} lang={language}>
              {committing ? t("gitChanges.committing") : t("gitChanges.commitStagedChanges")}
            </button>
            {stagedFiles.length > 0 && <small lang={language}>{t("gitChanges.onlyStaged")}</small>}
            {status?.conflictedFiles ? (
              <small lang={language}>{t("gitChanges.resolveConflictsBeforeCommit")}</small>
            ) : null}
          </form>
        </div>
      )}
    </main>
  );
}
