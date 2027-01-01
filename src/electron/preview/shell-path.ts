import { execFile } from "node:child_process";
import * as os from "node:os";
import * as path from "node:path";

const MARK = "__cowork_path__";
let known: Promise<string> | undefined;

function askShell(shell: string): Promise<string | undefined> {
  return new Promise((resolve) => {
    const child = execFile(
      shell,
      ["-ilc", `printf '${MARK}%s${MARK}' "$PATH"`],
      { timeout: 5_000, cwd: os.homedir(), env: process.env },
      (_error, stdout) => resolve(stdout?.split(MARK)[1] || undefined),
    );
    child.stdin?.end();
  });
}

/**
 * The PATH of the person's own terminal. An app opened from the Finder gets a short one without
 * the folders where Homebrew, nvm and others put Node.js.
 */
export function shellPath(): Promise<string> {
  const own = process.env.PATH ?? process.env.Path ?? "";
  if (process.platform === "win32") return Promise.resolve(own);
  known ??= askShell(process.env.SHELL || "/bin/zsh").then((found) => {
    const extra = ["/opt/homebrew/bin", "/usr/local/bin", path.join(os.homedir(), ".bun/bin")];
    const folders = [...(found ?? "").split(":"), ...own.split(":"), ...extra];
    return [...new Set(folders.filter((folder) => path.isAbsolute(folder)))].join(":");
  });
  return known;
}
