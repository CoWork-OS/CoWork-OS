import path from "path";

export interface RemoteWorkspaceRef {
  id?: string;
  path?: string;
}

/** Trimmed, with one kind of slash and none at the end. */
function comparablePath(value: string | undefined): string {
  const trimmed = String(value || "")
    .trim()
    .replace(/\\/g, "/");
  if (!trimmed) return "";
  const normalized = path.normalize(trimmed).replace(/\/+$/, "");
  return process.platform === "darwin" || process.platform === "win32"
    ? normalized.toLowerCase()
    : normalized;
}

/** The folder here with the same path as the one a session on another computer works in. */
export function localWorkspaceFor(
  remoteWorkspaceId: string | undefined,
  remoteWorkspaces: readonly RemoteWorkspaceRef[],
  localWorkspaces: ReadonlyArray<{ id: string; path: string }>,
): string | undefined {
  if (!remoteWorkspaceId) return undefined;
  const remotePath = comparablePath(
    remoteWorkspaces.find((workspace) => workspace.id === remoteWorkspaceId)?.path,
  );
  if (!remotePath) return undefined;
  return localWorkspaces.find((workspace) => comparablePath(workspace.path) === remotePath)?.id;
}
