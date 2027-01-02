/**
 * Which files of a film are only on a machine. Asked before a rented machine is ended, because
 * its disk is erased: a cache, a second picture of a frame in a folder of its own or an agent's
 * edit is lost with it, whatever the jobs say.
 */
import { createHash } from "crypto";
import * as fs from "fs";
import * as path from "path";
import type { GpuMachine } from "../../../shared/gpu-machines";
import type { RemoteRunner } from "../../gpu-machines/ssh";
import { safeEntryPath } from "../../gpu-machines/transfer";
import { parseFrameName } from "../films/frame-names";
import { localManifest, remoteManifest, remoteSizes, type RemoteFolder } from "./remote-files";

/** Limit one request, never the number of files verified before deleting a machine's disk. */
const BATCH_BYTES = 2 * 1024 ** 3;
const BATCH_FILES = 5_000;
/** Logs, locks, older versions Blender keeps, and what a program was still writing. */
export const UNIMPORTANT =
  /^[.~]|\.(?:log|lock|pyc|blend\d+)$|\.(?:tmp|temp|part|partial)(?:\.[A-Za-z0-9]+)?$/i;

export interface FilesLeft {
  files: number;
  /** One of them, for the person to recognise. */
  example: string;
  /** Changes even if a different set of files has the same count and first example. */
  version: string;
}

export async function filesOnlyThere(
  run: RemoteRunner,
  machine: GpuMachine,
  input: RemoteFolder & {
    /** The film's folder here. */
    root: string;
    /** Files a render job already answers for, relative to the folder. */
    counted: ReadonlySet<string>;
    includeLogs?: boolean;
    signal: AbortSignal;
  },
): Promise<FilesLeft | null> {
  const { root, counted, signal } = input;
  const place = { folder: input.folder, relativeTo: input.relativeTo, signal };
  const sizes = await remoteSizes(run, machine, place);
  // Without the film's folder everything would seem to be lost, or nothing.
  await fs.promises.access(root);
  const left = new Map<string, string>();
  const compare = async (names: string[]) => {
    const [there, local] = await Promise.all([
      remoteManifest(run, machine, { ...place, names }),
      localManifest(root, { names, signal }),
    ]);
    for (const name of names) {
      const theirs = there.get(name);
      const ours = local.get(name);
      if (!theirs || !ours) throw new Error(`${name} could not be compared on both sides.`);
      if (ours.sha256 !== theirs.sha256) left.set(name, theirs.sha256);
    }
  };
  let alike: string[] = [];
  let batchBytes = 0;
  for (const [name, { bytes, stamp }] of sizes) {
    if (signal.aborted) throw new Error("Cancelled.");
    if (counted.has(name)) continue;
    const base = path.posix.basename(name);
    // Only a render job can identify the finished frame next to its temporary copy.
    // Elsewhere even _0001.exr may be the only copy of a project output.
    if (/^_\d{1,8}\./.test(base) && parseFrameName(base.slice(1))) {
      const original = path.posix.join(path.posix.dirname(name), base.slice(1));
      if (counted.has(original) && (sizes.get(original)?.bytes ?? 0) > 0) continue;
    }
    if (
      UNIMPORTANT.test(base) &&
      !(input.includeLogs && /\.log$/i.test(base) && !/^[.~]/.test(base))
    )
      continue;
    // A name that can't exist on this computer can't have been copied either.
    const here = safeEntryPath(name)
      ? await fs.promises.lstat(path.join(root, name)).catch(() => null)
      : null;
    if (!here?.isFile() || here.size !== bytes) {
      left.set(name, `${bytes}:${stamp}`);
      continue;
    }
    if (alike.length && (alike.length >= BATCH_FILES || batchBytes + bytes > BATCH_BYTES)) {
      await compare(alike);
      alike = [];
      batchBytes = 0;
    }
    alike.push(name);
    batchBytes += bytes;
  }
  if (alike.length) await compare(alike);
  if (left.size === 0) return null;
  const names = [...left.keys()].sort();
  const version = createHash("sha256");
  for (const name of names) version.update(JSON.stringify([name, left.get(name)]));
  return { files: left.size, example: names[0].slice(0, 200), version: version.digest("hex") };
}
