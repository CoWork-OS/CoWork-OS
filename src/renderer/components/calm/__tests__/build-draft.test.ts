import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createEmptyComposerDraft,
  normalizeComposerDraft,
  type ComposerDraft,
} from "../../../../shared/composer-drafts";
import { ComposerDraftStore } from "../../../state/composer-draft-store";
import { prepareBuildDraft, stageBuildFiles, type BuildDraft } from "../build-draft";

const owner = { scope: "local", surface: "build", workspaceId: "ws-a" } as const;
const preview: ComposerDraft = {
  ...createEmptyComposerDraft(owner),
  model: { modelKey: "test-b", providerType: "openai", reasoningEffort: "high" },
  checkout: { mode: "compare", variants: 3, branch: "dev", check: "node --version" },
  text: "Build a dashboard",
};
const ref = {
  refId: "00000000-0000-4000-8000-000000000001",
  sha256: "a".repeat(64),
  name: "notes.txt",
  size: 2,
};

function mockDraft(saved: ComposerDraft): BuildDraft {
  return {
    owner: { scope: "local", workspaceId: saved.workspaceId, surface: "build" },
    draft: saved,
    draftKey: saved.draftKey,
    update: vi.fn(),
    readForSubmission: vi.fn().mockResolvedValue(saved),
    flush: vi.fn(),
    clearAfterAccepted: vi.fn(),
    clearAfterAcceptedDraft: vi.fn(),
  };
}

afterEach(() => vi.unstubAllGlobals());

describe("Build drafts", () => {
  it("restores text, model, effort and isolated checkout independently of Home after restart", async () => {
    const saved = new Map<string, ComposerDraft>();
    const transport = {
      get: async ({ draftKey }: { draftKey: string }) => saved.get(draftKey) ?? null,
      upsert: async (draft: ComposerDraft) => {
        saved.set(draft.draftKey, normalizeComposerDraft(draft)!);
        return { accepted: true, draft };
      },
      clear: async ({ draftKey }: { draftKey: string }) => ({
        cleared: saved.delete(draftKey),
        releasedAttachments: 0,
      }),
    };
    const home = { ...owner, surface: "main" as const };
    const store = new ComposerDraftStore({ transport });
    store.update(home, { text: "Home only" });
    store.update(owner, { text: preview.text, model: preview.model, checkout: preview.checkout });
    await store.flushAll();
    const restarted = new ComposerDraftStore({ transport });
    const restored = await restarted.load(owner);
    expect(restored).toMatchObject({
      text: preview.text,
      model: preview.model,
      checkout: preview.checkout,
    });
    expect((await restarted.load(home))?.text).toBe("Home only");
    const next = { ...owner, workspaceId: "ws-b" };
    await restarted.carry(owner, next);
    const moved = await restarted.load(next);
    expect(moved).toMatchObject({
      text: preview.text,
      model: preview.model,
      checkout: { mode: "compare", variants: 3 },
    });
    expect(moved?.checkout?.branch).toBeUndefined();
    expect(moved?.checkout?.check).toBeUndefined();
    expect(await restarted.load(owner)).toBeNull();
    expect((await restarted.load(home))?.text).toBe("Home only");
  });

  it("rejects invalid ownership and malformed or conflicting checkout options", () => {
    expect(normalizeComposerDraft({ ...preview, taskId: "prior" })).toBeNull();
    expect(normalizeComposerDraft({ ...preview, remoteDeviceId: "other" })).toBeNull();
    expect(
      normalizeComposerDraft({
        ...preview,
        checkout: { mode: "worktree", computer: "cua", inputPaths: "a.txt" },
      })?.checkout?.computer,
    ).toBe("cua");
    for (const checkout of [
      { mode: "compare", computer: "cua" },
      { mode: "invalid" },
      { mode: "compare", check: "a".repeat(501) },
      { mode: "compare", variants: 4 },
    ]) {
      expect(normalizeComposerDraft({ ...preview, checkout })).toBeNull();
    }
  });

  it("does not submit a model, checkout or attachment restored after the click", async () => {
    for (const patch of [
      { model: undefined },
      { checkout: { mode: "local" } },
      { attachments: [ref] },
    ]) {
      const session = mockDraft(preview);
      vi.mocked(session.readForSubmission).mockResolvedValueOnce({
        ...preview,
        ...patch,
      } as ComposerDraft);
      await expect(prepareBuildDraft(session, owner.workspaceId, () => true)).rejects.toThrow(
        "Review",
      );
    }
    await expect(
      prepareBuildDraft(mockDraft(preview), owner.workspaceId, () => false),
    ).rejects.toThrow("Review");
  });

  it("stores only opaque attachment references and verifies the owner and digest on send", async () => {
    const put = vi.fn().mockResolvedValue(ref);
    const resolve = vi.fn().mockResolvedValue({ ref, path: "/staged/notes.txt" });
    vi.stubGlobal("window", {
      electronAPI: { putComposerDraftAttachment: put, resolveComposerDraftAttachment: resolve },
    });
    const draft = mockDraft(preview);
    await stageBuildFiles(
      draft,
      owner.workspaceId,
      [{ name: ref.name, size: ref.size, path: "/input/notes.txt" }],
      () => true,
    );
    expect(put).toHaveBeenCalledWith(
      expect.objectContaining({ ...owner, sourcePath: "/input/notes.txt" }),
    );
    expect(draft.update).toHaveBeenCalledWith({ attachments: [ref] });
    const restored = mockDraft({ ...preview, attachments: [ref] });
    expect(
      (await prepareBuildDraft(restored, owner.workspaceId, () => true)).attachments[0]?.path,
    ).toBe("/staged/notes.txt");
    expect(resolve).toHaveBeenCalledWith(expect.objectContaining({ ...owner, refId: ref.refId }));
    resolve.mockResolvedValueOnce({
      ref: { ...ref, sha256: "b".repeat(64) },
      path: "/staged/notes.txt",
    });
    await expect(prepareBuildDraft(restored, owner.workspaceId, () => true)).rejects.toThrow(
      "attach notes.txt",
    );
  });
});
