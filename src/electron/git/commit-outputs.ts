import { lstatSync } from "node:fs";
import path from "node:path";
import { isScratchOutputPath } from "../../shared/scratch-paths";
import type { AgentDaemon } from "../agent/daemon";
import { redactSecrets } from "../memory/sensitive-content";
import { isSecretLikePath } from "../turn-changes/turn-change-journal";
import { isPathStrictlyInside } from "../utils/path-containment";

/** Git can see outputs a shell step wrote without a file-tool event. Expose a
 * bounded set of openable, permitted relative names with the commit event.
 * The complete patch (including deletions) stays in Branch review. */
export function commitOutputs(
  host: Pick<AgentDaemon, "assertTaskWorkspaceFilesystemAccess">,
  taskId: string,
  folder: string,
  paths: readonly string[],
) {
  const outputs: string[] = [];
  let bytes = 0;
  for (const name of paths.slice(0, 100)) {
    if (outputs.length === 40 || bytes >= 8192) break;
    if (
      name.length > 512 ||
      name !== name.trim() ||
      /[\r\n\t\\]/.test(name) ||
      path.isAbsolute(name) ||
      isSecretLikePath(name) ||
      isScratchOutputPath(name) ||
      redactSecrets(name).count
    )
      continue;
    const file = path.resolve(folder, name);
    if (!isPathStrictlyInside(folder, file)) continue;
    try {
      host.assertTaskWorkspaceFilesystemAccess(taskId, file, "read", "committed file");
      if (!lstatSync(file).isFile()) continue;
      bytes += Buffer.byteLength(name);
      if (bytes <= 8192) outputs.push(name);
    } catch {
      // Deleted, moved or outside the task's current access profile.
    }
  }
  return outputs;
}
