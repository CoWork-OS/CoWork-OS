/**
 * The consolidated memory tools (audit §8.3): memory_recall, memory_remember,
 * memory_forget and context_recall. Memory
 * items live in a real in-memory SQLite database written through MemoryWriter; the
 * archive, conversation index and integrations are mocked.
 */
import type Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  capture: vi.fn(),
  getFullDetails: vi.fn(),
  deleteEntries: vi.fn(),
  evaluate: vi.fn(),
  durableEnabled: false,
  durableSearch: vi.fn(),
  durableDescribe: vi.fn(),
  describeConversationHit: vi.fn(),
  searchConversation: vi.fn(),
  getSettings: vi.fn(),
}));

vi.mock("../../../memory/MemoryService", () => ({
  MemoryService: {
    capture: mocks.capture,
    getFullDetails: mocks.getFullDetails,
    deleteEntries: mocks.deleteEntries,
    getSettings: mocks.getSettings,
  },
}));
vi.mock("../../../memory/MemoryWriteGate", () => ({
  MemoryWriteGate: { evaluate: mocks.evaluate },
}));
vi.mock("../../../memory/DurableContextService", () => ({
  DurableContextService: {
    isEnabled: () => mocks.durableEnabled,
    search: mocks.durableSearch,
    describe: mocks.durableDescribe,
    describeConversationHit: mocks.describeConversationHit,
    searchConversation: mocks.searchConversation,
  },
}));
vi.mock("../../../security/access-profile-paths", () => ({
  evaluateWorkspaceFilesystemAccess: () => ({ decision: "allow" }),
}));

import { MemoryTools, isExplicitRememberRequest } from "../memory-tools";
import { MemoryWriter } from "../../../memory/MemoryWriter";
import { MemoryItemsRepository } from "../../../memory/MemoryItemsRepository";
import { MemoryRecallService, type MemoryRecallDeps } from "../../../memory/MemoryRecall";
import { MemoryRecallStore } from "../../../memory/memory-recall-sql";
import { MemoryRepoService } from "../../../memory/repo/MemoryRepoService";
import { parseMemoryRepoLine } from "../../../memory/repo/memory-repo-format";
import {
  createMemoryItemsTestDb,
  nativeSqliteAvailable,
  rowsOf,
} from "../../../memory/__tests__/memory-items-test-db";

const describeWithSqlite = nativeSqliteAvailable ? describe : describe.skip;

const workspace = {
  id: "ws-1",
  name: "Workspace One",
  path: "/tmp/ws-1",
  createdAt: 0,
  permissions: { read: true, write: true, delete: false, network: false, shell: false },
} as Any;

function makeDaemon(userMessage = "fix the deploy script", prompt = "fix the deploy script") {
  return {
    logEvent: vi.fn(),
    requestApproval: vi.fn(async () => true),
    getTask: vi.fn(() => ({ id: "task-1", prompt, rawPrompt: prompt })),
    getTaskEvents: vi.fn(() =>
      userMessage
        ? [{ type: "user_message", timestamp: 5, payload: { message: userMessage } }]
        : [],
    ),
  } as Any;
}

describe("memory tool definitions", () => {
  it("offers four tools with when-to-use guidance and a small schema budget", () => {
    const tools = MemoryTools.getToolDefinitions();
    expect(tools.map((tool) => tool.name)).toEqual([
      "memory_recall",
      "memory_remember",
      "memory_forget",
      "context_recall",
    ]);
    for (const tool of tools) {
      expect(tool.description).toMatch(/Use it when/);
    }
    // ~4.3K tokens for 26 schemas before consolidation (RECALL-2); keep the four near 1K
    // (chars / 4). memory_remember's `source` (WP15) took it just past 1,000.
    const tokens = Math.ceil(tools.reduce((sum, tool) => sum + JSON.stringify(tool).length, 0) / 4);
    expect(tokens).toBeLessThan(1025);
    expect(tools.find((tool) => tool.name === "memory_remember")?.input_schema.required).toEqual([
      "content",
      "kind",
    ]);
  });

  it("recognizes explicit remember requests in several languages", () => {
    for (const text of [
      "Remember that I use tabs",
      "please don't forget the staging URL",
      "From now on answer in German",
      "Merk dir: Deployments am Freitag sind verboten",
      "Bunu unutma: toplantı salı günü",
      "call me Sam",
    ]) {
      expect({ text, explicit: isExplicitRememberRequest(text) }).toEqual({ text, explicit: true });
    }
    expect(isExplicitRememberRequest("fix the deploy script")).toBe(false);
  });
});

