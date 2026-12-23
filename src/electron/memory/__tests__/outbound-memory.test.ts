/**
 * Outbound memory (docs/linked-memory-design.md §5): the owner-safe subset other agents read.
 * The memory lane runs real SQL over `memory_items`; the memory folder, team repos and linked
 * sources are fakes, so each exclusion is checked end to end through MemoryHostProvider.
 */
import type Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const teamRepos = vi.hoisted(() => ({ list: [] as unknown[] }));
vi.mock("../repo/memory-repo-team", () => ({
  teamMemoryReposFor: () => teamRepos.list,
  teamMemoryRepoStatuses: () => [],
}));

import { MemoryItemsRepository } from "../MemoryItemsRepository";
import { MemoryWriter, type MemoryCandidate } from "../MemoryWriter";
import { MemoryRecallStore } from "../memory-recall-sql";
import type { MemoryRecallDeps } from "../MemoryRecall";
import type { Memory } from "../../database/repositories";
import { MemoryRepoService } from "../repo/MemoryRepoService";
import { LinkedMemoryRegistry } from "../linked/LinkedMemoryRegistry";
import {
  contextAwarenessAllowsHistory,
  createOutboundMemoryBackend,
  ownerSafeRecallDeps,
  ownerSafeRepoFile,
} from "../outbound-memory";
import { MemoryHostProvider, type MemoryHostClient } from "../../mcp/host/MemoryHostProvider";
import { createMemoryItemsTestDb, nativeSqliteAvailable } from "./memory-items-test-db";
import type { AwarenessConfig } from "../../../shared/types";

const describeWithSqlite = nativeSqliteAvailable ? describe : describe.skip;

const FILES: Record<string, string> = {
  "MEMORY.md": "# Memory\n- Deploys go out on Tuesdays [by: user]\n",
  "lessons.md": "- Deploys need a changelog entry [by: user]\n",
  "inbox.md": "- Deploys may be moved (unreviewed) [by: agent]\n",
  "swarms/goal-1/notes.md": "- Deploys swarm note [by: agent]\n",
  "bots/helper.md": "- Deploys bot note [by: agent]\n",
  "workspaces/acme.md": "- Deploys for acme use the blue pipeline [by: user]\n",
  "workspaces/other.md": "- Deploys for other client are frozen [by: user]\n",
};

/** Reads ignore case, like the default macOS and Windows file systems. */
function caseInsensitiveRead(files: Record<string, string>) {
  return async (file: string) => {
    const match = Object.keys(files).find((name) => name.toLowerCase() === file.toLowerCase());
    return match ? files[match] : null;
  };
}

function fakeRepoService(): MemoryRepoService {
  return {
    root: "/nonexistent/memory",
    isReady: () => true,
    listFiles: async () => Object.keys(FILES),
    readFile: caseInsensitiveRead(FILES),
    workspaceFile: async (id: string) => (id === "ws-1" ? "workspaces/acme.md" : null),
  } as unknown as MemoryRepoService;
}

function linkedSource(id: string, remote: boolean) {
  return {
    id,
    name: remote ? "Notion" : "Vault",
    kind: remote ? "notion" : "obsidian",
    ...(remote ? { remote: { service: "Notion", allowInChannels: true } } : {}),
    search: vi.fn(async () => [
      {
        file: "deploys.md",
        mtimeMs: 1,
        coverage: 1,
        section: { index: 0, line: 1, title: "Deploys", text: "Deploys checklist" },
      },
    ]),
    readSection: vi.fn(async () => null),
  };
}

