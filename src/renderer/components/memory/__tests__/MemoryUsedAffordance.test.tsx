import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MemoryHubItem } from "../../../../shared/memory-hub-types";
import type { MemoryUsedForTask } from "../../../../shared/memory-used";
import {
  MemoryUsedAffordance,
  MemoryUsedView,
  describeMemoryWhy,
  describeRepoLineWhy,
  joinMemoryUsedRefs,
  openMemoryUsedKitFile,
  resolveMemoryUsedEntries,
  type MemoryUsedEntry,
} from "../MemoryUsedAffordance";
import { createMemoryUsedStore } from "../memory-used-store";
import {
  peekMemoryHubFocusWorkspace,
  requestMemoryHubFocus,
  takeMemoryHubFocus,
} from "../memory-hub-focus";

function hubItem(overrides: Partial<MemoryHubItem>): MemoryHubItem {
  return {
    id: "item-1",
    workspaceId: null,
    scope: "global",
    scopeRef: null,
    kind: "preference",
    subjectKey: "preference:0",
    content: "Prefers concise answers",
    source: "user_stated",
    trust: 1,
    confidence: 1,
    status: "active",
    pinned: false,
    private: false,
    reinforcedCount: 0,
    lastUsedAt: null,
    supersedesId: null,
    taskId: null,
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

const attribution = (replies: MemoryUsedForTask["replies"], ids: string[]): MemoryUsedForTask => ({
  taskId: "task-1",
  replies,
  replyEventIds: ids,
});

describe("joinMemoryUsedRefs", () => {
  it("lists what every reply of the turn used once, in the order it was used", () => {
    const replies: Record<string, string[]> = { a: ["memory:1", "memory:2"], b: ["memory:2", "x"] };
    const store = {
      getReply: (_task: string, id: string) =>
        replies[id] ? ({ refs: replies[id] } as never) : null,
    };
    expect(joinMemoryUsedRefs(store, "task-1", ["a", "unknown", "b"])).toBe(
      "memory:1\nmemory:2\nx",
    );
    expect(joinMemoryUsedRefs(store, "task-1", ["unknown"])).toBe("");
  });
});

describe("MemoryUsedView", () => {
  const entries: MemoryUsedEntry[] = [
    {
      ref: "memory:item-1",
      lane: "memory",
      itemId: "item-1",
      text: "Prefers concise answers",
      badge: { label: "You said", tone: "success" },
    },
    {
      ref: "archive:a-1",
      lane: "archive",
      text: "Deploy went through staging",
      badge: { label: "Task history", tone: "neutral" },
    },
    {
      ref: "memory:gone",
      lane: "memory",
      itemId: "gone",
      text: "This memory was deleted.",
      badge: { label: "Inferred", tone: "neutral" },
      unavailable: true,
    },
  ];
  const base = {
    count: 3,
    loading: false,
    error: null,
    canOpenHub: true,
    onToggle: () => undefined,
    onOpen: () => undefined,
  };

  it("offers Why, Correct and Delete on a remembered fact, and nothing on gone or history ones", () => {
    const actions = {
      why: async () => "",
      correct: async () => null,
      remove: async () => null,
    };
    const html = renderToStaticMarkup(
      <MemoryUsedView {...base} expanded entries={entries} actions={actions} />,
    );
    expect(html.match(/>Why</g)).toHaveLength(1);
    expect(html.match(/>Correct</g)).toHaveLength(1);
    expect(html.match(/>Delete</g)).toHaveLength(1);
    // Without actions, only the Memory Hub link.
    const plain = renderToStaticMarkup(<MemoryUsedView {...base} expanded entries={entries} />);
    expect(plain).not.toContain(">Why<");
  });

  it("explains why a fact was remembered in plain words", () => {
    expect(
      describeMemoryWhy({
        itemId: "item-1",
        source: "user_stated",
        summary: "You told CoWork OS this.",
        store: "user_profile",
        details: {},
        mergedRecords: 0,
        task: { id: "t1", title: "Plan the launch", available: true },
        trust: 1,
        confidence: 1,
        reinforcedCount: 3,
        lastUsedAt: null,
      } as Any),
    ).toBe('You told CoWork OS this. From the session "Plan the launch". Confirmed 3 times.');
  });

  it("shows only the count while collapsed", () => {
    const html = renderToStaticMarkup(
      <MemoryUsedView {...base} expanded={false} entries={entries} />,
    );
    expect(html).toContain("Memory used (3)");
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain("Prefers concise answers");
  });

  it("lists facts with their source badge and a Memory Hub link when expanded", () => {
    const html = renderToStaticMarkup(<MemoryUsedView {...base} expanded entries={entries} />);
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain("settings-badge--success");
    expect(html).toContain("You said");
    expect(html).toContain("Task history");
    expect(html).toContain("memory-used-item--gone");
    // One link: the live fact; not the history note and not the deleted fact.
    expect(html.match(/Open in Memory Hub/g)).toHaveLength(1);
    expect(
      renderToStaticMarkup(
        <MemoryUsedView {...base} expanded entries={entries} canOpenHub={false} />,
      ),
    ).not.toContain("Open in Memory Hub");
  });

  it("renders nothing for a reply that used no memory", () => {
    const store = createMemoryUsedStore(async () => attribution({}, []));
    expect(
      renderToStaticMarkup(
        <MemoryUsedAffordance taskId="task-1" workspaceId="ws-1" eventId="r1" store={store} />,
      ),
    ).toBe("");
  });
});

describe("resolveMemoryUsedEntries", () => {
  it("resolves memory folder lines in one batch and falls back to the file and line", async () => {
    const api = {
      getMemoryItem: vi.fn(),
      readMemoryRepoLines: vi.fn(async (refs: string[]) =>
        refs
          .filter((ref) => ref !== "repo:me.md#L9")
          .map((ref) => ({
            ref,
            text: ref === "repo:MEMORY.md#L3" ? "Prefers concise answers" : "Uses pnpm",
            path: ref.slice(5, ref.indexOf("#")),
            by: ref === "repo:MEMORY.md#L3" ? ("user" as const) : ("agent" as const),
          })),
      ),
    };
    const entries = await resolveMemoryUsedEntries(
      ["repo:MEMORY.md#L3", "repo:workspaces/cowork.md#L5", "repo:me.md#L9"],
      "ws-1",
      api,
    );
    expect(api.readMemoryRepoLines).toHaveBeenCalledTimes(1);
    expect(entries.map((entry) => [entry.lane, entry.badge.label, entry.text])).toEqual([
      ["repo", "Memory folder", "Prefers concise answers"],
      ["repo", "Memory folder", "Uses pnpm (saved by the agent)"],
      ["repo", "Memory folder", "me.md, line 9 in your memory folder."],
    ]);
  });

  it("keeps a memory folder line's ref and hash so it can be corrected or removed", async () => {
    const entries = await resolveMemoryUsedEntries(["repo:MEMORY.md#L3", "repo:me.md#L9"], "ws-1", {
      getMemoryItem: vi.fn(),
      readMemoryRepoLines: vi.fn(async () => [
        {
          ref: "repo:MEMORY.md#L3",
          text: "Prefers concise answers",
          path: "MEMORY.md",
          by: "user" as const,
          hash: "h1",
        },
        { ref: "repo:me.md#L9", text: "", path: "me.md", by: null },
      ]),
    });
    expect(entries[0].repoLine).toEqual({
      ref: "repo:MEMORY.md#L3",
      hash: "h1",
      text: "Prefers concise answers",
      path: "MEMORY.md",
      by: "user",
    });
    // A line that is gone has nothing to act on.
    expect(entries[1].repoLine).toBeUndefined();
    expect(describeRepoLineWhy(entries[0].repoLine!)).toBe(
      "Saved by you in your memory folder, MEMORY.md.",
    );
  });

  it("shows repo refs without the readLines bridge", async () => {
    const entries = await resolveMemoryUsedEntries(["repo:MEMORY.md#L3"], "ws-1", {
      getMemoryItem: vi.fn(),
    });
    expect(entries[0]).toMatchObject({
      lane: "repo",
      text: "MEMORY.md, line 3 in your memory folder.",
    });
  });

  it("resolves facts through the Memory Hub get and history notes in one batch", async () => {
    const api = {
      getMemoryItem: vi.fn(async ({ id }: { id: string }) => {
        if (id === "missing") throw new Error("Memory item not found");
        return {
          item: hubItem({
            id,
            source: id === "inferred" ? "inferred" : "user_stated",
            status: id === "deleted" ? "deleted" : "active",
          }),
          previous: [],
          supersededBy: null,
        };
      }),
      getMemoryDetails: vi.fn(async () => [{ id: "a-1", content: "Deploy  went\nfine" }]),
    };
    const entries = await resolveMemoryUsedEntries(
      [
        "memory:item-1",
        "memory:inferred",
        "memory:deleted",
        "memory:missing",
        "archive:a-1",
        "archive:a-2",
        "garbage",
      ],
      "ws-1",
      api,
    );
    expect(api.getMemoryDetails).toHaveBeenCalledTimes(1);
    expect(api.getMemoryDetails).toHaveBeenCalledWith({ workspaceId: "ws-1", ids: ["a-1", "a-2"] });
    expect(entries.map((entry) => [entry.ref, entry.badge.label, !!entry.unavailable])).toEqual([
      ["memory:item-1", "You said", false],
      ["memory:inferred", "Inferred", false],
      ["memory:deleted", "You said", true],
      ["memory:missing", "Memory", true],
      ["archive:a-1", "Task history", false],
      ["archive:a-2", "Task history", true],
    ]);
    expect(entries[0]).toMatchObject({ itemId: "item-1", text: "Prefers concise answers" });
    expect(entries[4].text).toBe("Deploy went fine");
  });
});

describe("game brief receipt (kit lane)", () => {
  const base = {
    count: 1,
    loading: false,
    error: null,
    canOpenHub: true,
    onToggle: () => undefined,
    onOpen: () => undefined,
  };

  it("resolves kit:.cowork/GAME.md to the Game brief badge and fixed text", async () => {
    const api = { getMemoryItem: vi.fn(), getMemoryDetails: vi.fn(async () => []) };
    const entries = await resolveMemoryUsedEntries(["kit:.cowork/GAME.md"], "ws-1", api);
    expect(entries).toEqual([
      {
        ref: "kit:.cowork/GAME.md",
        lane: "kit",
        kitRelPath: ".cowork/GAME.md",
        text: "CoWork OS read the game brief (.cowork/GAME.md) for this reply.",
        badge: { label: "Game brief", tone: "neutral" },
      },
    ]);
    expect(api.getMemoryItem).not.toHaveBeenCalled();
    expect(api.getMemoryDetails).not.toHaveBeenCalled();
  });

  it("shows no Why, Correct or Delete on the game brief, and Open only with an opener", async () => {
    const entries = await resolveMemoryUsedEntries(["kit:.cowork/GAME.md"], "ws-1", {
      getMemoryItem: vi.fn(),
    });
    const actions = { why: async () => "", correct: async () => null, remove: async () => null };
    const html = renderToStaticMarkup(
      <MemoryUsedView {...base} expanded entries={entries} actions={actions} />,
    );
    expect(html).toContain("settings-badge--neutral");
    expect(html).toContain("Game brief");
    expect(html).toContain("CoWork OS read the game brief (.cowork/GAME.md) for this reply.");
    expect(html).not.toContain(">Why<");
    expect(html).not.toContain(">Correct<");
    expect(html).not.toContain(">Delete<");
    expect(html).not.toContain("Open in Memory Hub");
    expect(html).not.toContain("Open GAME.md");
    const withOpen = renderToStaticMarkup(
      <MemoryUsedView {...base} expanded entries={entries} onOpenKitFile={() => undefined} />,
    );
    expect(withOpen).toContain("Open GAME.md");
  });

  it("opens the brief with the task's workspace id", async () => {
    const [entry] = await resolveMemoryUsedEntries(["kit:.cowork/GAME.md"], "ws-1", {
      getMemoryItem: vi.fn(),
    });
    const openWorkspaceKitFile = vi.fn(async () => true);
    await expect(openMemoryUsedKitFile(entry, "ws-7", { openWorkspaceKitFile })).resolves.toBe(
      true,
    );
    expect(openWorkspaceKitFile).toHaveBeenCalledWith({
      workspaceId: "ws-7",
      relPath: ".cowork/GAME.md",
    });
    const failing = vi.fn(async () => {
      throw new Error("nope");
    });
    await expect(
      openMemoryUsedKitFile(entry, "ws-7", { openWorkspaceKitFile: failing }),
    ).resolves.toBe(false);
  });

  it("never opens anything for a non-kit entry", async () => {
    const openWorkspaceKitFile = vi.fn(async () => true);
    const entry: MemoryUsedEntry = {
      ref: "archive:a-1",
      lane: "archive",
      text: "x",
      badge: { label: "Task history", tone: "neutral" },
    };
    await expect(openMemoryUsedKitFile(entry, "ws-1", { openWorkspaceKitFile })).resolves.toBe(
      false,
    );
    expect(openWorkspaceKitFile).not.toHaveBeenCalled();
  });
});

describe("memory used store", () => {
  afterEach(() => vi.useRealTimers());

  it("fetches once per task for the replies that ask, and notifies subscribers", async () => {
    vi.useFakeTimers();
    const fetcher = vi.fn(async () =>
      attribution({ r1: { eventId: "r1", refs: ["memory:a"], surfaces: ["chat"] } }, ["r1", "r2"]),
    );
    const store = createMemoryUsedStore(fetcher, { delayMs: 10 });
    const listener = vi.fn();
    store.subscribe(listener);
    store.request("task-1", "ws-1", "r1");
    store.request("task-1", "ws-1", "r2");
    await vi.advanceTimersByTimeAsync(20);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledWith({ workspaceId: "ws-1", taskId: "task-1" });
    expect(listener).toHaveBeenCalled();
    expect(store.getReply("task-1", "r1")?.refs).toEqual(["memory:a"]);
    expect(store.getReply("task-1", "r2")).toBeNull();

    // Known replies do not refetch; a new reply does, once.
    store.request("task-1", "ws-1", "r1");
    store.request("task-1", "ws-1", "r2");
    await vi.advanceTimersByTimeAsync(20);
    expect(fetcher).toHaveBeenCalledTimes(1);
    store.request("task-1", "ws-1", "r3");
    store.request("task-1", "ws-1", "r3");
    await vi.advanceTimersByTimeAsync(20);
    expect(fetcher).toHaveBeenCalledTimes(2);
    store.request("task-1", "ws-1", "r3");
    await vi.advanceTimersByTimeAsync(20);
    expect(fetcher).toHaveBeenCalledTimes(2);

    store.invalidate("task-1");
    expect(store.getReply("task-1", "r1")).toBeNull();
  });

  it("swallows fetch failures", async () => {
    vi.useFakeTimers();
    const store = createMemoryUsedStore(
      async () => {
        throw new Error("no");
      },
      { delayMs: 1 },
    );
    store.request("task-1", "ws-1", "r1");
    await vi.advanceTimersByTimeAsync(5);
    expect(store.getReply("task-1", "r1")).toBeNull();
  });
});

describe("Memory Hub focus", () => {
  it("hands one focus request to the Memory Hub", () => {
    requestMemoryHubFocus({ itemId: "item-1", query: "  Prefers   concise answers " });
    expect(takeMemoryHubFocus()).toEqual({ itemId: "item-1", query: "Prefers concise answers" });
    expect(takeMemoryHubFocus()).toBeNull();
  });

  it("carries the task's workspace so the Hub switches to it", () => {
    requestMemoryHubFocus({ itemId: "item-1", query: "tea", workspaceId: " ws-2 " });
    expect(peekMemoryHubFocusWorkspace()).toBe("ws-2");
    expect(takeMemoryHubFocus("ws-2")).toEqual({
      itemId: "item-1",
      query: "tea",
      workspaceId: "ws-2",
    });
    expect(peekMemoryHubFocusWorkspace()).toBeNull();

    // A tab showing another workspace drops the request instead of filtering its list.
    requestMemoryHubFocus({ itemId: "item-1", query: "tea", workspaceId: "ws-2" });
    expect(takeMemoryHubFocus("ws-1")).toBeNull();
    expect(takeMemoryHubFocus("ws-2")).toBeNull();
  });
});
