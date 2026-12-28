import { setTimeout as delay } from "node:timers/promises";
import type { Task } from "../../shared/types";
import { rooms } from "../control-plane/room-bridge";

// A timeout alone cannot prove that the old host stopped. A primary must get
// an irrevocable allocation before the first tool that might change anything.
// Only the coordinator can give it one. After restart the default is closed.
const requested = new Set<string>();
const retained = new Set<string>();
const retired = new Set<string>();
export function originalRetained(id: string) {
  return retained.has(id);
}
export function originalNeedsOwnership(id: string) {
  return requested.has(id);
}
export function allocateOriginal(id: string) {
  if (retired.has(id)) throw new Error("Assignment moved.");
  retained.add(id);
  requested.delete(id);
}
export function retireOriginal(id: string) {
  if (retained.has(id)) throw new Error("Assignment already reserved.");
  retired.add(id);
  requested.delete(id);
}
export function originalRetired(id: string) {
  return retired.has(id);
}
const localReads = new Set([
  "read_file",
  "list_directory",
  "glob",
  "grep",
  "file_info",
  "system_info",
]);
export async function assertWorkerOwnership(
  task: Task,
  name: string,
  input: unknown,
  signal?: AbortSignal,
) {
  if (task.agentConfig?.roomJob) {
    const action =
      name === "team_room" && typeof input === "object" && input !== null && "kind" in input
        ? input.kind
        : undefined;
    await rooms().beforeTool(
      task.id,
      localReads.has(name) || action === "read" || action === "wait" || action === "checkpoint",
      signal,
    );
  }
  const opts = task.agentConfig?.deviceRun;
  if (!opts?.failover || opts.continuedFrom) return;
  if (retired.has(task.id)) throw new Error("This assignment has moved.");
  if (localReads.has(name) || retained.has(task.id)) return;
  requested.add(task.id);
  for (let i = 0; i < 120; i++) {
    if (retired.has(task.id)) throw new Error("This assignment has moved.");
    if (retained.has(task.id)) return;
    await delay(250, undefined, { signal });
  }
  throw new Error(
    "Waiting for the coordinating desktop to reserve this assignment. No action was taken.",
  );
}
