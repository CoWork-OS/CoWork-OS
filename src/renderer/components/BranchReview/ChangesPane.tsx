import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, ChevronRight, RefreshCw, X, GitBranch } from "lucide-react";
import { TruncatedText } from "../TruncatedText";
import { CandidatePatch, PatchLines } from "./CandidatePatch";
import { editStatus, useExistingEdits } from "../MainContent/ExistingEdits";
import { usePatch } from "./use-branch-review";
import { checkoutSignal } from "./CheckoutSignal";
import { refreshCheckout, useCheckoutState } from "./use-checkout-state";
import { fileReference, FileReferenceButton, type ReferenceAction } from "./FileReferenceButton";
import { openBranchReview } from "./open-review";
import { describeRepositories, splitRepositoryPath } from "../../../shared/project-repositories";
import type { ChangedLineCount, RepositoryPreflight } from "../../../shared/repository-preflight";
import { splitPatch } from "../../../shared/review-patch";
import { useViewedFiles, viewedFiles, viewedState } from "../../state/viewed-files-store";
import { ViewedCount, ViewedToggle } from "./ViewedToggle";
import type { WorktreeReviewResult } from "../../../shared/types";
import "./branch-review.css";
import "./changes-pane.css";

interface ChangesProps {
  taskId: string;
  workspaceId: string;
  branch?: string;
  onClose: () => void;
  addToDraft: (text: string) => boolean;
}

export default function ChangesPane(props: ChangesProps) {
  return props.branch ? (
    <IsolatedChanges {...props} branch={props.branch} />
  ) : (
    <ProjectChanges {...props} />
  );
}

type RepositoryChanges = NonNullable<WorktreeReviewResult["repositories"]>[number];

/** The repositories a session changed, and the one to show: the person's choice while it has any. */
export function changedRepositories(
  repositories: RepositoryChanges[] | undefined,
  chosen?: string,
): { changed: RepositoryChanges[]; shown?: RepositoryChanges } {
  const changed = repositories?.filter((item) => item.files > 0) ?? [];
  return {
    changed,
    shown:
      changed.find((item) => item.repository === chosen) ??
      changed[0] ??
      repositories?.find((item) => item.repository === chosen) ??
      repositories?.[0],
  };
}

