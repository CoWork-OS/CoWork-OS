/**
 * Lists the versions of an image in a workspace: files named like it with a `-vN` suffix, in
 * its own folder and in the workspace folder (where generated images are saved). Names only;
 * nothing outside the workspace is listed, and links are not followed.
 */
import * as fs from "fs/promises";
import * as path from "path";
import { imageVersionOf, MAX_IMAGE_VERSIONS, type ImageVersion } from "../../shared/image-versions";

function isInside(child: string, parent: string): boolean {
  const relative = path.relative(parent, child);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

export async function listImageVersions(
  filePath: string,
  workspacePath: string,
): Promise<ImageVersion[]> {
  const root = await fs.realpath(path.resolve(workspacePath));
  const requested = path.resolve(root, filePath);
  let real: string;
  try {
    real = await fs.realpath(requested);
  } catch {
    return [];
  }
  if (!isInside(real, root)) throw new Error("The image is outside the workspace");
  const own = imageVersionOf(path.basename(real));
  if (!own) return [];

  const found = new Map<string, ImageVersion>();
  for (const folder of new Set([path.dirname(real), root])) {
    let names: string[];
    try {
      names = await fs.readdir(folder);
    } catch {
      continue;
    }
    for (const name of names) {
      const parsed = imageVersionOf(name);
      if (!parsed || parsed.stem !== own.stem) continue;
      const full = path.join(folder, name);
      try {
        const stats = await fs.lstat(full);
        if (!stats.isFile()) continue;
      } catch {
        continue;
      }
      // One file per version number: the one next to the image wins.
      const key = String(parsed.version);
      if (!found.has(key) || folder === path.dirname(real))
        found.set(key, { path: full, name, version: parsed.version });
    }
  }
  return [...found.values()].sort((a, b) => a.version - b.version).slice(-MAX_IMAGE_VERSIONS);
}
