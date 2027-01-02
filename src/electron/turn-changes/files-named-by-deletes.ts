/**
 * Which files a command is about to delete, so that Undo can keep a copy of each.
 *
 * Only a guess from the command's text: an `rm` that a script runs by itself is not seen, and the
 * shell may be in another folder. The caller looks afterwards which files are really gone.
 */
import type { Stats } from "node:fs";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { isScratchOutputPath } from "../../shared/scratch-paths";
import { MAX_SNAPSHOT_BYTES } from "../annotations/revision-snapshots";
import { placesNamedByDeletes } from "../agent/runtime/ordinary-deletes";
import {
  canonicalizeAccessPath,
  findCredentialStore,
  isProtectedFilesystemPath,
  isProtectedWorkspacePath,
} from "../security/access-profile-paths";
import { isPathInside, isPathStrictlyInside } from "../utils/path-containment";
import { isSecretLikePath } from "./turn-change-journal";

/**
 * A place with more than this is left out as a whole, such as a build folder or a film's frames:
 * the program waits while the copies are made, and they stay on the disk for 30 days.
 */
export const MAX_DELETED_FILES = 500;
export const MAX_DELETED_BYTES = 50 * 1024 * 1024;
const MAX_LOOKS = 20_000;
const MAX_LOOK_MS = 2_000;

/** A place holds more than is kept. */
class TooMuch extends Error {}

/** Whether a copy is made of such a file when it changes. */
export const isKept = (file: string, stat: Stats): boolean =>
  stat.size <= MAX_SNAPSHOT_BYTES && !isSecretLikePath(file);

/** The files, as full paths spelled like `workspace`, with what the disk says of each. */
export async function filesNamedByDeletes(
  command: string,
  workspace: string,
): Promise<Map<string, Stats>> {
  const found = new Map<string, Stats>();
  const places = placesNamedByDeletes(command, workspace);
  if (places.length === 0) return found;
  const root = canonicalizeAccessPath(workspace);
  const until = Date.now() + MAX_LOOK_MS;
  let looks = 0;
  let bytes = 0;
  const isOver = () => {
    looks += 1;
    return looks > MAX_LOOKS || Date.now() > until;
  };

  /** `real` is the same place without links, and is in the workspace. */
  const collect = async (place: string, real: string, into: Map<string, Stats>): Promise<void> => {
    if (isOver()) throw new TooMuch();
    const stat = await fs.lstat(place).catch(() => undefined);
    // `rm` deletes a link itself, never what it leads to.
    if (!stat || !(stat.isFile() || stat.isDirectory())) return;
    if (isProtectedFilesystemPath(real) || isProtectedWorkspacePath(workspace, real)) return;
    const shown = path.relative(root, real);
    if (stat.isDirectory()) {
      // Undo leaves out what is in such a folder, whatever its name.
      if (isScratchOutputPath(path.join(shown, "any"))) return;
      for (const name of await fs.readdir(place).catch(() => [])) {
        await collect(path.join(place, name), path.join(real, name), into);
      }
      return;
    }
    if (isScratchOutputPath(shown) || findCredentialStore(place, real)) return;
    into.set(place, stat);
    if (isKept(place, stat)) bytes += stat.size;
    if (found.size + into.size > MAX_DELETED_FILES || bytes > MAX_DELETED_BYTES) {
      throw new TooMuch();
    }
  };

  const collectPlace = async (named: string, into: Map<string, Stats>): Promise<void> => {
    // With a slash at its end, a link stands for the folder it leads to.
    const given = named.replace(/(?<=.)\/+$/, "");
    const parent = canonicalizeAccessPath(path.dirname(given));
    const real = path.join(parent, path.basename(given));
    if (!isPathInside(root, parent)) return;
    const place = isPathStrictlyInside(workspace, given)
      ? given
      : path.join(workspace, path.relative(root, real));
    await collect(place, real, into);
  };

  for (const place of places) {
    const own = new Map<string, Stats>();
    const before = bytes;
    try {
      await collectPlace(place, own);
      if (/[*?[]/.test(place)) {
        for await (const match of fs.glob(place, { exclude: isOver })) {
          await collectPlace(match, own);
        }
        // The search may have been cut short.
        if (isOver()) throw new TooMuch();
      }
    } catch (error) {
      if (!(error instanceof TooMuch)) throw error;
      bytes = before;
      continue;
    }
    for (const [file, stat] of own) found.set(file, stat);
  }
  return found;
}
