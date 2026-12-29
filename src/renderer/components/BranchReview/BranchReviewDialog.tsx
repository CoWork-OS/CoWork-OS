import { lazy, Suspense, useState, useMemo, useEffect, useRef, type ComponentProps } from "react";
import { createPortal } from "react-dom";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  FileDiff,
  GitBranch,
  GitMerge,
  History,
  RefreshCw,
  X,
} from "lucide-react";
import { ModalDialog } from "../ModalDialog";
import { Columns2, Maximize2, Minimize2, ChevronUp, ChevronDown } from "lucide-react";
import { approachNames, pairedApproaches } from "./compare-patches";
import { MergeBlock } from "./MergeBlock";
import { mergeConfirmation } from "./merge-confirmation";
import { ReadTime } from "./ReadTime";
import { reviewVerdict } from "./verdict";
import { openBranchReview } from "./open-review";
import { useBranchReview, usePatch } from "./use-branch-review";
import { CandidatePatch, type PatchFocus } from "./CandidatePatch";
import { reviewRowId, reviewRowTask } from "../../../shared/project-repositories";
import type { MergeReview, MergeReviewTask } from "../../../shared/types";

import "./branch-review.css";

import { CheckPermission } from "./CheckPermission";
import { CheckoutSignal } from "./CheckoutSignal";
import { DiffDockButton } from "./dock-controls";
import { requestAgentHandoff } from "../AgentHandoff/open-handoff";
import type { BranchReviewView, OpenReview } from "./open-review";
import { openVisualCheck, VisualReviewContext } from "../BrowserWorkbench/open-visual-check";
type Comparison = typeof import("./ComparePatches").default;
let readyComparison: Comparison | undefined;
const loadComparison = () =>
  import("./ComparePatches").then((module) => {
    readyComparison = module.default;
    return module;
  });
const LazyComparison = lazy(loadComparison);

/** React keeps a lazy view's fallback on screen for 300 ms, even when its code has already
 * arrived. Use the loaded view directly, and keep that choice for as long as it is open. */
function ComparePatches(props: ComponentProps<Comparison>) {
  const [View] = useState<Comparison | typeof LazyComparison>(
    () => readyComparison ?? LazyComparison,
  );
  return <View {...props} />;
}
const ReleasePanel = lazy(() => import("../ReleaseReview/ReleasePanel"));
const PatchOpinion = lazy(() => import("./PatchOpinion"));
const RelatedBranches = lazy(() => import("./RelatedBranches"));

export function Coverage({
  review,
  more,
  loading,
}: {
  review: MergeReview;
  more: () => void;
  loading: boolean;
}) {
  const { coverage, overlaps, conflicts } = review.checks;
  const branch = (id: string) =>
    review.groups.flatMap((g) => g.tasks).find((t) => t.taskId === id)?.branch ?? id;
  if (!coverage) return null;
  if (review.inspecting)
    return (
      <p className="br-coverage" role="status">
        Inspecting {coverage.total} branches · overlap and conflict checks pending…
      </p>
    );
  return (
    <details className="br-coverage" open={conflicts.length > 0 || !!coverage.skipped}>
      <summary>
        {coverage.inspected} of {coverage.total} inspected
        {coverage.pairs > 0 &&
          ` · ${coverage.compared} of ${coverage.pairs} independent pairs checked`}
        {overlaps.length > 0 &&
          ` · ${overlaps.length} shared path${overlaps.length === 1 ? "" : "s"}`}
        {conflicts.length > 0 &&
          ` · ${conflicts.length} conflict${conflicts.length === 1 ? "" : "s"}`}
      </summary>
      {!!coverage.nextBatch && (
        <button type="button" disabled={loading} onClick={more}>
          {loading
            ? "Checking branches…"
            : `Check next ${coverage.nextBatch} pair${coverage.nextBatch === 1 ? "" : "s"}`}
        </button>
      )}
      {conflicts.map((c) => (
        <p key={[...c.taskIds, c.repository].join()} data-tone="attention">
          Conflict in {c.files.join(", ")} · {c.taskIds.map(branch).join(" and ")}
        </p>
      ))}
      {overlaps.map((o) => (
        <p key={o.path}>
          <code>{o.path}</code> · {o.taskIds.map(branch).join(" and ")}
        </p>
      ))}
      <p role="status">
        {coverage.skipped
          ? `${coverage.skipped} ${coverage.skipped === 1 ? "pair is" : "pairs are"} unconfirmed. ${coverage.nextBatch ? "Shared paths are checked first. Changes to a branch restart the comparison." : "Pending edits, unavailable checkouts, unsupported Git versions or the review limit can leave gaps."}`
          : "Checks compare committed branches. Alternatives in a comparison do not need to merge with one another."}
      </p>
    </details>
  );
}

