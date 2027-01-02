import { promises as fs } from "fs";
import * as path from "path";
import type { Workspace } from "../../../shared/types";
import { evaluateWorkspaceFilesystemAccess } from "../../security/access-profile-paths";

const MAX_TEST_FILE_BYTES = 1024 * 1024;

/** `python3 -u tests/test_app.py`, but not `python3 -m pytest tests/test_app.py`. */
const PYTHON_SCRIPT =
  /(?:^|[\s;&|(/])(python[\d.]*|py(?:\s+-3[\d.]*)?)\s+(?:-[A-Za-ln-z]+\s+)*(["']?)([^\s"';&|()<>]+\.py)\2/g;

/** The file defines pytest tests, and nothing in it calls or collects them. */
export function definesTestsButRunsNone(source: string): boolean {
  if (!/^[ \t]*(?:async[ \t]+)?def[ \t]+test_\w*[ \t]*\(/m.test(source)) return false;
  if (/__main__|\bpytest\.main\b|\bunittest\.main\b|\bglobals\(\)/.test(source)) return false;
  return !/(?<!\bdef[ \t]+)\btest_\w*[ \t]*\(/.test(source);
}

/**
 * `python3 test_app.py` on a pytest file only defines the test functions and exits 0, which
 * reads like a pass. Returns a hint that says no test ran, or undefined.
 */
export async function unrunTestsHint(
  command: string,
  cwd: string,
  workspace: Workspace,
): Promise<string | undefined> {
  const changesFolder = command.match(/(?:^|[\s;&|(])cd\s/g)?.length ?? 0;
  const startsInFolder = command.match(/^\s*cd\s+([^\s"'$~;&|]+)\s*(?:&&|;|\n)/)?.[1];
  // With any other cd the folder a relative path belongs to is a guess.
  if (changesFolder > (startsInFolder ? 1 : 0)) return undefined;
  const folder = startsInFolder ? path.resolve(cwd, startsInFolder) : cwd;

  for (const [, launcher, , script] of command.matchAll(PYTHON_SCRIPT)) {
    try {
      const file = await fs.realpath(path.resolve(folder, script!));
      if (evaluateWorkspaceFilesystemAccess(workspace, file, "read").decision !== "allow") continue;
      const stats = await fs.stat(file);
      if (!stats.isFile() || stats.size > MAX_TEST_FILE_BYTES) continue;
      if (definesTestsButRunsNone(await fs.readFile(file, "utf8"))) {
        return (
          `No test ran: ${script} only defines pytest test functions, so running it with python ` +
          `exits 0 without checking anything. Run it with "${launcher === "python" ? "python3" : launcher} -m pytest ${script}", or call ` +
          "the test functions yourself if pytest is not installed."
        );
      }
    } catch {
      // A path the shell would expand, or a file the command removed: nothing to say about it.
    }
  }
  return undefined;
}
