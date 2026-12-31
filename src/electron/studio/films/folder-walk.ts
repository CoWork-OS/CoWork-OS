/** Walks a film's folder within fixed limits, wide before deep, and never follows links. */
import { setImmediate as nextTurn } from "node:timers/promises";
import * as path from "node:path";
import { readFolderNames, type FolderNames } from "./frame-scan";

const SKIPPED = new Set(["node_modules", "__pycache__", "venv", "site-packages"]);

export interface FolderWalkOptions {
  maxDepth: number;
  maxFolders: number;
  /** In the same clock as `now`. */
  until: number;
  now: () => number;
  signal?: AbortSignal;
  keep?: (name: string) => boolean;
}

export interface WalkedFolder {
  absolute: string;
  /** Names from the film's folder down; empty for the folder itself. */
  parts: string[];
  names: FolderNames;
}

/**
 * Calls `visit` for each folder; its answer false leaves out what is below that folder. False
 * when a limit ended the walk before the end.
 */
export async function walkFolders(
  root: string,
  options: FolderWalkOptions,
  visit: (folder: WalkedFolder) => void | false,
): Promise<boolean> {
  let level: string[][] = [[]];
  let seen = 0;
  for (let depth = 0; depth <= options.maxDepth && level.length > 0; depth += 1) {
    const below: string[][] = [];
    for (const parts of level) {
      options.signal?.throwIfAborted();
      if (seen >= options.maxFolders || options.now() >= options.until) return false;
      seen += 1;
      // Small folders answer so fast that nothing else in the app would get a turn.
      if (seen % 50 === 0) await nextTurn();
      const absolute = path.join(root, ...parts);
      let names: FolderNames;
      try {
        names = await readFolderNames(absolute, { signal: options.signal, keep: options.keep });
      } catch (error) {
        if (options.signal?.aborted || depth === 0) throw error;
        // Another program removed it, or it is not readable; the rest of the film still counts.
        continue;
      }
      if (visit({ absolute, parts, names }) === false) continue;
      for (const name of names.folders.sort()) {
        if (!name.startsWith(".") && !SKIPPED.has(name)) below.push([...parts, name]);
      }
    }
    level = below;
  }
  return true;
}
