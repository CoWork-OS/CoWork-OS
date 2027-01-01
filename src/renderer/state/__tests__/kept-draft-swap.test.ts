import { describe, expect, it, vi } from "vitest";
import {
  buildComposerDraftKey,
  COMPOSER_DRAFT_DEFAULT_TTL_MS,
  normalizeComposerDraft,
  type ComposerDraft,
  type ComposerDraftAttachmentPutRequest,
  type DraftAttachmentRef,
} from "../../../shared/composer-drafts";
import { ComposerDraftStore } from "../composer-draft-store";

const main = { scope: "local" as const, workspaceId: "w", taskId: "t", surface: "main" as const };
const kept = { ...main, surface: "kept" as const };
const mainKey = buildComposerDraftKey(main);
const keptKey = buildComposerDraftKey(kept);

function file(n: number): DraftAttachmentRef {
  return {
    refId: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
    name: `file-${n}.txt`,
    size: 3,
    sha256: "a".repeat(64),
    status: "available",
  };
}

/** Saved rows and files as the main process keeps them, shared by every window's store. */
function disk() {
  const rows = new Map<string, ComposerDraft>();
  const files = new Map<string, string>();
  let next = 100;
  const transport = {
    get: vi.fn(async ({ draftKey }: { draftKey: string }) => rows.get(draftKey) ?? null),
    upsert: vi.fn(async (value: ComposerDraft) => {
      const draft = normalizeComposerDraft(value)!;
      const stored = rows.get(draft.draftKey);
      const accepted = !stored || draft.revision > stored.revision;
      if (accepted) rows.set(draft.draftKey, draft);
      return { accepted, draft: rows.get(draft.draftKey)! };
    }),
    clear: vi.fn(async ({ draftKey }: { draftKey: string }) => {
      const cleared = rows.delete(draftKey);
      for (const [refId, owner] of files) if (owner === draftKey) files.delete(refId);
      return { cleared, releasedAttachments: 0 };
    }),
    putAttachment: vi.fn(async (request: ComposerDraftAttachmentPutRequest) => {
      const from = request.copyFrom;
      if (!from || files.get(from.refId) !== from.draftKey) return null;
      const ref = { ...file(next++), name: request.name };
      files.set(ref.refId, request.draftKey);
      return ref;
    }),
    releaseAttachment: vi.fn(async ({ refId }: { refId: string }) => files.delete(refId)),
  };
  const attach = (key: string, ...refs: DraftAttachmentRef[]) => {
    for (const ref of refs) files.set(ref.refId, key);
    return refs;
  };
  const open = () => new ComposerDraftStore({ debounceMs: 0, transport });
  return { rows, files, transport, attach, open };
}

const message = (draft: ComposerDraft | null | undefined) => [
  draft?.text ?? "",
  (draft?.attachments ?? []).map((ref) => ref.name).join(),
];

