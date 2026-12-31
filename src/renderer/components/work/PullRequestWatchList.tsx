import { ExternalLink } from "lucide-react";
import { hostWords, itemName, itemPlace } from "../../../shared/code-host";
import { pullRequestHeadline, pullRequestTone } from "../../../shared/pull-request-follow-up";
import {
  canKeepGoing,
  describeWatch,
  type PullRequestWatch,
} from "../../../shared/pull-request-watch";
import type { Task } from "../../../shared/types";
import { PullRequestMerge } from "../PullRequestFollowUp/PullRequestMerge";
import { usePullRequestWatchActions } from "../PullRequestFollowUp/PullRequestWatchControl";
import { getSidebarSessionTitle } from "../Sidebar";
import type { OpenPullRequest } from "./GitHubWorkList";
import "./pull-request-watch-list.css";

function WatchRow({
  watch,
  task,
  onOpenTask,
  onOpenPullRequest,
}: {
  watch: PullRequestWatch;
  task: Task | undefined;
  onOpenTask: (taskId: string) => void;
  onOpenPullRequest?: OpenPullRequest;
}) {
  const { pr, status } = watch;
  const { busy, error, start, stop } = usePullRequestWatchActions(watch.taskId, pr);
  const title = status?.title || itemName(pr);
  const row = `watched ${pr.url}`;
  return (
    <li className="pr-watch-row" data-phase={watch.phase}>
      <div className="pr-watch-main">
        <button
          type="button"
          className="pr-watch-title"
          title={title}
          onClick={() => onOpenTask(watch.taskId)}
        >
          {title}
        </button>
        <span className="pr-watch-meta">
          {itemPlace(pr)}
          {task && ` · ${getSidebarSessionTitle({ task, displayTitle: undefined })}`}
        </span>
        <span className="pr-watch-text">{describeWatch(watch)}</span>
        {error && (
          <span className="pr-watch-text pr-watch-error" role="alert">
            {error}
          </span>
        )}
      </div>
      <div className="pr-watch-side">
        <span className={`pr-watch-status tone-${status ? pullRequestTone(status) : "waiting"}`}>
          {status ? pullRequestHeadline(status) : "Checking…"}
        </span>
        <div className="pr-watch-actions">
          {status && <PullRequestMerge taskId={watch.taskId} status={status} />}
          {onOpenPullRequest && (
            <button
              type="button"
              className="work-view-more"
              data-row={row}
              aria-label={`Review the changes of ${pr.repo} ${hostWords(pr).mark}${pr.number}`}
              onClick={() => onOpenPullRequest({ url: pr.url, taskId: watch.taskId }, row)}
            >
              Review changes
            </button>
          )}
          {canKeepGoing(watch) && (
            <button type="button" className="work-view-more" disabled={busy} onClick={start}>
              Keep going
            </button>
          )}
          <button type="button" className="work-view-more" disabled={busy} onClick={stop}>
            Stop watching
          </button>
          <button
            type="button"
            className="work-view-more"
            aria-label={`Open ${pr.repo} ${hostWords(pr).mark}${pr.number} on ${hostWords(pr).name}`}
            title={`Open on ${hostWords(pr).name}`}
            onClick={() => void window.electronAPI?.openExternal?.(pr.url)}
          >
            <ExternalLink size={13} aria-hidden="true" />
          </button>
        </div>
      </div>
    </li>
  );
}

const PHASE_ORDER = ["needs_you", "ready", "fixing", "watching"];

/** Every watched pull request, across sessions and repositories; what needs the person first. */
export function PullRequestWatchList({
  watches,
  tasks,
  onOpenTask,
  onOpenPullRequest,
}: {
  watches: readonly PullRequestWatch[];
  tasks: readonly Task[];
  onOpenTask: (taskId: string) => void;
  onOpenPullRequest?: OpenPullRequest;
}) {
  if (watches.length === 0)
    return (
      <p className="work-view-empty">
        No pull requests are being watched. Open a session that opened one and choose Watch in its
        pull request.
      </p>
    );
  const rows = [...watches].sort(
    (a, b) => PHASE_ORDER.indexOf(a.phase) - PHASE_ORDER.indexOf(b.phase),
  );
  return (
    <ul className="pr-watch-list" aria-label="Watched pull requests">
      {rows.map((watch) => (
        <WatchRow
          key={watch.pr.url}
          watch={watch}
          task={tasks.find((task) => task.id === watch.taskId)}
          onOpenTask={onOpenTask}
          onOpenPullRequest={onOpenPullRequest}
        />
      ))}
    </ul>
  );
}
