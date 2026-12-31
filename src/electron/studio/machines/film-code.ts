/**
 * The code and text files of a film. They go along with a render, so that a machine draws the
 * scene as it is here now and not the one it was sent yesterday.
 */
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { STUDIO_LIMITS } from "../../../shared/studio";
import { walkFolders, type WalkedFolder } from "../films/folder-walk";
import { isSequence, parseFrameName } from "../films/frame-names";
import { inBatches } from "../films/frame-scan";
import { copyableName, mayHoldKeys } from "./remote-files";

const PROGRAM =
  /\.(?:pyi?|sh|bash|[cm]?js|ts|glsl|osl|frag|vert|geom|comp|metal|wgsl|c|h|cc|[ch]pp|cu|cmake|mk)$|^(?:(?:gnu)?makefile|justfile|dockerfile|pipfile)$/i;
const TEXT = /\.(?:jsonl?|toml|ya?ml|txt|md|[ct]sv|cfg|conf|ini)$/i;
/** What a render writes beside each frame, such as `0001.json` with the time it took. */
const RECORD = /\.(?:jsonl?|txt|[ct]sv)$/i;
const CACHE = /^(?:caches?|blendcache_.*)$/i;

const MAX_DEPTH = 16;
const MAX_FOLDERS = 20_000;
const LOOK_MS = 20_000;
const STAT_BATCH = 16;

export interface FilmCode {
  /** Relative to the film's folder, with forward slashes. */
  files: string[];
  bytes: number;
  /** Code that stays here: too large, too deep, a link, or a name that says it holds keys. */
  leftOut: string[];
}

/** Tells the text files of single frames from the film's own, by the frames in the same folder. */
function frameRecords({ sequences }: WalkedFolder["names"]): (file: string) => boolean {
  const drawn = sequences.filter(isSequence);
  if (drawn.length === 0) return () => false;
  return (file) => {
    const frame = RECORD.test(file) && parseFrameName(file.replace(RECORD, ".png"));
    return (
      frame !== false &&
      frame !== null &&
      drawn.some(({ prefix, frames }) => prefix === frame.prefix && frames.has(frame.number))
    );
  };
}

const NAME_THEM = `Turn off "Send the film's code" and name the files the render needs.`;

export async function collectFilmCode(
  root: string,
  input: {
    /**
     * Folders of finished frames, relative to the film's folder. Only programs count as code in
     * them: text beside frames is what a render wrote.
     */
    frameFolders: readonly string[];
    /** Files it refuses stay here. */
    mayRead?: (absolutePath: string) => boolean;
    now: () => number;
    signal?: AbortSignal;
  },
): Promise<FilmCode> {
  const { now, signal, mayRead } = input;
  const frames = new Set(
    input.frameFolders.map((folder) => path.posix.normalize(folder).normalize("NFC")),
  );
  const isFrames = (parts: readonly string[]) =>
    parts.some((_, at) =>
      frames.has(
        parts
          .slice(0, at + 1)
          .join("/")
          .normalize("NFC"),
      ),
    );
  const tooLarge = () =>
    new Error(`The film's folder is too large to look through for its code. ${NAME_THEM}`);
  const until = now() + LOOK_MS;
  const found: string[] = [];
  const leftOut: string[] = [];
  const complete = await walkFolders(
    root,
    {
      maxDepth: MAX_DEPTH,
      maxFolders: MAX_FOLDERS,
      until,
      now,
      signal,
      keep: (name) => !name.startsWith(".") && (PROGRAM.test(name) || TEXT.test(name)),
    },
    ({ parts, names }) => {
      if (parts.length > 0 && CACHE.test(parts[parts.length - 1])) return false;
      // A Python environment, whatever its folder is called.
      if (names.files.includes("pyvenv.cfg") || names.folders.includes("conda-meta")) return false;
      if (parts.length === MAX_DEPTH) {
        leftOut.push(...names.folders.map((name) => [...parts, name].join("/")));
      }
      const inFrames = isFrames(parts);
      if (names.truncated && !inFrames) throw tooLarge();
      const isRecord = frameRecords(names);
      for (const file of names.files) {
        if (inFrames ? !PROGRAM.test(file) : isRecord(file)) continue;
        const name = copyableName([...parts, file].join("/"));
        if (!name || [...parts, file].some(mayHoldKeys)) leftOut.push([...parts, file].join("/"));
        else if (!mayRead || mayRead(path.join(root, name))) found.push(name);
      }
    },
  );
  if (!complete) throw tooLarge();
  const files: string[] = [];
  let bytes = 0;
  // On a drive in the network each look takes a while.
  await inBatches(found, STAT_BATCH, signal, async (name) => {
    if (now() >= until) throw tooLarge();
    const stat = await fs.lstat(path.join(root, name)).catch(() => null);
    if (!stat) return;
    if (!stat.isFile() || stat.size > STUDIO_LIMITS.codeFileBytes) {
      leftOut.push(name);
      return;
    }
    files.push(name);
    bytes += stat.size;
    if (files.length > STUDIO_LIMITS.codeFiles || bytes > STUDIO_LIMITS.codeBytes) {
      const limit =
        files.length > STUDIO_LIMITS.codeFiles
          ? `${STUDIO_LIMITS.codeFiles.toLocaleString("en-US")} code and text files`
          : `${STUDIO_LIMITS.codeBytes / 1_000_000} MB of code and text files`;
      throw new Error(`The film's folder holds more than ${limit}. ${NAME_THEM}`);
    }
  });
  return { files: files.sort(), bytes, leftOut: leftOut.sort() };
}