export function Verdict({ row }: { row: MergeReviewTask }) {
  const { label, tone, reason } = reviewVerdict(row);
  return (
    <span className="br-verdict" data-tone={tone} title={reason}>
      {tone === "success" ? (
        <CheckCircle2 size={13} />
      ) : tone === "attention" ? (
        <AlertCircle size={13} />
      ) : null}
      {label}
    </span>
  );
}

type Confirmation = { revision: string; action: "merge" | "remove" | "prepare" | "update" };

function CandidateReview({
  row,
  reviewState,
  onOpenTask,
  view,
  setView,
  initialReviewId,
  variants,
  onChoose,
  onUse,
  file,
}: {
  row: MergeReviewTask;
  variants: MergeReviewTask[];
  onChoose: (taskId: string, file?: string) => void;
  onUse: (row: MergeReviewTask) => void;
  file?: string;
  reviewState: ReturnType<typeof useBranchReview>;
  onOpenTask?: () => void;
  view: BranchReviewView;
  setView: (view: BranchReviewView) => void;
  initialReviewId?: string;
}) {
  const patch = usePatch(row);
  // Read the other approach and its view ahead, so opening the comparison does not show two
  // loading states in a row.
  const peer = variants.find((variant) => variant.taskId !== row.taskId);
  const peerPatch = usePatch(peer);
  const hasPeer = !!peer;
  useEffect(() => {
    if (hasPeer) void loadComparison().catch(() => undefined);
  }, [hasPeer]);
  const c = row.candidate;
  const [checkpoint, setCheckpoint] = useState<{ revision: string; commit: string }>();
  const historical =
    view === "patch" && c && checkpoint?.revision === c.revision ? checkpoint.commit : undefined;
  useEffect(() => {
    if (view !== "patch") setCheckpoint(undefined);
  }, [view]);
  const [confirmation, setConfirmation] = useState<Confirmation>();
  const [scope, setScope] = useState<{ revision: string; file?: string }>();
  const [finding, setFinding] = useState<{ revision: string; focus: PatchFocus }>();
  const { act, busy, loading } = reviewState;
  const { ready } = reviewVerdict(row);
  const latest = c?.history[0];
  const disabled = Boolean(
    row.worktreeStatus === "committing" ||
    historical ||
    busy ||
    (loading && !reviewState.review?.inspecting) ||
    !patch?.success,
  );
  const confirm = (action: Confirmation["action"]) => {
    if (c) setConfirmation({ action, revision: c.revision });
  };
  const action = c && confirmation?.revision === c.revision ? confirmation.action : null;
  const pairedFile = useMemo(() => (file ? { file } : undefined), [file]);
  if (view === "compare")
    return (
      <Suspense fallback={<p role="status">Reading approaches…</p>}>
        <ComparePatches
          rows={variants}
          selected={row}
          patch={patch}
          peer={peer}
          peerPatch={peerPatch}
          busy={busy}
          onChoose={onChoose}
          onUse={onUse}
        />
      </Suspense>
    );
  if (row.inspecting) return <p role="status">Inspecting {row.branch}…</p>;
  if (!c || row.unavailable)
    return (
      <p role="status">
        {row.unavailable || "The checkout is unavailable. Restore the folder to review."}
      </p>
    );
  const short = c.head.slice(0, 8);
  const pending = c.pending.length;
  return (
    <>
      <div className="br-title">
        <h2>{row.title}</h2>
        <div className="br-title-actions">
          {variants.length > 1 && (
            <button
              type="button"
              disabled={!!busy}
              onClick={() => {
                setConfirmation(undefined);
                setView("compare");
              }}
            >
              <Columns2 size={14} />
              Compare approaches
            </button>
          )}
          {onOpenTask && (
            <button type="button" onClick={onOpenTask}>
              Open session <ArrowRight size={13} />
            </button>
          )}
        </div>
      </div>
      <div className="br-route">
        <b>
          <GitBranch size={14} />
          {row.repository ? `${row.repository} · ${row.branch}` : row.branch}
        </b>
        <code title={c.head}>{short}</code>
        <ArrowRight size={13} />
        <span>{c.baseBranch}</span>
        <code title={c.target}>{c.target.slice(0, 8)}</code>
        <span className="br-stat">
          <span>+{row.diff.additions}</span> −{row.diff.deletions}
        </span>
      </div>
      <div className="br-check">
        <div>
          <Verdict row={row} />
          <code>{c.command}</code>
          {c.state !== "passed" && (
            <p>
              {c.state === "unchecked"
                ? "Inspect this commit and run the check before merging."
                : c.reason}
            </p>
          )}
          {Boolean(pending) && (
            <p>
              {pending} pending {pending === 1 ? "path" : "paths"} · {c.untracked.length} new.
              Ignored files excluded.
            </p>
          )}
          <MergeBlock candidate={c} />
        </div>
        <div className="br-operation">
          {pending ? (
            <button
              type="button"
              disabled={disabled || patch?.truncated}
              onClick={() => confirm("prepare")}
            >
              Prepare new candidate
            </button>
          ) : c.behind ? (
            <button type="button" disabled={disabled} onClick={() => confirm("update")}>
              Update from {c.baseBranch}
            </button>
          ) : (
            <button
              type="button"
              disabled={disabled || c.state === "blocked" || c.state === "empty"}
              onClick={() => void act(row, "check")}
            >
              {busy === "check"
                ? "Checking…"
                : c.kind === "patch"
                  ? "Check formatting"
                  : latest
                    ? "Run checks again"
                    : "Run checks"}
            </button>
          )}
          <button
            type="button"
            className="br-primary"
            disabled={disabled || !ready || patch?.truncated}
            title={ready ? `Merge ${short} into ${c.baseBranch}` : c.targetBlock || c.reason}
            onClick={() => confirm("merge")}
          >
            <GitMerge size={14} /> Merge
          </button>
        </div>
      </div>
      {busy === "check" && <CheckPermission taskId={row.taskId} />}
      {action && (
        <div className="br-confirm" role="group" aria-label="Confirm branch action">
          <p>
            {action === "merge"
              ? mergeConfirmation(row, c)
              : action === "remove"
                ? row.repository
                  ? `Remove this session's checkouts in all its repositories? The branches and all commits stay in Git. Restore one with git switch ${row.branch}.`
                  : `Remove this clean checkout? The branch and all commits stay in Git. Restore it with git switch ${row.branch}.`
                : action === "update"
                  ? `Merge ${c.baseBranch} at ${c.target.slice(0, 8)} into ${row.branch}. This changes the task branch only. Recheck the combined commit.`
                  : `Commit these pending changes on ${row.branch}, including the listed new files. Review the resulting commit before merging.`}
          </p>
          {action === "prepare" && (
            <ul>
              {c.pending.map((file) => (
                <li key={file}>
                  <code>{file}</code>
                  {c.untracked.includes(file) ? " · new" : ""}
                </li>
              ))}
            </ul>
          )}
          <div>
            <button type="button" onClick={() => setConfirmation(undefined)}>
              Cancel
            </button>
            <button
              type="button"
              className="br-primary"
              disabled={disabled || (action === "merge" && !ready)}
              onClick={() => {
                setConfirmation(undefined);
                void act(row, action);
              }}
            >
              {action === "merge"
                ? `Merge ${short}`
                : action === "remove"
                  ? `Remove checkout${row.repository ? "s" : ""}`
                  : action === "update"
                    ? "Update task branch"
                    : "Commit listed files"}
            </button>
          </div>
        </div>
      )}
      <details className="br-history">
        <summary>
          <History size={13} /> Checkout and checks{" "}
          {latest && <>· last run {new Date(latest.checkedAt).toLocaleString()}</>}
        </summary>
        <p>
          This computer · <code>{c.checkout}</code>
        </p>
        <p>
          Started at <code>{c.startingCommit.slice(0, 8)}</code> · diff from{" "}
          <code>{c.ancestor.slice(0, 8)}</code> · {c.environment}
        </p>
        {c.history.map((h) => (
          <p key={h.checkedAt}>
            <code>
              {h.head.slice(0, 8)} → {h.target.slice(0, 8)}
            </code>{" "}
            · {h.message} · {new Date(h.checkedAt).toLocaleString()}{" "}
            {h.revision !== c.revision && " · previous revision"}
          </p>
        ))}
        {!c.history.length && <p>No check has been recorded against this commit.</p>}
        <button
          type="button"
          disabled={disabled || !!pending}
          title={pending ? "Save your uncommitted changes first." : "Keep the branch in Git."}
          onClick={() => confirm("remove")}
        >
          {row.repository ? "Remove all checkouts, keep branches" : "Remove checkout, keep branch"}
        </button>
      </details>
      {/* The other views follow one branch of one repository. */}
      {!row.repository && (
        <nav className="br-sections" aria-label="Review details">
          <button
            type="button"
            aria-pressed={view === "patch"}
            onClick={() => {
              setFinding(undefined);
              setView("patch");
            }}
          >
            Changes
          </button>
          <button
            type="button"
            aria-pressed={view === "opinion"}
            onClick={() => {
              if (scope?.revision !== c.revision) setScope({ revision: c.revision });
              setView("opinion");
            }}
          >
            Second opinion
          </button>
          <button
            type="button"
            aria-pressed={view === "repositories"}
            onClick={() => setView("repositories")}
          >
            Repositories
          </button>
          <button type="button" disabled={!!busy} onClick={() => setView("release")}>
            Release review
          </button>
          <button
            type="button"
            disabled={!!busy}
            onClick={() => requestAgentHandoff({ taskId: row.taskId })}
          >
            Continue with another agent <ArrowRight size={12} />
          </button>
        </nav>
      )}
      {view === "repositories" && (
        <Suspense fallback={<p>Reading linked branches…</p>}>
          <RelatedBranches row={row} />
        </Suspense>
      )}
      {(view === "opinion" || scope?.revision === c.revision) && (
        <div hidden={view !== "opinion"}>
          <Suspense fallback={<p>Loading review…</p>}>
            <PatchOpinion
              key={c.revision + ":" + scope?.file}
              row={row}
              initialReviewId={initialReviewId}
              initialFile={scope?.revision === c.revision ? scope.file : undefined}
              onInspect={(focus) => {
                setScope((previous) =>
                  previous?.revision === c.revision ? previous : { revision: c.revision },
                );
                setFinding({ revision: c.revision, focus });
                setView("patch");
              }}
            />
          </Suspense>
        </div>
      )}
      {view === "patch" &&
        (patch?.success ? (
          <CandidatePatch
            key={c.revision}
            row={row}
            patch={patch}
            checkpoint={historical}
            onCheckpoint={(commit) => {
              setConfirmation(undefined);
              setCheckpoint(commit ? { revision: c.revision, commit } : undefined);
            }}
            focus={finding?.revision === c.revision ? finding.focus : pairedFile}
            onReview={
              row.repository
                ? undefined
                : (file) => {
                    setScope({ revision: c.revision, file });
                    setView("opinion");
                  }
            }
          />
        ) : (
          <p role="status">{patch?.message || "Reading the diff…"}</p>
        ))}
    </>
  );
}

