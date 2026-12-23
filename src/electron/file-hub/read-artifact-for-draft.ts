import * as path from "node:path";
import { COMPOSER_DRAFT_MAX_ATTACHMENT_SIZE } from "../../shared/composer-drafts";
import type { Artifact, Workspace } from "../../shared/types";
import { WorkspaceArtifactEvidenceInspector } from "../sessions/WorkspaceArtifactEvidenceInspector";

const inspector = new WorkspaceArtifactEvidenceInspector({
  maxBytes: COMPOSER_DRAFT_MAX_ATTACHMENT_SIZE,
});

/** Snapshot the registered version through the originating task's current file access rules. */
export function readArtifactForDraft(artifact: Artifact, workspace: Workspace) {
  const snapshot = inspector.snapshot(workspace, artifact.path);
  if (snapshot.status === "missing") {
    throw new Error("This file has moved or been deleted. You can still open its source task.");
  }
  if (snapshot.status === "unavailable") {
    if (snapshot.reason === "too_large")
      throw new Error("This file exceeds the 25 MB draft attachment limit.");
    if (snapshot.reason === "changed_during_read")
      throw new Error("The file changed while being read. Try again.");
    throw new Error("This file is unavailable under the source task’s current workspace access.");
  }
  if (!snapshot.data) throw new Error("The artifact could not be read.");
  if (artifact.sha256 && artifact.sha256.toLowerCase() !== snapshot.sha256) {
    throw new Error(
      "The file has changed since this output was saved. Choose its newer version or open the source task.",
    );
  }
  return { name: path.basename(artifact.path), mimeType: artifact.mimeType, bytes: snapshot.data };
}
