import { expect, it, vi } from "vitest";

const mermaidModule = vi.hoisted(() => ({
  loads: 0,
  initialize: vi.fn(),
  parse: vi.fn().mockResolvedValue({ diagramType: "flowchart-v2" }),
}));

// The factory runs when something first imports Mermaid, so `loads` shows when that happens.
vi.mock("mermaid", () => {
  mermaidModule.loads += 1;
  return { default: { initialize: mermaidModule.initialize, parse: mermaidModule.parse } };
});

// The real MentionTools opens the app database.
vi.mock("../mention-tools", () => ({
  MentionTools: class MockMentionTools {
    static getToolDefinitions() {
      return [];
    }
  },
}));

vi.mock("../../../mcp/client/MCPClientManager", () => ({
  MCPClientManager: {
    getInstance: vi.fn(() => ({
      getAllTools: vi.fn(() => []),
      getToolCatalogVersion: vi.fn(() => 1),
      hasConnectedReadReviewRoute: vi.fn(() => false),
      getServerIdForTool: vi.fn(() => null),
      hasTool: vi.fn(() => false),
    })),
  },
}));

import { ToolRegistry } from "../registry";

function createRegistry(taskId: string): ToolRegistry {
  const workspace = {
    id: "workspace-1",
    name: "Workspace",
    path: "/mock/workspace",
    permissions: { read: true, write: true, delete: true, network: true, shell: true },
    createdAt: Date.now(),
  };
  const daemon = { logEvent: vi.fn(), registerArtifact: vi.fn() };
  return new ToolRegistry(workspace as Any, daemon as Any, taskId);
}

it("loads Mermaid on the first diagram, not with the tool registry", async () => {
  const registry = createRegistry("diagram-task-1");
  expect(mermaidModule.loads).toBe(0);

  const first = await registry.executeTool("create_diagram", {
    title: "Flow",
    diagram: "graph TD\nA --> B",
  });
  expect(first.success).toBe(true);
  expect(mermaidModule.loads).toBe(1);

  const second = await createRegistry("diagram-task-2").executeTool("create_diagram", {
    title: "Flow again",
    diagram: "graph TD\nB --> C",
  });
  expect(second.success).toBe(true);
  expect(mermaidModule.loads).toBe(1);
  expect(mermaidModule.initialize).toHaveBeenCalledTimes(1);
  expect(mermaidModule.initialize).toHaveBeenCalledWith(
    expect.objectContaining({ startOnLoad: false, securityLevel: "strict" }),
  );
  expect(mermaidModule.parse).toHaveBeenCalledTimes(2);
});
