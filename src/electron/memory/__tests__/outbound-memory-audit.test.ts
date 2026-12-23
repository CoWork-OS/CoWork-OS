/**
 * Outbound memory audit: one activity entry per call with the client and the tool, never the
 * query or results; global-only clients fall back to the temporary workspace, else the app log.
 */
import type Database from "better-sqlite3";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  created: [] as Array<Record<string, unknown>>,
  workspaces: new Set<string>(),
}));

vi.mock("../../activity/activity-repository-facades", () => ({
  ActivityRepository: class {
    async create(request: Record<string, unknown>) {
      state.created.push(request);
      return request;
    }
  },
}));
vi.mock("../../database/repository-facades", () => ({
  WorkspaceRepository: class {
    async findById(id: string) {
      return state.workspaces.has(id) ? { id } : undefined;
    }
  },
  BrowserHistoryRepository: class {},
}));

import { writeOutboundMemoryAudit } from "../outbound-memory";
import { MemoryHostProvider } from "../../mcp/host/MemoryHostProvider";
import { TEMP_WORKSPACE_ID } from "../../../shared/types";

const db = {} as Database.Database;

describe("outbound memory audit", () => {
  beforeEach(() => {
    state.created = [];
    state.workspaces = new Set(["ws-1", TEMP_WORKSPACE_ID]);
  });

  it("records the client and tool in the scoped workspace's activity feed", async () => {
    await writeOutboundMemoryAudit(db, {
      client: "Editor",
      transport: "http",
      tool: "memory_search",
      workspaceId: "ws-1",
    });
    expect(state.created).toEqual([
      {
        workspaceId: "ws-1",
        actorType: "system",
        activityType: "tool_used",
        title: "Another agent read memory",
        description: "Editor used memory_search",
        metadata: {
          outboundMemory: true,
          client: "Editor",
          transport: "http",
          tool: "memory_search",
        },
      },
    ]);
  });

  it("logs global clients to the temporary workspace, or nowhere in the feed without it", async () => {
    await writeOutboundMemoryAudit(db, {
      client: "stdio: cowork mcp serve",
      transport: "stdio",
      tool: "memory_read",
      workspaceId: null,
    });
    expect(state.created[0].workspaceId).toBe(TEMP_WORKSPACE_ID);
    state.workspaces.clear();
    await writeOutboundMemoryAudit(db, {
      client: "x",
      transport: "stdio",
      tool: "memory_read",
      workspaceId: null,
    });
    expect(state.created).toHaveLength(1);
  });

  it("never writes the query text through the provider path", async () => {
    const audits: unknown[] = [];
    const provider = new MemoryHostProvider(
      { name: "Editor", transport: "http", workspaceId: "ws-1", includeHistory: false },
      {
        recall: async () => ({ hits: [], lanes: [], laneErrors: {}, missing: [] }),
        memoryFile: async () => null,
        workspaceFile: async () => null,
        sources: async () => ({
          memoryFolder: { enabled: false, ready: false },
          teamRepos: [],
          linkedSources: [],
        }),
        contextAwarenessOn: () => false,
        searchHistory: async () => [],
        audit: (entry) => {
          audits.push(entry);
          void writeOutboundMemoryAudit(db, { ...entry, workspaceId: "ws-1" });
        },
      },
    );
    await provider.executeTool("memory_search", { query: "quarterly layoffs plan" });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(JSON.stringify([audits, state.created])).not.toContain("layoffs");
    expect(state.created).toHaveLength(1);
  });
});
