/**
 * What a job wrote on the machine that nobody brings here: volumes, tables, pictures in another
 * folder. Only the numbered pictures of its own folder come back by themselves, so without a word
 * the rest is lost with a rented machine.
 */
import * as fs from "fs";
import * as path from "path";
import type { GpuMachine } from "../../../shared/gpu-machines";
import { remoteScript, type RemoteRunner } from "../../gpu-machines/ssh";
import { safeEntryPath } from "../../gpu-machines/transfer";
import { parseFrameName } from "../films/frame-names";
import { UNIMPORTANT } from "./left-behind";
import { remoteSizes, type RemoteFolder } from "./remote-files";
import { modifiedSeconds } from "./remote-stat";

const CLOCK_TIMEOUT_MS = 15_000;

export interface JobResults {
  files: number;
  bytes: number;
  /** The biggest one, relative to the project's folder. */
  example: string;
  /** Jobs that ran beside this one and can have written some of them. */
  beside?: Array<{ name: string; seatId: string | null }>;
}

/** A job that left files unnamed, and how many seconds ago they were written. */
export interface HeldBack {
  name: string;
  seatId: string | null;
  fromAgo: number;
  toAgo: number;
}

/** What `told` keeps of a file: the same file is news again when it was written again. */
const keyOf = (name: string, stamp: string) => `${name}\0${stamp}`;

export async function resultsOnlyThere(
  run: RemoteRunner,
  machine: GpuMachine,
  input: RemoteFolder & {
    /** The project's folder here. */
    root: string;
    /** How long ago the job began; the two clocks need not agree. Left out when nothing of it ran. */
    startedAgoSeconds?: number;
    /** Folders whose numbered pictures are brought back, relative to the project's folder. */
    frameFolders: ReadonlySet<string>;
    /** Files that an earlier notice named. Jobs at the same time share the folder. */
    told: ReadonlySet<string>;
    /** How long ago the first of the jobs began that still run here. Later files can be theirs. */
    othersStartedAgoSeconds?: number;
    /** Jobs that ended before and left files to a later notice. Theirs are looked for as well. */
    heldBack: readonly HeldBack[];
    signal: AbortSignal;
  },
): Promise<{ left?: JobResults; keys: string[]; held: boolean }> {
  const { root, signal, startedAgoSeconds, othersStartedAgoSeconds, frameFolders, told } = input;
  const place = { folder: input.folder, relativeTo: input.relativeTo, signal };
  const clock = await run(machine, remoteScript("date +%s"), {
    timeoutMs: CLOCK_TIMEOUT_MS,
    signal,
  });
  const now = Number(clock.stdout.trim());
  if (clock.exitCode !== 0 || !now) throw new Error(`${machine.name} did not tell its time.`);
  const since = startedAgoSeconds === undefined ? Infinity : now - startedAgoSeconds;
  const shared = othersStartedAgoSeconds === undefined ? Infinity : now - othersStartedAgoSeconds;
  const beside = new Set<HeldBack>();
  let held = false;
  const found: JobResults = { files: 0, bytes: 0, example: "" };
  const keys: string[] = [];
  let biggest = -1;
  for (const [name, { bytes, stamp }] of await remoteSizes(run, machine, place)) {
    const written = modifiedSeconds(stamp);
    // The clock gives whole seconds, so what was written just now can look a second newer.
    const earlier = input.heldBack.filter(
      (job) => written >= now - job.fromAgo && written <= now - job.toAgo + 1,
    );
    if ((written < since && earlier.length === 0) || told.has(keyOf(name, stamp))) continue;
    const base = path.posix.basename(name);
    if (UNIMPORTANT.test(base)) continue;
    const isPicture = parseFrameName(base) ?? parseFrameName(base.replace(/^_/, ""));
    if (isPicture && frameFolders.has(path.posix.dirname(name))) continue;
    // A job that only touched a file it was sent leaves nothing behind.
    const here = safeEntryPath(name)
      ? await fs.promises.lstat(path.join(root, name)).catch(() => null)
      : null;
    if (here?.isFile() && here.size === bytes && here.mtimeMs / 1000 >= written) {
      continue;
    }
    if (written >= shared) {
      held = true;
      continue;
    }
    for (const job of earlier) beside.add(job);
    keys.push(keyOf(name, stamp));
    found.files += 1;
    found.bytes += bytes;
    if (bytes > biggest) {
      biggest = bytes;
      found.example = name.slice(0, 200);
    }
  }
  if (beside.size > 0) found.beside = [...beside].map(({ name, seatId }) => ({ name, seatId }));
  return {
    ...(found.files > 0 ? { left: found } : {}),
    keys,
    held,
  };
}
