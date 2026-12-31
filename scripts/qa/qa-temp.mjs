// The temporary folder of tests, QA runs and builds on a Mac.
//
// Many of them start real programs on a throwaway home folder. Such a run writes small scripts
// and starts them seconds later. In the system's temporary folder that looks like malware to
// antivirus software: Microsoft Defender interrupted a Mac's owner to ask for one of these files.
// So on a Mac they go in a folder beside the main checkout, which an exclusion for the projects
// folder already covers. Nothing here changes the antivirus software.
//
// The folder is never inside a checkout: git and agents look for a repository in the folders
// above, so they would take a test's folder for part of this one.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Without a leading dot: the app refuses hidden folders, so tests of that would fail in one.
export const QA_TEMP_NAME = "cowork-qa-tmp";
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
      // A git hook sets GIT_DIR, which would win over -C.
      {
        encoding: "utf8",
        env: { ...process.env, GIT_DIR: undefined, GIT_COMMON_DIR: undefined },
        stdio: ["ignore", "pipe", "ignore"],
      },
    ).trim();
    const parent = path.dirname(path.dirname(gitFolder));
    if (isInRepository(parent)) throw new Error(`${parent} is inside another repository`);
    const folder = path.join(parent, QA_TEMP_NAME);
    fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
    // An agent's sandbox may let it read the folder but not write in it.
    fs.rmdirSync(fs.mkdtempSync(path.join(folder, "probe-")));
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
export function useQaTemp(options) {
  process.env.TMPDIR = qaTempFolder(options);
}

function isInRepository(folder) {
  for (let at = folder; ; at = path.dirname(at)) {
    if (fs.existsSync(path.join(at, ".git"))) return true;
    if (at === path.dirname(at)) return false;
  }
}

/** A killed run can't clean up after itself, and macOS only clears its own temporary folder. */
function removeOldRuns(folder) {
  for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
    const run = path.join(folder, entry.name);
    try {
      if (Date.now() - fs.lstatSync(run).mtimeMs < KEEP_MS) continue;
      fs.rmSync(run, { recursive: true, force: true });
    } catch {
      // Another run may be removing it too.
    }
  }
}
