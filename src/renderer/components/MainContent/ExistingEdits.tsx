import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FileDiff, RefreshCw, X } from "lucide-react";
import { describeRepositories } from "../../../shared/project-repositories";
import type { RepositoryPreflight } from "../../../shared/repository-preflight";
import { hasHostMethod } from "../../host/browser-capabilities";
import { changedLines } from "../BranchReview/verdict";
import "./existing-edits.css";

export const SUBFOLDER_SCOPE =
  "Only edits in this folder are listed. Git actions can also affect files outside it in the same repository.";

export function editStatus(status: string) {
  if (status === "??") return "New";
  if (/U|AA|DD/.test(status)) return "Conflict";
  const action = status.includes("D")
    ? "Deleted"
    : status.includes("R")
      ? "Renamed"
      : status.includes("A")
        ? "Added"
        : status.includes("C")
          ? "Copied"
          : "Modified";
  if (status.startsWith(" ")) return action;
  return status.endsWith(" ") ? `${action} · Staged` : `${action} · Partly staged`;
}

interface EditProps {
  workspaceId: string;
  count?: number;
  branch?: string;
  isolated: boolean;
  /** The folder is part of a larger repository; its button says what that means. */
  isSubfolder?: boolean;
  refresh?: () => void;
}

export function useExistingEdits(workspaceId: string) {
  const [snapshot, setSnapshot] = useState<RepositoryPreflight>();
  const [selection, select] = useState<string>();
  const [revision, retry] = useState(0);
  const [pending, setPending] = useState(true);
  const [error, setError] = useState(false);
  useEffect(() => {
    let active = true;
    setPending(true);
    setError(false);
    const read = async () => {
      const get = window.electronAPI.getRepositoryPreflight;
      const result = await get({ workspaceId, path: selection });
      if (!active || result.workspaceId !== workspaceId) return;
      setSnapshot(result);
      if (!selection) select(result.paths.find((_, i) => result.statuses[i] !== "??"));
    };
    void read()
      .catch(() => {
        if (active) setError(true);
      })
      .finally(() => {
        if (active) setPending(false);
      });
    return () => {
      active = false;
    };
  }, [workspaceId, selection, revision]);
  const ready = !pending && !error && snapshot && snapshot.path === selection;
  const reload = () => {
    setSnapshot(undefined);
    select(undefined);
    retry((value) => value + 1);
  };
  return { snapshot, selection, select, pending, error, ready, reload };
}

function EditDialog({
  workspaceId,
  branch,
  isolated,
  refresh,
  close,
}: EditProps & { close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    if (!dialog.open) dialog.showModal();
  }, []);
  const { snapshot, selection, select, pending, error, ready, reload } =
    useExistingEdits(workspaceId);
  const lines = ready && snapshot?.diff ? changedLines(snapshot.diff) : [];
  return createPortal(
    <dialog
      className="existing-edits-dialog"
      aria-label="Existing edits"
      ref={ref}
      onClose={close}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <header>
        <div>
          <h2>Existing edits</h2>
          <p>
            {snapshot?.repositories
              ? describeRepositories(snapshot.repositories.map((item) => item.path))
              : snapshot?.branch || branch || (snapshot ? "HEAD" : "")}
            {snapshot?.headCommit && ` · ${snapshot.headCommit.slice(0, 8)}`} ·{" "}
            {isolated
              ? "New checkouts start without these edits."
              : "A local run shares these files."}
          </p>
        </div>
        <button
          type="button"
          aria-label="Refresh existing edits"
          title="Refresh existing edits"
          disabled={pending}
          onClick={() => {
            reload();
            refresh?.();
          }}
        >
          <RefreshCw size={17} aria-hidden />
        </button>
        <button
          type="button"
          aria-label="Close existing edits"
          title="Close existing edits"
          onClick={() => ref.current?.close()}
        >
          <X size={18} aria-hidden />
        </button>
      </header>
      <div className="existing-edits-body">
        <nav aria-label="Changed files">
          {snapshot?.paths.map((name, i) => (
            <button
              type="button"
              key={name}
              aria-pressed={name === selection}
              onClick={() => select(name)}
            >
              <bdi>{name}</bdi>
              <small>{editStatus(snapshot.statuses[i])}</small>
            </button>
          ))}
          {snapshot?.limited && <p>Some paths are hidden for privacy, access or size.</p>}
        </nav>
        <section aria-label="Changes since the last commit" key={selection} tabIndex={0}>
          <p role="status">
            {pending
              ? "Reading local changes…"
              : error
                ? "This file or checkout changed. Refresh to try again."
                : !snapshot?.paths.length
                  ? snapshot?.limited
                    ? "No files are available for preview."
                    : "There are no edits to show."
                  : !selection
                    ? "Choose a file to preview it."
                    : snapshot.notice}
          </p>
          {Boolean(lines.length) && (
            <pre>
              {lines.slice(0, 2000).map(({ line, tone }, index) => (
                <span key={index} data-tone={tone}>
                  {line}
                  {"\n"}
                </span>
              ))}
            </pre>
          )}
          {lines.length > 2000 && <p>Showing the first 2,000 lines.</p>}
        </section>
      </div>
    </dialog>,
    document.body,
  );
}

export function ExistingEdits(props: EditProps) {
  const [open, setOpen] = useState(false);
  const { count } = props;
  const label =
    count === undefined ? "Edits unknown" : `${count} existing ${count === 1 ? "edit" : "edits"}`;
  if (!count || typeof window === "undefined" || !hasHostMethod("getRepositoryPreflight"))
    return <span className={count ? "repository-edits" : undefined}>{label}</span>;
  return (
    <>
      <button
        type="button"
        className="existing-edits-open"
        aria-haspopup="dialog"
        title={props.isSubfolder ? SUBFOLDER_SCOPE : "Inspect existing edits"}
        aria-label={`Inspect ${label}`}
        onClick={() => setOpen(true)}
      >
        <FileDiff size={14} aria-hidden />
        {label}
      </button>
      {open && <EditDialog key={props.workspaceId} {...props} close={() => setOpen(false)} />}
    </>
  );
}
