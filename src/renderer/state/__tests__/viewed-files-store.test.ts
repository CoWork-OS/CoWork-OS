import { describe, expect, it, vi } from "vitest";
import { splitPatch } from "../../../shared/review-patch";
import {
  MAX_KEPT_REVIEWS,
  patchMark,
  VIEWED_KEY_PREFIX,
  viewedState,
  ViewedFilesStore,
} from "../viewed-files-store";

function memory() {
  const items = new Map<string, string>();
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
    key: (index: number) => [...items.keys()][index] ?? null,
    get length() {
      return items.size;
    },
  };
}

describe("files the person has gone through", () => {
  const patch = "@@ -1,2 +1,2 @@ start\n context\n-old\n+new";

  it("tells a changed file from one that only moved", () => {
    expect(patchMark("@@ -9,2 +12,2 @@ other\n context\n-old\n+new")).toBe(patchMark(patch));
    expect(patchMark(patch.replace("+new", "+newer"))).not.toBe(patchMark(patch));
    expect(patchMark(patch.replace(" context", " elsewhere"))).not.toBe(patchMark(patch));
    expect(patchMark(patch, "renamed", "a.ts")).not.toBe(patchMark(patch, "renamed", "b.ts"));
    // A line of the file that looks like the start of a block is still a line of the file.
    expect(patchMark("+@@ -1 +1 @@")).not.toBe(patchMark("+@@ -2 +2 @@"));
  });

  it("gives a file the same mark before and after it is committed", () => {
    const [pending] = splitPatch(
      '\nNew file · a.ts\n--- /dev/null\n+++ "b/a.ts"\n@@ -0,0 +1,1 @@\n+one\n' +
        '\nNew file · b.ts\n--- /dev/null\n+++ "b/b.ts"\n@@ -0,0 +1,1 @@\n+two\n',
    );
    const [committed] = splitPatch(
      "diff --git a/a.ts b/a.ts\nnew file mode 100644\nindex 0000000..1111111\n--- /dev/null\n+++ b/a.ts\n@@ -0,0 +1 @@\n+one\n",
    );
    expect(pending.title).toBe(committed.title);
    expect(patchMark(pending.content)).toBe(patchMark(committed.content));
  });

  it("keeps a tick until the file changes, also after a restart", () => {
    const storage = memory();
    const store = new ViewedFilesStore(() => storage);
    store.set("r", "a.ts", "1");
    const again = new ViewedFilesStore(() => storage);
    expect(viewedState(again.get("r"), "a.ts", "1")).toBe("viewed");
    expect(viewedState(again.get("r"), "a.ts", "2")).toBe("changed");
    expect(viewedState(again.get("r"), "b.ts", "1")).toBeUndefined();
    expect(viewedState(again.get("other"), "a.ts", "1")).toBeUndefined();
    again.set("r", "a.ts", undefined);
    expect(viewedState(again.get("r"), "a.ts", "2")).toBeUndefined();
    expect(storage.length).toBe(0);
  });

  it("counts pending changes as viewed once the same lines are committed", () => {
    const store = new ViewedFilesStore(memory);
    store.set("r", "a.ts", "1", "pending");
    expect(viewedState(store.get("r"), "a.ts", "1", "commit")).toBe("viewed");
    // The committed part was never ticked itself, so it can't have changed since.
    expect(viewedState(store.get("r"), "a.ts", "2", "commit")).toBeUndefined();
    expect(viewedState(store.get("r"), "a.ts", "2", "pending")).toBe("changed");
  });

  it("reads names every object has as plain file names", () => {
    const store = new ViewedFilesStore(memory);
    expect(viewedState(store.get("r"), "constructor", "1")).toBeUndefined();
    store.set("r", "constructor", "1");
    expect(viewedState(store.get("r"), "constructor", "1")).toBe("viewed");
  });

  it("drops the oldest reviews, and nothing of others", () => {
    const storage = memory();
    storage.setItem("something-else", "kept");
    let now = 0;
    const store = new ViewedFilesStore(
      () => storage,
      () => ++now,
    );
    for (let i = 0; i <= MAX_KEPT_REVIEWS; i++) store.set(`r${i}`, "a.ts", "1");
    expect(storage.getItem(`${VIEWED_KEY_PREFIX}r0`)).toBeNull();
    expect(storage.getItem(`${VIEWED_KEY_PREFIX}r1`)).not.toBeNull();
    expect(storage.getItem("something-else")).toBe("kept");
  });

  it("works without storage, and with a broken entry in it", () => {
    const refuse = () => {
      throw new Error("full");
    };
    const full = new ViewedFilesStore(() => ({ ...memory(), setItem: refuse, getItem: refuse }));
    full.set("r", "a.ts", "1");
    expect(viewedState(full.get("r"), "a.ts", "1")).toBe("viewed");
    const storage = memory();
    for (const broken of ["{", "null", '{"files":[1]}', '{"files":{"a.ts":{"changes":4}}}']) {
      storage.setItem(`${VIEWED_KEY_PREFIX}r`, broken);
      expect(new ViewedFilesStore(() => storage).get("r")).toEqual({});
    }
  });

  it("follows another window", () => {
    const storage = memory();
    const [one, two] = [new ViewedFilesStore(() => storage), new ViewedFilesStore(() => storage)];
    expect(one.get("r")).toEqual({});
    const heard = vi.fn();
    one.subscribe(heard);
    two.set("r", "a.ts", "1");
    one.reread("unrelated");
    expect(heard).not.toHaveBeenCalled();
    one.reread(`${VIEWED_KEY_PREFIX}r`);
    expect(heard).toHaveBeenCalledOnce();
    expect(viewedState(one.get("r"), "a.ts", "1")).toBe("viewed");
  });
});
