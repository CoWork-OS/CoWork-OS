import {
  getBackgroundProcessManager,
  type BackgroundProcessManager,
} from "../electron/agent/tools/background-processes";

/**
 * Before a local run shuts down: let its background processes go when the person asked to keep
 * them, and say on stderr what is left running or about to stop. The agent's answer may still
 * describe a server as running, and nothing else tracks these processes after the run.
 */
export function settleBackgroundProcesses(
  keep: boolean,
  write: (text: string) => void,
  manager: BackgroundProcessManager = getBackgroundProcessManager(),
): void {
  if (keep) {
    for (const { title, pid } of manager.letGo()) {
      write(`Left running: ${title} (PID ${pid}). To stop it, run: kill -- -${pid}\n`);
    }
  }
  const stopping = manager
    .activeTaskIds()
    .flatMap((taskId) => manager.list(taskId))
    .filter((process) => process.running);
  if (stopping.length === 0) return;
  const unsandboxed = stopping.some((process) => process.sandbox === "none");
  const names = stopping.map((process) => process.title).join(", ");
  const hint =
    unsandboxed && !keep && process.platform !== "win32"
      ? " Use --keep-background to leave such processes running."
      : "";
  write(`Stopping ${names}, started in the background by this run.${hint}\n`);
}