describeWithSqlite("outbound memory (owner-safe subset)", () => {
  let db: Database.Database;
  let writer: MemoryWriter;
  let base: MemoryRecallDeps;
  let clock: number;
  const local = linkedSource("local-1", false);
  const remote = linkedSource("remote-1", true);

  const remember = async (overrides: Partial<MemoryCandidate>) => {
    const result = await writer.ingest({
      content: "placeholder",
      kind: "project_fact",
      scope: "workspace",
      workspaceId: "ws-1",
      source: "curated",
      ...overrides,
    });
    if (result.status !== "written") throw new Error(`not written: ${result.reason}`);
    return result.item;
  };

  const provider = (client: Partial<MemoryHostClient> = {}) =>
    new MemoryHostProvider(
      {
        name: "test client",
        transport: "http",
        workspaceId: null,
        includeHistory: false,
        ...client,
      },
      createOutboundMemoryBackend({
        db,
        client: {
          name: "test client",
          transport: "http",
          workspaceId: null,
          includeHistory: false,
          ...client,
        },
        recallDeps: base,
        awarenessConfig: () => null,
      }),
    );

  beforeEach(async () => {
    db = await createMemoryItemsTestDb(["ws-1", "ws-2"]);
    clock = 1_000_000;
    writer = new MemoryWriter({
      repository: new MemoryItemsRepository(db),
      now: () => (clock += 10),
    });
    base = {
      searchItems: async (request) => new MemoryRecallStore(db).searchItems(request),
      markItemsUsed: vi.fn(async () => undefined),
      searchArchive: vi.fn(async () => []),
      archiveDetails: vi.fn(async () => []),
      archiveHiddenIds: vi.fn(async () => new Set<string>()),
      recordArchiveUse: vi.fn(),
      searchConversation: vi.fn(async () => []),
      describeConversation: vi.fn(async () => null),
      searchKnowledgeGraph: vi.fn(async () => []),
      getKnowledgeEntity: vi.fn(async () => null),
      searchMarkdown: vi.fn(async () => []),
      readTextFile: vi.fn(async () => ""),
      laneEnabled: () => true,
      now: () => clock,
    };
    MemoryRepoService.setInstance(fakeRepoService());
    await LinkedMemoryRegistry.setInstance({
      sourcesFor: () => [local, remote],
      statuses: () => [],
      source: () => null,
      dispose: async () => undefined,
    } as unknown as LinkedMemoryRegistry);
    local.search.mockClear();
    remote.search.mockClear();
    teamRepos.list = [];
  });

  afterEach(async () => {
    MemoryRepoService.setInstance(null);
    await LinkedMemoryRegistry.setInstance(null);
    db.close();
  });

  it("never returns private, task, contact, commitment or other-workspace items", async () => {
    const shared = await remember({
      content: "Deploys are approved by the release lead",
      kind: "preference",
      scope: "global",
      workspaceId: null,
    });
    await remember({
      content: "Deploys private note",
      scope: "global",
      workspaceId: null,
      privacy: "private",
    });
    await remember({ content: "Deploys task note", scope: "task", scopeRef: "task-1" });
    await remember({
      content: "Deploys contact note",
      source: "third_party",
      scope: "contact",
      scopeRef: "contact-7",
      workspaceId: null,
    });
    await remember({
      content: "Deploys promised to Sam",
      kind: "commitment",
      scope: "global",
      workspaceId: null,
    });
    await remember({ content: "Deploys for ws-2", workspaceId: "ws-2" });

    const result = (await provider().executeTool("memory_search", {
      query: "deploys",
      lanes: ["memory"],
    })) as { hits: Array<{ ref: string }> };
    expect(result.hits.map((hit) => hit.ref)).toEqual([`memory:${shared.id}`]);

    const scoped = await remember({ content: "Deploys for ws-1 go through staging" });
    const read = (await provider()
      .executeTool("memory_read", {
        ref: `memory:${scoped.id}`,
      })
      .catch((error: Error) => error)) as Error;
    // A global-only client cannot read a workspace item even with its ref.
    expect(read).toBeInstanceOf(Error);
    await expect(
      provider().executeTool("memory_read", { ref: `memory:${shared.id}` }),
    ).resolves.toMatchObject({ content: expect.stringContaining("release lead") });
  });

  it("leaves swarm, bot, inbox and other workspace files out of the memory folder", async () => {
    const titles = async (client: Partial<MemoryHostClient>) =>
      (
        (await provider(client).executeTool("memory_search", {
          query: "deploys",
          lanes: ["repo"],
          limit: 30,
        })) as { hits: Array<{ ref: string }> }
      ).hits.map((hit) => hit.ref.replace(/#L\d+$/, ""));
    expect((await titles({})).sort()).toEqual(["repo:MEMORY.md", "repo:lessons.md"]);
    expect((await titles({ workspaceId: "ws-1" })).sort()).toEqual([
      "repo:MEMORY.md",
      "repo:lessons.md",
      "repo:workspaces/acme.md",
    ]);
    for (const ref of [
      "repo:inbox.md#L1",
      "repo:swarms/goal-1/notes.md#L1",
      "repo:bots/helper.md#L1",
      "repo:workspaces/other.md#L1",
      // Case-changed paths open the same files on a case-insensitive file system.
      "repo:Inbox.md#L1",
      "repo:INBOX.md#L1",
      "repo:Swarms/goal-1/notes.md#L1",
      "repo:BOTS/helper.md#L1",
      "repo:Workspaces/other.md#L1",
    ]) {
      await expect(
        provider({ workspaceId: "ws-1" }).executeTool("memory_read", { ref }),
      ).rejects.toThrow(/Not found/);
    }
  });

  it("serves team files only by their exact listed name", async () => {
    const teamFiles: Record<string, string> = {
      "MEMORY.md": "- Deploys team rule [by: user]\n",
      "workspaces/acme.md": "- Deploys team acme rule [by: user]\n",
    };
    teamRepos.list = [
      {
        name: "core",
        service: {
          root: "/nonexistent/team",
          listFiles: async () => Object.keys(teamFiles),
          readFile: caseInsensitiveRead(teamFiles),
        },
      },
    ];
    const read = (ref: string) =>
      provider({ workspaceId: "ws-1" }).executeTool("memory_read", { ref });
    await expect(read("team:core:MEMORY.md#L1")).resolves.toBeTruthy();
    for (const ref of ["team:core:workspaces/acme.md#L1", "team:core:Workspaces/acme.md#L1"]) {
      await expect(read(ref)).rejects.toThrow(/Not found/);
    }
  });

  it("searches local linked sources only: remote ones are never asked", async () => {
    const result = (await provider().executeTool("memory_search", {
      query: "deploys",
      lanes: ["linked"],
    })) as { hits: Array<{ ref: string; from?: string }> };
    expect(result.hits).toHaveLength(1);
    expect(result.hits[0].from).toBe("linked: Vault");
    expect(local.search).toHaveBeenCalledTimes(1);
    expect(remote.search).not.toHaveBeenCalled();
    await expect(
      provider().executeTool("memory_read", { ref: "linked:remote-1:~YWJj#S0" }),
    ).rejects.toThrow();
    expect(remote.readSection).not.toHaveBeenCalled();
  });

  it("refuses the conversation and knowledge backends even if asked directly", async () => {
    const deps = ownerSafeRecallDeps({
      workspaceId: "ws-1",
      workspaceFile: () => null,
      workspaceMemoryOn: () => true,
      base,
    });
    expect(deps.laneEnabled("conversations")).toBe(false);
    expect(deps.laneEnabled("knowledge")).toBe(false);
    await expect(
      deps.searchConversation({ workspaceId: "ws-1", query: "x", limit: 1 }),
    ).rejects.toThrow(/not available/);
    await expect(deps.searchKnowledgeGraph("ws-1", "x", 1)).rejects.toThrow(/not available/);
    await deps.markItemsUsed(["a"]);
    expect(base.markItemsUsed).not.toHaveBeenCalled();
  });

  it("keeps private and other-workspace archive rows out, and archive off without a scope", async () => {
    const row = (id: string, workspaceId: string, isPrivate: boolean): Memory =>
      ({ id, workspaceId, isPrivate, type: "decision", content: id, createdAt: 1 }) as Memory;
    base.archiveDetails = vi.fn(async () => [
      row("own", "ws-1", false),
      row("private", "ws-1", true),
      row("other", "ws-2", false),
    ]);
    const scoped = ownerSafeRecallDeps({
      workspaceId: "ws-1",
      workspaceFile: () => null,
      workspaceMemoryOn: () => true,
      base,
    });
    expect((await scoped.archiveDetails(["own", "private", "other"])).map((m) => m.id)).toEqual([
      "own",
    ]);
    const global = ownerSafeRecallDeps({
      workspaceId: null,
      workspaceFile: () => null,
      workspaceMemoryOn: () => true,
      base,
    });
    expect(global.laneEnabled("archive")).toBe(false);
    expect(await global.archiveDetails(["own"])).toEqual([]);
  });
});

describe("outbound memory helpers", () => {
  it("decides which memory folder files other agents may read", () => {
    expect(ownerSafeRepoFile("MEMORY.md", null)).toBe(true);
    expect(ownerSafeRepoFile("inbox.md", null)).toBe(false);
    expect(ownerSafeRepoFile("swarms/a/b.md", null)).toBe(false);
    expect(ownerSafeRepoFile("bots/x.md", null)).toBe(false);
    expect(ownerSafeRepoFile("workspaces/a.md", null)).toBe(false);
    expect(ownerSafeRepoFile("workspaces/a.md", "workspaces/a.md")).toBe(true);
    expect(ownerSafeRepoFile("workspaces/b.md", "workspaces/a.md")).toBe(false);
  });

  it("treats Context awareness as on only with the browser source on and private mode off", () => {
    const config = (privateModeEnabled: boolean, browser: boolean) =>
      ({
        privateModeEnabled,
        defaultTtlMinutes: 60,
        sources: { browser: { enabled: browser } },
      }) as unknown as AwarenessConfig;
    expect(contextAwarenessAllowsHistory(config(false, true))).toBe(true);
    expect(contextAwarenessAllowsHistory(config(true, true))).toBe(false);
    expect(contextAwarenessAllowsHistory(config(false, false))).toBe(false);
    expect(contextAwarenessAllowsHistory(null)).toBe(false);
  });
});
