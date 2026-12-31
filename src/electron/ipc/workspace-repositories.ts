import { MAX_PROJECT_REPOSITORIES } from "../../shared/project-repositories";
import type { Workspace, WorktreeWorkspaceInfo } from "../../shared/types";
import { GitService } from "../git/GitService";
import { findProjectRepositories } from "../git/project-repositories";
import { evaluateWorkspaceFilesystemAccess } from "../security/access-profile-paths";

type RepositoriesInfo = Omit<WorktreeWorkspaceInfo, "workspaceId">;

/** Whether a new branch can start in a folder that is no repository itself, and where. */
export async function workspaceRepositories(workspace: Workspace): Promise<RepositoriesInfo> {
  const { repositories, leftOut, tooMany } = await findProjectRepositories(
    workspace.path,
    (folder) => evaluateWorkspaceFilesystemAccess(workspace, folder, "write").decision === "allow",
  );
  const unavailable = (reason: string): RepositoriesInfo => ({
    available: false,
    reason,
    branches: [],
    ...(leftOut.length ? { leftOut } : {}),
  });
  if (tooMany)
    return unavailable(
      `This folder holds ${tooMany} repositories. A session can work in up to ${MAX_PROJECT_REPOSITORIES}, so choose a project inside it.`,
    );
  if (!repositories.length) {
    const [first] = leftOut;
    return unavailable(
      first ? `${first.path}: ${first.reason}.` : "Worktrees require a Git repository.",
    );
  }
  return {
    available: true,
    branches: [],
    repositories: await Promise.all(
      repositories.map(async ({ path, root, branch, head }) => ({
        path,
        branch,
        commit: head,
        dirtyFiles: await GitService.pendingPaths(root, { localFolderOnly: true })
          .then((paths) => paths.length)
          .catch(() => undefined),
      })),
    ),
    ...(leftOut.length ? { leftOut } : {}),
  };
}