describeWithSqlite("memory tools", () => {
  let db: Database.Database;
  let writer: MemoryWriter;
  let recallDeps: MemoryRecallDeps;

  beforeEach(async () => {
    vi.clearAllMocks();
    mocks.durableEnabled = false;
    mocks.evaluate.mockResolvedValue({ allowed: true });
    mocks.capture.mockResolvedValue({ id: "arch-1" });
    mocks.getFullDetails.mockResolvedValue([]);
    mocks.deleteEntries.mockResolvedValue(1);
    mocks.getSettings.mockResolvedValue({ enabled: true, privacyMode: "normal" });
    mocks.searchConversation.mockResolvedValue([]);
    mocks.durableSearch.mockResolvedValue([]);
    db = await createMemoryItemsTestDb(["ws-1", "ws-2"]);
    writer = new MemoryWriter({ repository: new MemoryItemsRepository(db) });
    MemoryWriter.setInstance(writer);
    const repository = new MemoryItemsRepository(db);
    recallDeps = {
      searchItems: async (request) => new MemoryRecallStore(db).searchItems(request),
      markItemsUsed: async (ids) => {
        await repository.markUsed(ids, 777);
      },
      searchArchive: vi.fn(async () => []),
      archiveDetails: async (ids) => mocks.getFullDetails(ids),
      archiveHiddenIds: vi.fn(async () => new Set<string>()),
      recordArchiveUse: vi.fn(),
      searchConversation: vi.fn(async () => []),
      describeConversation: vi.fn(async () => null),
      searchKnowledgeGraph: vi.fn(async () => []),
      getKnowledgeEntity: vi.fn(async () => null),
      searchMarkdown: vi.fn(async () => []),
      readTextFile: vi.fn(async () => ""),
      laneEnabled: () => true,
      now: () => Date.now(),
    };
    MemoryRecallService.setDefault(new MemoryRecallService(recallDeps));
  });

  afterEach(() => {
    MemoryRecallService.setDefault(null);
    MemoryWriter.setInstance(null);
    db.close();
  });

  const seed = async (content: string, overrides: Record<string, unknown> = {}) => {
    const result = await writer.ingest({
      content,
      kind: "project_fact",
      scope: "workspace",
      workspaceId: "ws-1",
      source: "curated",
      ...overrides,
    } as Any);
    if (result.status !== "written") throw new Error("seed failed");
    return result.item;
  };

  describe("memory_recall", () => {
    it("returns a compact index, then full content that counts as a use", async () => {
      const item = await seed("Deploys go through the staging branch first");
      const tools = new MemoryTools(workspace, makeDaemon(), "task-1");

      const index = await tools.recall({ query: "deploy staging" });
      expect(index.totalFound).toBe(1);
      const [hit] = index.results as Array<Record<string, unknown>>;
      expect(hit).toMatchObject({
        id: `memory:${item.id}`,
        lane: "memory",
        kind: "project_fact",
        source: "curated",
        relevance: 1,
      });
      expect(hit.snippet).toContain("staging branch");
      expect(hit.content).toBeUndefined();
      expect(index.next).toContain('detail "full"');
      expect(rowsOf(db, "id = ?", item.id)[0].last_used_at).toBeNull();

      const full = await tools.recall({ ids: [`memory:${item.id}`] });
      expect((full.results as Array<Record<string, unknown>>)[0].content).toBe(
        "Deploys go through the staging branch first",
      );
      expect(rowsOf(db, "id = ?", item.id)[0].last_used_at).toBe(777);
    });

    it("never returns another workspace's items, even by id", async () => {
      const foreign = await seed("Secret roadmap", { workspaceId: "ws-2" });
      const tools = new MemoryTools(workspace, makeDaemon(), "task-1");
      expect((await tools.recall({ query: "secret roadmap" })).totalFound).toBe(0);
      const byId = await tools.recall({ ids: [`memory:${foreign.id}`] });
      expect(byId.totalFound).toBe(0);
      expect(byId.notFound).toEqual([`memory:${foreign.id}`]);
    });

    it("reports a failed recall as an error, not as no results (RECALL-3)", async () => {
      vi.mocked(recallDeps.searchConversation).mockRejectedValue(new Error("index offline"));
      const tools = new MemoryTools(workspace, makeDaemon(), "task-1");
      const result = await tools.recall({ query: "deploy", scopes: ["conversations"] });
      expect(result.success).toBe(false);
      expect(String(result.error)).toContain("index offline");
      expect(String(result.error)).toContain("Recall did not run");

      vi.mocked(recallDeps.searchConversation).mockResolvedValue([]);
      const empty = await tools.recall({ query: "deploy", scopes: ["conversations"] });
      expect(empty.error).toBeUndefined();
      expect(empty.totalFound).toBe(0);
    });

    it("needs a query unless it lists saved facts", async () => {
      await seed("Pinned rule", { kind: "rule", pinned: true });
      const tools = new MemoryTools(workspace, makeDaemon(), "task-1");
      expect((await tools.recall({ scopes: ["conversations"] })).success).toBe(false);
      expect((await tools.recall({})).totalFound).toBe(1);
    });
  });

  describe("channel caller read and forget authority", () => {
    it.each([false, undefined])(
      "denies all recall lanes and forgetting for non-owner DM (%s)",
      async (owner) => {
        const daemon = makeDaemon();
        daemon.getTask.mockReturnValue({
          id: "task-1",
          agentConfig: {
            originChannel: "telegram",
            gatewayContext: "private",
            gatewaySenderIsOwner: owner,
          },
        });
        const tools = new MemoryTools(workspace, daemon, "task-1");
        const recall = vi.spyOn(MemoryRecallService.getDefault(), "recall");
        expect(
          await tools.recall({
            query: "owner secret",
            scopes: ["memory", "conversations"],
          }),
        ).toMatchObject({ success: false, results: [], totalFound: 0 });
        expect(await tools.forget({ match: "owner secret" })).toMatchObject({ success: false });
        expect(recall).not.toHaveBeenCalled();
        expect(daemon.requestApproval).not.toHaveBeenCalled();
        recall.mockRestore();
      },
    );
    it("allows verified owner DM recall", async () => {
      const daemon = makeDaemon();
      daemon.getTask.mockReturnValue({
        id: "task-1",
        agentConfig: {
          originChannel: "telegram",
          gatewayContext: "private",
          gatewaySenderIsOwner: true,
        },
      });
      const recall = vi.spyOn(MemoryRecallService.getDefault(), "recall");
      const result = await new MemoryTools(workspace, daemon, "task-1").recall({});
      expect(result.success).not.toBe(false);
      expect(recall).toHaveBeenCalledOnce();
      recall.mockRestore();
    });

    it("takes on the sources of a task whose conversation it quotes, not those behind a memory item", async () => {
      const daemon = makeDaemon() as Any;
      daemon.carryUntrustedSources = vi.fn();
      const hit = { kind: "event", title: "", snippet: "text", score: 1, createdAt: Date.now() };
      const recall = vi.spyOn(MemoryRecallService.getDefault(), "recall").mockResolvedValue({
        hits: [
          { ...hit, ref: "event:1", lane: "conversations", provenance: { taskId: "task-other" } },
          { ...hit, ref: "event:2", lane: "conversations", provenance: { taskId: "task-other" } },
          { ...hit, ref: "archive:1", lane: "archive", provenance: { taskId: "task-archived" } },
          { ...hit, ref: "memory:1", lane: "memory", provenance: { store: "memory" } },
        ],
        lanes: ["conversations", "archive", "memory"],
        laneErrors: {},
        missing: [],
      } as Any);
      const result = await new MemoryTools(workspace, daemon, "task-1").recall({ query: "deploy" });
      expect(result.totalFound).toBe(4);
      // An excerpt of another conversation is that run's text; a reviewed memory item is not.
      expect(daemon.carryUntrustedSources.mock.calls).toEqual([["task-other", "task-1"]]);
      recall.mockRestore();
    });

    it("counts recalled linked notes as external input", async () => {
      const daemon = makeDaemon() as Any;
      daemon.recordSensitiveSourceRead = vi.fn();
      const hit = { kind: "note", title: "", snippet: "text", score: 1, createdAt: Date.now() };
      const recall = vi.spyOn(MemoryRecallService.getDefault(), "recall").mockResolvedValue({
        hits: [
          {
            ...hit,
            ref: "linked:s1:Clips/page.md#S0",
            lane: "linked",
            provenance: { store: "linked_memory", linkedSource: "Vault", file: "Clips/page.md" },
          },
          { ...hit, ref: "memory:1", lane: "memory", provenance: { store: "memory" } },
        ],
        lanes: ["linked", "memory"],
        laneErrors: {},
        missing: [],
      } as Any);
      await new MemoryTools(workspace, daemon, "task-1").recall({ query: "page" });
      // A vault can hold clipped pages: a memory write after this goes to the inbox.
      expect(daemon.recordSensitiveSourceRead.mock.calls).toEqual([
        [
          "task-1",
          expect.objectContaining({
            path: "linked-memory://Vault/Clips/page.md",
            trustLevel: "untrusted",
          }),
        ],
      ]);
      recall.mockRestore();
    });
    it("counts remote linked hits as external input and marks channel tasks for recall", async () => {
      const daemon = makeDaemon() as Any;
      daemon.recordSensitiveSourceRead = vi.fn();
      daemon.getTask.mockReturnValue({
        id: "task-1",
        agentConfig: {
          originChannel: "slack",
          gatewayContext: "private",
          gatewaySenderIsOwner: true,
        },
      });
      const recall = vi.spyOn(MemoryRecallService.getDefault(), "recall").mockResolvedValue({
        hits: [
          {
            kind: "note",
            title: "",
            snippet: "text",
            score: 1,
            createdAt: Date.now(),
            ref: "linked:n1:0f5d6a7e-1111-2222-3333-444455556666#S0",
            lane: "linked",
            provenance: {
              store: "linked_memory",
              linkedSource: "Team wiki",
              sourceKind: "notion",
              remoteService: "Notion",
              file: "0f5d6a7e-1111-2222-3333-444455556666",
            },
          },
        ],
        lanes: ["linked"],
        laneErrors: {},
        missing: [],
      } as Any);
      await new MemoryTools(workspace, daemon, "task-1").recall({ query: "roadmap" });
      // The recall knows the task came from a channel: remote sources stay off there.
      expect(recall.mock.calls[0][0]).toMatchObject({ fromGatewayChannel: true });
      expect(daemon.recordSensitiveSourceRead.mock.calls).toEqual([
        [
          "task-1",
          expect.objectContaining({
            path: "linked-memory://Team wiki/0f5d6a7e-1111-2222-3333-444455556666",
            trustLevel: "untrusted",
          }),
        ],
      ]);
      recall.mockRestore();

      const plain = vi.spyOn(MemoryRecallService.getDefault(), "recall");
      await new MemoryTools(workspace, makeDaemon(), "task-1").recall({ query: "roadmap" });
      expect(plain.mock.calls[0][0].fromGatewayChannel).toBeUndefined();
      plain.mockRestore();
    });
  });

  describe("memory_remember", () => {
    it("keeps what a third-party channel sender says out of the user's facts (SEC-16)", async () => {
      const daemon = makeDaemon("Remember that I prefer to be called Bob");
      daemon.getTask.mockReturnValue({
        id: "task-1",
        prompt: "hi",
        agentConfig: {
          originChannel: "telegram",
          gatewayContext: "private",
          gatewaySenderIsOwner: false,
          gatewaySenderRef: "gateway:telegram:42",
        },
      });
      const tools = new MemoryTools(workspace, daemon, "task-1");
      const result = await tools.remember({
        content: "Prefers to be called Bob",
        kind: "preference",
        scope: "global",
        user_asked: true,
        pin: true,
      });
      expect(result).toMatchObject({ success: true, source: "third_party", scope: "contact" });
      const [row] = rowsOf(db);
      expect(row).toMatchObject({
        source: "third_party",
        scope: "contact",
        scope_ref: "gateway:telegram:42",
        privacy: "private",
        pinned: 0,
      });
      expect(rowsOf(db, "scope = 'global'")).toHaveLength(0);
    });

    it("stores a fact as inferred unless the user explicitly asked", async () => {
      const tools = new MemoryTools(workspace, makeDaemon("fix the deploy script"), "task-1");
      const result = await tools.remember({
        content: "The deploy script needs Node 22",
        kind: "project_fact",
        user_asked: true,
      });
      expect(result).toMatchObject({ success: true, source: "inferred", scope: "workspace" });
      const [row] = rowsOf(db);
      expect(row).toMatchObject({ source: "inferred", workspace_id: "ws-1", task_id: "task-1" });
    });

    it("does not pin a fact the agent saved on its own", async () => {
      const tools = new MemoryTools(workspace, makeDaemon("fix the deploy script"), "task-1");
      const result = await tools.remember({
        content: "Deploys need the VPN connected",
        kind: "rule",
        pin: true,
      });
      expect(result).toMatchObject({ success: true, source: "inferred" });
      expect(result).not.toHaveProperty("pinned");
      expect(result.note).toMatch(/only when the user asks/);
      expect(rowsOf(db)[0]).toMatchObject({ pinned: 0 });
    });

    it("stores a user-stated, global preference when the user asked to remember it", async () => {
      const tools = new MemoryTools(
        workspace,
        makeDaemon("Remember that I prefer concise answers"),
        "task-1",
      );
      const result = await tools.remember({
        content: "Prefers concise answers",
        kind: "preference",
        user_asked: true,
        pin: true,
      });
      expect(result).toMatchObject({
        success: true,
        source: "user_stated",
        scope: "global",
        pinned: true,
      });
      expect(rowsOf(db)[0]).toMatchObject({ workspace_id: null, scope: "global", trust: 1 });
    });

    it("keeps a single-valued subject: an inference cannot replace what the user stated", async () => {
      const asked = new MemoryTools(workspace, makeDaemon("my name is Sam, remember it"), "task-1");
      await asked.remember({
        content: "Sam",
        kind: "identity",
        subject: "preferred_name",
        user_asked: true,
      });
      const inferred = new MemoryTools(workspace, makeDaemon("thanks"), "task-1");
      const result = await inferred.remember({
        content: "Samuel",
        kind: "identity",
        subject: "preferred_name",
      });
      expect(result).toMatchObject({ success: false, reason: "outranked" });
    });

    it("sends history kinds to the archive and task-scoped facts to the task", async () => {
      const tools = new MemoryTools(workspace, makeDaemon(), "task-1");
      expect(
        await tools.remember({ content: "Login fix failed twice", kind: "error" }),
      ).toMatchObject({
        success: true,
        id: "archive:arch-1",
      });
      expect(mocks.capture).toHaveBeenCalledWith(
        "ws-1",
        "task-1",
        "error",
        "Login fix failed twice",
        false,
        expect.objectContaining({ forceCapture: true }),
      );
      const scoped = await tools.remember({
        content: "Working branch is fix/login",
        kind: "project_fact",
        scope: "task",
      });
      expect(scoped).toMatchObject({ success: true, scope: "task" });
      expect(rowsOf(db)[0]).toMatchObject({ scope: "task", scope_ref: "task-1" });
    });

    it("validates input and reports skipped writes", async () => {
      const tools = new MemoryTools(workspace, makeDaemon(), "task-1");
      expect((await tools.remember({ content: "", kind: "rule" })).success).toBe(false);
      expect(String((await tools.remember({ content: "x y z", kind: "bogus" })).error)).toContain(
        "kind must be one of",
      );
      const secret = await tools.remember({
        content: "sk-ant-api03-AbCdEfGhIjKlMnOpQrStUvWxYz0123456789AbCdEfGh",
        kind: "project_fact",
      });
      expect(secret).toMatchObject({ success: false });
    });

    it("stages the write when memory writes need approval", async () => {
      mocks.evaluate.mockResolvedValue({
        allowed: false,
        staged: true,
        pendingId: "p-1",
        summary: "",
      });
      const tools = new MemoryTools(workspace, makeDaemon(), "task-1");
      const result = await tools.remember({ content: "Never deploy on Fridays", kind: "rule" });
      expect(result).toMatchObject({ success: true, staged: true, pendingId: "p-1" });
      expect(rowsOf(db)).toHaveLength(0);
      // The approval replays the memory_items candidate itself through MemoryWriter.
      expect(mocks.evaluate.mock.calls[0][0]).toMatchObject({
        target: "curated",
        action: "remember",
        payload: { action: "remember", kind: "rule", scope: "workspace", source: "inferred" },
      });
    });

    it("falls back to the archive when the fact store is not running", async () => {
      MemoryWriter.setInstance(null);
      const tools = new MemoryTools(workspace, makeDaemon(), "task-1");
      const result = await tools.remember({ content: "Never deploy on Fridays", kind: "rule" });
      expect(result).toMatchObject({ success: true, stored: "archive", type: "constraint" });
    });
  });

  describe("memory_forget", () => {
    it("deletes an item by id and scrubs it", async () => {
      const item = await seed("Old staging URL is old.example.com", {
        sourceRef: { store: "curated", id: "cur-9" },
      });
      const tools = new MemoryTools(workspace, makeDaemon(), "task-1");
      expect(await tools.forget({ id: `memory:${item.id}` })).toEqual({
        success: true,
        forgotten: `memory:${item.id}`,
      });
      expect(rowsOf(db, "id = ?", item.id)[0]).toMatchObject({ status: "deleted", content: "" });
    });

    it("refuses another workspace's item and another workspace's archive row", async () => {
      const foreign = await seed("Other workspace fact", { workspaceId: "ws-2" });
      mocks.getFullDetails.mockResolvedValue([{ id: "a-2", workspaceId: "ws-2", content: "x" }]);
      const tools = new MemoryTools(workspace, makeDaemon(), "task-1");
      expect((await tools.forget({ id: `memory:${foreign.id}` })).success).toBe(false);
      expect(rowsOf(db, "id = ?", foreign.id)[0].status).toBe("active");
      expect((await tools.forget({ id: "archive:a-2" })).success).toBe(false);
      expect(mocks.deleteEntries).not.toHaveBeenCalled();
    });

    it("deletes this workspace's archive row", async () => {
      mocks.getFullDetails.mockResolvedValue([{ id: "a-1", workspaceId: "ws-1", content: "x" }]);
      const tools = new MemoryTools(workspace, makeDaemon(), "task-1");
      expect(await tools.forget({ id: "archive:a-1" })).toEqual({
        success: true,
        forgotten: "archive:a-1",
      });
      expect(mocks.deleteEntries).toHaveBeenCalledWith("ws-1", ["a-1"]);
    });

    it("forgets by match only when exactly one memory contains every term", async () => {
      const keep = await seed("Coffee machine is on floor 2");
      const target = await seed("Parking spot number is 42");
      await seed("Parking garage closes at 22");
      const tools = new MemoryTools(workspace, makeDaemon(), "task-1");

      const ambiguous = await tools.forget({ match: "parking" });
      expect(ambiguous.success).toBe(false);
      expect(ambiguous.candidates).toHaveLength(2);

      expect(await tools.forget({ match: "parking spot 42" })).toEqual({
        success: true,
        forgotten: `memory:${target.id}`,
      });
      expect(rowsOf(db, "id = ?", keep.id)[0].status).toBe("active");
      expect((await tools.forget({ match: "nothing like this" })).success).toBe(false);
    });

    it("forgets a memory repo entry by match through the repo service", async () => {
      const file = [
        "# Me",
        "",
        "- Parking spot number is 42 [by: agent; source: cowork://tasks/task-1]",
        "- Coffee machine is on floor 2",
      ].join("\n");
      recallDeps.memoryRepo = () => ({
        listFiles: async () => ["me.md"],
        readFile: async (relPath) => (relPath === "me.md" ? file : null),
        stamp: async () => "1",
      });
      const forgetLine = vi.fn(async (_path: string, line: number) => ({
        removed: parseMemoryRepoLine(file.split("\n")[line - 1], line),
      }));
      MemoryRepoService.setInstance({
        isWritable: () => true,
        entryAt: async (_path: string, line: number) =>
          parseMemoryRepoLine(file.split("\n")[line - 1], line),
        forget: forgetLine,
      } as Any);
      try {
        const daemon = makeDaemon();
        const tools = new MemoryTools(workspace, daemon, "task-1");
        expect(await tools.forget({ match: "parking spot 42" })).toEqual({
          success: true,
          forgotten: "repo:me.md#L3",
        });
        expect(forgetLine).toHaveBeenCalledWith(
          "me.md",
          3,
          expect.objectContaining({ taskId: "task-1" }),
        );
        // This task's own agent line: no approval needed.
        expect(daemon.requestApproval).not.toHaveBeenCalled();
      } finally {
        MemoryRepoService.setInstance(null);
      }
    });

    describe("approval", () => {
      it("asks before deleting a memory and keeps it when the user declines", async () => {
        const item = await seed("The user prefers dark mode", {
          kind: "preference",
          scope: "global",
          workspaceId: null,
          source: "user_stated",
        });
        const daemon = makeDaemon();
        daemon.requestApproval.mockResolvedValueOnce(false);
        const tools = new MemoryTools(workspace, daemon, "task-1");

        const denied = await tools.forget({ id: `memory:${item.id}`, reason: "outdated" });
        expect(denied).toMatchObject({ success: false, denied: true });
        expect(daemon.requestApproval).toHaveBeenCalledWith(
          "task-1",
          "memory_delete",
          expect.stringContaining("dark mode"),
          expect.objectContaining({
            tool: "memory_forget",
            memory: `memory:${item.id}`,
            source: "user_stated",
            reason: "outdated",
          }),
        );
        expect(rowsOf(db, "id = ?", item.id)[0].status).toBe("active");

        expect((await tools.forget({ id: `memory:${item.id}` })).success).toBe(true);
        expect(rowsOf(db, "id = ?", item.id)[0].status).toBe("deleted");
      });

      it("forgets a fact this task's agent inferred without asking", async () => {
        const daemon = makeDaemon();
        const tools = new MemoryTools(workspace, daemon, "task-1");
        const remembered = await tools.remember({
          content: "The build uses pnpm workspaces",
          kind: "project_fact",
          scope: "task",
        });
        expect(remembered).toMatchObject({ success: true });
        expect(await tools.forget({ id: String(remembered.id) })).toEqual({
          success: true,
          forgotten: remembered.id,
        });
        expect(daemon.requestApproval).not.toHaveBeenCalled();
      });

      it("asks for inferred facts of other tasks, for match deletes and for archive rows", async () => {
        const other = await seed("Release notes live in docs/releases", {
          source: "inferred",
          taskId: "task-0",
          sourceRef: { store: "agent_tool", id: "r-1", taskId: "task-0" },
        });
        mocks.getFullDetails.mockResolvedValue([
          { id: "a-1", workspaceId: "ws-1", content: "Deploy went fine" },
        ]);
        const daemon = makeDaemon();
        daemon.requestApproval.mockResolvedValue(false);
        const tools = new MemoryTools(workspace, daemon, "task-1");

        expect((await tools.forget({ id: `memory:${other.id}` })).denied).toBe(true);
        expect((await tools.forget({ match: "release notes docs" })).denied).toBe(true);
        expect((await tools.forget({ id: "archive:a-1" })).denied).toBe(true);
        expect(daemon.requestApproval).toHaveBeenCalledTimes(3);
        expect(rowsOf(db, "id = ?", other.id)[0].status).toBe("active");
        expect(mocks.deleteEntries).not.toHaveBeenCalled();
      });
    });

    it("points knowledge-graph and conversation ids to the right place", async () => {
      const tools = new MemoryTools(workspace, makeDaemon(), "task-1");
      expect(String((await tools.forget({ id: "kg:e-1" })).error)).toContain("kg_delete_entity");
      expect((await tools.forget({ id: "event:dce_3" })).success).toBe(false);
      expect((await tools.forget({})).success).toBe(false);
    });
  });

  describe("context_recall", () => {
    it("searches the active task's conversation index when durable context is off", async () => {
      mocks.searchConversation.mockResolvedValue([
        { id: "dce_4", kind: "event", role: "user", timestamp: 1_000, snippet: "use port 8080" },
      ]);
      const tools = new MemoryTools(workspace, makeDaemon(), "task-1");
      const result = await tools.contextRecall({ query: "port" });
      expect(mocks.durableSearch).not.toHaveBeenCalled();
      expect(mocks.searchConversation).toHaveBeenCalledWith(
        expect.objectContaining({ workspaceId: "ws-1", taskId: "task-1", query: "port" }),
      );
      expect(result.results).toEqual([
        expect.objectContaining({ id: "dce_4", role: "user", snippet: "use port 8080" }),
      ]);
    });

    it("searches compacted context first when durable context is on", async () => {
      mocks.durableEnabled = true;
      mocks.durableSearch.mockResolvedValue([
        { id: "dcs_1", kind: "summary", timestamp: 1_000, snippet: "deployment plan" },
      ]);
      const tools = new MemoryTools(workspace, makeDaemon(), "task-1");
      const result = await tools.contextRecall({ query: "deployment", limit: 1 });
      expect(mocks.durableSearch).toHaveBeenCalledWith({
        workspaceId: "ws-1",
        taskId: "task-1",
        query: "deployment",
        limit: 1,
      });
      expect(mocks.searchConversation).not.toHaveBeenCalled();
      expect(result.results).toEqual([expect.objectContaining({ id: "dcs_1", kind: "summary" })]);
    });

    it("expands a result by id within the active task", async () => {
      mocks.describeConversationHit.mockResolvedValue({
        id: "dce_4",
        kind: "message",
        workspaceId: "ws-1",
        taskId: "task-1",
        timestamp: 1_000,
        text: "user (user_message): use port 8080",
      });
      const tools = new MemoryTools(workspace, makeDaemon(), "task-1");
      const result = await tools.contextRecall({ id: "dce_4" });
      expect(mocks.describeConversationHit).toHaveBeenCalledWith({
        workspaceId: "ws-1",
        taskId: "task-1",
        id: "dce_4",
      });
      expect(result.result).toMatchObject({ id: "dce_4", text: expect.stringContaining("8080") });
      expect((await tools.contextRecall({})).success).toBe(false);
    });
  });

  describe("retired memory tools", () => {
    it("has no entry point for the retired names", () => {
      const tools = new MemoryTools(workspace, makeDaemon(), "task-1") as Any;
      expect(tools.executeLegacyAlias).toBeUndefined();
      expect(tools.curate).toBeUndefined();
    });

    it("keeps context_recall on the active task, whatever task id is passed", async () => {
      mocks.durableEnabled = true;
      mocks.durableSearch.mockResolvedValue([]);
      mocks.searchConversation.mockResolvedValue([]);
      const tools = new MemoryTools(workspace, makeDaemon(), "task-1");
      await tools.contextRecall({
        query: "x",
        taskId: "other",
        explicitUserRequest: true,
      } as Any);
      expect(mocks.durableSearch).toHaveBeenCalledWith(
        expect.objectContaining({ taskId: "task-1" }),
      );
    });
  });
});
