import { lstat, readFile, realpath } from "node:fs/promises";
import { join } from "node:path";
import { hasLocalPreviewDevScript } from "../../shared/local-preview";
import type { AgentDaemon } from "../agent/daemon";

type Access = Pick<AgentDaemon, "assertTaskWorkspaceFilesystemAccess">;

/** Package managers may otherwise find the base repository's manifest by
 * walking up from an empty task folder. Only use the selected folder's own file. */
export async function readCheckoutManifest(
  host: Access,
  taskId: string,
  cwd: string,
): Promise<unknown> {
  const file = join(cwd, "package.json");
  host.assertTaskWorkspaceFilesystemAccess(taskId, file, "read", "checkout manifest");
  const stat = await lstat(file).catch(() => undefined);
  if (!stat?.isFile() || stat.size > 1024 * 1024 || (await realpath(file)) !== file)
    return undefined;
  const source = await readFile(file, "utf8");
  try {
    return JSON.parse(source);
  } catch {
    return undefined;
  }
}

export async function requirePreviewScript(host: Access, taskId: string, cwd: string) {
  const manifest = await readCheckoutManifest(host, taskId, cwd);
  if (!hasLocalPreviewDevScript(manifest)) {
    throw new Error(
      "Local preview needs a package.json with a dev script in this checkout’s selected folder.",
    );
  }
}
