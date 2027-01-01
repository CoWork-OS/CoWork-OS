/** Shared lifecycle, identity, workspace bounds and per-project write serialization.
 * The original filmId wire key and SQL ids are stable, including in long-lived sessions.
 */
import { randomUUID } from "node:crypto";
import * as path from "node:path";
import {
  isFilmProject,
  STUDIO_LIMITS,
  type StudioNewPicture,
  type StudioProject,
  type StudioProjectInput,
} from "../../../shared/studio";
import { NamedMutexManager } from "../../security/concurrency";
import { FileProvenanceRegistry } from "../../security/file-provenance-registry";
import type { ProjectPort, StudioBase, StudioWorkspace } from "../contracts";
import { messagePicturePath, removeMessagePictures, saveMessagePictures } from "./message-pictures";
import {
  assertLastingFolder,
  realPath,
  relativeToWorkspace,
  resolveProjectFolder,
  resolveInside,
  toStoredPath,
} from "./project-paths";
import { filmInputSchema, idsSchema, parseInput, workInput } from "./project-input";
import { within } from "./patient-reads";

const LOCATE_WAIT_MS = 3_000;
export class ProjectService implements ProjectPort {
  protected readonly locks = new NamedMutexManager();
  constructor(protected readonly deps: StudioBase) {}

  async project(projectId: string): Promise<StudioProject> {
    const project = typeof projectId === "string" ? await this.deps.store.getFilm(projectId) : null;
    if (!project) throw new Error("This project is not there anymore.");
    return project;
  }

  /** Shared identity, folder and member permissions survive every edit. */
  async saveProject(value: StudioProjectInput): Promise<StudioProject> {
    const input =
      value.kind === "film" ? parseInput(filmInputSchema, value) : parseInput(workInput, value);
    const workspace = await this.workspaceOf(input.workspaceId);
    const stored = toStoredPath(input.folder);
    const folder = stored === "." ? "" : stored;
    const { store, now } = this.deps;
    // Only what changes is checked: a name can be edited while the drive is not connected.
    if (folder !== (input.id ? (await this.project(input.id)).folder : undefined)) {
      await assertLastingFolder(await resolveProjectFolder(workspace, folder));
    }
    const project = await this.locks.withLock(input.id ?? "new-project", async () => {
      const before = input.id ? await this.project(input.id) : null;
      if (input.expectedUpdatedAt !== undefined && before?.updatedAt !== input.expectedUpdatedAt)
        throw new Error("Project settings changed. Reopen the form before saving.");
      if (before && before.workspaceId !== input.workspaceId) {
        throw new Error("A project stays in its workspace, because its agents work there.");
      }
      if (before && (before.kind ?? "film") !== ("kind" in input ? input.kind : "film")) {
        throw new Error("The project type cannot be changed.");
      }
      if (before && !isFilmProject(before) && before.folder !== folder) {
        throw new Error(
          "Create a new project for a different folder. Existing agents and reviews stay here.",
        );
      }
      if (!before) await this.assertRoom();
      const next: StudioProject = {
        id: before?.id ?? randomUUID(),
        paused: before?.paused ?? false,
        ...(before?.planStarts ? { planStarts: true } : {}),
        crewMachineIds: before?.crewMachineIds ?? [],
        createdAt: before?.createdAt ?? now(),
        ...(before?.archivedAt !== undefined ? { archivedAt: before.archivedAt } : {}),
        workspaceId: input.workspaceId,
        name: input.name,
        brief: input.brief,
        folder,
        ...("kind" in input
          ? { kind: input.kind }
          : { fps: input.fps, width: input.width, height: input.height }),
        updatedAt: before ? Math.max(now(), before.updatedAt + 1) : now(),
      };
      if (before) await store.putFilm(next, before.updatedAt);
      else await store.putFilm(next);
      return next;
    });

    this.projectChanged(project.id);
    return project;
  }

  /** Archived projects don't count, or the way out that is named here would be none. */
  async assertRoom(): Promise<void> {
    if ((await this.deps.store.listFilms(false)).length >= STUDIO_LIMITS.films) {
      throw new Error(
        `The Studio holds up to ${STUDIO_LIMITS.films} open projects. Archive one of them first.`,
      );
    }
  }

  async archive(projectId: string, archived: boolean): Promise<void> {
    if (!archived && (await this.project(projectId)).archivedAt !== undefined)
      await this.assertRoom();
    await this.changeProject(projectId, ({ archivedAt: _before, ...project }) =>
      archived ? { ...project, archivedAt: this.deps.now() } : project,
    );
  }

