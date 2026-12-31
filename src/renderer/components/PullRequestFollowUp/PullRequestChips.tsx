import { useEffect, useRef, useState } from "react";
import { ExternalLink, Eye, FileDiff, GitPullRequest, RefreshCw, Wrench } from "lucide-react";
import { hostWords, itemName, itemPlace } from "../../../shared/code-host";
import {
  describeBlocker,
  pullRequestHeadline,
  pullRequestTone,
  repairChoices,
  repairMessage,
  REPAIR_LABELS,
  type PullRequestRef,
  type PullRequestRepairKind,
  type PullRequestStatus,
  type PullRequestStatusResult,
} from "../../../shared/pull-request-follow-up";
import type { PullRequestWatch } from "../../../shared/pull-request-watch";
import { usePositionUpdates } from "../../hooks/usePositionUpdates";
import { usePullRequestStatus } from "../../hooks/usePullRequestStatus";
import { findPullRequestWatch, usePullRequestWatches } from "../../state/pull-request-watch-store";
import { canReviewPullRequests, openPullRequest } from "../PullRequestReview/open-pull-request";
import { MergedCheckoutNote } from "./MergedCheckoutNote";
import { PullRequestMerge } from "./PullRequestMerge";
import { PullRequestWatchControl } from "./PullRequestWatchControl";
import "./pull-request-follow-up.css";

const REVIEW_TEXT: Record<NonNullable<PullRequestStatus["review"]>, string> = {
  approved: "Approved",
  changes_requested: "Changes requested",
  review_required: "Waiting for review",
};

/** "3 passed, 1 failing, 1 cancelled, 2 running", or "No checks". */
export function describeChecks(checks: PullRequestStatus["checks"]): string {
  const parts: string[] = [];
  if (checks.passed) parts.push(`${checks.passed} passed`);
  if (checks.failed) parts.push(`${checks.failed} failing`);
  if (checks.cancelled) parts.push(`${checks.cancelled} cancelled`);
  if (checks.pending) parts.push(`${checks.pending} running`);
  return parts.length ? parts.join(", ") : "No checks";
}

function ago(at: number, now: number): string {
  const seconds = Math.max(0, Math.round((now - at) / 1000));
  if (seconds < 60) return "just now";
  const minutes = Math.round(seconds / 60);
  return minutes === 1 ? "1 minute ago" : `${minutes} minutes ago`;
}

function chipText(result: PullRequestStatusResult | null, loading: boolean): string {
  if (result?.ok) return pullRequestHeadline(result.status);
  if (result && !result.ok) return "Status unavailable";
  return loading ? "Checking…" : "";
}

function chipTone(result: PullRequestStatusResult | null): string {
  return result?.ok ? pullRequestTone(result.status) : "unknown";
}

