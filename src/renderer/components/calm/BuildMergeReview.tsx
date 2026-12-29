import { useState } from "react";
import { GitBranch, RefreshCw } from "lucide-react";
import { BranchReviewDialog, Coverage, Verdict } from "../BranchReview/BranchReviewDialog";
import { useBranchReview } from "../BranchReview/use-branch-review";
import { ReadTime } from "../BranchReview/ReadTime";
import { reviewVerdict } from "../BranchReview/verdict";
import { reviewRowId } from "../../../shared/project-repositories";
import type { MergeReviewTask } from "../../../shared/types";

const PAGE_SIZE = 8;

/** The compact surface is paged. The host checks overlaps across pages. */
export function BuildMergeReview({
  workspaceId,
  onOpenBuild,
}: {
  workspaceId: string;
  onOpenBuild?: (taskId: string) => void;
}) {
  const { review, load, loading, readAt, error } = useBranchReview(workspaceId);
  const [selected, setSelected] = useState<Pick<MergeReviewTask, "taskId" | "repository">>();
  const [page, setPage] = useState(0);
  const rows = review?.groups.flatMap((g) => g.tasks.map((task) => ({ task, group: g }))) ?? [];
  const pageCount = Math.ceil(rows.length / PAGE_SIZE);
  const index = Math.max(0, Math.min(pageCount - 1, page));
  const visible = rows.slice(index * PAGE_SIZE, (index + 1) * PAGE_SIZE);
  if (!rows.length && !error && !selected) return null;
  return (
    <section className="branch-review br-list calm-build-recent" aria-label="Merge review">
      <header className="br-bar">
        <strong>Branch review</strong>
        <span>
          {rows.length} awaiting merge
          {readAt && <ReadTime at={readAt} />}
        </span>
        <button
          type="button"
          className="calm-build-review-refresh"
          onClick={() => void load()}
          disabled={loading}
        >
          <RefreshCw size={13} />
          Refresh
        </button>
      </header>
      {error && <p role="alert">{error}</p>}
      {visible.map(({ task, group }, i) => (
        <div key={reviewRowId(task)}>
          {visible[i - 1]?.group !== group && (
            <div className="br-group">
              {group.compareGroupId ? `Compare · ${group.tasks.length} variants · ` : ""}
              {group.intent}
            </div>
          )}
          <div className="br-row calm-build-review-task" data-task-branch={task.branch}>
            <button
              type="button"
              className="br-row-name"
              onClick={() => (onOpenBuild ? onOpenBuild(task.taskId) : setSelected(task))}
              title="Open session"
            >
              <GitBranch size={13} />
              {task.repository ? `${task.repository} · ${task.branch}` : task.branch}
            </button>
            {!task.inspecting && !task.unavailable && (
              <span className="br-stat">
                <span>+{task.diff.additions}</span> −{task.diff.deletions}
              </span>
            )}
            <Verdict row={task} />
            <button
              type="button"
              className={
                reviewVerdict(task).ready
                  ? "br-primary calm-build-review-action"
                  : "calm-build-review-action"
              }
              title={reviewVerdict(task).reason}
              onClick={() => setSelected(task)}
            >
              {reviewVerdict(task).ready ? "Review and merge" : "Inspect"}
            </button>
          </div>
        </div>
      ))}
      {pageCount > 1 && (
        <div className="br-paging">
          <button type="button" disabled={index === 0} onClick={() => setPage(index - 1)}>
            Previous
          </button>
          {index * PAGE_SIZE + 1}–{index * PAGE_SIZE + visible.length} of {rows.length}
          <button
            type="button"
            disabled={index === pageCount - 1}
            onClick={() => setPage(index + 1)}
          >
            Next
          </button>
        </div>
      )}
      {review && <Coverage review={review} loading={loading} more={() => void load(false, true)} />}
      {selected && (
        <BranchReviewDialog
          key={workspaceId}
          workspaceId={workspaceId}
          initialTaskId={selected.taskId}
          initialRepository={selected.repository}
          onClose={() => {
            setSelected(undefined);
            void load();
          }}
          onSelectTask={onOpenBuild}
        />
      )}
    </section>
  );
}
