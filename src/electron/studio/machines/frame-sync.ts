/**
 * Brings the finished frames of a job back to the shot's folder and says honestly how many are
 * the same on both sides, by checksum.
 *
 * A frame that is here with other contents is a conflict and stays as it is. Only with the
 * person's yes are such files moved to `<folder>_old-<time>` before the machine's copy is
 * fetched; nothing is deleted.
 */
import * as fs from "fs";
import * as path from "path";
import type { GpuMachine } from "../../../shared/gpu-machines";
import type { RemoteRunner } from "../../gpu-machines/ssh";
import { HashLedger } from "./hash-ledger";
import { fetchFiles, localManifest, remoteManifest } from "./remote-files";
import type { RemoteFrame } from "./remote-frames";

const BATCH_FILES = 64;
const BATCH_BYTES = 2 * 1024 ** 3;
/** Left free on this computer, which needs room for more than frames. */
const KEEP_FREE_BYTES = 2 * 1024 ** 3;

export interface SyncProgress {
  /** Frames whose contents are the same on both sides. */
  same: number;
  conflicts: string[];
}

export interface FrameSyncInput {
  run: RemoteRunner;
  machine: GpuMachine;
  /** Folder of the frames on the machine, relative to its base folder. */
  remoteFolder: string;
  /** Absolute folder here, already checked to be inside the film. */
  targetRoot: string;
  /** Where frames in the way go; also absolute and checked. */
  oldFolder: string;
  frames: readonly RemoteFrame[];
  replace: boolean;
  ledgerDir: string;
  signal: AbortSignal;
  onProgress: (progress: SyncProgress) => void;
}

interface Pair {
  frame: RemoteFrame;
  here?: { bytes: number; stamp: string };
}

function batches<T>(items: readonly T[], bytesOf: (item: T) => number): T[][] {
  const result: T[][] = [];
  let bytes = 0;
  for (const item of items) {
    const last = result.at(-1);
    if (!last || last.length >= BATCH_FILES || bytes + bytesOf(item) > BATCH_BYTES) {
      result.push([item]);
      bytes = 0;
    } else last.push(item);
    bytes += bytesOf(item);
  }
  return result;
}

// An editor may save by renaming a replacement even when size and modification time match.
const versionHere = (stat: fs.BigIntStats) => ({
  bytes: stat.isFile() ? Number(stat.size) : -1,
  stamp: `${stat.dev}:${stat.ino}:${stat.mtimeNs}:${stat.ctimeNs}`,
});