describe("a draft kept for later", () => {
  it("leaves the box with its files and comes back after a restart", async () => {
    const { rows, files, attach, open } = disk();
    const before = open();
    before.update(main, { text: "later", attachments: attach(mainKey, file(1)) });
    const onApply = vi.fn();
    expect(await before.swapKept(main, { onApply })).toEqual({ result: "kept", missingFiles: 0 });
    expect(onApply).toHaveBeenCalledOnce();
    expect(message(before.get(mainKey))).toEqual(["", ""]);
    expect(message(rows.get(keptKey))).toEqual(["later", "file-1.txt"]);
    expect([...files.values()]).toEqual([keptKey]);

    const after = open();
    await after.load(main);
    expect(message(await after.loadKept(main))).toEqual(["later", "file-1.txt"]);
    expect((await after.swapKept(main))?.result).toBe("restored");
    expect(message(rows.get(mainKey))).toEqual(["later", "file-1.txt"]);
    expect(rows.has(keptKey)).toBe(false);
    expect(after.get(keptKey)).toBeNull();
    expect([...files.values()]).toEqual([mainKey]);
  });

  it("swaps with what is in the box and removes the files left behind", async () => {
    const { rows, files, attach, open } = disk();
    const store = open();
    store.update(main, { text: "first", attachments: attach(mainKey, file(1)) });
    await store.swapKept(main);
    store.update(main, { text: "second", attachments: attach(mainKey, file(2)) });
    expect((await store.swapKept(main))?.result).toBe("swapped");
    expect(message(rows.get(mainKey))).toEqual(["first", "file-1.txt"]);
    expect(message(rows.get(keptKey))).toEqual(["second", "file-2.txt"]);
    expect([...files.values()].sort()).toEqual([keptKey, mainKey].sort());
  });

  it("does nothing when there is nothing to keep or bring back", async () => {
    const { transport, open } = disk();
    const store = open();
    store.update(main, { text: "  " });
    expect(await store.swapKept(main)).toBeNull();
    expect(store.get(mainKey)?.text).toBe("  ");
    expect(transport.clear).not.toHaveBeenCalled();
  });

  it("leaves a new session's choices with the box", async () => {
    const { rows, open } = disk();
    const home = { ...main, taskId: null };
    const store = open();
    store.update(home, { text: "later", connectorsOff: ["mail"] });
    await store.swapKept(home);
    expect(rows.get(buildComposerDraftKey(home))).toMatchObject({
      text: "",
      connectorsOff: ["mail"],
    });
    expect(rows.get(buildComposerDraftKey({ ...kept, taskId: null }))).not.toHaveProperty(
      "connectorsOff",
    );
  });

  it("keeps the message in the box when a file or the draft cannot be saved", async () => {
    const { files, attach, transport, open } = disk();
    const store = open();
    const refs = attach(mainKey, file(1), file(2));
    store.update(main, { text: "later", attachments: refs });
    files.delete(file(2).refId);
    await expect(store.swapKept(main)).rejects.toThrow("file-2.txt");
    expect(store.get(mainKey)?.attachments).toEqual(refs);
    expect([...files.keys()]).toEqual([file(1).refId]);

    store.update(main, { attachments: [refs[0]] });
    await store.flush(mainKey);
    transport.upsert.mockRejectedValue(new Error("disk full"));
    await expect(store.swapKept(main)).rejects.toThrow("Could not save");
    expect(message(store.get(mainKey))).toEqual(["later", "file-1.txt"]);
    expect(store.get(keptKey)).toBeNull();
    expect([...files.keys()]).toEqual([file(1).refId]);
  });

  it("brings the text back when its file is gone, and says so", async () => {
    const { files, attach, open } = disk();
    const store = open();
    store.update(main, { text: "later", attachments: attach(mainKey, file(1)) });
    await store.swapKept(main);
    files.clear();
    expect(await store.swapKept(main)).toEqual({ result: "restored", missingFiles: 1 });
    expect(message(store.get(mainKey))).toEqual(["later", ""]);
  });

  it("follows another window that kept or brought one back", async () => {
    const { open } = disk();
    const [one, two] = [open(), open()];
    await two.loadKept(main);
    one.update(main, { text: "from one" });
    await one.swapKept(main);
    await two.load(main);
    two.update(main, { text: "from two" });
    expect((await two.swapKept(main))?.result).toBe("swapped");
    expect(two.get(mainKey)?.text).toBe("from one");
    expect((await one.loadKept(main))?.text).toBe("from two");

    await two.discardKept(main);
    expect(await one.loadKept(main)).toBeNull();
    expect(one.get(keptKey)).toBeNull();
  });

  it("does not keep a message that was just sent, whether or not its clear has started", async () => {
    for (const clearing of [true, false]) {
      const { rows, files, transport, attach, open } = disk();
      const store = open();
      store.update(main, { text: "later", attachments: attach(mainKey, file(1)) });
      await store.swapKept(main);
      const sent = store.update(main, { text: "sent", attachments: attach(mainKey, file(2)) });
      await store.flush(mainKey);
      const clear = transport.clear.getMockImplementation()!;
      transport.clear.mockImplementationOnce(async (request) => {
        await new Promise((resolve) => setTimeout(resolve, 20));
        return clear(request);
      });
      const cleared = clearing ? store.clearAfterAccepted(main, sent.revision) : undefined;
      expect((await store.swapKept(main, { boxIsEmpty: true }))?.result).toBe("restored");
      await cleared;
      await store.flushAll();
      expect(message(rows.get(mainKey))).toEqual(["later", "file-1.txt"]);
      expect(files.has(rows.get(mainKey)!.attachments[0].refId)).toBe(true);
      expect(rows.has(keptKey)).toBe(false);
    }
  });

  it("runs one swap at a time", async () => {
    const { open } = disk();
    const store = open();
    store.update(main, { text: "later" });
    const [first, second] = await Promise.all([store.swapKept(main), store.swapKept(main)]);
    expect([first?.result, second]).toEqual(["kept", null]);
    expect(store.get(keptKey)?.text).toBe("later");
  });

  it("gives each kept message its own 30 days", async () => {
    let now = 1_000;
    const store = new ComposerDraftStore({ now: () => now });
    store.update(main, { text: "first" });
    await store.swapKept(main);
    now = 5_000_000;
    store.update(main, { text: "second" });
    await store.swapKept(main);
    expect(store.get(keptKey)?.expiresAt).toBe(now + COMPOSER_DRAFT_DEFAULT_TTL_MS);
  });

  it("follows a new session to another folder, but never replaces one kept there", async () => {
    const { rows, open } = disk();
    const store = open();
    const home = { scope: "local" as const, workspaceId: "a", taskId: null };
    const other = { ...home, workspaceId: "b" };
    const keyOf = (owner: typeof home) => buildComposerDraftKey({ ...owner, surface: "kept" });
    store.update(home, { text: "later" });
    await store.swapKept(home);
    await store.carryKept(home, other);
    expect([rows.has(keyOf(home)), rows.get(keyOf(other))?.text]).toEqual([false, "later"]);
    store.update(home, { text: "another" });
    await store.swapKept(home);
    await store.carryKept(home, other);
    expect([rows.get(keyOf(home))?.text, rows.get(keyOf(other))?.text]).toEqual([
      "another",
      "later",
    ]);
  });
});
