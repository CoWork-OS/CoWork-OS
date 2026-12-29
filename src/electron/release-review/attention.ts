import type { ReviewAttention } from "../../shared/review-attention";
import type { ReleaseBoard, ReleaseReviewStamp } from "../../shared/release-review";
import type { WorktreeCandidate, WorktreeCheck, WorktreeInfo } from "../../shared/types";
import type { AgentDaemon } from "../agent/daemon";
import type { TaskEventReplayRepository } from "../database/repository-facades";
import { repositoryCheckouts } from "../git/repository-checkouts";
import type { WorktreeManager } from "../git/WorktreeManager";
import type { Access } from "./service";
import { releaseReviews } from "./code";

/** Short, actionable descriptions for Work. Keep the patch, recipient and file samples in the review. */
export function releaseAlerts(board: ReleaseBoard): ReviewAttention[] {
  const { taskId, comparison, draft, remote, history, note } = board;
  const rows: ReviewAttention[] = [];
  const at = history[0]?.at || 0;
  if (comparison && !board.comparisonCurrent)
    rows.push({
      taskId,
      kind: "release",
      section: "exports",
      summary: "Export or source changed · check withdrawn",
      action: "Inspect total",
      at,
    });
  else if (comparison && !comparison.passed)
    rows.push({
      taskId,
      kind: "release",
      section: "exports",
      summary: "The export differs from its source",
      action: "Inspect total",
      at,
    });
  if (board.invitations.some((i) => i.reply && !i.revoked))
    rows.push({
      taskId,
      kind: "release",
      section: "limited",
      summary: "A reviewer requested changes",
      action: "Review request",
      at,
    });
  else if (!rows.length && note?.withdrawn)
    rows.push({
      taskId,
      kind: "release",
      section: "note",
      summary: "Customer draft needs fresh approval",
      action: "Inspect draft",
      at,
    });
  else if (board.accepted && !board.outstanding.length && !board.localReady)
    rows.push({
      taskId,
      kind: "release",
      section: "note",
      summary: "Export checked · draft ready for review",
      action: "Review draft",
      at,
    });
  if (
    draft.criteria.remote !== "local" &&
    (!remote.checksPassed || (draft.criteria.remote === "merged" && !remote.merged))
  )
    rows.push({
      taskId,
      kind: "remote",
      section: "remote",
      summary: remote.merged
        ? "Merged · required checks unconfirmed"
        : remote.checksPassed
          ? "Checks passed · merge unconfirmed"
          : "Required PR checks unconfirmed",
      action: "Review GitHub status",
      at: remote.lastRead ?? at,
    });
  return rows;
}

function opinionAlerts(
  rows: ReviewAttention[],
  taskId: string,
  revision: string,
  reviews: ReleaseReviewStamp[],
) {
  const current = reviews.filter((r) => r.revision === revision);
  current.forEach((r, index) => {
    if (r.status !== "done") return;
    const count = r.findings.filter((p) => !r.returned.includes(p.number)).length;
    if (!count) return;
    const reviewer =
      current.length > 1 ? ` #${index + 1} · ${r.by.split(" · ")[0].slice(0, 40)}` : "";
    rows.push({
      taskId,
      kind: "opinion",
      reviewId: r.id,
      summary: `Second opinion${reviewer} · ${count} ${count === 1 ? "finding" : "findings"} to review`,
      action: "Select findings",
      at: r.at,
    });
  });
}

/**
 * The repository of a session in several that its alert is about: one whose check no longer holds,
 * else one that is ready. Those with nothing to merge, or merged already, have no say.
 */
async function openRepository(manager: WorktreeManager, session: WorktreeInfo) {
  const open = (
    await Promise.all(
      repositoryCheckouts(session).map(async (info, index) => {
        const { candidate } = await manager.inspectCandidate(info);
        const merged =
          !candidate.pending.length && candidate.head === session.repositories![index].mergedHead;
        return merged || candidate.state === "empty" ? [] : [candidate];
      }),
    )
  ).flat();
  const holds = (candidate: WorktreeCandidate) =>
    candidate.state === "passed" && candidate.history[0]?.revision === candidate.revision;
  return open.find((candidate) => !holds(candidate)) ?? open[0];
}

export async function reviewAttention(
  ids: string[],
  sources: { host: AgentDaemon; events: TaskEventReplayRepository },
  access: Access,
  hasReview: (id: string) => boolean,
  read: (id: string) => Promise<ReleaseBoard>,
): Promise<ReviewAttention[]> {
  const { host, events } = sources;
  async function one(taskId: string) {
    const rows: ReviewAttention[] = [];
    try {
      await access.authorize(taskId, "manage");
      const task = host.getTask(taskId);
      if (!task?.worktreeBranch || task.agentConfig?.temporary || task.source === "side_chat")
        return rows;
      const board = hasReview(taskId) ? await read(taskId) : undefined;
      if (board) rows.push(...releaseAlerts(board));
      if (task.worktreeStatus !== "active") return rows;
      // Only inspect an unchecked checkout when someone requested a patch review.
      const check = (await events.findByTaskIdAndTypes(taskId, ["worktree_checked"], 1))[0]?.payload
        ?.worktreeCheck as WorktreeCheck | undefined;
      let last = check?.taskId === taskId ? check : undefined;
      if (!last && !board && !host.getSecondOpinions().hasPatchReviews(taskId)) return rows;
      const manager = host.getWorktreeManager();
      const info = board ? undefined : await manager.getWorktreeInfo(taskId);
      let current: { revision: string; state: string } | undefined = board?.patch;
      if (info?.repositories) {
        const waiting = await openRepository(manager, info);
        if (!waiting) return rows;
        current = waiting;
        last = waiting.history[0] ?? last;
      } else if (info) current = (await manager.inspectCandidate(info)).candidate;
      const open = !board?.accepted || board.accepted.withdrawn;
      if (current && open) {
        opinionAlerts(
          rows,
          taskId,
          current.revision,
          board?.reviews ?? (await releaseReviews(host, task, current.revision)),
        );
      }
      if (!last) return rows;
      if (!current || current.revision !== last.revision || current.state !== "passed") {
        rows.push({
          taskId,
          kind: "changed",
          summary: !current
            ? "Branch unavailable"
            : current.revision !== last.revision
              ? "Changed after check"
              : current.state === "failed"
                ? "Check failed"
                : "Recheck required",
          action: "Inspect branch",
          at: last.checkedAt,
        });
        return rows;
      }
      if (open) {
        rows.push({
          taskId,
          kind: "ready",
          summary:
            (last.kind === "command"
              ? "Tests passed"
              : last.kind === "patch"
                ? "Formatting checked"
                : "Files found") +
            " · " +
            last.head.slice(0, 8),
          action: "Review patch",
          at: last.checkedAt,
        });
      }
    } catch {
      /* Do not reveal inaccessible tasks or retain results from denied scopes. */ return [];
    }
    return rows;
  }
  const queue = Array.from(new Set(ids));
  const result: ReviewAttention[] = [];
  // Bound Git and disk work across a busy project while keeping the main process free.
  while (queue.length) result.push(...(await Promise.all(queue.splice(0, 2).map(one))).flat());
  return result;
}
