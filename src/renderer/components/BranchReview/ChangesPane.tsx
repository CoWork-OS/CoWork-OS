import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, RefreshCw, X, GitBranch } from "lucide-react";
import { CandidatePatch, PatchLines } from "./CandidatePatch";
import { editStatus, useExistingEdits } from "../MainContent/ExistingEdits";
import { usePatch } from "./use-branch-review";
import { checkoutSignal } from "./CheckoutSignal";
import { refreshCheckout, useCheckoutState } from "./use-checkout-state";
import { fileReference, FileReferenceButton, type ReferenceAction } from "./FileReferenceButton";
import { openBranchReview } from "./open-review";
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

function IsolatedChanges({
  taskId,
  workspaceId,
  branch,
  onClose,
  addToDraft,
}: ChangesProps & { branch: string }) {
  const reading = useCheckoutState(taskId);
  const revision = reading?.result.snapshot?.revision;
  const signal = reading && checkoutSignal(reading.result);
  const row = revision ? { taskId, candidate: { revision } } : undefined;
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
  }, [revision]);
  const current = info && branch === info.branch && info.revision === revision;
  const reference: ReferenceAction = (request) => {
    if (!current || !revision) return;
    const text = fileReference(request, info.head, revision);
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
          onClick={() => openBranchReview({ taskId, workspaceId, view: "patch" })}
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
      <div className="br-pane-source">
        <GitBranch aria-hidden="true" size={14} />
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
            title={reading.result.message}
          >
            {busy
              ? "Refreshing…"
              : signal?.text ||
                (reading.result.snapshot?.state === "empty"
                  ? "No committed changes"
                  : "Not checked")}
            {!busy &&
              reading.result.snapshot?.targetBlock &&
              " · " + reading.result.snapshot.targetBlock}
            <time title="Last revision read"> · {new Date(reading.at).toLocaleTimeString()}</time>
          </div>
        )}
        {message && (
          <div role="status" className="br-pane-message">
            {message}
          </div>
        )}
        {current && patch?.success && revision ? (
          <CandidatePatch
            key={revision}
            row={{
              taskId,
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

function ProjectChanges({ workspaceId, onClose, addToDraft }: ChangesProps) {
  const { snapshot, selection, select, pending, error, ready, reload } =
    useExistingEdits(workspaceId);
  const [split, setSplit] = useState(false);
  const [message, setMessage] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, []);
  const add: ReferenceAction = (request) => {
    if (!snapshot || !ready || selection !== request.path) return;
    const text = fileReference(request, snapshot.headCommit, "");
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
          <span>{snapshot.branch || "HEAD"}</span>
          <code title={snapshot.headCommit}>{snapshot.headCommit.slice(0, 8)}</code>
        </div>
      )}
      <div className="br-pane-body">
        <p>Shared checkout. These edits can include your own work. Refresh to see later changes.</p>
        {snapshot && !error && snapshot.paths.length > 0 && (
          <label className="br-local-choice">
            Changed file
            <select
              value={selection || ""}
              onChange={(event) => {
                setMessage("");
                select(event.target.value);
              }}
            >
              <option value="" disabled>
                Choose a file…
              </option>
              {snapshot.paths.map((path, i) => (
                <option key={path} value={path}>
                  {path} · {editStatus(snapshot.statuses[i])}
                </option>
              ))}
            </select>
          </label>
        )}
        {snapshot?.limited && <p>Some paths are hidden for privacy, access or size.</p>}
        <p role="status" className={pending ? "loading-note" : undefined}>
          {pending
            ? "Reading project changes…"
            : error
              ? "The file or checkout changed. Refresh the list."
              : !snapshot?.paths.length
                ? snapshot?.limited
                  ? "No files available to preview."
                  : "No pending edits in this folder."
                : snapshot.notice || message}
        </p>
        {ready && selection && snapshot?.diff && (
          <details key={selection} open className="br-file">
            <summary>
              <span>{selection}</span>
              <FileReferenceButton onReference={add} path={selection} pending />
            </summary>
            <div
              className="br-code wrap"
              tabIndex={0}
              role="region"
              aria-label={"Difference in " + selection}
            >
              <PatchLines
                text={snapshot.diff}
                path={selection}
                split={split}
                query=""
                hideSpace={false}
              />
            </div>
          </details>
        )}
      </div>
    </aside>
  );
}