function IsolatedChanges({
  taskId,
  workspaceId,
  branch,
  onClose,
  addToDraft,
}: ChangesProps & { branch: string }) {
  const reading = useCheckoutState(taskId);
  const [chosen, choose] = useState<string>();
  const { changed, shown } = changedRepositories(reading?.result.repositories, chosen);
  const repository = shown?.repository;
  const snapshot = shown ?? reading?.result.snapshot;
  const revision = snapshot?.revision;
  const signal = reading && checkoutSignal({ success: reading.result.success, snapshot });
  const row = revision ? { taskId, repository, candidate: { revision } } : undefined;
  const patch = usePatch(row, undefined, reading?.at);
  const info = patch?.inspected;
  const [checkpoint, setCheckpoint] = useState<string>();
  const [message, setMessage] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    setBusy(false);
  }, [reading]);
  useEffect(() => {
    setMessage("");
    setCheckpoint(undefined);
  }, [revision, repository]);
  const current = info && branch === info.branch && info.revision === revision;
  const reference: ReferenceAction = (request) => {
    if (!current || !revision) return;
    // The agent works from the session's folder, where the repositories lie side by side.
    const path = repository ? `${repository}/${request.path}` : request.path;
    const text = fileReference({ ...request, path }, info.head, revision);
    setMessage(
      addToDraft(text)
        ? "Added to your draft. Nothing sent."
        : "This reference is already in your draft.",
    );
  };
  return (
    <aside
      className="branch-review br-pane"
      aria-label="Changes beside conversation"
      onKeyDown={(e) => {
        if (
          !e.defaultPrevented &&
          e.key === "Escape" &&
          !(e.target as Element).closest("input,select")
        ) {
          e.preventDefault();
          e.stopPropagation();
          onClose();
        }
      }}
    >
      <header>
        <h2 tabIndex={-1} ref={heading}>
          Changes
        </h2>
        {current && (
          <span className="br-changes-count" title="Committed changes only">
            {info.pending > 0 && <span>Committed </span>}
            <b>+{info.stats.linesAdded}</b> <b>−{info.stats.linesRemoved}</b>
          </span>
        )}
        <button
          type="button"
          className="br-pane-review"
          onClick={() => openBranchReview({ taskId, workspaceId, repository, view: "patch" })}
        >
          Branch review <ArrowUpRight size={14} aria-hidden="true" />
        </button>
        <button
          type="button"
          aria-label="Refresh changes"
          title="Refresh changes"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            refreshCheckout(taskId);
          }}
        >
          <RefreshCw size={14} aria-hidden="true" />
        </button>
        <button type="button" onClick={onClose} aria-label="Close side diff" title="Close (Esc)">
          <X size={15} />
        </button>
      </header>
      {changed.length > 1 && (
        <div className="br-pane-repositories" role="group" aria-label="Repositories">
          {changed.map((item) => (
            <button
              type="button"
              key={item.repository}
              aria-pressed={item.repository === repository}
              title={`${item.repository} · ${item.files} changed ${item.files === 1 ? "file" : "files"}`}
              onClick={() => choose(item.repository)}
            >
              <span>{item.repository}</span>
              <small>{item.files}</small>
            </button>
          ))}
        </div>
      )}
      <div className="br-pane-source">
        <GitBranch aria-hidden="true" size={14} />
        {repository && changed.length === 1 && <b>{repository}</b>}
        <span title={branch}>{branch}</span>
        {current && (
          <>
            <code title={info.head}>{info.head.slice(0, 8)}</code>
            <span title={"Common ancestor " + info.ancestor}>vs {info.baseBranch}</span>
          </>
        )}
      </div>
      <div className="br-pane-body">
        {reading && (
          <div
            className="br-pane-state"
            role="status"
            data-warn={signal?.warn}
            title={shown ? undefined : reading.result.message}
          >
            {busy
              ? "Refreshing…"
              : signal?.text ||
                (snapshot?.state === "empty" ? "No committed changes" : "Not checked")}
            {!busy &&
              snapshot?.targetBlock &&
              snapshot.state !== "empty" &&
              " · " + snapshot.targetBlock}
            <time title="Last revision read"> · {new Date(reading.at).toLocaleTimeString()}</time>
          </div>
        )}
        {message && (
          <div role="status" className="br-pane-message">
            {message}
          </div>
        )}
        {reading?.result.besideNote && (
          <p className="br-pane-beside">{reading.result.besideNote}</p>
        )}
        {current && patch?.success && revision ? (
          <CandidatePatch
            key={revision}
            row={{
              taskId,
              repository,
              candidate: { revision, pending: { length: info.pending } },
              diff: { files: info.stats.filesChanged },
              changedFiles: [],
            }}
            patch={patch}
            addReference={reference}
            checkpoint={checkpoint}
            onCheckpoint={setCheckpoint}
          />
        ) : (
          <p role="status" className={reading || patch ? undefined : "loading-note"}>
            {reading && !reading.result.success
              ? reading.result.message
              : patch && !patch.success
                ? patch.message
                : patch
                  ? "This checkout changed. Refresh to see the current files."
                  : "Reading changes…"}
          </p>
        )}
      </div>
    </aside>
  );
}

/** What happened to a file. That its lines changed is what the counts beside it say. */
function changeWord(status: string): string {
  return editStatus(status).replace(/^Modified(?: · )?/, "");
}

/** Nothing while a file is left out of the count, such as a new one: the sum would look complete. */
function totalLineCount(counts: RepositoryPreflight["lineCounts"]): ChangedLineCount | undefined {
  if (!counts || counts.length < 2) return undefined;
  const total = { added: 0, removed: 0 };
  for (const count of counts) {
    if (!count) return undefined;
    total.added += count.added;
    total.removed += count.removed;
  }
  return total;
}

function LineCount({ count }: { count?: ChangedLineCount | null }) {
  if (!count) return null;
  return (
    <span
      className="br-changes-count"
      aria-label={`${count.added} added, ${count.removed} removed`}
    >
      <b>+{count.added}</b> <b>−{count.removed}</b>
    </span>
  );
}