async function lookHere(root: string, name: string): Promise<Pair["here"]> {
  try {
    // Anything but a file, such as a link, is in the way like a different frame.
    return versionHere(await fs.promises.lstat(path.join(root, name), { bigint: true }));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

async function requireFreeSpace(folder: string, bytes: number): Promise<void> {
  const stat = await fs.promises.statfs(folder).catch(() => null);
  // Some network drives do not say how much is free.
  if (!stat || stat.blocks === 0) return;
  if (stat.bavail * stat.bsize < bytes + KEEP_FREE_BYTES) {
    throw new Error("This computer has not enough free space for the frames.");
  }
}

/**
 * The frames that are here with the contents the machine has, as far as earlier sums still hold:
 * both files must be the ones those were made of. Reads no contents, so it takes a moment.
 */
export async function stillTheSame(
  input: Pick<FrameSyncInput, "machine" | "remoteFolder" | "targetRoot" | "frames" | "ledgerDir">,
): Promise<Set<string>> {
  const { machine, remoteFolder, targetRoot } = input;
  const ledger = await HashLedger.open(input.ledgerDir, [machine.id, remoteFolder, targetRoot]);
  const same = new Set<string>();
  for (const group of batches(input.frames, () => 0)) {
    const local = await Promise.all(group.map((frame) => lookHere(targetRoot, frame.name)));
    for (const [index, { name, bytes, stamp }] of group.entries()) {
      const here = local[index];
      const there = ledger.get("there", name, bytes, stamp);
      if (here && there && ledger.get("here", name, here.bytes, here.stamp) === there)
        same.add(name);
    }
  }
  return same;
}

/** Copies what is missing and compares what is there. The result also counts earlier frames. */
export async function syncFrames(input: FrameSyncInput): Promise<SyncProgress> {
  const { run, machine, targetRoot, signal } = input;
  const ledger = await HashLedger.open(input.ledgerDir, [
    machine.id,
    input.remoteFolder,
    targetRoot,
  ]);
  const same = new Set<string>();
  const conflicts = new Set<string>();
  const original = new Map<string, string>();
  const missing: RemoteFrame[] = [];
  const unread: Pair[] = [];
  const progress = (): SyncProgress => ({ same: same.size, conflicts: [...conflicts].sort() });

  for (let at = 0; at < input.frames.length; at += BATCH_FILES) {
    const part = input.frames.slice(at, at + BATCH_FILES);
    const pairs = await Promise.all(
      part.map(async (frame) => ({ frame, here: await lookHere(targetRoot, frame.name) })),
    );
    for (const pair of pairs) {
      const { frame, here } = pair;
      if (input.replace && here && here.bytes >= 0) original.set(frame.name, here.stamp);
      if (!here) missing.push(frame);
      else if (here.bytes !== frame.bytes) conflicts.add(frame.name);
      else {
        const there = ledger.get("there", frame.name, frame.bytes, frame.stamp);
        const local = ledger.get("here", frame.name, here.bytes, here.stamp);
        if (!there || !local) unread.push(pair);
        else (there === local ? same : conflicts).add(frame.name);
      }
    }
  }
  input.onProgress(progress());

  const sumsThere = async (frames: readonly RemoteFrame[]): Promise<Map<string, string>> => {
    const sums = new Map<string, string>();
    const unknown: RemoteFrame[] = [];
    for (const frame of frames) {
      const known = ledger.get("there", frame.name, frame.bytes, frame.stamp);
      if (known) sums.set(frame.name, known);
      else unknown.push(frame);
    }
    const read = await remoteManifest(run, machine, {
      folder: input.remoteFolder,
      names: unknown.map((frame) => frame.name),
      signal,
    });
    for (const frame of unknown) {
      const found = read.get(frame.name);
      // Another size means that it was written again since the list was made; next time then.
      if (!found || found.bytes !== frame.bytes) continue;
      const { name, bytes, stamp } = frame;
      ledger.set("there", name, { bytes, stamp, sha256: found.sha256 });
      sums.set(name, found.sha256);
    }
    return sums;
  };

  for (const batch of batches(unread, (pair) => pair.frame.bytes)) {
    const [there, local] = await Promise.all([
      sumsThere(batch.map((pair) => pair.frame)),
      localManifest(targetRoot, { names: batch.map((pair) => pair.frame.name), signal }),
    ]);
    for (const { frame, here } of batch) {
      const found = local.get(frame.name);
      const sum = there.get(frame.name);
      if (!found || !here || !sum) continue;
      ledger.set("here", frame.name, { ...here, sha256: found.sha256 });
      (found.sha256 === sum ? same : conflicts).add(frame.name);
    }
    await ledger.save();
    input.onProgress(progress());
  }

  const fetch = async (frames: readonly RemoteFrame[]) => {
    for (const batch of batches(frames, (frame) => frame.bytes)) {
      const sums = await sumsThere(batch);
      const files = batch.flatMap(({ name, bytes }) => {
        const sha256 = sums.get(name);
        return sha256 ? [{ path: name, bytes, sha256 }] : [];
      });
      if (files.length === 0) continue;
      await fs.promises.mkdir(targetRoot, { recursive: true });
      await requireFreeSpace(
        targetRoot,
        files.reduce((sum, file) => sum + file.bytes, 0),
      );
      const inTheWay = files.map((file) => file.path).filter((name) => conflicts.has(name));
      const moved: string[] = [];
      try {
        await moveAside(targetRoot, input.oldFolder, inTheWay, moved, original);
        const ready = files.filter(({ path }) => !conflicts.has(path) || moved.includes(path));
        if (!ready.length) continue;
        await fetchFiles(run, machine, {
          folder: input.remoteFolder,
          files: ready,
          targetRoot,
          signal,
          onFile: (name, version) => {
            // A whole batch can take minutes. Never attach a downloaded checksum to a
            // different file found at this name after the rest of the batch arrived.
            const sha256 = sums.get(name);
            if (!sha256) return;
            ledger.set("here", name, { ...versionHere(version), sha256 });
            conflicts.delete(name);
            same.add(name);
            input.onProgress(progress());
          },
        });
      } finally {
        await putBack(targetRoot, input.oldFolder, moved);
        await ledger.save();
      }
      input.onProgress(progress());
    }
  };

  await fetch(missing);
  if (input.replace) await fetch(input.frames.filter((frame) => conflicts.has(frame.name)));
  // A transfer can take long enough for an existing frame to change too. Check every
  // match, including cached sums, without rereading the contents or replacing late edits.
  const counted = same.size;
  for (const group of batches([...same], () => 0)) {
    signal.throwIfAborted();
    const files = await Promise.all(group.map((name) => lookHere(targetRoot, name)));
    for (const [index, name] of group.entries()) {
      const here = files[index];
      if (here && ledger.get("here", name, here.bytes, here.stamp)) continue;
      same.delete(name);
      if (here) conflicts.add(name);
    }
  }
  if (same.size !== counted) input.onProgress(progress());
  return progress();
}

/** Fills `moved` as it goes, so that a failure half way can be undone. */
async function moveAside(
  root: string,
  oldFolder: string,
  names: string[],
  moved: string[],
  original: ReadonlyMap<string, string>,
): Promise<void> {
  if (names.length > 0) await fs.promises.mkdir(oldFolder, { recursive: true });
  for (const name of names) {
    if (await lookHere(oldFolder, name)) continue;
    const here = await lookHere(root, name);
    if (!here || here.stamp !== original.get(name)) continue;
    await fs.promises.rename(path.join(root, name), path.join(oldFolder, name));
    moved.push(name);
  }
}

/** A frame whose new copy did not arrive returns to its place. */
async function putBack(root: string, oldFolder: string, names: string[]): Promise<void> {
  for (const name of names) {
    if (await lookHere(root, name)) continue;
    await fs.promises.rename(path.join(oldFolder, name), path.join(root, name));
  }
  // Only when it is empty; otherwise this fails, as it should.
  if (names.length > 0) await fs.promises.rmdir(oldFolder).catch(() => undefined);
}