export function PullRequestDetails({
  taskId,
  pr,
  result,
  loading,
  watch,
  canWatch = false,
  askable = true,
  onRefresh,
  onClose,
}: {
  taskId: string;
  pr: PullRequestRef;
  result: PullRequestStatusResult | null;
  loading: boolean;
  watch?: PullRequestWatch;
  canWatch?: boolean;
  /** False when the session's agent only takes messages the person sends. */
  askable?: boolean;
  onRefresh: () => void;
  onClose: () => void;
}) {
  const [sent, setSent] = useState<PullRequestRepairKind | null>(null);
  const [failed, setFailed] = useState(false);
  const status = result?.ok ? result.status : null;
  // The watch already asked the session; a second request for the same problem helps nobody.
  const choices = status && watch?.phase !== "fixing" ? repairChoices(status) : [];
  const watchable = watch || status?.state === "open" || status?.state === "draft";
  const canSend = typeof window.electronAPI?.sendMessage === "function";

  // In a narrow window the details move left until all of their text shows.
  const popover = useRef<HTMLDivElement>(null);
  usePositionUpdates(
    true,
    () => {
      const panel = popover.current;
      const chip = panel?.offsetParent;
      if (!panel || !chip) return;
      const room = window.innerWidth - 12 - panel.offsetWidth - chip.getBoundingClientRect().left;
      panel.style.left = `${Math.min(0, room)}px`;
    },
    popover,
  );

  const repair = (kind: PullRequestRepairKind) => {
    setFailed(false);
    void Promise.resolve(window.electronAPI.sendMessage(taskId, repairMessage(kind, pr)))
      .then(() => {
        setSent(kind);
        onClose();
      })
      .catch(() => setFailed(true));
  };

  return (
    <div ref={popover} className="prfu-popover" role="dialog" aria-label={itemName(pr)}>
      <div className="prfu-popover-head">
        <span className="prfu-popover-repo">{itemPlace(pr)}</span>
        {status && <span className="prfu-popover-title">{status.title}</span>}
        {status?.headBranch && (
          <span className="prfu-popover-branch">
            {status.headBranch} → {status.baseBranch}
          </span>
        )}
      </div>

      {result && !result.ok && <p className="prfu-popover-note">{result.message}</p>}

      {status && (
        <dl className="prfu-facts">
          <dt>State</dt>
          <dd>{pullRequestHeadline(status)}</dd>
          <dt>Checks</dt>
          <dd>
            {describeChecks(status.checks)}
            {status.checks.failingNames.length > 0 && (
              <span className="prfu-check-names prfu-failing">
                Failing: {status.checks.failingNames.join(", ")}
              </span>
            )}
            {status.checks.cancelledNames.length > 0 && (
              <span className="prfu-check-names prfu-cancelled">
                Cancelled: {status.checks.cancelledNames.join(", ")}
              </span>
            )}
          </dd>
          <dt>Review</dt>
          <dd>{status.review ? REVIEW_TEXT[status.review] : "No review yet"}</dd>
          <dt>Comments</dt>
          <dd>{status.comments}</dd>
        </dl>
      )}

      {status && status.blockers.length > 0 && (
        <div className="prfu-blockers">
          <span className="prfu-section-label">Before it can merge</span>
          <ul>
            {status.blockers.map((blocker) => (
              <li key={blocker}>{describeBlocker(blocker)}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Merging, like watching, is the owner's: a guest's window has neither. */}
      {canWatch && status && (
        <PullRequestMerge taskId={taskId} status={status} onChanged={onRefresh} />
      )}

      {canWatch && result?.ok && result.checkout && (
        <MergedCheckoutNote
          taskId={taskId}
          pr={pr}
          checkout={result.checkout}
          onChanged={onRefresh}
        />
      )}

      {canWatch && watchable && (
        <PullRequestWatchControl taskId={taskId} pr={pr} watch={watch} askable={askable} />
      )}

      {canSend && choices.length > 0 && (
        <div className="prfu-repair" role="group" aria-label="Repair">
          <span className="prfu-section-label">
            <Wrench size={12} aria-hidden="true" /> Repair
          </span>
          {choices.map((kind) => (
            <button
              key={kind}
              type="button"
              className="prfu-repair-item"
              disabled={sent === kind}
              onClick={() => repair(kind)}
            >
              {REPAIR_LABELS[kind]}
            </button>
          ))}
          {failed && <span className="prfu-popover-note">Couldn't send. Try again.</span>}
        </div>
      )}

      <div className="prfu-popover-foot">
        {canWatch && canReviewPullRequests() && (
          <button
            type="button"
            className="prfu-link"
            onClick={() => {
              onClose();
              openPullRequest({ url: pr.url, taskId });
            }}
          >
            <FileDiff size={12} aria-hidden="true" /> Review changes
          </button>
        )}
        <button
          type="button"
          className="prfu-link"
          onClick={() => void window.electronAPI?.openExternal?.(pr.url)}
        >
          <ExternalLink size={12} aria-hidden="true" /> Open on {hostWords(pr).name}
        </button>
        <button type="button" className="prfu-link" disabled={loading} onClick={onRefresh}>
          <RefreshCw size={12} aria-hidden="true" className={loading ? "prfu-spin" : undefined} />{" "}
          Refresh
        </button>
        {status && (
          <span className="prfu-updated">Updated {ago(status.fetchedAt, Date.now())}</span>
        )}
      </div>
    </div>
  );
}

function PullRequestChip({
  taskId,
  pr,
  result,
  loading,
  watch,
  canWatch,
  askable,
  onRefresh,
}: {
  taskId: string;
  pr: PullRequestRef;
  result: PullRequestStatusResult | null;
  loading: boolean;
  watch: PullRequestWatch | undefined;
  canWatch: boolean;
  askable: boolean;
  onRefresh: () => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      buttonRef.current?.focus();
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const text = chipText(result, loading);
  return (
    <div className="prfu-chip-wrap" ref={ref}>
      <button
        ref={buttonRef}
        type="button"
        className={`prfu-chip prfu-tone-${chipTone(result)}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={`${itemName(pr)}${text ? `: ${text}` : ""}${watch ? " (watching)" : ""}`}
        onClick={() => setOpen((value) => !value)}
      >
        <GitPullRequest size={13} aria-hidden="true" />
        <span className="prfu-chip-number">
          {hostWords(pr).mark}
          {pr.number}
        </span>
        {text && <span className="prfu-chip-status">{text}</span>}
        {watch && <Eye size={12} aria-label="Watching" className="prfu-chip-watch" />}
      </button>
      {open && (
        <PullRequestDetails
          taskId={taskId}
          pr={pr}
          result={result}
          loading={loading}
          watch={watch}
          canWatch={canWatch}
          askable={askable}
          onRefresh={onRefresh}
          onClose={() => setOpen(false)}
        />
      )}
    </div>
  );
}

/** One chip per pull request this session opened, with live status and a Repair menu. */
export function PullRequestChips({
  taskId,
  pullRequests,
  askable = true,
}: {
  taskId: string;
  pullRequests: readonly PullRequestRef[];
  /** False when the session's agent only takes messages the person sends. */
  askable?: boolean;
}) {
  const { entries, refresh } = usePullRequestStatus(taskId, pullRequests);
  const { available, watches } = usePullRequestWatches();
  if (pullRequests.length === 0) return null;
  return (
    <div className="prfu-chips" aria-label="Pull requests this session opened">
      {pullRequests.map((pr) => (
        <PullRequestChip
          key={pr.url}
          taskId={taskId}
          pr={pr}
          result={entries[pr.url]?.result ?? null}
          loading={entries[pr.url]?.loading ?? false}
          watch={findPullRequestWatch(watches, taskId, pr.url)}
          canWatch={available}
          askable={askable}
          onRefresh={() => refresh(pr)}
        />
      ))}
    </div>
  );
}
