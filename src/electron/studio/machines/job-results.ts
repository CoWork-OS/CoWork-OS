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
}

/** What `told` keeps of a file: the same file is news again when it was written again. */
const keyOf = (name: string, stamp: string) => `${name}\0${stamp}`;

export async function resultsOnlyThere(
  run: RemoteRunner,
  machine: GpuMachine,
  input: RemoteFolder & {
    /** The project's folder here. */
    root: string;
    /** How long ago the job began; the two clocks need not agree. */
    startedAgoSeconds: number;
    /** Folders whose numbered pictures are brought back, relative to the project's folder. */
    frameFolders: ReadonlySet<string>;
    /** Files that an earlier notice named. Jobs at the same time share the folder. */
    told: ReadonlySet<string>;
    signal: AbortSignal;
  },
): Promise<{ left: JobResults; keys: string[] } | null> {
  const { root, signal, startedAgoSeconds, frameFolders, told } = input;
  const place = { folder: input.folder, relativeTo: input.relativeTo, signal };
  const clock = await run(machine, remoteScript("date +%s"), {
    timeoutMs: CLOCK_TIMEOUT_MS,
    signal,
  });
  const now = Number(clock.stdout.trim());
  if (clock.exitCode !== 0 || !now) throw new Error(`${machine.name} did not tell its time.`);
  const since = now - startedAgoSeconds;
  const found: JobResults = { files: 0, bytes: 0, example: "" };
  const keys: string[] = [];
  let biggest = -1;
  for (const [name, { bytes, stamp }] of await remoteSizes(run, machine, place)) {
    if (modifiedSeconds(stamp) < since || told.has(keyOf(name, stamp))) continue;
    const base = path.posix.basename(name);
    if (UNIMPORTANT.test(base)) continue;
    const isPicture = parseFrameName(base) ?? parseFrameName(base.replace(/^_/, ""));
    if (isPicture && frameFolders.has(path.posix.dirname(name))) continue;
    // A job that only touched a file it was sent leaves nothing behind.
    const here = safeEntryPath(name)
      ? await fs.promises.lstat(path.join(root, name)).catch(() => null)
      : null;
    if (here?.isFile() && here.size === bytes && here.mtimeMs / 1000 >= modifiedSeconds(stamp)) {
      continue;
    }
    keys.push(keyOf(name, stamp));
    found.files += 1;
    found.bytes += bytes;
    if (bytes > biggest) {
      biggest = bytes;
      found.example = name.slice(0, 200);
    }
  }
  return found.files > 0 ? { left: found, keys } : null;
}