export function BranchReviewDialog({
  workspaceId,
  initialTaskId,
  initialRepository,
  onClose: dismiss,
  onSelectTask,
  initialView = "patch",
  initialSection,
  initialReviewId,
}: {
  workspaceId: string;
  initialTaskId: string;
  initialRepository?: string;
  onClose: () => void;
  onSelectTask?: (id: string) => void;
  initialView?: BranchReviewView;
  initialSection?: OpenReview["section"];
  initialReviewId?: string;
}) {
  // The row a person chose. Its repository can have nothing left to review, for one after a merge.
  const [chosen, setSelected] = useState(
    reviewRowId({ taskId: initialTaskId, repository: initialRepository }),
  );
  const [shown, setShown] = useState(chosen);
  const state = useBranchReview(workspaceId, true, initialTaskId, shown);
  const leaveRelease = useRef<(() => boolean) | null>(null);
  const onClose = () => {
    if (leaveRelease.current && !leaveRelease.current()) return;
    dismiss();
    window.dispatchEvent(new Event("cowork:branch-review-closed"));
  };
  const { review, load, busy, loading, message, error, readAt } = state;
  const [view, setView] = useState<BranchReviewView>(initialView);
  const [search, setSearch] = useState("");
  const [expanded, setExpanded] = useState(false);
  const [focusFile, setFocusFile] = useState<string>();
  const rows = useMemo(() => review?.groups.flatMap((g) => g.tasks) ?? [], [review]);
  const selectedTask = reviewRowTask(chosen);
  const row =
    rows.find((r) => reviewRowId(r) === chosen) ?? rows.find((r) => r.taskId === selectedTask);
  const selected = row ? reviewRowId(row) : chosen;
  useEffect(() => setShown(selected), [selected]);
  const [several, setSeveral] = useState(!!initialRepository);
  useEffect(() => {
    if (row) setSeveral(!!row.repository);
  }, [row]);
  const variants = useMemo(
    () => pairedApproaches(review?.groups, selectedTask),
    [review, selectedTask],
  );
  const matchesSearch = (task: MergeReviewTask) =>
    [task.branch, task.repository, task.title, task.agentLabel]
      .join(" ")
      .toLowerCase()
      .includes(search.trim().toLowerCase());
  const choices = rows.filter(matchesSearch);
  const solo =
    !!review &&
    !review.inspecting &&
    !search &&
    (rows.length === 0 ||
      (rows.length === 1 &&
        !!row?.candidate &&
        !review.checks.coverage?.skipped &&
        (review.checks.coverage?.total ?? 1) <= 1));
  const choose = (id: string, file?: string) => {
    if (leaveRelease.current && !leaveRelease.current()) return;
    state.clearMessage();
    setFocusFile(file);
    setSelected(id);
    setView("patch");
  };
  const openComparison = (group: MergeReviewTask[]) => {
    if (leaveRelease.current && !leaveRelease.current()) return;
    state.clearMessage();
    setFocusFile(undefined);
    if (!group.some((task) => task.taskId === selected)) setSelected(group[0].taskId);
    setView("compare");
  };
  const applyApproach = async (target: MergeReviewTask) => {
    if (!(await state.act(target, "merge"))) return;
    // Show the result of the branch that was merged, whichever one was open before.
    setSelected(reviewRowId(target));
    setView("patch");
  };
  const canStep = view !== "compare" && choices.length > 1;
  const step = (by: number) => {
    if (busy || !canStep) return;
    const i = choices.findIndex((t) => reviewRowId(t) === selected);
    const next =
      choices[
        i < 0 ? (by > 0 ? 0 : choices.length - 1) : (i + by + choices.length) % choices.length
      ];
    choose(reviewRowId(next));
  };
  const content = useRef<HTMLDivElement>(null);
  useEffect(
    () => () => {
      window.dispatchEvent(new Event("cowork:closed-branch-review"));
    },
    [],
  );
  useEffect(() => {
    if (content.current) content.current.scrollTop = 0;
  }, [selected, view]);
  useEffect(() => {
    const next = content.current?.parentElement?.querySelector<HTMLElement>(
      ".br-sidebar button[aria-current=true]",
    );
    next?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [selected, view, !!row]);
  return createPortal(
    <div
      className={expanded ? "br-overlay br-wide" : "br-overlay"}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <ModalDialog
        className={solo ? "branch-review br-dialog br-solo" : "branch-review br-dialog"}
        aria-label="Review branches"
        onClose={onClose}
        onKeyDown={(event) => {
          if (
            !event.altKey ||
            event.metaKey ||
            event.ctrlKey ||
            event.shiftKey ||
            event.nativeEvent.isComposing ||
            event.defaultPrevented ||
            (event.target as HTMLElement).closest("textarea,input,select,[contenteditable=true]")
          )
            return;
          if (["ArrowDown", "ArrowUp"].includes(event.key) && canStep) {
            event.preventDefault();
            event.stopPropagation();
            step(event.key === "ArrowDown" ? 1 : -1);
          }
        }}
      >
        <header className="br-bar">
          <FileDiff size={17} />
          <strong>Branch review</strong>
          <span>
            {solo && row?.agentLabel
              ? row.agentLabel
              : review
                ? `${rows.length} awaiting merge`
                : "Checking…"}
            {readAt && <ReadTime at={readAt} />}
          </span>
          {canStep && (
            <>
              <button
                type="button"
                aria-label="Previous branch"
                aria-keyshortcuts="Alt+ArrowUp"
                disabled={!!busy}
                title="Previous branch (Alt + ↑)"
                onClick={() => step(-1)}
              >
                <ChevronUp size={15} />
              </button>
              <button
                type="button"
                aria-label="Next branch"
                aria-keyshortcuts="Alt+ArrowDown"
                disabled={!!busy}
                title="Next branch (Alt + ↓)"
                onClick={() => step(1)}
              >
                <ChevronDown size={15} />
              </button>
            </>
          )}
          <button
            type="button"
            title={expanded ? "Restore review size" : "Expand review"}
            aria-label={expanded ? "Restore review size" : "Expand review"}
            onClick={() => setExpanded((old) => !old)}
          >
            {expanded ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
          </button>
          <button
            type="button"
            aria-label="Refresh branches"
            disabled={loading || !!busy}
            onClick={() => void load()}
          >
            <RefreshCw size={14} />
          </button>
          <button type="button" onClick={onClose} aria-label="Close branch review">
            <X size={17} />
          </button>
        </header>
        <div className="br-grid">
          {!solo && (
            <nav className="br-sidebar" aria-label="Branches awaiting merge">
              {rows.length > 4 && (
                <input
                  type="search"
                  value={search}
                  placeholder="Find branch or task"
                  aria-label="Filter branches"
                  onChange={(event) => setSearch(event.target.value)}
                />
              )}
              {review?.groups.map((group) => {
                const matches = group.tasks.filter(matchesSearch);
                if (!matches.length) return null;
                return (
                  <section key={group.compareGroupId ?? matches[0].taskId}>
                    <div>{group.intent}</div>
                    {group.compareGroupId && group.tasks.length > 1 && (
                      <button
                        type="button"
                        className="br-compare-entry"
                        disabled={!!busy}
                        aria-current={
                          view === "compare" && group.tasks.some((t) => t.taskId === selected)
                        }
                        onClick={() => openComparison(group.tasks)}
                      >
                        <b>
                          <Columns2 size={13} />
                          Compare {approachNames(group.tasks)}
                        </b>
                      </button>
                    )}
                    {matches.map((task) => (
                      <button
                        type="button"
                        key={reviewRowId(task)}
                        disabled={!!busy}
                        aria-current={view !== "compare" && selected === reviewRowId(task)}
                        onClick={() => choose(reviewRowId(task))}
                      >
                        <b>
                          <GitBranch size={13} />
                          {task.repository ?? task.branch}
                        </b>
                        {(task.variant || task.agentLabel) && (
                          <small>
                            {[
                              task.variant
                                ? "Approach " + String.fromCharCode(64 + task.variant)
                                : "",
                              task.agentLabel,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </small>
                        )}
                        <Verdict row={task} />
                      </button>
                    ))}
                  </section>
                );
              })}
              {review && (
                <Coverage
                  review={review}
                  loading={loading || !!busy}
                  more={() => void load(false, true)}
                />
              )}
            </nav>
          )}
          <div className="br-main" ref={content}>
            {view !== "release" && (error || (message && message !== row?.candidate?.reason)) && (
              <p role="status" className="br-status">
                {error || message}
              </p>
            )}
            {view === "release" ? (
              <Suspense fallback={<p role="status">Reading release evidence…</p>}>
                <VisualReviewContext.Provider
                  value={
                    row?.candidate
                      ? (step) => openVisualCheck(selectedTask, step, onClose)
                      : undefined
                  }
                >
                  <ReleasePanel
                    key={selectedTask}
                    leaveRef={leaveRelease}
                    taskId={selectedTask}
                    onInspect={row ? setView : undefined}
                    initialSection={selectedTask === initialTaskId ? initialSection : undefined}
                  />
                </VisualReviewContext.Provider>
              </Suspense>
            ) : row ? (
              <CandidateReview
                key={selected}
                row={row}
                variants={variants}
                file={focusFile}
                onChoose={choose}
                onUse={(target) => void applyApproach(target)}
                reviewState={state}
                view={row.repository ? "patch" : view}
                setView={setView}
                initialReviewId={selected === initialTaskId ? initialReviewId : undefined}
                onOpenTask={
                  onSelectTask
                    ? () => {
                        onClose();
                        onSelectTask(row.taskId);
                      }
                    : undefined
                }
              />
            ) : loading ? (
              <p>Reading branches…</p>
            ) : several ? (
              <p>Nothing is left to merge in this session’s repositories.</p>
            ) : (
              <>
                <p>
                  This branch is no longer awaiting merge. Its saved decisions are available in
                  release review.
                </p>
                <button type="button" onClick={() => setView("release")}>
                  Release review
                </button>
              </>
            )}
          </div>
        </div>
      </ModalDialog>
    </div>,
    document.body,
  );
}

export function ReviewResultButton({
  taskId,
  workspaceId,
  release,
}: {
  taskId: string;
  workspaceId: string;
  release: boolean;
}) {
  return (
    <>
      {!release && <CheckoutSignal taskId={taskId} />}
      <button
        type="button"
        className="build-strip-preview br-result"
        onClick={() =>
          openBranchReview({ taskId, workspaceId, view: release ? "release" : "patch" })
        }
      >
        <FileDiff size={13} aria-hidden="true" />
        {release ? "Review release" : "Review changes"}
      </button>
    </>
  );
}

export function TaskBranchReviewButton({
  taskId,
  workspaceId,
  branch,
  release = false,
}: {
  taskId: string;
  workspaceId: string;
  branch: string;
  release?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="br-entry"
        aria-label={release ? `Release review for ${branch}` : `Review changes on ${branch}`}
        title={release ? `Release review for ${branch}` : `Review changes on ${branch}`}
        onClick={() => setOpen(true)}
      >
        <GitBranch size={14} />
        <span>{release ? "Release review" : branch}</span>
      </button>
      {!release && <DiffDockButton taskId={taskId} />}
      {open && (
        <BranchReviewDialog
          workspaceId={workspaceId}
          initialTaskId={taskId}
          initialView={release ? "release" : "patch"}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}
