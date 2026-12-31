import * as fs from "node:fs/promises";
import * as path from "node:path";

/**
 * Absolute path of a program such as ffmpeg, or null. An app opened from the Finder does not get
 * Homebrew's folders in its PATH, so they are looked at as well.
 */
export async function findProgram(
  name: string,
  {
    env = process.env,
    platform = process.platform,
  }: { env?: NodeJS.ProcessEnv; platform?: NodeJS.Platform } = {},
): Promise<string | null> {
  const windows = platform === "win32";
  const folders = (env.PATH ?? env.Path ?? "").split(path.delimiter);
  if (!windows) folders.push("/opt/homebrew/bin", "/usr/local/bin", "/usr/bin");
  for (const folder of folders) {
    // An entry such as "." would run a file from whatever folder the app was started in.
    if (!path.isAbsolute(folder)) continue;
    const candidate = path.join(folder, windows ? `${name}.exe` : name);
    try {
      if (!(await fs.stat(candidate)).isFile()) continue;
      await fs.access(candidate, fs.constants.X_OK);
      return candidate;
    } catch {
      // Not here.
    }
  }
  return null;
}
