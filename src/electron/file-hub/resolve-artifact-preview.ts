import * as fs from "node:fs/promises";
import * as path from "node:path";
import type { Artifact, Workspace } from "../../shared/types";
import { assertWorkspaceFilesystemAccess } from "../security/access-profile-paths";
import { resolveRealPathWithinWorkspace } from "../ipc/viewer-path-security";

/** Recheck task policy and containment for each file a rich preview needs to read. */
export async function resolveArtifactPreviewRead(workspace: Workspace, filePath: string) {
  const allowed = assertWorkspaceFilesystemAccess(workspace, filePath, "read", "artifact preview");
  return resolveRealPathWithinWorkspace(allowed, workspace.path);
}

/** Resolve the registered location, with no basename search or related-version substitution. */
export async function resolveArtifactPreview(
  artifact: Artifact,
  workspace: Workspace,
  requestedPath: string,
) {
  const registered = path.resolve(workspace.path, artifact.path);
  let realPath: string;
  try {
    realPath = await resolveArtifactPreviewRead(workspace, registered);
    const root = await fs.realpath(workspace.path);
    const expected = path.resolve(root, path.relative(workspace.path, registered));
    if (realPath !== registered && realPath !== expected) {
      throw new Error("The registered artifact now points to a different file.");
    }
    if (!(await fs.stat(realPath)).isFile()) throw new Error("The artifact is no longer a file.");
  } catch (error) {
    if (["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException)?.code ?? "")) {
      throw new Error(
        "The artifact has moved or been deleted. You can still open its source task.",
      );
    }
    throw error;
  }
  const requested = path.resolve(workspace.path, requestedPath);
  if (requested !== registered && requested !== realPath) {
    throw new Error("The selected file does not match the registered artifact.");
  }
  return { resolvedPath: registered, realPath, attemptedPaths: [registered] };
}
