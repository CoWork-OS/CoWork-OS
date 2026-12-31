/**
 * `cowork mcp serve --memory` and `cowork memory search` in the direct runner
 * (docs/linked-memory-design.md §5, docs/cli.md). Both read the owner-safe memory subset through
 * MemoryHostProvider, headlessly: the runner opens the profile database and memory store, starts
 * the memory folder read-only (no export, no sync timer) and serves or searches. Nothing is
 * written except the activity log entry each call leaves.
 *
 * Scope: global memory only unless `--workspace <id|name>` names a workspace, the least an
 * unnamed client should see. `--history` lets `history_search` appear, and only while Context
 * awareness is on.
 */
import type Database from "better-sqlite3";
import type { Readable } from "node:stream";
import { MEMORY_RECALL_MAX_LIMIT } from "../electron/memory/MemoryRecall";
import { startMemoryRepo, stopMemoryRepo } from "../electron/memory/repo/memory-repo-bootstrap";
import {
  CLI_MEMORY_CLIENT_NAME,
  STDIO_MEMORY_CLIENT_NAME,
  createOutboundMemoryProvider,
} from "../electron/memory/outbound-memory";
import type { MemoryHostProvider } from "../electron/mcp/host/MemoryHostProvider";
import { MemoryHostSession, serveMemoryHostStdio } from "../electron/mcp/host/memory-host-protocol";

export interface MemoryOutboundArgs {
  command: "memory-search" | "memory-mcp-serve";
  query?: string;
  /** Workspace id or name; empty = global memory only. */
  workspace?: string;
  history?: boolean;
  limit?: number;
  json?: boolean;
}

export interface MemoryOutboundDeps {
  db: Database.Database;
  /** Workspaces to resolve `--workspace` against (temporary ones excluded). */
  listWorkspaces: () => Promise<Array<{ id: string; name: string }>>;
  listWorkspacePaths: () => Promise<string[]>;
  stdin: Readable;
  /** The reserved protocol stdout (stdio) or plain stdout (search). */
  writeOut: (text: string) => void;
  writeErr: (text: string) => void;
  /** Tests: skip starting the memory folder. */
  startRepo?: boolean;
  /** Tests: build the provider. */
  provider?: (
    client: Parameters<typeof createOutboundMemoryProvider>[0]["client"],
  ) => Pick<MemoryHostProvider, "getTools" | "executeTool" | "getResources" | "readResource">;
}

/** Resolve `--workspace`: an exact id first, then a unique case-insensitive name. */
export function resolveWorkspaceScope(
  value: string | undefined,
  workspaces: Array<{ id: string; name: string }>,
): { workspaceId: string | null } | { error: string } {
  const wanted = String(value || "").trim();
  if (!wanted) return { workspaceId: null };
  const byId = workspaces.find((workspace) => workspace.id === wanted);
  if (byId) return { workspaceId: byId.id };
  const byName = workspaces.filter(
    (workspace) => workspace.name.toLowerCase() === wanted.toLowerCase(),
  );
  if (byName.length === 1) return { workspaceId: byName[0].id };
  if (byName.length > 1)
    return { error: `More than one workspace is named "${wanted}". Use its id.` };
  return { error: `Workspace not found: ${wanted}` };
}

interface SearchOutput {
  query: string;
  hits: Array<{ ref: string; lane: string; title: string; snippet: string; from?: string }>;
  unavailable?: string[];
}

/** Plain-text rendering of `cowork memory search`. */
export function formatMemorySearch(result: SearchOutput): string {
  if (result.hits.length === 0) return `No memory found for "${result.query}".\n`;
  const lines = result.hits.map((hit, index) => {
    const from = hit.from ? `  (${hit.from})` : "";
    return `${index + 1}. ${hit.title}${from}\n   ${hit.snippet}\n   ref: ${hit.ref}`;
  });
  const note = result.unavailable?.length
    ? `\nNot searched (unavailable): ${result.unavailable.join(", ")}\n`
    : "";
  return `${lines.join("\n")}\n${note}`;
}

export async function runMemoryOutboundCommand(
  args: MemoryOutboundArgs,
  deps: MemoryOutboundDeps,
): Promise<number> {
  const scope = resolveWorkspaceScope(args.workspace, await deps.listWorkspaces());
  if ("error" in scope) {
    deps.writeErr(`${scope.error}\n`);
    return 1;
  }
  if (args.command === "memory-search" && !String(args.query || "").trim()) {
    deps.writeErr('Usage: cowork memory search "<text>" [--workspace <id|name>] [--json]\n');
    return 1;
  }
  const client = {
    name: args.command === "memory-mcp-serve" ? STDIO_MEMORY_CLIENT_NAME : CLI_MEMORY_CLIENT_NAME,
    transport: (args.command === "memory-mcp-serve" ? "stdio" : "cli") as "stdio" | "cli",
    workspaceId: scope.workspaceId,
    includeHistory: args.command === "memory-mcp-serve" && args.history === true,
  };
  if (deps.startRepo !== false) {
    await startMemoryRepo({
      runtime: "cli",
      readOnly: true,
      runExport: false,
      listWorkspacePaths: deps.listWorkspacePaths,
    });
  }
  try {
    const provider = deps.provider
      ? deps.provider(client)
      : createOutboundMemoryProvider({ db: deps.db, client });
    if (args.command === "memory-mcp-serve") {
      deps.writeErr(
        `CoWork OS memory MCP server (read-only, ${
          scope.workspaceId ? `workspace ${scope.workspaceId}` : "global memory"
        }) on stdio.\n`,
      );
      await serveMemoryHostStdio(new MemoryHostSession(provider), deps.stdin, deps.writeOut);
      return 0;
    }
    const limit = Math.max(1, Math.min(MEMORY_RECALL_MAX_LIMIT, args.limit ?? 10));
    const result = (await provider.executeTool("memory_search", {
      query: String(args.query).trim().slice(0, 500),
      limit,
    })) as SearchOutput;
    deps.writeOut(args.json ? `${JSON.stringify(result)}\n` : formatMemorySearch(result));
    return 0;
  } finally {
    if (deps.startRepo !== false) await stopMemoryRepo();
  }
}
