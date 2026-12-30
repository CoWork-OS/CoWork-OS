import { describe, expect, it, vi } from "vitest";
import {
  DRAFT_KEY_PREFIX,
  MAX_KEPT_DRAFTS,
  PullRequestDraftStore,
  readStoredDraft,
  type DraftComment,
} from "../pull-request-draft-store";

const URL_7 = "https://github.com/acme/widgets/pull/7";
const comment = (more: Partial<DraftComment> = {}): DraftComment => ({
  id: "1",
  path: "a.ts",
  side: "RIGHT",
  line: 3,
  quote: "x",
  body: "Why?",
  added: true,
  ...more,
});

function computer() {
  const entries = new Map<string, string>();
  const disk = {
    full: false,
    get length() {
      return entries.size;
    },
    key: (index: number) => [...entries.keys()][index] ?? null,
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (disk.full) throw new DOMException("Full", "QuotaExceededError");
      entries.set(key, value);
    },
    removeItem: (key: string) => void entries.delete(key),
  };
  let now = 0;
  const start = () =>
    new PullRequestDraftStore(
      () => disk,
      () => ++now,
    );
  return { entries, disk, start };
}

describe("what the person wrote and hasn't sent", () => {
  it("is there after a restart, for its own pull request only", () => {
    const { start } = computer();
    const store = start();
    store.update(URL_7, (draft) => ({
      ...draft,
      comments: [comment(), comment({ id: "2", added: false, body: "Half" })],
      text: "Almost",
      event: "REQUEST_CHANGES",
    }));
    store.setReply(URL_7, "T1", "Because");
    store.flush();
    const again = start();
    expect(again.get(URL_7.toUpperCase())).toEqual(store.get(URL_7));
    expect(again.get(`${URL_7}1`).comments).toEqual([]);
  });

  it("is stored a moment after typing, not with every key", () => {
    vi.useFakeTimers();
    try {
      const { entries, disk, start } = computer();
      const write = vi.spyOn(disk, "setItem");
      const store = start();
      for (const text of ["a", "ab", "abc"]) store.update(URL_7, (draft) => ({ ...draft, text }));
      expect(entries.size).toBe(0);
      vi.advanceTimersByTime(500);
      expect(write).toHaveBeenCalledTimes(1);
      expect(start().get(URL_7).text).toBe("abc");
    } finally {
      vi.useRealTimers();
    }
  });

  it("leaves nothing behind once all of it was sent or removed", () => {
    const { entries, start } = computer();
    const store = start();
    store.update(URL_7, (draft) => ({ ...draft, comments: [comment()] }));
    store.flush();
    expect(entries.size).toBe(1);
    store.updateComment(URL_7, "1", () => null);
    store.flush();
    expect(entries.size).toBe(0);
  });

  it("stays on screen when the computer has no room, and says so", () => {
    const { disk, start } = computer();
    const store = start();
    const heard = vi.fn();
    store.subscribe(heard);
    disk.full = true;
    store.update(URL_7, (draft) => ({ ...draft, text: "Long" }));
    store.flush();
    expect(store.stored).toBe(false);
    expect(store.get(URL_7).text).toBe("Long");
    expect(heard).toHaveBeenCalledTimes(2);
    disk.full = false;
    store.update(URL_7, (draft) => ({ ...draft, text: "Longer" }));
    store.flush();
    expect(store.stored).toBe(true);
    expect(start().get(URL_7).text).toBe("Longer");
  });

  it("works without any storage, and with a broken entry", () => {
    const store = new PullRequestDraftStore(() => {
      throw new Error("Denied");
    });
    store.update(URL_7, (draft) => ({ ...draft, text: "Kept" }));
    store.flush();
    expect(store.get(URL_7).text).toBe("Kept");
    for (const broken of ["{", "null", "[]", '"x"', '{"comments":7,"replies":[1],"event":"X"}'])
      expect(readStoredDraft(broken)).toEqual({
        comments: [],
        text: "",
        event: "COMMENT",
        replies: {},
      });
    const mixed = { comments: [{ id: 1 }, null, comment({ added: true })], text: "Still here" };
    expect(readStoredDraft(JSON.stringify(mixed))).toMatchObject({
      comments: [comment()],
      text: "Still here",
    });
  });

  it("keeps a sensible number of pull requests, and drops the one changed longest ago", () => {
    const { entries, start } = computer();
    entries.set("something else", "1");
    const store = start();
    const url = (number: number) => `https://github.com/acme/widgets/pull/${number}`;
    for (let number = 1; number <= MAX_KEPT_DRAFTS; number++) {
      store.update(url(number), (draft) => ({ ...draft, text: String(number) }));
      store.flush();
    }
    store.update(url(1), (draft) => ({ ...draft, text: "again" }));
    store.flush();
    store.update(url(99), (draft) => ({ ...draft, text: "new" }));
    store.flush();
    expect(entries.has("something else")).toBe(true);
    expect(entries.size).toBe(MAX_KEPT_DRAFTS + 1);
    expect(entries.has(DRAFT_KEY_PREFIX + url(2))).toBe(false);
    expect(start().get(url(1)).text).toBe("again");
  });
});
