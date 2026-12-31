import { execFile } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { secretCliEnv } from "../security/secret-references/secret-cli";

const TIMEOUT_MS = 20_000;

export interface HostCliOptions {
  /** Sent on standard input: text a person wrote never shows in the list of processes. */
  input?: string;
  /** Room for a long answer. */
  maxBuffer?: number;
}

export interface HostCliOutput {
  code: number | null;
  stdout: string;
  stderr: string;
  missing?: boolean;
}

export type RunHostCli = (args: string[], options?: HostCliOptions) => Promise<HostCliOutput>;

export const isInstalled = (file: string): boolean => {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
};

/** Runs `gh` or `glab` with a minimal environment: system folders only on PATH, and its sign-in. */
export const runHostCli = (
  program: string | null,
  args: string[],
  { input, maxBuffer = 4 * 1024 * 1024 }: HostCliOptions = {},
  settings: Record<string, string | undefined> = {},
): Promise<HostCliOutput> =>
  new Promise((resolve) => {
    if (!program) {
      resolve({ code: null, stdout: "", stderr: "", missing: true });
      return;
    }
    const env = secretCliEnv(process.env, settings);
    // It may start `git` or the keychain helper; only from system folders.
    env.PATH = [
      path.dirname(program),
      ...(process.platform === "win32" ? [] : ["/usr/bin", "/bin"]),
    ].join(path.delimiter);
    const child = execFile(
      program,
      args,
      { cwd: os.homedir(), timeout: TIMEOUT_MS, maxBuffer, env },
      (error, stdout, stderr) => {
        const err = error as (NodeJS.ErrnoException & { code?: unknown }) | null;
        resolve({
          code: err ? (typeof err.code === "number" ? err.code : null) : 0,
          stdout: String(stdout || ""),
          stderr: String(stderr || ""),
          missing: err?.code === "ENOENT",
        });
      },
    );
    if (input === undefined) return;
    // It may stop before it has read everything. Its exit, reported above, says why.
    child.stdin?.on("error", () => undefined);
    child.stdin?.end(input);
  });
