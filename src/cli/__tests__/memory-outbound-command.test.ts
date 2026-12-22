import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildMemoryDirectArgs, parseArgs } from "../main";
import {
  formatMemorySearch,
  resolveWorkspaceScope,
  runMemoryOutboundCommand,
  type MemoryOutboundDeps,
} from "../memory-outbound-command";
import { MemoryHostProvider } from "../../electron/mcp/host/MemoryHostProvider";
import {
  isDirectMemoryMcpServe,
  reserveStdoutForProtocol,
} from "../../electron/utils/direct-run-stdio";

afterEach(() => {
  // The reserved writer outlives a module copy; each test starts without one.
  delete (globalThis as Record<symbol, unknown>)[Symbol.for("cowork.direct-run.protocol-stdout")];
});

describe("memory command arguments", () => {
  it("builds the stdio server arguments for mcp serve --memory", () => {
    expect(buildMemoryDirectArgs(parseArgs(["mcp", "serve", "--memory"]))).toEqual([
      "--memory-mcp-serve",
    ]);
    expect(
      buildMemoryDirectArgs(
        parseArgs(["mcp", "serve", "--memory", "--workspace", "Acme", "--history"]),
      ),
    ).toEqual(["--memory-mcp-serve", "--workspace-id", "Acme", "--history"]);
    expect(buildMemoryDirectArgs(parseArgs(["mcp", "serve"]))).toEqual({
      usage: expect.stringContaining("cowork mcp serve --memory"),
    });
  });

  it("builds memory search arguments, with the query from positional words", () => {
    expect(
      buildMemoryDirectArgs(
        parseArgs(["memory", "search", "release", "train", "--workspace", "ws-1", "--limit", "5"]),
      ),
    ).toEqual([
      "--memory-search",
      "--query",
      "release train",
      "--workspace-id",
      "ws-1",
      "--limit",
      "5",
    ]);
    expect(buildMemoryDirectArgs(parseArgs(["memory", "search"]))).toEqual({
      usage: expect.stringContaining('cowork memory search "<text>"'),
    });
    expect(buildMemoryDirectArgs(parseArgs(["memory", "list"]))).toEqual({
      usage: expect.any(String),
    });
  });

  it("resolves --workspace by id, then by a unique name", () => {
    const workspaces = [
      { id: "ws-1", name: "Acme" },
      { id: "ws-2", name: "Beta" },
      { id: "ws-3", name: "beta" },
    ];
    expect(resolveWorkspaceScope(undefined, workspaces)).toEqual({ workspaceId: null });
    expect(resolveWorkspaceScope("ws-2", workspaces)).toEqual({ workspaceId: "ws-2" });
    expect(resolveWorkspaceScope("acme", workspaces)).toEqual({ workspaceId: "ws-1" });
    expect(resolveWorkspaceScope("BETA", workspaces)).toEqual({
      error: expect.stringContaining("More than one"),
    });
    expect(resolveWorkspaceScope("nope", workspaces)).toEqual({
      error: "Workspace not found: nope",
    });
  });
});

function fakeBackendProvider(client: ConstructorParameters<typeof MemoryHostProvider>[0]) {
  return new MemoryHostProvider(client, {
    recall: async () => ({
      hits: [
        {
          lane: "repo",
          ref: "repo:MEMORY.md#L2",
          title: "Deploys go out on Tuesdays",
          snippet: "Deploys go out on Tuesdays",
          score: 1,
          laneRanks: { repo: 1 },
          source: "user_stated",
          createdAt: 0,
          provenance: { store: "memory_repo", file: "MEMORY.md" },
        },
      ],
      lanes: ["memory", "repo", "linked"],
      laneErrors: {},
      missing: [],
    }),
    memoryFile: async () => "# Memory",
    workspaceFile: async () => null,
    sources: async () => ({
      memoryFolder: { enabled: true, ready: true },
      teamRepos: [],
      linkedSources: [],
    }),
    contextAwarenessOn: () => true,
    searchHistory: async () => [],
    audit: () => undefined,
  });
}

function deps(overrides: Partial<MemoryOutboundDeps> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const clients: Array<{ name: string; workspaceId: string | null; includeHistory: boolean }> = [];
  const value: MemoryOutboundDeps = {
    db: {} as MemoryOutboundDeps["db"],
    listWorkspaces: async () => [{ id: "ws-1", name: "Acme" }],
    listWorkspacePaths: async () => [],
    stdin: new PassThrough(),
    writeOut: (text) => out.push(text),
    writeErr: (text) => err.push(text),
    startRepo: false,
    provider: (client) => {
      clients.push(client);
      return fakeBackendProvider(client);
    },
    ...overrides,
  };
  return { value, out, err, clients };
}

