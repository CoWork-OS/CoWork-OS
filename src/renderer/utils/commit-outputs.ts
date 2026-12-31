import { isScratchOutputPath } from "../../shared/scratch-paths";
import type { TaskEvent } from "../../shared/types";
import { getEffectiveTaskEventType } from "./task-event-compat";

/** Old and remote hosts need not supply paths. Never infer one from a message. */
export function committedOutputs(event: TaskEvent): string[] {
  const paths = event.payload?.committedPaths;
  if (!Array.isArray(paths) || getEffectiveTaskEventType(event) !== "worktree_committed") return [];
  return paths
    .slice(0, 40)
    .filter(
      (entry): entry is string =>
        typeof entry === "string" &&
        entry.length <= 512 &&
        !!entry.trim() &&
        !/^(?:\/|~\/|[a-z]:)/i.test(entry) &&
        !/[\n\r\t\\]/.test(entry) &&
        !entry.split("/").some((part) => part === ".." || part === "." || !part) &&
        !isScratchOutputPath(entry),
    );
}

/** Background reports remain inspectable in the detailed timeline. They are
 * not another customer file and must not displace a command-generated export. */
export function internalReport(path: unknown) {
  return (
    typeof path === "string" && /(?:^|[\\/])\.cowork[\\/]cowork-report-[a-f\d]{8}\.md$/i.test(path)
  );
}
