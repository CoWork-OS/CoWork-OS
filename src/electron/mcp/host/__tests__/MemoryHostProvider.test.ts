import { PassThrough } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import type { MemoryRecallHit, MemoryRecallQuery } from "../../../memory/memory-engine-contracts";
import type { MemoryRecallResult } from "../../../memory/MemoryRecall";
import {
  MEMORY_RESOURCE_URI,
  MemoryHostProvider,
  OUTBOUND_GLOBAL_SCOPE_ID,
  type MemoryHostBackend,
  type MemoryHostClient,
} from "../MemoryHostProvider";
import {
  MEMORY_HOST_MAX_MESSAGE_BYTES,
  MemoryHostSession,
  serveMemoryHostStdio,
} from "../memory-host-protocol";

function hit(overrides: Partial<MemoryRecallHit> = {}): MemoryRecallHit {
  return {
    lane: "memory",
    ref: "memory:11111111-1111-4111-8111-111111111111",
    title: "Prefers short answers",
    content: "Prefers short answers",
    snippet: "Prefers short answers",
    score: 1,
    laneRanks: { memory: 1 },
    source: "user_stated",
    createdAt: 1,
    kind: "preference",
    provenance: {},
    ...overrides,
  };
}

function backend(overrides: Partial<MemoryHostBackend> = {}) {
  const requests: MemoryRecallQuery[] = [];
  const audits: Array<{ client: string; transport: string; tool: string }> = [];
  const result = (hits: MemoryRecallHit[]): MemoryRecallResult => ({
    hits,
    lanes: ["memory", "repo", "linked"],
    laneErrors: {},
    missing: [],
  });
  const fake: MemoryHostBackend = {
    recall: vi.fn(async (request: MemoryRecallQuery) => {
      requests.push(request);
      return result([hit()]);
    }),
    memoryFile: vi.fn(async () => "# Memory\n- token ghp_abcdefghijklmnopqrstuvwxyz0123456789"),
    workspaceFile: vi.fn(async () => "# Acme"),
    sources: vi.fn(async () => ({
      memoryFolder: { enabled: true, ready: true },
      teamRepos: [],
      linkedSources: [],
    })),
    contextAwarenessOn: () => true,
    searchHistory: vi.fn(async () => [
      { url: "https://example.com/a", title: "Example", lastVisitAt: 5, visitCount: 2 },
    ]),
    audit: (entry) => audits.push(entry),
    ...overrides,
  };
  return { fake, requests, audits };
}

const GLOBAL: MemoryHostClient = {
  name: "stdio: cowork mcp serve",
  transport: "stdio",
  workspaceId: null,
  includeHistory: false,
};

