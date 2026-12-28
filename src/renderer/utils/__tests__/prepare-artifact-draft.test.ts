import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createEmptyComposerDraft,
  type ComposerDraft,
  type DraftAttachmentRef,
} from "../../../shared/composer-drafts";
import { composerDraftStore } from "../../state/composer-draft-store";
import { prepareArtifactDraft } from "../prepare-artifact-draft";

function attachment(name: string): DraftAttachmentRef {
  return { refId: randomUUID(), name, sha256: "a".repeat(64), size: 15, status: "available" };
}

function setup() {
  const workspaceId = randomUUID();
  const source = attachment("quarterly.pdf");
  const original = {
    ...createEmptyComposerDraft({ scope: "local", workspaceId }),
    text: "My unfinished question",
    attachments: [attachment("notes.txt")],
    revision: 12,
  };
  let saved: ComposerDraft = original;
  const api = {
    getComposerDraft: vi.fn(async () => saved),
    putComposerDraftAttachment: vi.fn(async () => source),
    upsertComposerDraft: vi.fn(async (next: ComposerDraft) => {
      saved = next;
      return { accepted: true, draft: saved };
    }),
    releaseComposerDraftAttachment: vi.fn(async () => ({})),
  };
  vi.stubGlobal("window", { electronAPI: api });
  return {
    workspaceId,
    source,
    original,
    api,
    current: () => saved,
    replace: (value: ComposerDraft) => {
      saved = value;
    },
  };
}

afterEach(() => vi.unstubAllGlobals());

describe("using a library file in a new draft", () => {
  it("releases a changed copy without attaching it to an approved draft", async () => {
    const { workspaceId, source, original, api, current } = setup();
    await expect(prepareArtifactDraft(workspaceId, "source-id", "b".repeat(64))).rejects.toThrow(
      "changed",
    );
    expect(api.upsertComposerDraft).not.toHaveBeenCalled();
    expect(api.releaseComposerDraftAttachment).toHaveBeenCalledWith(
      expect.objectContaining({ refId: source.refId, workspaceId }),
    );
    expect(current()).toBe(original);
  });

  it("stages by artifact ID, preserves unsent text and other files, and reopens the durable draft", async () => {
    const { workspaceId, source, original, api, current } = setup();
    await prepareArtifactDraft(workspaceId, "source-id");
    expect(api.putComposerDraftAttachment).toHaveBeenCalledWith({
      artifactId: "source-id",
      workspaceId,
      scope: "local",
      taskId: null,
      surface: "main",
      draftKey: original.draftKey,
    });
    expect(current()).toEqual({
      ...original,
      revision: 13,
      updatedAt: expect.any(Number),
      attachments: [...original.attachments, source],
    });
    expect(composerDraftStore.get(original.draftKey)).toEqual(current());
    expect(api.releaseComposerDraftAttachment).not.toHaveBeenCalled();
  });

  it("reapplies the addition after a competing window saves its text and file", async () => {
    const { workspaceId, api, original, current, replace, source } = setup();
    const competing = {
      ...original,
      text: "Edited elsewhere",
      attachments: [attachment("updated.csv")],
      revision: 13,
    };
    api.upsertComposerDraft.mockImplementationOnce(async () => {
      replace(competing);
      return { accepted: false, draft: competing };
    });
    await prepareArtifactDraft(workspaceId, "source-id");
    expect(current()).toMatchObject({
      text: competing.text,
      revision: 14,
      attachments: [...competing.attachments, source],
    });
    expect(api.putComposerDraftAttachment).toHaveBeenCalledTimes(1);
  });

  it("keeps the existing equivalent attachment and releases a redundant stage", async () => {
    const { workspaceId, api, original, source, replace } = setup();
    const existing = { ...source, refId: randomUUID() };
    replace({ ...original, attachments: [existing] });
    await prepareArtifactDraft(workspaceId, "source-id");
    expect(api.upsertComposerDraft).not.toHaveBeenCalled();
    expect(api.releaseComposerDraftAttachment).toHaveBeenCalledWith(
      expect.objectContaining({ refId: source.refId }),
    );
  });

  it("leaves the draft intact if a file is missing or denied by the host", async () => {
    const { workspaceId, original, api, current } = setup();
    api.putComposerDraftAttachment.mockRejectedValue(new Error("File is unavailable"));
    await expect(prepareArtifactDraft(workspaceId, "source-id")).rejects.toThrow("unavailable");
    expect(api.upsertComposerDraft).not.toHaveBeenCalled();
    expect(current()).toBe(original);
  });

  it("releases the staged file on storage failure, but keeps it after a lost commit reply", async () => {
    const { workspaceId, api, replace } = setup();
    api.upsertComposerDraft.mockRejectedValueOnce(new Error("Store offline"));
    await expect(prepareArtifactDraft(workspaceId, "source-id")).rejects.toThrow("offline");
    expect(api.releaseComposerDraftAttachment).toHaveBeenCalledTimes(1);
    api.upsertComposerDraft.mockImplementationOnce(async (next) => {
      replace(next);
      throw new Error("Lost reply");
    });
    await expect(prepareArtifactDraft(workspaceId, "source-id")).rejects.toThrow("Lost reply");
    expect(api.releaseComposerDraftAttachment).toHaveBeenCalledTimes(1);
  });
});
