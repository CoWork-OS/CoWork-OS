import { execFile } from "node:child_process";
import { access } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { isValidBundleId } from "./always-allowed-apps";

const execFileAsync = promisify(execFile);
const LOOKUP_TIMEOUT_MS = 1500;

function applicationFolders(): string[] {
  return [
    "/Applications",
    "/System/Applications",
    "/Applications/Utilities",
    "/System/Applications/Utilities",
    path.join(os.homedir(), "Applications"),
    "/System/Library/CoreServices",
  ];
}

/** Of several copies, the one in an Applications folder, not a backup or a build folder. */
export function pickInstalledCopy(paths: readonly string[], folders: readonly string[]) {
  const apps = paths.filter((entry) => entry.startsWith("/") && entry.endsWith(".app"));
  for (const folder of folders) {
    const found = apps.find((entry) => path.dirname(entry) === folder);
    if (found) return found;
  }
  return apps[0];
}

/**
 * Where an app is installed on this Mac, to show its icon and name on an approval. Display only:
 * what gets opened or controlled is decided by the tool, never by this path.
 */
export async function findInstalledApp(app: {
  bundleId?: unknown;
  name?: unknown;
}): Promise<string | undefined> {
  if (process.platform !== "darwin") return undefined;
  const folders = applicationFolders();
  if (isValidBundleId(app.bundleId)) {
    try {
      const { stdout } = await execFileAsync(
        "/usr/bin/mdfind",
        [`kMDItemCFBundleIdentifier == "${app.bundleId}"`],
        { timeout: LOOKUP_TIMEOUT_MS },
      );
      const found = pickInstalledCopy(stdout.split("\n"), folders);
      if (found) return found;
    } catch {
      // Spotlight can be off; the name may still find it.
    }
  }
  const name = typeof app.name === "string" ? app.name.trim().replace(/\.app$/i, "") : "";
  if (!name || name.length > 80 || /[/\\\u0000]/.test(name)) return undefined;
  for (const folder of folders) {
    const candidate = path.join(folder, `${name}.app`);
    try {
      await access(candidate);
      return candidate;
    } catch {
      // Not in this folder.
    }
  }
  return undefined;
}

/** The name Finder shows for a bundle ID, such as "TextEdit" for com.apple.TextEdit. */
export async function installedAppName(bundleId: string): Promise<string | undefined> {
  const found = await findInstalledApp({ bundleId });
  return found ? path.basename(found, ".app") : undefined;
}
