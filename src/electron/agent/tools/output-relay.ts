import { spawn } from "child_process";
import type { Readable, Writable } from "stream";

/**
 * Carries a background command's output to CoWork without tying the command to CoWork's life.
 * A command that writes straight into CoWork's pipe gets SIGPIPE at its next line of output once
 * CoWork has exited, and most servers stop there. This small shell holds the pipe instead: it
 * passes output on while CoWork reads it and discards the rest after that. It ends when the
 * command, and everything the command started, has closed its output.
 */
export function startOutputRelay(): { input: Writable; output: Readable } {
  const relay = spawn("/bin/sh", ["-c", "cat; exec cat >/dev/null"], {
    cwd: "/",
    detached: true,
    stdio: ["pipe", "pipe", "ignore"],
  });
  return { input: relay.stdin, output: relay.stdout };
}