  async pause(projectId: string, paused: boolean): Promise<void> {
    await this.changeProject(projectId, (project) => ({ ...project, paused: paused === true }));
  }

  async setPlanStarts(projectId: string, on: boolean): Promise<void> {
    await this.changeProject(projectId, (project) => ({ ...project, planStarts: on === true }));
  }

  /** The caller checks that the machines exist. */
  async setCrewMachines(projectId: string, machineIds: unknown): Promise<void> {
    const crewMachineIds = [...new Set(parseInput(idsSchema, machineIds))];
    await this.changeProject(projectId, (project) => ({ ...project, crewMachineIds }));
  }

  exclusively<T>(projectId: string, change: () => Promise<T>): Promise<T> {
    return this.locks.withLock(projectId, change);
  }

  private async changeProject(
    projectId: string,
    change: (project: StudioProject) => StudioProject,
  ) {
    await this.locks.withLock(projectId, async () => {
      const before = await this.project(projectId);
      const next = change(before);
      const updatedAt = Math.max(this.deps.now(), before.updatedAt + 1);
      await this.deps.store.putFilm({ ...next, updatedAt }, before.updatedAt);
    });
    this.projectChanged(projectId);
  }

  private projectChanged(projectId: string): void {
    this.deps.publish({ scope: "films", filmId: projectId });
    this.deps.publish({ scope: "film", filmId: projectId });
  }

  /**
   * For `films.pickFolder`: which workspace a chosen folder belongs to. The innermost one wins
   * when workspaces lie in one another; null when none holds it. A workspace on a drive that
   * does not answer holds nothing the person could just have chosen.
   */
  async locateFolder(
    absolute: string,
    workspaces: readonly StudioWorkspace[],
  ): Promise<{
    workspaceId: string;
    workspaceName: string;
    folder: string;
    suggestedName: string;
  } | null> {
    await assertLastingFolder(absolute);
    const places = await Promise.all(
      workspaces.map(async (workspace) => {
        const work = relativeToWorkspace(workspace, absolute).catch(() => null);
        return { workspace, folder: (await within(work, LOCATE_WAIT_MS))?.value ?? null };
      }),
    );
    const depth = (folder: string) => (folder === "." ? 0 : folder.split("/").length);
    let best: { workspace: StudioWorkspace; folder: string } | null = null;
    for (const { workspace, folder } of places) {
      if (folder === null) continue;
      if (!best || depth(folder) < depth(best.folder)) best = { workspace, folder };
    }
    if (!best) return null;
    return {
      workspaceId: best.workspace.id,
      workspaceName: best.workspace.name,
      folder: best.folder === "." ? "" : best.folder,
      suggestedName: path.basename(absolute).slice(0, STUDIO_LIMITS.name),
    };
  }

  // ---- Paths ---------------------------------------------------------------------------------

  async projectPath(project: StudioProject): Promise<string> {
    return resolveProjectFolder(await this.workspaceOf(project.workspaceId), project.folder);
  }

  async pathInProject(project: StudioProject, relative: string): Promise<string> {
    return resolveInside(await this.projectPath(project), relative);
  }

  async savePictures(
    project: StudioProject,
    messageId: string,
    pictures: readonly StudioNewPicture[],
  ): Promise<string[]> {
    const names = await saveMessagePictures(await this.workspaceRoot(project), messageId, pictures);
    // As for everything pasted into a session: what the picture says did not come from the person.
    for (const file of await this.picturePaths(project, messageId, names)) {
      FileProvenanceRegistry.record({
        path: file,
        workspaceId: project.workspaceId,
        sourceKind: "clipboard_or_drag_data",
        trustLevel: "untrusted",
        sourceLabel: path.basename(file),
      });
    }
    return names;
  }

  async removePictures(project: StudioProject, messageId: string): Promise<void> {
    await removeMessagePictures(await this.workspaceRoot(project), messageId);
  }

  async picturePaths(
    project: StudioProject,
    messageId: string,
    names: string[],
  ): Promise<string[]> {
    const root = await this.workspaceRoot(project);
    return names.map((name) => path.join(root, messagePicturePath(messageId, name)));
  }

  private async workspaceRoot(project: StudioProject): Promise<string> {
    return realPath((await this.workspaceOf(project.workspaceId)).path);
  }

  protected async workspaceOf(id: string): Promise<StudioWorkspace> {
    const workspace = await this.deps.workspace(id);
    if (!workspace) throw new Error("The workspace of this project is not there anymore.");
    return workspace;
  }
}
