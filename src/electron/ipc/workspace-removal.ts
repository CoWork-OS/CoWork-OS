import { isTempWorkspaceId, type Task, type Workspace } from "../../shared/types";
import { SESSIONS_BLOCKER } from "../database/workspace-removal-sql";

/** What the Studio says about a workspace that is to be removed. */
export interface StudioWorkspaceRemoval {
  /** Why it can't be removed now, as a sentence for the person; null when nothing speaks against it. */
  problem: string | null;
  /** The films are gone with the workspace: what is kept about them in memory goes too. */
  removed(): void;
}

export interface WorkspaceRemovalDeps {
  workspaces: {
    findById(id: string): Promise<Workspace | undefined>;
    removalBlockers(id: string): Promise<string[]>;
    removeWithHistory(id: string): Promise<{ removed: boolean; blockers: string[] }>;
  };
  tasks: {
    findByWorkspace(workspaceId: string): Promise<Task[]>;
    findById(id: string): Promise<Task | undefined>;
  };
  /** Deletes one session for good, as TASK_DELETE does. */
  deleteTask(id: string): Promise<void>;
  purgeMemory(workspace: { id: string; path: string }): Promise<{ errors: object }>;
  studio(): { workspaceRemoval(workspaceId: string): Promise<StudioWorkspaceRemoval> } | null;
  removed(workspaceId: string): void;
}

const usedBy = (blockers: readonly string[]) =>
  `This folder is still used by ${blockers.join(", ")}. Remove those first.`;

/**
 * Takes a workspace out of CoWork (WORKSPACE_REMOVE). Deleted sessions and memory don't come
 * back, so everything that can refuse the removal is asked before the first one goes. The
 * record's own delete asks again in its transaction, for what was added meanwhile.
 */
export function createWorkspaceRemover(deps: WorkspaceRemovalDeps) {
  const { workspaces, tasks } = deps;
  return async (
    workspaceId: string,
  ): Promise<{ removed: true; tasks: number; memoryErrors: string[] }> => {
    const workspace = await workspaces.findById(workspaceId);
    if (!workspace) throw new Error("This folder is no longer in CoWork OS.");
    if (workspace.isTemp || isTempWorkspaceId(workspace.id)) {
      throw new Error("The scratch workspace for work without a folder can't be removed.");
    }
    const blockers = (await workspaces.removalBlockers(workspaceId)).filter(
      (blocker) => blocker !== SESSIONS_BLOCKER,
    );
    if (blockers.length > 0) throw new Error(usedBy(blockers));
    const studio = await deps.studio()?.workspaceRemoval(workspaceId);
    if (studio?.problem) throw new Error(studio.problem);

    const sessions = await tasks.findByWorkspace(workspaceId);
    for (const task of sessions) {
      // A temporary session's sub-agents are already gone with it.
      if (!(await tasks.findById(task.id))) continue;
      await deps.deleteTask(task.id);
    }
    const memory = await deps.purgeMemory({ id: workspaceId, path: workspace.path });
    const result = await workspaces.removeWithHistory(workspaceId);
    if (!result.removed) {
      throw new Error(
        result.blockers.length > 0 ? usedBy(result.blockers) : "This folder could not be removed.",
      );
    }
    studio?.removed();
    deps.removed(workspaceId);
    return { removed: true, tasks: sessions.length, memoryErrors: Object.keys(memory.errors) };
  };
}