describe("cowork memory search", () => {
  it("prints JSON with query, lanes and hits", async () => {
    const { value, out, clients } = deps();
    const code = await runMemoryOutboundCommand(
      { command: "memory-search", query: "deploys", json: true, workspace: "Acme" },
      value,
    );
    expect(code).toBe(0);
    const parsed = JSON.parse(out.join(""));
    expect(parsed).toEqual({
      query: "deploys",
      lanes: ["memory", "repo", "linked"],
      hits: [
        {
          ref: "repo:MEMORY.md#L2",
          lane: "repo",
          title: "Deploys go out on Tuesdays",
          snippet: "Deploys go out on Tuesdays",
          score: 1,
          from: "memory folder: MEMORY.md",
        },
      ],
    });
    expect(clients[0]).toMatchObject({
      name: "cli: cowork memory search",
      workspaceId: "ws-1",
      includeHistory: false,
    });
  });

  it("prints plain text, and fails on a missing query or unknown workspace", async () => {
    const plain = deps();
    expect(
      await runMemoryOutboundCommand({ command: "memory-search", query: "deploys" }, plain.value),
    ).toBe(0);
    expect(plain.out.join("")).toContain(
      "1. Deploys go out on Tuesdays  (memory folder: MEMORY.md)",
    );
    const missing = deps();
    expect(
      await runMemoryOutboundCommand({ command: "memory-search", query: " " }, missing.value),
    ).toBe(1);
    const unknown = deps();
    expect(
      await runMemoryOutboundCommand(
        { command: "memory-search", query: "x", workspace: "Nope" },
        unknown.value,
      ),
    ).toBe(1);
    expect(unknown.err.join("")).toContain("Workspace not found");
    expect(formatMemorySearch({ query: "q", hits: [] })).toBe('No memory found for "q".\n');
  });
});

describe("cowork mcp serve --memory", () => {
  it("answers initialize and tools/list over stdio with the stdio client name", async () => {
    const stdin = new PassThrough();
    const { value, out, err, clients } = deps({ stdin });
    const running = runMemoryOutboundCommand({ command: "memory-mcp-serve", history: true }, value);
    stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} })}\n`);
    stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" })}\n`);
    stdin.end();
    expect(await running).toBe(0);
    const responses = out
      .join("")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    expect(responses[0].result.serverInfo.name).toBe("CoWork-OS Memory");
    expect(responses[1].result.tools.map((tool: { name: string }) => tool.name)).toEqual([
      "memory_search",
      "memory_read",
      "memory_sources",
      "history_search",
    ]);
    expect(clients[0]).toEqual({
      name: "stdio: cowork mcp serve",
      transport: "stdio",
      workspaceId: null,
      includeHistory: true,
    });
    // The banner goes to stderr: stdout carries protocol lines only.
    expect(err.join("")).toContain("read-only");
  });

  it("reserves the real stdout for protocol lines in the direct runner", () => {
    const argv = ["node", "/x/direct-run.js", "--memory-mcp-serve"];
    expect(isDirectMemoryMcpServe(argv)).toBe(true);
    expect(isDirectMemoryMcpServe(["node", "/x/direct-run.js", "--memory-search"])).toBe(false);
    const stdoutWrites: string[] = [];
    const stderrWrites: string[] = [];
    const stdout = { write: vi.fn((chunk: string) => stdoutWrites.push(chunk) > 0) };
    const stderr = { write: vi.fn((chunk: string) => stderrWrites.push(chunk) > 0) };
    const target = { log: vi.fn(), info: vi.fn(), debug: vi.fn(), error: vi.fn() };
    reserveStdoutForProtocol(argv, target, stdout as never, stderr as never);
    stdout.write("stray log\n");
    expect(stderrWrites).toEqual(["stray log\n"]);
    expect(stdoutWrites).toEqual([]);
    expect(target.log).toBe(target.error);
  });

  it("keeps one protocol writer across the two copies an installed CLI loads", async () => {
    // dist/electron (main.ts) and dist/cli (direct-run) each hold a compiled copy.
    const argv = ["electron", "app", "--cowork-cli-direct-run", "--memory-mcp-serve"];
    const out: string[] = [];
    const err: string[] = [];
    const stdout = { write: (chunk: string) => out.push(chunk) > 0 };
    const stderr = { write: (chunk: string) => err.push(chunk) > 0 };
    const target = { log: vi.fn(), info: vi.fn(), debug: vi.fn(), error: vi.fn() };
    const load = async () => {
      vi.resetModules();
      return await import("../../electron/utils/direct-run-stdio");
    };
    const main = await load();
    main.reserveStdoutForProtocol(argv, target, stdout as never, stderr as never);
    const cli = await load();
    expect(cli).not.toBe(main);
    cli.reserveStdoutForProtocol(argv, target, stdout as never, stderr as never);
    cli.protocolStdoutWriter()?.("reply\n");
    stdout.write("stray\n");
    expect(out).toEqual(["reply\n"]);
    expect(err).toEqual(["stray\n"]);
  });
});
