/**
 * Starts the engine's server as a process that ends with CoWork, also when CoWork crashes.
 * Only Node's own modules here: a test starts this file in a process of its own to kill it.
 */
import { spawn, type ChildProcess } from "node:child_process";
import * as path from "node:path";
import type { Writable } from "node:stream";

/**
 * Starts the server so that it can't outlive CoWork. Its fourth stream is a pipe that only CoWork
 * holds open. When CoWork ends, also by a crash, `read` meets the end of the pipe and the server
 * is killed. When the server ends first, CoWork writes a line, and the watcher just leaves.
 * `exec` keeps the shell's process id, so the id CoWork stops is the server's own.
 */
const ENDS_WITH_COWORK = '(read -r _ <&3 || kill -9 $$) >/dev/null 2>&1 & exec "$0" "$@" 3<&-';

/** Call once the server has ended. */
export function dismissWatcher(child: ChildProcess): void {
  const pipe = child.stdio?.[3] as Writable | null | undefined;
  // The watcher may be gone already.
  pipe?.on("error", () => undefined);
  pipe?.end("done\n");
}

export function startServer(
  program: string,
  args: readonly string[],
  env: Record<string, string>,
): ChildProcess {
  const cwd = path.dirname(program);
  if (process.platform === "win32") {
    return spawn(program, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  }
  return spawn("/bin/sh", ["-c", ENDS_WITH_COWORK, program, ...args], {
    cwd,
    env,
    stdio: ["ignore", "pipe", "pipe", "pipe"],
  });
}
