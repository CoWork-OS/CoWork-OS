import type { ReleaseBoard } from "../../shared/release-review";
import type { Task } from "../../shared/types";
import type { AgentDaemon } from "../agent/daemon";
import { GitService } from "../git/GitService";
import { sshHosts } from "../git/ssh-host-alias";
import type { RelatedBranchService, BranchAccess } from "../git/related-branches";
import type { VisualCheckStore } from "../preview/visual-checks";
import { summarizeVisualCheck } from "../preview/visual-checks";
import { inspectPatch, releaseReviews } from "./code";
import type { StoredReview } from "./decisions";
import { hashText, summaryText } from "../agent/handoff/snapshot";

export interface DependencySources {
  host: AgentDaemon;
  branches: RelatedBranchService;
  visual: VisualCheckStore;
}

export async function dependencies(
  sources: DependencySources,
  task: Task,
  access: BranchAccess,
  state: StoredReview,
) {
  const { host, branches, visual } = sources;
  const workspace = host.getWorkspaceById(task.workspaceId);
  if (!workspace) throw new Error("The project is unavailable.");
  const result: Pick<
    ReleaseBoard,
    "patch" | "integration" | "visual" | "reviews" | "evidenceError" | "recipeCommandHash"
  > = { integration: [], visual: [], reviews: [] };
  const identities: string[] = [];
  try {
    const patch = await inspectPatch(host, task, state.accepted);
    result.patch = patch;
    result.recipeCommandHash = patch.check ? hashText(patch.check.command) : undefined;
    result.reviews = await releaseReviews(host, task, patch.revision);
    // Both live and merged releases use the original encrypted evidence. A saved
    // approval cannot stand in for deleted screenshots or a changed integration.
    const entries = visual.history(task.id);
    const linked = await branches.evidence(task.id, patch.revision, access, !!entries.length);
    const seen = new Set<string>();
    for (const entry of entries.sort((a, b) => b.createdAt - a.createdAt)) {
      const key = JSON.stringify([entry.route, entry.gesture, entry.expected]);
      if (seen.has(key)) continue;
      seen.add(key);
      result.visual.push(summarizeVisualCheck(entry, linked.checkout));
    }
    result.integration = linked.targets.map(
      ({
        taskId,
        workspaceId,
        project,
        title,
        branch,
        revision,
        status,
        currentRevision,
        running,
        message,
        checkedAt,
        lastResult,
      }) => ({
        taskId,
        workspaceId,
        project,
        title,
        branch,
        revision,
        status,
        currentRevision,
        running: !!running,
        message: summaryText(message),
        checkedAt,
        lastResult,
      }),
    );
    if (patch.mergedLocally && state.accepted) {
      if (state.accepted.visual.some((s) => !result.visual.some((v) => v.id === s.id))) {
        result.evidenceError = "The saved screens for this merged release are no longer available.";
      } else if (
        state.accepted.integration.some(
          (t) => !result.integration.some((i) => i.taskId === t.taskId),
        )
      ) {
        result.evidenceError = "A linked project is missing from this merged release.";
      }
    }
    if (state.draft.pullRequest) {
      host.assertTaskBaseWorkspaceFilesystemAccess(
        task.id,
        workspace.path,
        "read",
        "release project",
      );
      for (const remote of await GitService.getRemotes(workspace.path)) {
        const id = await sshHosts.gitHubName(remote.url);
        if (id) identities.push(id);
      }
    }
  } catch (error) {
    result.evidenceError = summaryText(
      error instanceof Error ? error.message : "Unable to inspect the worktree.",
    );
  }
  return { evidence: result, identities };
}
