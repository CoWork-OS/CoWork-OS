/** Finds shots in a folder that already exists: folders of numbered frames. */
import {
  isShotCode,
  STUDIO_LIMITS,
  type StudioDetectedShot,
  type StudioShot,
} from "../../../shared/studio";
import { createLogger } from "../../utils/logger";
import { isSequence, sequenceRange, type FrameSequence } from "./frame-names";
import type { FrameFolders } from "./frame-scan";
import { walkFolders } from "./folder-walk";

const logger = createLogger("StudioFilms");

const MAX_DEPTH = 5;
const MAX_FOLDERS = 4_000;
const WALK_MS = 3_000;
/** For the sizes and dates of the frames that were found. */
const MEASURE_MS = 3_000;
const MEASURED_AT_ONCE = 3;
const CODE_LENGTH = 24;
/** Where frames go that a machine's newer ones replaced. They are kept, but are no shot. */
const REPLACED_FRAMES = /_old-\d/;

/** `s2` before `s10`. */
const byName = new Intl.Collator("en", { numeric: true });

interface Found {
  absolute: string;
  parts: string[];
  sequence: FrameSequence;
}

/** Folders of frames that lie side by side. */
interface Render {
  folder: string;
  shots: Array<{ shot: StudioDetectedShot; parts: string[] }>;
  frames: number;
  newest: number;
}

export interface DetectShotsInput {
  root: string;
  folders: Pick<FrameFolders, "read">;
  /** Shots the film already has; their folders are not offered again. */
  existing: ReadonlyArray<Pick<StudioShot, "code" | "framesDir">>;
  now: () => number;
  signal?: AbortSignal;
}

export async function detectShots(input: DetectShotsInput): Promise<StudioDetectedShot[]> {
  const { root, folders, now, signal } = input;
  const used = new Set(input.existing.map((shot) => shot.framesDir));
  const found: Found[] = [];
  const complete = await walkFolders(
    root,
    { maxDepth: MAX_DEPTH, maxFolders: MAX_FOLDERS, until: now() + WALK_MS, now, signal },
    ({ absolute, parts, names }) => {
      if (REPLACED_FRAMES.test(parts.at(-1) ?? "")) return;
      const sequence = names.sequences.find(isSequence);
      if (sequence && !used.has(parts.join("/") || ".")) found.push({ absolute, parts, sequence });
    },
  );
  if (!complete) logger.info("The search for shots reached its limit; some folders are left out.");

  const until = now() + MEASURE_MS;
  const shots: Render["shots"] = [];
  const rest = found.values();
  await Promise.all(
    Array.from({ length: MEASURED_AT_ONCE }, async () => {
      for (const item of rest) {
        signal?.throwIfAborted();
        shots.push({ shot: await describe(item, folders, now() < until), parts: item.parts });
      }
    }),
  );

  // The newest render first, and the shots of one render in the order of the film.
  const renders = new Map<string, Render>();
  for (const item of shots) {
    const folder = item.parts.slice(0, -1).join("/");
    const render = renders.get(folder) ?? { folder, shots: [], frames: 0, newest: 0 };
    renders.set(folder, render);
    render.shots.push(item);
    render.frames += item.shot.frames;
    render.newest = Math.max(render.newest, item.shot.modifiedAt);
  }
  const byDate = [...renders.values()].sort(
    (a, b) => b.newest - a.newest || byName.compare(a.folder, b.folder),
  );
  for (const render of byDate) {
    render.shots.sort((a, b) => byName.compare(a.shot.framesDir, b.shot.framesDir));
  }
  giveCodes(byDate, new Set(input.existing.map((shot) => shot.code.toLowerCase())));
  return byDate
    .flatMap((render) => render.shots.map(({ shot }) => shot))
    .slice(0, STUDIO_LIMITS.shotsPerFilm);
}

/**
 * The same shots often lie there several times, as `kareler/s1` and `dikey/s1`. The render with
 * the most frames keeps the short codes; in another one all shots get the longer form, so that a
 * render never mixes both.
 */
function giveCodes(renders: readonly Render[], taken: Set<string>): void {
  for (const render of renders.toSorted((a, b) => b.frames - a.frames)) {
    const short = render.shots.map(({ parts }) => suggestShotCode(parts.slice(-1), taken));
    const free =
      new Set(short).size === short.length &&
      render.shots.every(({ parts }, index) => short[index] === codePart(parts.at(-1) ?? ""));
    for (const { shot, parts } of render.shots) {
      shot.code = suggestShotCode(parts, taken, free ? 1 : 2);
      taken.add(shot.code.toLowerCase());
    }
  }
}

async function describe(
  { absolute, parts, sequence }: Found,
  folders: Pick<FrameFolders, "read">,
  measure: boolean,
): Promise<StudioDetectedShot> {
  const { first, last } = sequenceRange(sequence);
  const shot: StudioDetectedShot = {
    framesDir: parts.join("/") || ".",
    code: "",
    frameStart: first,
    frameEnd: last,
    frames: sequence.frames.size,
    extension: sequence.extension,
    modifiedAt: 0,
  };
  if (!measure) return shot;
  try {
    const reading = await folders.read(absolute, 10_000);
    const measured = reading.sequences.find(
      ({ prefix, extension }) => prefix === sequence.prefix && extension === sequence.extension,
    );
    if (!measured) return shot;
    // Empty files are frames a worker only claimed: they tell the range, but are not finished.
    shot.frames = 0;
    for (const frame of measured.frames.values()) {
      if (frame.size === 0) continue;
      shot.frames += 1;
      shot.modifiedAt = Math.max(shot.modifiedAt, Math.round(frame.mtimeMs));
    }
  } catch (error) {
    logger.debug("Frames of a found folder could not be read:", error);
  }
  return shot;
}

/** `s1`, or `kareler-s1` when `s1` is taken. Unique among `taken`. */
export function suggestShotCode(
  parts: readonly string[],
  taken: { has(code: string): boolean },
  /** How many folder names the code has at least, when there are as many. */
  atLeast = 1,
): string {
  const names = parts.map(codePart).filter(Boolean);
  const free = (code: string) => isShotCode(code) && !taken.has(code.toLowerCase());
  for (
    let count = Math.min(atLeast, names.length);
    count > 0 && count <= names.length;
    count += 1
  ) {
    const code = fitCode(names.slice(-count).join("-"));
    // A folder named with a bare number says little without the folder around it.
    if (count === 1 && names.length > 1 && /^\d+$/.test(code)) continue;
    if (free(code)) return code;
  }
  const base = fitCode(names.at(-1) ?? "shot") || "shot";
  if (free(base)) return base;
  for (let number = 2; ; number += 1) {
    const ending = `-${number}`;
    const code = `${base.slice(0, CODE_LENGTH - ending.length)}${ending}`;
    if (free(code)) return code;
  }
}

/** The end of a long name tells more than its beginning: that is where the shot stands. */
function fitCode(code: string): string {
  return code.slice(-CODE_LENGTH).replace(/^[^A-Za-z0-9]+/, "");
}

function codePart(name: string): string {
  return name
    .replaceAll("ı", "i")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/[^A-Za-z0-9_-]+/g, "-")
    .replace(/^[^A-Za-z0-9]+|[-_]+$/g, "");
}