describe("MemoryHostProvider", () => {
  it("offers exactly the read-only memory tools, all with readOnlyHint", () => {
    const provider = new MemoryHostProvider(GLOBAL, backend().fake);
    const tools = provider.getTools();
    expect(tools.map((tool) => tool.name)).toEqual([
      "memory_search",
      "memory_read",
      "memory_sources",
    ]);
    for (const tool of tools) {
      expect(tool.annotations?.readOnlyHint).toBe(true);
      expect(tool.annotations?.destructiveHint).toBe(false);
    }
  });

  it("shows history_search only when the client opted in and Context awareness is on", () => {
    const names = (client: MemoryHostClient, on: boolean) =>
      new MemoryHostProvider(client, backend({ contextAwarenessOn: () => on }).fake)
        .getTools()
        .map((tool) => tool.name);
    expect(names({ ...GLOBAL, includeHistory: true }, true)).toContain("history_search");
    expect(names({ ...GLOBAL, includeHistory: true }, false)).not.toContain("history_search");
    expect(names({ ...GLOBAL, includeHistory: false }, true)).not.toContain("history_search");
  });

  it("refuses history_search calls unless both switches are on", async () => {
    const off = new MemoryHostProvider(
      { ...GLOBAL, includeHistory: true },
      backend({ contextAwarenessOn: () => false }).fake,
    );
    await expect(off.executeTool("history_search", { query: "x" })).rejects.toThrow(/Unknown tool/);
    const { fake } = backend();
    const on = new MemoryHostProvider({ ...GLOBAL, includeHistory: true }, fake);
    const result = (await on.executeTool("history_search", {
      query: "example",
      since: "1970-01-01T00:00:00Z",
    })) as { results: Array<{ url: string }> };
    expect(result.results[0].url).toBe("https://example.com/a");
    expect(fake.searchHistory).toHaveBeenCalledWith({ query: "example", since: 0, limit: 10 });
  });

  it("asks recall for the owner-safe subset only", async () => {
    const { fake, requests } = backend();
    await new MemoryHostProvider(GLOBAL, fake).executeTool("memory_search", { query: "answers" });
    const request = requests[0];
    expect(request.surface).toBe("tool");
    expect(request.policy?.includePrivate).toBe(false);
    expect(request.scopes).toEqual(["global", "workspace"]);
    expect(request.kinds).not.toContain("commitment");
    expect(request.contactRef).toBeUndefined();
    expect(request.taskId).toBeUndefined();
    expect(request.lanes).toEqual(["memory", "repo", "linked"]);
    expect(request.workspaceId).toBeNull();
  });

  it("never searches conversations or knowledge, and archive only with a workspace scope", async () => {
    const provider = new MemoryHostProvider(GLOBAL, backend().fake);
    for (const lane of ["conversations", "knowledge"]) {
      await expect(
        provider.executeTool("memory_search", { query: "x", lanes: [lane] }),
      ).rejects.toThrow(/Invalid arguments/);
    }
    await expect(
      provider.executeTool("memory_search", { query: "x", lanes: ["archive"] }),
    ).rejects.toThrow(/not available/);
    const { fake, requests } = backend();
    await new MemoryHostProvider({ ...GLOBAL, workspaceId: "ws-1" }, fake).executeTool(
      "memory_search",
      { query: "x", lanes: ["archive"] },
    );
    expect(requests[0].lanes).toEqual(["archive"]);
  });

  it.each([
    "sk-ant-api03-" + "aB3-dE5_gH7-jK9mN1pQ",
    "github_pat_" + "11ABCDE_0123456789abcdef",
    "AIza" + "0123456789abcdefghijABCDEFGHIJ_-xyz",
  ])("never returns the key %s from search or read", async (key) => {
    const { fake } = backend({
      recall: async () => ({
        hits: [hit({ snippet: `key ${key} here`, content: `key ${key} here` })],
        lanes: ["memory"],
        laneErrors: {},
        missing: [],
      }),
    });
    const provider = new MemoryHostProvider(GLOBAL, fake);
    const found = JSON.stringify(await provider.executeTool("memory_search", { query: "x" }));
    const read = JSON.stringify(
      await provider.executeTool("memory_read", {
        ref: "memory:11111111-1111-4111-8111-111111111111",
      }),
    );
    for (const output of [found, read]) {
      expect(output).toContain("[REDACTED_SECRET] here");
      expect(output).not.toContain(key.slice(0, 16));
    }
  });

  it("drops hits of other lanes and commitments, and redacts what it returns", async () => {
    const { fake } = backend({
      recall: async () => ({
        hits: [
          hit({ snippet: "key ghp_abcdefghijklmnopqrstuvwxyz0123456789" }),
          hit({ ref: "event:1", lane: "conversations" }),
          hit({ ref: "memory:2", kind: "commitment" }),
        ],
        lanes: ["memory"],
        laneErrors: { linked: "/Users/sam/Vault: permission denied" },
        missing: [],
      }),
    });
    const result = (await new MemoryHostProvider(GLOBAL, fake).executeTool("memory_search", {
      query: "x",
    })) as { hits: Array<{ ref: string; snippet: string }>; unavailable?: string[] };
    expect(result.hits.map((entry) => entry.ref)).toEqual([
      "memory:11111111-1111-4111-8111-111111111111",
    ]);
    expect(result.hits[0].snippet).not.toContain("ghp_abcdefghij");
    // Which lane failed, never its message (paths, services).
    expect(result.unavailable).toEqual(["linked"]);
    expect(JSON.stringify(result)).not.toContain("/Users/sam");
  });

  it("refuses refs of excluded lanes in memory_read", async () => {
    const { fake } = backend();
    const provider = new MemoryHostProvider(GLOBAL, fake);
    for (const ref of [
      "event:12",
      "dce_abc",
      "kg:entity",
      "doc:1-2:notes.md",
      "archive:x",
      "nope",
    ]) {
      await expect(provider.executeTool("memory_read", { ref })).rejects.toThrow(/not available/);
    }
    expect(fake.recall).not.toHaveBeenCalled();
  });

  it("reads an allowed ref with the global sentinel scope", async () => {
    const { fake, requests } = backend();
    const result = (await new MemoryHostProvider(GLOBAL, fake).executeTool("memory_read", {
      ref: "repo:MEMORY.md#L3",
    })) as { content: string };
    expect(result.content).toBe("Prefers short answers");
    expect(requests[0].ids).toEqual(["repo:MEMORY.md#L3"]);
    expect(requests[0].workspaceId).toBe(OUTBOUND_GLOBAL_SCOPE_ID);
    expect(requests[0].policy?.includePrivate).toBe(false);
  });

  it("audits every call with client and tool, never the query", async () => {
    const { fake, audits } = backend();
    const provider = new MemoryHostProvider(GLOBAL, fake);
    await provider.executeTool("memory_search", { query: "secret project zebra" });
    await provider.executeTool("memory_sources", {});
    await provider.readResource(MEMORY_RESOURCE_URI);
    expect(audits).toEqual([
      { client: "stdio: cowork mcp serve", transport: "stdio", tool: "memory_search" },
      { client: "stdio: cowork mcp serve", transport: "stdio", tool: "memory_sources" },
      { client: "stdio: cowork mcp serve", transport: "stdio", tool: "resource MEMORY.md" },
    ]);
    expect(JSON.stringify(audits)).not.toContain("zebra");
  });

  it("serves MEMORY.md redacted and only the client's own workspace file", async () => {
    const provider = new MemoryHostProvider({ ...GLOBAL, workspaceId: "ws-1" }, backend().fake);
    expect(provider.getResources().map((resource) => resource.uri)).toEqual([
      MEMORY_RESOURCE_URI,
      "cowork-memory://workspace/ws-1.md",
    ]);
    const memory = await provider.readResource(MEMORY_RESOURCE_URI);
    expect(memory.contents[0].text).not.toContain("ghp_abcdefghij");
    await expect(provider.readResource("cowork-memory://workspace/ws-2.md")).rejects.toThrow(
      /not available/,
    );
    const global = new MemoryHostProvider(GLOBAL, backend().fake);
    expect(global.getResources()).toHaveLength(1);
    await expect(global.readResource("cowork-memory://workspace/ws-1.md")).rejects.toThrow();
  });
});

