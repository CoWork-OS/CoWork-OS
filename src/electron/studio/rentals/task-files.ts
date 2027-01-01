/**
 * What a session has on a machine it rented: its jobs that still run, and the files in its folder
 * that are only there. Ending the machine erases both.
 *
 * A file counts as saved when it was sent from here or brought here and is still the same file:
 * the size, times and identity it had at the transfer are remembered as a short fingerprint. So a
 * frame that was drawn again after the download is unsaved once more, and nothing large has to be
 * read on the machine to find out.
 */
import { createHash } from "crypto";
import * as path from "path";
import { z } from "zod";
import { gpuJobName, type GpuMachine } from "../../../shared/gpu-machines";
import { isOfTask, listRunning, workFolderFor } from "../../gpu-machines/remote";
import type { RemoteRunner } from "../../gpu-machines/ssh";
import type { StudioStore } from "../contracts";
import { remoteSizes } from "../machines/remote-files";

/** More than one task transfers; older ones then count as unsaved, which only asks once more. */
const MAX_REMEMBERED = 60_000;
/** Logs, locks and what a program was still writing. */
const UNIMPORTANT = /^[.~]|\.(?:log|lock|pyc)$|\.(?:tmp|temp|part|partial)$/i;
const FINGERPRINT = 12;
const FINGERPRINTS = /[0-9a-f]{12}/g;
const savedSchema = z.string().regex(/^[0-9a-f]*$/);

const savedKey = (rentalId: string) => `rental-files:${rentalId}`;

export interface TaskFilesLeft {
  /** First part of the path, such as `out`, or the name of a file beside the folders. */
  name: string;
  files: number;
  bytes: number;
  example: string;
}

export interface TaskLeft {
  running: Array<{ id: string; name: string }>;
  files: TaskFilesLeft[];
  /** What other sessions, or the Studio, run there. Not this session's to end. */
  others?: string[];
}

/** Files in a session's folder as they are at one moment, by their path in that folder. */
export type RemoteSnapshot = ReadonlyMap<string, { bytes: number; stamp: string }>;

export class TaskFiles {
  private readonly saved = new Map<string, Set<string>>();

  constructor(
    private readonly store: Pick<StudioStore, "getValue" | "setValue">,
    private readonly run: RemoteRunner,
  ) {}

  /** `folder` is inside the session's own folder; "." is that folder. */
  async look(
    machine: GpuMachine,
    taskId: string,
    folder: string,
    signal?: AbortSignal,
  ): Promise<RemoteSnapshot> {
    const sizes = await remoteSizes(this.run, machine, {
      folder: path.posix.join(workFolderFor(taskId), folder),
      signal,
    });
    return new Map(
      [...sizes].map(([name, facts]) => [path.posix.join(folder, name), facts] as const),
    );
  }

  /** Counts these files as saved, in the version the snapshot saw. */
  async remember(
    rentalId: string,
    snapshot: RemoteSnapshot,
    names: Iterable<string>,
  ): Promise<void> {
    const saved = await this.savedOf(rentalId);
    for (const name of names) {
      const facts = snapshot.get(name);
      if (facts) saved.add(fingerprint(name, facts));
    }
    while (saved.size > MAX_REMEMBERED) {
      const [oldest] = saved;
      saved.delete(oldest);
    }
    await this.store.setValue(savedKey(rentalId), [...saved].join(""));
  }

  /** The machine is gone, and with it every file this was about. */
  async forget(rentalId: string): Promise<void> {
    this.saved.delete(rentalId);
    await this.store.setValue(savedKey(rentalId), null);
  }

  /** Throws when the machine can't be read: not knowing is never "nothing is left". */
  async left(
    rentalId: string,
    machine: GpuMachine,
    taskId: string,
    signal?: AbortSignal,
  ): Promise<TaskLeft> {
    const saved = await this.savedOf(rentalId);
    const { jobs, commands } = await listRunning(this.run, machine, signal);
    const mine = (id: string) => isOfTask(id, taskId);
    const running: TaskLeft["running"] = [
      ...jobs.filter(mine).map((id) => ({ id, name: gpuJobName(id) })),
      ...commands.filter(mine).map((id) => ({ id, name: "a command" })),
    ];
    const others = [
      ...jobs.filter((id) => !mine(id)).map((id) => `The job ${gpuJobName(id)} runs there`),
      ...(commands.some((id) => !mine(id)) ? ["Another command runs there"] : []),
    ];
    const groups = new Map<string, TaskFilesLeft>();
    const there = await this.look(machine, taskId, ".", signal);
    // The machine lists a folder in no order, and the example named should be the first file.
    for (const [name, facts] of [...there].sort(([a], [b]) => (a < b ? -1 : 1))) {
      if (UNIMPORTANT.test(path.posix.basename(name))) continue;
      if (saved.has(fingerprint(name, facts))) continue;
      const [top] = name.split("/");
      const group = groups.get(top) ?? { name: top, files: 0, bytes: 0, example: name };
      groups.set(top, { ...group, files: group.files + 1, bytes: group.bytes + facts.bytes });
    }
    return {
      running,
      files: [...groups.values()].sort((a, b) => b.bytes - a.bytes),
      ...(others.length > 0 ? { others } : {}),
    };
  }

  private async savedOf(rentalId: string): Promise<Set<string>> {
    const known = this.saved.get(rentalId);
    if (known) return known;
    const stored = savedSchema.safeParse((await this.store.getValue(savedKey(rentalId))) ?? "");
    const saved = new Set((stored.data ?? "").match(FINGERPRINTS) ?? []);
    this.saved.set(rentalId, saved);
    return saved;
  }
}

function fingerprint(name: string, { bytes, stamp }: { bytes: number; stamp: string }): string {
  return createHash("sha256")
    .update(JSON.stringify([name, bytes, stamp]))
    .digest("hex")
    .slice(0, FINGERPRINT);
}

/** "240 files are only on the machine, among them out/0001.exr." */
export function leftThereText(left: readonly TaskFilesLeft[]): string {
  const files = left.reduce((sum, group) => sum + group.files, 0);
  const example = left[0]?.example ?? "";
  return files === 1
    ? `${example} is only on the machine.`
    : `${files} files are only on the machine, among them ${example}.`;
}