function ProjectChanges({ workspaceId, onClose, addToDraft }: ChangesProps) {
  const { snapshot, selection, select, pending, error, ready, reload } =
    useExistingEdits(workspaceId);
  const [split, setSplit] = useState(false);
  /** Whether the person opened or folded the chosen file. Until then a ticked one is folded. */
  const [unfolded, setUnfolded] = useState<boolean>();
  const review = `folder:${workspaceId}`;
  const ticks = useViewedFiles(review);
  const stateOf = (index: number) => {
    const mark = snapshot?.marks?.[index];
    return mark ? viewedState(ticks, snapshot.paths[index], mark) : undefined;
  };
  const [message, setMessage] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, []);
  const add: ReferenceAction = (request) => {
    if (!snapshot || !ready || selection !== request.path) return;
    const { repositories = [] } = snapshot;
    const own = splitRepositoryPath(
      request.path,
      repositories.map((item) => item.path),
    );
    const head =
      repositories.find((item) => item.path === own?.repository)?.commit ?? snapshot.headCommit;
    const text = fileReference(request, head, "");
    setMessage(addToDraft(text) ? "Added to your draft. Nothing sent." : "Already in your draft.");
  };
  return (
    <aside
      className="branch-review br-pane"
      aria-label="Project changes beside conversation"
      onKeyDown={(event) => {
        if (
          !event.defaultPrevented &&
          event.key === "Escape" &&
          !(event.target as Element).closest("select")
        ) {
          event.preventDefault();
          event.stopPropagation();
          onClose();
        }
      }}
    >
      <header>
        <h2 tabIndex={-1} ref={heading}>
          Project changes
        </h2>
        {!error && <LineCount count={totalLineCount(snapshot?.lineCounts)} />}
        <button
          type="button"
          className="br-pane-review"
          aria-pressed={split}
          onClick={() => setSplit(!split)}
        >
          {split ? "Unified" : "Split"}
        </button>
        <button
          type="button"
          disabled={pending}
          aria-label="Refresh project changes"
          title="Refresh project changes"
          onClick={() => {
            setMessage("");
            setUnfolded(undefined);
            reload();
          }}
        >
          <RefreshCw size={14} />
        </button>
        <button type="button" aria-label="Close side diff" title="Close (Esc)" onClick={onClose}>
          <X size={15} />
        </button>
      </header>
      {snapshot && !error && (
        <div className="br-pane-source">
          <GitBranch aria-hidden="true" size={14} />
          {snapshot.repositories ? (
            <span>{describeRepositories(snapshot.repositories.map((item) => item.path))}</span>
          ) : (
            <>
              <span>{snapshot.branch || "HEAD"}</span>
              <code title={snapshot.headCommit}>{snapshot.headCommit.slice(0, 8)}</code>
            </>
          )}
        </div>
      )}
      <div className="br-pane-body">
        <p className="br-local-note">These can include your own edits in this folder.</p>
        {snapshot && !error && (
          <ViewedCount
            viewed={snapshot.paths.filter((_, i) => stateOf(i) === "viewed").length}
            total={snapshot.paths.length}
            partial={snapshot.limited}
          />
        )}
        <p role="status" className={pending && !snapshot ? "loading-note" : undefined}>
          {error
            ? "The file or checkout changed. Refresh the list."
            : !snapshot
              ? "Reading project changes…"
              : !snapshot.paths.length
                ? snapshot.limited
                  ? "No files available to preview."
                  : "No pending edits in this folder."
                : message}
        </p>
        {snapshot &&
          !error &&
          snapshot.paths.map((path, i) => {
            const state = stateOf(i);
            const open = path === selection && (unfolded ?? state !== "viewed");
            const mark = snapshot.marks?.[i];
            const patch = open && ready ? splitPatch(snapshot.diff ?? "")[0] : undefined;
            return (
              <details key={path} open={open} className="br-file br-local-file">
                <summary
                  title={`${path} · ${editStatus(snapshot.statuses[i])}`}
                  onClick={(event) => {
                    // One file is open at a time, and only that one is read.
                    event.preventDefault();
                    setMessage("");
                    setUnfolded(!open);
                    if (!open) select(path);
                  }}
                >
                  <ChevronRight size={13} aria-hidden="true" />
                  <TruncatedText text={path} mode="start" title={null} />
                  <small>{changeWord(snapshot.statuses[i])}</small>
                  <LineCount count={snapshot.lineCounts?.[i]} />
                  {patch && !patch.binary && (
                    <FileReferenceButton onReference={add} path={path} pending />
                  )}
                  {mark && (
                    <ViewedToggle
                      name={path}
                      state={state}
                      onToggle={(viewed) => {
                        viewedFiles.set(review, path, viewed ? mark : undefined);
                        if (path === selection) setUnfolded(undefined);
                      }}
                    />
                  )}
                </summary>
                {open && !ready && <p className="loading-note">Reading this file…</p>}
                {open && ready && snapshot.notice && <p>{snapshot.notice}</p>}
                {patch && (
                  <div
                    className="br-code wrap"
                    tabIndex={0}
                    role="region"
                    aria-label={"Difference in " + path}
                  >
                    <PatchLines
                      text={patch.content}
                      path={path}
                      split={split}
                      query=""
                      hideSpace={false}
                    />
                  </div>
                )}
              </details>
            );
          })}
        {snapshot?.limited && (
          <p className="br-local-note">Some paths are hidden for privacy, access or size.</p>
        )}
      </div>
    </aside>
  );
}
