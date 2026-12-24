import type { ChildProcess } from "child_process";

/** Time for output already in the pipes to arrive after the shell has exited. */
const LAST_OUTPUT_MS = 1_000;

/**
 * Call after stopping a command. A daemon it started leaves its process group, survives the
 * stop and can hold the output pipes open. Node reports "close" only once the pipes close, so the
 * caller would wait for as long as the daemon runs. This closes our end once the shell has exited.
 */
export function releaseHeldOutput(child: ChildProcess, graceMs = LAST_OUTPUT_MS): void {
  const release = () => {
    const timer = setTimeout(() => {
      child.stdout?.destroy();
      child.stderr?.destroy();
    }, graceMs);
    child.once("close", () => clearTimeout(timer));
  };
  if (child.exitCode !== null || child.signalCode !== null) release();
  else child.once("exit", release);
}
