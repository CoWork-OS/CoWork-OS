import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Artifact, Workspace } from "../../../shared/types";
import { resolveArtifactPreview } from "../resolve-artifact-preview";

describe("registered artifact previews", () => {
  let workspace: Workspace;
  let artifact: Artifact;
  beforeEach(async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "cowork-artifact-preview-"));
    workspace = {
      id: "ws",
      name: "Workspace",
      path: root,
      createdAt: 0,
      permissions: { read: true, write: true, delete: false, shell: false, network: false },
    };
    await fs.mkdir(path.join(root, "outputs"));
    artifact = {
      id: "artifact",
      taskId: "source",
      mimeType: "video/webm",
      size: 0,
      sha256: "",
      createdAt: 0,
      path: path.join(root, "outputs", "result.webm"),
    };
    await fs.writeFile(artifact.path, "");
  });
  afterEach(async () => {
    await fs.rm(workspace.path, { recursive: true, force: true });
  });

  it("resolves the current on-disk media file above the draft size limit", async () => {
    await fs.truncate(artifact.path, 26 * 1024 * 1024);
    const preview = await resolveArtifactPreview(artifact, workspace, artifact.path);
    expect(preview.realPath).toBe(await fs.realpath(artifact.path));
  });

  it("does not substitute a different file if the registered file was removed", async () => {
    await fs.unlink(artifact.path);
    await fs.writeFile(path.join(workspace.path, "result.webm"), "different");
    await expect(resolveArtifactPreview(artifact, workspace, artifact.path)).rejects.toThrow(
      "moved",
    );
  });

  it("requires the registered path and the source workspace's current read access", async () => {
    await expect(resolveArtifactPreview(artifact, workspace, "result.webm")).rejects.toThrow(
      "does not match",
    );
    const denied = { ...workspace, permissions: { ...workspace.permissions, read: false } };
    await expect(resolveArtifactPreview(artifact, denied, artifact.path)).rejects.toThrow(
      "Access denied",
    );
  });

  it("rejects a registered file replaced by a symlink to a different file in the workspace", async () => {
    const other = path.join(workspace.path, "other.webm");
    await fs.writeFile(other, "another recording");
    await fs.unlink(artifact.path);
    await fs.symlink(other, artifact.path);
    await expect(resolveArtifactPreview(artifact, workspace, artifact.path)).rejects.toThrow();
  });
});
