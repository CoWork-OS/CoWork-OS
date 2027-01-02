import { randomUUID } from "node:crypto";
import {
  isStudioItemCode,
  STUDIO_LIMITS,
  type StudioItem,
  type StudioProject,
  type StudioItemInput,
  type StudioOutput,
  type StudioOutputInput,
  STUDIO_SOUND_FILE,
  type StudioOutputPreview,
  type StudioOutputReview,
  type StudioItemStatus,
} from "../../../shared/studio";
import type { StudioBase, ProjectPort, StoredSeat, StudioToolLimits } from "../contracts";
import { assertAvailable } from "../store/claim-targets";
import { inspectOutput, outputPath } from "./output-files";
import { soundUrl } from "./sound-files";

type AgentUpdate = {
  code: string;
  revision?: number;
  title?: string;
  notes?: string;
  status?: Exclude<StudioItemStatus, "done">;
};
const stale = () => new Error("This to-do changed. Open it again.");
const full = () =>
  new Error("This project has reached its limit. Start a new project for the next phase.");

// A code may have been retired and reused while the agent was working. The revision
// must come from the agent's read, even for status-only changes and file submissions.
function checkRevision(
  seat: StoredSeat,
  code: string,
  current: StudioItem | undefined,
  revision?: number,
) {
  if (current?.revision === revision) return;
  const read =
    seat.runtime.kind === "server"
      ? "studio status --item " + code + " again and pass --revision N"
      : "studio_status with item " + code + " again and include the current revision";
  throw new Error("Read " + read + " before changing or submitting this work.");
}

/** People and agents go through the same project lock as edits to membership and settings.
 * Saving an assignment has no side effects on the inbox or on subscription usage. */
export class ProjectWork {
  constructor(
    private readonly base: Pick<StudioBase, "store" | "publish" | "now">,
    private readonly projects: ProjectPort,
  ) {}

  private async writable(projectId: string, seat?: StoredSeat) {
    const project = await this.projects.project(projectId);
    if (project.archivedAt !== undefined)
      throw new Error("Restore the archived project before making changes.");
    if (seat) {
      const current = await this.base.store.getSeat(seat.id);
      if (!current || current.removedAt !== undefined || current.filmId !== projectId)
        throw new Error("This agent is no longer in the project.");
    }
    return project;
  }

  private changed(projectId: string) {
    this.base.publish({ scope: "film", filmId: projectId });
    this.base.publish({ scope: "films", filmId: projectId });
  }

  private async checkClaims(projectId: string, seat: StoredSeat, targets: string[]) {
    const claims = await this.base.store.listClaims(projectId, this.base.now());
    assertAvailable(claims, projectId, seat.id, targets);
  }

  save(input: StudioItemInput) {
    return this.projects.exclusively(input.projectId, async () => {
      await this.writable(input.projectId);
      const items = await this.base.store.listItems(input.projectId);
      const current = items.find((item) => item.id === input.id);
      if (
        input.id &&
        (!current || current.revision !== input.revision || current.code !== input.code)
      )
        throw stale();
      if (input.ownerSeatId !== null) {
        const owner = await this.base.store.getSeat(input.ownerSeatId);
        if (!owner || owner.filmId !== input.projectId || owner.removedAt !== undefined)
          throw new Error("Choose an agent from this project.");
      }
      return this.writeItem(items, input, current);
    });
  }

  update(seat: StoredSeat, input: AgentUpdate) {
    const projectId = seat.filmId;
    return this.projects.exclusively(projectId, async () => {
      await this.writable(projectId, seat);
      const items = await this.base.store.listItems(projectId);
      const current = items.find((item) => item.code === input.code);
      if (current?.status === "done")
        throw new Error("Ask the project owner to reopen this completed work.");
      if (current?.ownerSeatId && current.ownerSeatId !== seat.id)
        throw new Error("Another agent owns this item. Ask for a handover.");
      checkRevision(seat, input.code, current, input.revision);
      await this.checkClaims(projectId, seat, ["item:" + input.code]);
      return this.writeItem(
        items,
        {
          projectId,
          code: input.code,
          title: input.title ?? current?.title ?? "",
          notes: input.notes ?? current?.notes ?? "",
          status: input.status ?? current?.status ?? "todo",
          ownerSeatId: seat.id,
        },
        current,
      );
    });
  }

  private async writeItem(
    items: StudioItem[],
    input: Omit<StudioItem, "id" | "revision" | "updatedAt">,
    current?: StudioItem,
  ) {
    if (!isStudioItemCode(input.code) || !input.title.trim())
      throw new Error("Give each new to-do a short code and a title.");
    if (!current && items.length >= STUDIO_LIMITS.itemsPerProject) throw full();
    if (items.some((item) => item.code === input.code && item.id !== current?.id))
      throw new Error("This code is already in use.");
    const item: StudioItem = {
      ...input,
      title: input.title.trim(),
      id: current?.id ?? randomUUID(),
      revision: (current?.revision ?? 0) + 1,
      updatedAt: this.base.now(),
    };
    item.revision = await this.base.store.putItem(item);
    this.changed(item.projectId);
    return item;
  }

