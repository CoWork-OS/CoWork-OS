import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Artifact, Workspace } from "../../../shared/types";
import { ComposerDraftAttachmentStore } from "../../agent/runtime/composer-draft-attachment-store";
import { readArtifactForDraft } from "../read-artifact-for-draft";

describe("using a Library output in a draft", () => {
  let root: string;
  let source: Workspace;
  let artifact: Artifact;
  const contents = Buffer.from([0, 10, 128, 255]);

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "cowork-library-draft-"));
    source = {
      id: "source",
      name: "Finance",
      path: path.join(root, "finance"),
      createdAt: 0,
      permissions: { read: true, write: true, delete: false, shell: false, network: false },
    };
    await fs.mkdir(source.path);
    artifact = {
      id: "output",
      taskId: "forecast",
      path: path.join(source.path, "forecast.xlsx"),
      mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      sha256: createHash("sha256").update(contents).digest("hex"),
      size: contents.length,
      createdAt: 0,
    };
    await fs.writeFile(artifact.path, contents);
  });
  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });

  it("stages the exact binary version for the destination workspace's normal file import", async () => {
    const store = new ComposerDraftAttachmentStore(path.join(root, "staging"));
    const ref = await store.put({
      draftKey: "destination-draft",
      workspaceId: "destination",
      ...readArtifactForDraft(artifact, source),
    });
    await fs.unlink(artifact.path);
    const staged = await store.resolve("destination-draft", "destination", ref.refId);
    expect(staged?.ref).toMatchObject({
      name: "forecast.xlsx",
      sha256: artifact.sha256,
      mimeType: artifact.mimeType,
    });
    expect((await store.readForWorkspaceImport(staged!.path, "destination"))?.bytes).toEqual(
      contents,
    );
    expect(await store.readForWorkspaceImport(staged!.path, "unrelated")).toBeNull();
  });

  it("keeps a replaced or missing file from being attached under an older result", async () => {
    await fs.writeFile(artifact.path, "new revision");
    expect(() => readArtifactForDraft(artifact, source)).toThrow("changed since");
    await fs.unlink(artifact.path);
    expect(() => readArtifactForDraft(artifact, source)).toThrow("moved or been deleted");
  });

  it("honors the originating task's current read permissions", () => {
    const denied = { ...source, permissions: { ...source.permissions, read: false } };
    expect(() => readArtifactForDraft(artifact, denied)).toThrow("workspace access");
  });
});