describe("MemoryHostSession over stdio", () => {
  it("answers initialize and tools/list, and refuses unknown tools and methods", async () => {
    const provider = new MemoryHostProvider(GLOBAL, backend().fake);
    const input = new PassThrough();
    const lines: string[] = [];
    const done = serveMemoryHostStdio(new MemoryHostSession(provider), input, (line) =>
      lines.push(line),
    );
    const send = (message: unknown) => input.write(`${JSON.stringify(message)}\n`);
    send({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-06-18" },
    });
    send({ jsonrpc: "2.0", method: "notifications/initialized" });
    send({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    send({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "memory_write" } });
    send({ jsonrpc: "2.0", id: 4, method: "prompts/list" });
    send({
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: { name: "memory_search", arguments: { query: "answers" } },
    });
    input.end();
    await done;
    const responses = lines.map((line) => JSON.parse(line));
    expect(responses.map((response) => response.id)).toEqual([1, 2, 3, 4, 5]);
    expect(responses[0].result.protocolVersion).toBe("2025-06-18");
    expect(responses[0].result.serverInfo.name).toBe("CoWork-OS Memory");
    expect(responses[1].result.tools.map((tool: { name: string }) => tool.name)).toEqual([
      "memory_search",
      "memory_read",
      "memory_sources",
    ]);
    expect(responses[2].error.message).toMatch(/Unknown tool/);
    expect(responses[3].error.code).toBe(-32601);
    expect(responses[4].result.structuredContent.hits).toHaveLength(1);
  });

  it("drops oversized stdio lines, whole or split, and keeps serving after them", async () => {
    const provider = new MemoryHostProvider(GLOBAL, backend().fake);
    const input = new PassThrough();
    const lines: string[] = [];
    const done = serveMemoryHostStdio(new MemoryHostSession(provider), input, (line) =>
      lines.push(line),
    );
    const big = JSON.stringify({
      jsonrpc: "2.0",
      id: 9,
      method: "ping",
      params: { pad: "x".repeat(MEMORY_HOST_MAX_MESSAGE_BYTES) },
    });
    // An oversized line followed by a valid one in the same chunk.
    input.write(`${big}\n${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" })}\n`);
    // An oversized line arriving in pieces: its tail must not be parsed as a message.
    input.write(big.slice(0, MEMORY_HOST_MAX_MESSAGE_BYTES / 2));
    input.write(big.slice(MEMORY_HOST_MAX_MESSAGE_BYTES / 2));
    input.write(`\n${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "ping" })}\n`);
    input.end();
    await done;
    const responses = lines.map((line) => JSON.parse(line));
    expect(responses.map((response) => response.error?.message ?? response.id)).toEqual([
      "Message too large",
      1,
      "Message too large",
      2,
    ]);
  });

  it("requires initialize before tools/list on stdio", async () => {
    const session = new MemoryHostSession(new MemoryHostProvider(GLOBAL, backend().fake));
    const response = await session.handle({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    expect(response?.error?.code).toBe(-32002);
  });
});