  remove(projectId: string, id: string, revision: number) {
    return this.projects.exclusively(projectId, async () => {
      await this.writable(projectId);
      await this.base.store.deleteItem(projectId, id, revision);
      this.changed(projectId);
    });
  }

  /** Called both before a server copy and again when the local file is ready. */
  async submission(seat: StoredSeat, path: string, code?: string, revision?: number) {
    const projectId = seat.filmId;
    await this.writable(projectId, seat);
    const name = outputPath(path);
    const item = code
      ? (await this.base.store.listItems(projectId)).find((item) => item.code === code)
      : undefined;
    if (code && !item) throw new Error("There is no work item with that code in this project.");
    if (item?.status === "done" || (item?.ownerSeatId && item.ownerSeatId !== seat.id))
      throw new Error("Choose open work assigned to you or leave the item out.");
    if (item) checkRevision(seat, item.code, item, revision);
    await this.checkClaims(projectId, seat, [
      "path:" + name,
      ...(item ? ["item:" + item.code] : []),
    ]);
    return { path: name, itemId: item?.id ?? null, itemRevision: item?.revision };
  }

  add(
    input: StudioOutputInput,
    agent?: {
      seat: StoredSeat;
      code?: string;
      limits?: StudioToolLimits;
      itemRevision?: number;
      digest?: string;
    },
  ): Promise<{ output: StudioOutput; added: boolean }> {
    const { projectId, itemId } = input;
    return this.projects.exclusively(projectId, async () => {
      const project = await this.writable(projectId, agent?.seat);
      if (agent) {
        const checked = await this.submission(
          agent.seat,
          input.path,
          agent.code,
          agent.itemRevision,
        );
        if (checked.itemId !== itemId || checked.itemRevision !== agent.itemRevision) throw stale();
      } else if (
        itemId &&
        !(await this.base.store.listItems(projectId)).some((item) => item.id === itemId)
      )
        throw stale();
      const { path, bytes, digest } = await inspectOutput(this.projects, project, input.path, {
        limits: agent?.limits,
      });
      if (agent?.digest !== undefined && digest !== agent.digest)
        throw new Error(
          "The local file changed after it was copied from the server. Check both versions before submitting again.",
        );
      const outputs = await this.base.store.listOutputs(projectId);
      const fromSeatId = agent?.seat.id ?? null;
      const duplicate = outputs.find(
        (row) =>
          !row.superseded &&
          row.path === path &&
          row.digest === digest &&
          row.itemId === itemId &&
          row.fromSeatId === fromSeatId,
      );
      if (duplicate) return { output: duplicate, added: false };
      if (outputs.length >= STUDIO_LIMITS.outputsPerProject) throw full();
      const output: StudioOutput = {
        id: randomUUID(),
        projectId,
        itemId,
        fromSeatId,
        path,
        bytes,
        digest,
        label: input.label.trim() || path,
        state: "new",
        feedback: "",
        createdAt: this.base.now(),
        revision: 1,
      };
      await this.base.store.putOutput(output, agent?.itemRevision);
      this.changed(projectId);
      return { output, added: true };
    });
  }

  private async output(projectId: string, id: string) {
    const output = (await this.base.store.listOutputs(projectId)).find((row) => row.id === id);
    if (!output) throw new Error("This file is not in this project.");
    return output;
  }

  async assertCurrent(project: StudioProject, output: StudioOutput) {
    if ((await inspectOutput(this.projects, project, output.path)).digest !== output.digest)
      throw new Error("The file has changed. Submit the new version before using this approval.");
  }

  review(input: StudioOutputReview) {
    const { projectId, id, revision, state, feedback } = input;
    return this.projects.exclusively(projectId, async () => {
      const project = await this.writable(projectId);
      const before = await this.output(projectId, id);
      if (before.superseded)
        throw new Error("This submission has been superseded. Open the latest version.");
      if (before.revision !== revision) throw new Error("This review changed. Open it again.");
      if (state === "approved") await this.assertCurrent(project, before);
      const next = { ...before, state, feedback: feedback.trim(), revision: before.revision + 1 };
      await this.base.store.putOutput(next);
      this.changed(projectId);
      return next;
    });
  }

  async preview(projectId: string, id: string): Promise<StudioOutputPreview> {
    const output = await this.output(projectId, id);
    const project = await this.projects.project(projectId);
    try {
      const { absolute, digest, text, truncated } = await inspectOutput(
        this.projects,
        project,
        output.path,
        { preview: true },
      );
      if (digest !== output.digest) return { version: "changed" };
      if (STUDIO_SOUND_FILE.test(absolute)) {
        const sound = await soundUrl(absolute, await this.projects.projectPath(project));
        return { version: "current", sound };
      }
      return { version: "current", text, truncated };
    } catch {
      return { version: "missing" };
    }
  }

  async reveal(projectId: string, id: string) {
    const output = await this.output(projectId, id);
    const project = await this.projects.project(projectId);
    return (await inspectOutput(this.projects, project, output.path)).absolute;
  }
}
