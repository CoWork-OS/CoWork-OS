// The temporary folder of QA runs that start real programs on a throwaway home folder.
//
// Such a run writes small scripts and starts them seconds later. In the system's temporary folder
// that looks like malware to antivirus software: Microsoft Defender interrupted a Mac's owner to
// ask for one of these files. So on a Mac they go in a folder beside the main checkout, which an
// exclusion for the projects folder already covers. Nothing here changes the antivirus software.
//
// The folder is never inside a checkout: git and agents look for a repository in the folders
// above, so they would take a test's folder for part of this one.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const QA_TEMP_NAME = ".cowork-qa-tmp";
const KEEP_MS = 3 * 24 * 60 * 60 * 1000;

/** The folder to use, created if needed. Falls back to the system's temporary folder. */
export function qaTempFolder({
  repo = fileURLToPath(new URL("../../", import.meta.url)),
  platform = process.platform,
  ci = Boolean(process.env.CI),
} = {}) {
  if (platform !== "darwin" || ci) return os.tmpdir();
  try {
    // Every worktree answers with the main checkout's .git folder.
    const gitFolder = execFileSync(
      "git",
      ["-C", repo, "rev-parse", "--path-format=absolute", "--git-common-dir"],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    ).trim();
    const folder = path.join(path.dirname(path.dirname(gitFolder)), QA_TEMP_NAME);
    fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
    removeOldRuns(folder);
    return folder;
  } catch (error) {
    const reason = String(error?.message ?? error).split("\n")[0];
    console.warn(
      `[qa-temp] Using the system's temporary folder, where antivirus software may stop at this run: ${reason}`,
    );
    return os.tmpdir();
  }
}

/** Makes this process, and every program it starts with its TMPDIR, use that folder. */
export function useQaTemp() {
  process.env.TMPDIR = qaTempFolder();
}

/** A killed run can't clean up after itself, and macOS only clears its own temporary folder. */
function removeOldRuns(folder) {
  for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
    if (!entry.isDirectory() || !entry.name.startsWith("cowork-")) continue;
    const run = path.join(folder, entry.name);
    try {
      if (Date.now() - fs.statSync(run).mtimeMs < KEEP_MS) continue;
      fs.rmSync(run, { recursive: true, force: true });
    } catch {
      // Another run may be removing it too.
    }
  }
}
