/** Finds finished videos in a film's folder, so that they can be put up for review. */
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { isSequence } from "./frame-names";
import { walkFolders } from "./folder-walk";

const MAX_DEPTH = 4;
const MAX_FOLDERS = 4_000;
const WALK_MS = 3_000;
const MAX_CANDIDATES = 2_000;
const MAX_FOUND = 60;
const STAT_BATCH = 16;

const VIDEO = /\.(?:mp4|m4v|mov|webm|mkv)$/i;
const PICTURE = /\.(?:exr|png|jpe?g|tiff?|webp|dpx|gif)$/i;
/** Names encoders and scripts use until a video is complete. */
const UNFINISHED = /^[._~]|\.(?:tmp|temp|part|partial)\./i;

export function isCutFile(name: string): boolean {
  return VIDEO.test(name) || PICTURE.test(name);
}

export interface DetectedCut {
  absolute: string;
  bytes: number;
  modifiedAt: number;
}

/** The newest videos of the folder, newest first. */
export async function detectCuts(input: {
  root: string;
  now: () => number;
  signal?: AbortSignal;
}): Promise<DetectedCut[]> {
  const { root, now, signal } = input;
  const candidates: string[] = [];
  await walkFolders(
    root,
    {
      maxDepth: MAX_DEPTH,
      maxFolders: MAX_FOLDERS,
      until: now() + WALK_MS,
      now,
      signal,
      keep: (name) => VIDEO.test(name) && !UNFINISHED.test(name),
    },
    ({ absolute, parts, names }) => {
      // Videos beside the frames of a shot are parts and tests. The film's own folder may hold
      // a few numbered pictures next to the finished film.
      if (parts.length > 0 && names.sequences.some(isSequence)) return;
      for (const name of names.files) {
        if (candidates.length < MAX_CANDIDATES) candidates.push(path.join(absolute, name));
      }
    },
  );

  const found: DetectedCut[] = [];
  for (let start = 0; start < candidates.length; start += STAT_BATCH) {
    signal?.throwIfAborted();
    await Promise.all(
      candidates.slice(start, start + STAT_BATCH).map(async (absolute) => {
        const stats = await fs.lstat(absolute).catch(() => null);
        if (!stats?.isFile() || stats.size === 0) return;
        found.push({ absolute, bytes: stats.size, modifiedAt: Math.round(stats.mtimeMs) });
      }),
    );
  }
  return found.sort((a, b) => b.modifiedAt - a.modifiedAt).slice(0, MAX_FOUND);
}
