import { useLayoutEffect, useState, type ReactNode, type RefObject } from "react";
import { ArrowLeft, ChevronRight, CheckCircle2, Circle, Download, RefreshCw } from "lucide-react";
import type { BranchReviewView } from "../BranchReview/open-review";
import { useReleaseBoard, short, when, type ReleaseController } from "./use-release-board";
import { CodeEvidence } from "./CodeEvidence";
import { FileEvidence } from "./FileEvidence";
import { ReleaseConditions, ReviewRecipes } from "./ReleaseConditions";
import { CustomerDraft } from "./CustomerDraft";
import { LimitedReview } from "./LimitedReview";
import { downloadReview, releaseRecord } from "./review-packet";
import "./release-review.css";

type Section = "code" | "exports" | "remote" | "note" | "limited" | "reuse" | "history" | "record";
type Inspect = (view: BranchReviewView) => void;

function ReleaseDetails({
  control,
  onInspect,
  initialSection,
}: {
  control: ReleaseController;
  onInspect?: Inspect;
  initialSection?: Section;
}) {
  const { board, busy, apply, dirty, changed, discard, save, perform, refresh } = control;
  const {
    accepted,
    comparison,
    comparisonCurrent,
    localReady,
    note,
    patch,
    remote,
    draft,
    history,
  } = board;
  const acceptedCode = !!accepted && !accepted.withdrawn;
  const files = !!comparison?.passed && comparisonCurrent;
  const requests = board.invitations.filter((i) => i.reply && !i.revoked);
  const remoteReady = remote.checksPassed && (draft.criteria.remote !== "merged" || remote.merged);
  const requiresRemote = draft.criteria.remote !== "local";
  const first: Section = requests.length
    ? "limited"
    : !acceptedCode
      ? "code"
      : !files
        ? "exports"
        : requiresRemote && !remoteReady
          ? "remote"
          : "note";
  const [open, setSelected] = useState<Section | null>(initialSection ?? first);
  const record = () =>
    perform("record", async () => {
      const current = await window.electronAPI.getReleaseBoard({ taskId: board.taskId });
      if (current.version !== board.version)
        throw new Error("Release evidence changed. Read the updated review before exporting.");
      downloadReview(
        "release-" + short(current.patch?.head) + ".json",
        JSON.stringify(releaseRecord(current), null, 2),
        "application/json",
      );
    });
  const row = (
    id: Section,
    title: string,
    summary: string,
    done: boolean | undefined,
    content: ReactNode,
  ) => {
    const expanded = open === id;
    return (
      <section className="rr-row" key={id}>
        <button
          type="button"
          className="rr-row-title"
          aria-expanded={expanded}
          aria-controls={"rr-" + id}
          onClick={() => setSelected(expanded ? null : id)}
        >
          {done === true ? (
            <CheckCircle2 size={15} data-tone="success" />
          ) : (
            <Circle size={14} data-tone="muted" />
          )}
          <b>{title}</b>
          <span data-tone={done === false ? "attention" : "muted"}>{summary}</span>
          <ChevronRight size={14} />
        </button>
        <div className="rr-body" id={"rr-" + id} hidden={!expanded}>
          {expanded && content}
        </div>
      </section>
    );
  };
  const reviewed = board.reviews.filter(
    (r) => r.revision === patch?.revision && r.status === "done",
  );
  const codeSummary = patch
    ? [
        acceptedCode
          ? "Accepted"
          : patch.ready && board.codeProblem
            ? "Evidence needed"
            : patch.ready
              ? "Ready to review"
              : patch.state === "changed"
                ? "Changed after check"
                : "Check required",
        short(patch.head),
        patch.check?.kind === "command" ? "exit " + (patch.check.exitCode ?? "unknown") : "",
        reviewed.length ? reviewed.length + (reviewed.length === 1 ? " opinion" : " opinions") : "",
        patch.mergedLocally ? "merged locally" : "",
      ]
        .filter(Boolean)
        .join(" · ")
    : "Unavailable";
  const fileSummary = files
    ? comparison?.outputRows +
      " unique · " +
      comparison?.actualTotal +
      " · " +
      short(comparison?.output)
    : comparison
      ? comparisonCurrent
        ? "Check failed · " + comparison.actualTotal + " vs " + comparison.expectedTotal
        : "Changed · recheck required"
      : board.inputs.output
        ? "Ready to check"
        : "Choose source and export";
  return (
    <>
      <div className="rr-heading">
        <div>
          <h2>Release review</h2>
          <p>
            {patch?.branch || "Saved release"} ·{" "}
            {dirty
              ? "Editing details"
              : localReady
                ? "Approved locally"
                : board.outstanding.length
                  ? board.outstanding.length +
                    (board.outstanding.length === 1 ? " step open" : " steps open")
                  : "Ready for approval"}
          </p>
        </div>
        <div className="rr-actions">
          {onInspect && (
            <button type="button" disabled={dirty} onClick={() => onInspect("patch")}>
              <ArrowLeft size={13} /> Branch
            </button>
          )}
          <button
            type="button"
            disabled={!!busy}
            title={
              requiresRemote && draft.pullRequest && !dirty
                ? "Read the linked pull request and local evidence"
                : "Read local evidence"
            }
            onClick={() => {
              if (requiresRemote && draft.pullRequest && !dirty)
                void apply({ kind: "refresh-remote" });
              else void perform("refresh", () => refresh(true));
            }}
          >
            <RefreshCw size={13} /> Refresh evidence
          </button>
          <button
            type="button"
            disabled={!!busy || dirty}
            aria-label="Export review record"
            title="Export review record"
            onClick={() => setSelected("record")}
          >
            <Download size={14} />
          </button>
        </div>
      </div>
      {control.error && (
        <p role="alert" data-tone="attention" className="rr-notice">
          {control.error}
        </p>
      )}
      {control.note && (
        <p role="status" className="rr-notice">
          {control.note}
        </p>
      )}
      {dirty && (
        <div className="rr-actions rr-notice">
          <span>
            {changed
              ? "Details changed in another window. Discard edits before continuing."
              : "Unsaved release details"}
          </span>
          <button type="button" onClick={discard}>
            Discard
          </button>
          {!changed && (
            <button type="button" onClick={() => void save()} disabled={!!busy}>
              Save
            </button>
          )}
        </div>
      )}
      {!dirty && note?.withdrawn && !localReady && (
        <p className="rr-notice" data-tone="attention">
          Draft approval withdrawn · {note.withdrawn.reason}
        </p>
      )}
      {open === "record" && (
        <div className="rr-inset">
          <b>Save a private copy for your records</b>
          <p>
            Includes review comments, names, recipient, draft text, file names, sample IDs and
            version history. File contents and the session transcript stay out.
          </p>
          <div className="rr-actions">
            <button type="button" onClick={() => setSelected(null)}>
              Cancel
            </button>
            <button
              type="button"
              className="br-primary"
              disabled={!!busy || dirty}
              onClick={() => void record()}
            >
              Save record as JSON
            </button>
          </div>
        </div>
      )}
      {row(
        "code",
        "Code and tests",
        codeSummary,
        acceptedCode ? true : accepted?.withdrawn || board.codeProblem ? false : undefined,
        <CodeEvidence
          control={{
            ...control,
            apply: async (action) => {
              const result = await apply(action);
              if (result && action.kind === "accept")
                setSelected(
                  !files ? "exports" : requiresRemote && !remoteReady ? "remote" : "note",
                );
              return result;
            },
          }}
          key={patch?.revision}
          onInspect={onInspect}
        />,
      )}
      {row(
        "exports",
        "Customer files",
        fileSummary,
        files ? true : comparison ? false : undefined,
        <FileEvidence control={control} />,
      )}
      {row(
        "remote",
        "GitHub and delivery",
        remote.status || requiresRemote ? remote.summary : "Local only · CI unknown",
        remoteReady ? true : requiresRemote ? false : undefined,
        <ReleaseConditions control={control} />,
      )}
      {row(
        "note",
        "Customer draft",
        dirty
          ? "Unsaved · review after saving"
          : localReady
            ? "Approved locally · " + when(note?.at)
            : note?.withdrawn
              ? "Approval withdrawn"
              : draft.destination || "Set destination and review text",
        dirty ? undefined : localReady ? true : note?.withdrawn ? false : undefined,
        <CustomerDraft control={control} />,
      )}
      <div className="rr-secondary">
        {row(
          "limited",
          "Limited review",
          requests.length ? requests.length + " open change requests" : "Share one selection",
          requests.length ? false : undefined,
          <LimitedReview control={control} />,
        )}
        {row(
          "reuse",
          "Saved reviews",
          board.recipe?.name || "Reuse checks and dependencies",
          undefined,
          <ReviewRecipes control={control} onInspect={onInspect} />,
        )}
        {row(
          "history",
          "Decision history",
          history.length ? history[0].action + " · " + when(history[0].at) : "No decisions yet",
          undefined,
          <ol className="rr-history">
            {history.map((item, index) => (
              <li key={index}>
                <b>{item.action}</b> · {when(item.at)}
                <p>{item.detail}</p>
              </li>
            ))}
          </ol>,
        )}
      </div>
      <p className="rr-effects">
        Deployment · {board.deployment}
        <br />
        Delivery · {board.delivery}
      </p>
      {board.previousDelivery && (
        <p role="status" className="rr-effects">
          {board.previousDelivery}
        </p>
      )}
    </>
  );
}

export default function ReleasePanel({
  taskId,
  onInspect,
  initialSection,
  leaveRef,
}: {
  taskId: string;
  onInspect?: Inspect;
  initialSection?: Section;
  leaveRef?: RefObject<(() => boolean) | null>;
}) {
  const control = useReleaseBoard(taskId);
  useLayoutEffect(() => {
    if (!leaveRef) return;
    leaveRef.current = () =>
      !control.busy &&
      (!control.dirty ||
        window.confirm("Discard your unsaved release details? Choose Cancel to keep editing."));
    return () => {
      leaveRef.current = null;
    };
  }, [leaveRef, control.busy, control.dirty]);
  const { board, draft, error, refresh } = control;
  return (
    <div className="release-review" aria-label="Release evidence" role="region">
      {board && draft ? (
        <ReleaseDetails
          control={{ ...control, board, draft }}
          onInspect={onInspect}
          initialSection={initialSection}
        />
      ) : error ? (
        <>
          <p role="alert" data-tone="attention">
            {error}
          </p>
          <button type="button" onClick={() => void refresh(true)}>
            Try again
          </button>
        </>
      ) : (
        <p role="status">Reading release evidence…</p>
      )}
    </div>
  );
}
