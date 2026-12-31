import { createHash } from "crypto";
import * as fs from "fs/promises";
import * as os from "os";
import * as path from "path";
import { fileVersionOf, type VersionFacts } from "../utils/file-version";

export const PREVIEW_CACHE_DIR = path.join(os.tmpdir(), "cowork-preview-cache");

const running = new Map<string, Promise<string>>();

/**
 * Path of a cached copy of a file in a format the app can show, made by the first of `attempts`
 * that succeeds. A copy is made once per path and version of the file, and opening the same file
 * again while it is being made waits for it. Throws the last error when no attempt succeeds.
 */
export async function cachedPreviewCopy({
  filePath,
  stats,
  extension,
  attempts,
  cacheDir = PREVIEW_CACHE_DIR,
}: {
  filePath: string;
  stats: VersionFacts;
  /** Of the copy, for example ".mp4". */
  extension: string;
  attempts: Array<(outputPath: string) => Promise<unknown>>;
  cacheDir?: string;
}): Promise<string> {
  const key = createHash("sha256")
    .update(`${filePath}\0${await fileVersionOf(filePath, stats)}`)
    .digest("hex")
    .slice(0, 32);
  const copyPath = path.join(cacheDir, `${key}${extension}`);
  const existing = running.get(copyPath);
  if (existing) return existing;

  const make = async () => {
    try {
      await fs.access(copyPath);
      return copyPath;
    } catch {
      // Not made yet.
    }
    await fs.mkdir(cacheDir, { recursive: true });
    const partPath = path.join(cacheDir, `${key}.${process.pid}.part${extension}`);
    let failure: unknown = new Error("No converter for this file");
    try {
      for (const attempt of attempts) {
        try {
          await attempt(partPath);
          await fs.rename(partPath, copyPath);
          return copyPath;
        } catch (error) {
          failure = error;
        }
      }
      throw failure;
    } finally {
      await fs.rm(partPath, { force: true });
    }
  };

  const copy = make().finally(() => running.delete(copyPath));
  running.set(copyPath, copy);
  return copy;
}
