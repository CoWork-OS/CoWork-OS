import { execFile } from "child_process";
import * as path from "path";
import { promisify } from "util";

const execFileAsync = promisify(execFile);

export type PreviewCommand = (command: string, args: string[], timeout: number) => Promise<string>;

/** Runs a converter without a shell and returns what it printed. */
export const runPreviewCommand: PreviewCommand = async (command, args, timeout) => {
  // An app opened from the Finder does not get Homebrew's folders in its PATH.
  const extra = process.platform === "win32" ? [] : ["/opt/homebrew/bin", "/usr/local/bin"];
  const { stdout } = await execFileAsync(command, args, {
    timeout,
    maxBuffer: 8 * 1024 * 1024,
    env: {
      ...process.env,
      ...(extra.length > 0
        ? { PATH: [process.env.PATH, ...extra].filter(Boolean).join(path.delimiter) }
        : {}),
    },
  });
  return String(stdout);
};
