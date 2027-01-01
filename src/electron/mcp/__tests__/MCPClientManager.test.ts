/**
 * Tests for MCPClientManager - startup optimizations and tool catalog freshness
 * Tests parallel connections, immediate tool snapshot rebuilds, and batch mode integration
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { EventEmitter } from "events";

// Track test state
const testState = {
  batchModeActive: false,
  saveCallCount: 0,
  beginBatchCalled: false,
  endBatchCalled: false,
};

const defaultMockServers = [
  { id: "server-1", name: "Server 1", enabled: true },
  { id: "server-2", name: "Server 2", enabled: true },
  { id: "server-3", name: "Server 3", enabled: true },
  { id: "server-4", name: "Server 4", enabled: false },
];

let mockServers: Any[] = defaultMockServers.map((s) => ({ ...s }));

// Mock electron
vi.mock("electron", () => ({
  app: { getPath: vi.fn().mockReturnValue("/mock/user/data") },
  safeStorage: {
    isEncryptionAvailable: vi.fn().mockReturnValue(false),
    encryptString: vi.fn(),
    decryptString: vi.fn(),
  },
  BrowserWindow: { getAllWindows: vi.fn().mockReturnValue([]) },
}));

// Mock MCPServerConnection
vi.mock("../client/MCPServerConnection", () => {
  return {
    MCPServerConnection: class MockConnection extends EventEmitter {
      private cfg: Any;
      private st = "disconnected";
      private tls: Any[] = [];

      constructor(cfg: Any) {
        super();
        this.cfg = cfg;
      }

      async connect() {
        this.st = "connecting";
        this.emit("status_changed", "connecting");
        await new Promise((r) => setTimeout(r, 10));
        this.st = "connected";
        this.tls = [{ name: `tool-${this.cfg.id}`, description: "Test" }];
        this.emit("status_changed", "connected");
        this.emit("tools_changed", this.tls);
      }

      async disconnect() {
        this.st = "disconnected";
        this.emit("status_changed", "disconnected");
      }

      async callTool(toolName: string, args: Record<string, Any> = {}) {
        const tool = this.tls.find((candidate) => candidate.name === toolName);
        if (!tool) {
          throw new Error(`Tool ${toolName} not found`);
        }
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({ tool: tool.name, args }),
            },
          ],
        };
      }

      isRecovering() {
        return false;
      }

      getStatus() {
        return { id: this.cfg.id, name: this.cfg.name, status: this.st, tools: this.tls };
      }

      getTools() {
        return this.tls;
      }

      getScreenOnlyTools() {
        return [];
      }

      setTools(tools: Any[]) {
        this.tls = tools;
        this.emit("tools_changed", tools);
      }

      async refreshTools() {
        this.refreshed = (this.refreshed ?? 0) + 1;
      }

      syncResourceSubscriptions = vi.fn().mockResolvedValue(undefined);
    },
  };
});

// Mock settings manager
vi.mock("../settings", () => ({
  MCPSettingsManager: {
    initialize: vi.fn(),
    loadSettings: vi.fn(() => ({
      autoConnect: true,
      servers: mockServers,
      maxReconnectAttempts: 3,
      reconnectDelayMs: 1000,
    })),
    getServer: vi.fn((id: string) => mockServers.find((s) => s.id === id)),
    updateServer: vi.fn(),
    saveSettings: vi.fn(() => {
      if (!testState.batchModeActive) testState.saveCallCount++;
    }),
    updateServerError: vi.fn(() => {
      if (!testState.batchModeActive) testState.saveCallCount++;
    }),
    updateServerTools: vi.fn(() => {
      if (!testState.batchModeActive) testState.saveCallCount++;
    }),
    beginBatch: vi.fn(() => {
      testState.batchModeActive = true;
      testState.beginBatchCalled = true;
    }),
    endBatch: vi.fn(() => {
      if (testState.batchModeActive) {
        testState.batchModeActive = false;
        testState.saveCallCount++;
      }
      testState.endBatchCalled = true;
    }),
  },
}));

// Import after mocks
import { MCPClientManager } from "../client/MCPClientManager";
import { MCPSettingsManager } from "../settings";
import * as adminPolicies from "../../admin/policies";

function resetState() {
  testState.batchModeActive = false;
  testState.saveCallCount = 0;
  testState.beginBatchCalled = false;
  testState.endBatchCalled = false;
}

describe("MCPClientManager startup optimizations", () => {
  let manager: MCPClientManager;

  beforeEach(() => {
    resetState();
    vi.clearAllMocks();
    mockServers = defaultMockServers.map((s) => ({ ...s }));
    // @ts-expect-error - reset singleton
    MCPClientManager.instance = null;
    manager = MCPClientManager.getInstance();
  });

  afterEach(async () => {
    try {
      await manager.shutdown();
    } catch {
      /* ignore */
    }
  });

  it("offers only the musectl abilities that the server currently exposes", async () => {
    mockServers[0].registryId = "musectl";
    await manager.connectServer("server-1");
    const connection = (manager as Any).connections.get("server-1");
    const exposed = (names: string[]) => {
      connection.setTools(names.map((name) => ({ name })));
      manager.refreshToolCatalog();
      return manager.getConnectorChoices()[0].studioMedia?.tools;
    };
    expect(exposed(["musectl_auth_status", "musectl_get_credits", "musectl_history"])).toEqual([
      "musectl_auth_status",
      "musectl_get_credits",
    ]);
    const generation = ["musectl_generate_video", "musectl_generate_image", "musectl_voice_tts"];
    expect(exposed(generation)).toEqual(generation);
    expect(exposed([])).toEqual([]);
  });

  it("keeps hosted and legacy ElevenLabs tools separate in Studio", async () => {
    mockServers[0].registryId = "elevenlabs-hosted";
    mockServers[1].registryId = "elevenlabs";
    for (const id of ["server-1", "server-2"]) {
      await manager.connectServer(id);
      (manager as Any).connections
        .get(id)
        .setTools([{ name: "creative_generate_video" }, { name: "text_to_speech" }]);
    }
    manager.refreshToolCatalog();
    const [cloud, local] = manager.getConnectorChoices();
    expect(cloud.studioMedia?.tools).toEqual(["creative_generate_video"]);
    expect(local.studioMedia?.tools).toEqual(["text_to_speech"]);
  });

  it("shows Studio only enabled production tools from the matching registry server", async () => {
    mockServers[0].registryId = "elevenlabs";
    mockServers[0].disabledTools = ["text_to_speech"];
    mockServers[1].name = "fal.ai";
    await manager.connectServer("server-1");
    (manager as Any).connections
      .get("server-1")
      .setTools(
        ["text_to_speech", "speech_to_text", "make_outbound_call"].map((name) => ({ name })),
      );
    manager.refreshToolCatalog();
    const [audio, impostor] = manager.getConnectorChoices();
    expect(audio.studioMedia).toEqual({ registryId: "elevenlabs", tools: ["speech_to_text"] });
    expect(impostor.studioMedia).toBeUndefined();
    await manager.disconnectServer("server-1");
    expect(manager.getConnectorChoices()[0].studioMedia?.tools).toEqual([]);
  });

  it("lists composer choices without connecting, revealing configuration, or changing settings", async () => {
    mockServers[1].env = { TOKEN: "fixture" };
    mockServers[1].url = "https://example.test/endpoint";
    mockServers[1].lastError = "private endpoint details";
    mockServers[1].tools = [{ name: "private_tool" }];
    const policy = vi.spyOn(adminPolicies, "loadPolicies").mockReturnValue({
      ...adminPolicies.loadPolicies(),
      connectors: { blocked: ["server-3"] },
    });
    try {
      await manager.connectServer("server-1");
      vi.clearAllMocks();
      expect(manager.getConnectorChoices()).toEqual([
        {
          id: "server-1",
          name: "Server 1",
          enabled: true,
          status: "connected",
          blockedByPolicy: false,
        },
        {
          id: "server-2",
          name: "Server 2",
          enabled: true,
          status: "disconnected",
          blockedByPolicy: false,
        },
        {
          id: "server-3",
          name: "Server 3",
          enabled: true,
          status: "disconnected",
          blockedByPolicy: true,
        },
        {
          id: "server-4",
          name: "Server 4",
          enabled: false,
          status: "disconnected",
          blockedByPolicy: false,
        },
      ]);
      expect(MCPSettingsManager.updateServer).not.toHaveBeenCalled();
      expect(MCPSettingsManager.saveSettings).not.toHaveBeenCalled();
    } finally {
      policy.mockRestore();
    }
  });

  describe("parallel server connections", () => {
    it("shares startup initialization with task recovery and publishes a complete catalog", async () => {
      const [startup, recovery] = await Promise.all([
        manager.initialize().then(() => manager.getAllTools()),
        manager.initialize().then(() => manager.getAllTools()),
      ]);
      expect(startup).toHaveLength(3);
      expect(recovery).toEqual(startup);
      expect(MCPSettingsManager.beginBatch).toHaveBeenCalledTimes(1);
      expect(MCPSettingsManager.endBatch).toHaveBeenCalledTimes(1);
    });
    it("should connect faster than sequential (parallel execution)", async () => {
      const start = Date.now();
      await manager.initialize();
      const elapsed = Date.now() - start;

      // 3 servers * 10ms = 30ms sequential minimum
      // Parallel should be ~10-20ms + overhead
      expect(elapsed).toBeLessThan(100);
    });

    it("should connect to all enabled servers", async () => {
      await manager.initialize();

      const status = manager.getStatus();
      const connected = status.filter((s) => s.status === "connected");

      expect(connected.length).toBe(3);
    });

    it("should skip disabled servers", async () => {
      await manager.initialize();

      const status = manager.getStatus();
      const server4 = status.find((s) => s.id === "server-4");

      expect(server4?.status).not.toBe("connected");
    });

    it("should skip unconfigured enterprise connectors during auto-connect", async () => {
      mockServers = [
        {
          id: "salesforce-1",
          name: "Salesforce",
          enabled: true,
          transport: "stdio",
          command: process.execPath,
          args: ["/tmp/connectors/salesforce-mcp/dist/index.js"],
          env: {
            SALESFORCE_INSTANCE_URL: "",
            SALESFORCE_ACCESS_TOKEN: "",
          },
        },
        {
          id: "jira-1",
          name: "Jira",
          enabled: true,
          transport: "stdio",
          command: process.execPath,
          args: ["/tmp/connectors/jira-mcp/dist/index.js"],
          env: {
            JIRA_BASE_URL: "",
            JIRA_ACCESS_TOKEN: "",
          },
        },
        {
          id: "server-1",
          name: "Server 1",
          enabled: true,
        },
      ];

      await manager.initialize();
      const status = manager.getStatus();

      expect(status.find((s) => s.id === "salesforce-1")?.status).toBe("disconnected");
      expect(status.find((s) => s.id === "jira-1")?.status).toBe("disconnected");
      expect(status.find((s) => s.id === "server-1")?.status).toBe("connected");
      expect(MCPSettingsManager.updateServer).toHaveBeenCalledWith("salesforce-1", {
        enabled: false,
      });
      expect(MCPSettingsManager.updateServer).toHaveBeenCalledWith("jira-1", { enabled: false });
    });

    it("leaves a service nobody has signed in to on, without contacting it", async () => {
      const service = (id: string, auth: Record<string, unknown>) => ({
        id,
        // Linear is also the name of a bundled connector, which is turned off without its key.
        name: `Linear ${id}`,
        enabled: true,
        transport: "streamable-http",
        url: "https://mcp.example.test/mcp",
        auth: { type: "bearer", ...auth },
      });
      const signsIn = { grant: "authorization_code", dynamicClientRegistration: true };
      mockServers = [
        service("new", { oauth: signsIn }),
        service("registered", { clientId: "client", oauth: signsIn }),
        { ...service("signed-in", { token: "fixture", oauth: signsIn }), name: "Depot" },
        { ...service("sign-in-lost", { oauth: signsIn }), name: "Mint", lastConnectedAt: 1 },
        { ...service("agent-key", { oauth: { grant: "jwt_bearer" } }), name: "Payroll" },
      ];

      await manager.initialize();

      expect(manager.getStatus().map(({ id, status }) => [id, status])).toEqual([
        ["new", "disconnected"],
        ["registered", "disconnected"],
        ["signed-in", "connected"],
        // Tried again: the real connection then reports that it needs a new sign-in.
        ["sign-in-lost", "connected"],
        ["agent-key", "connected"],
      ]);
      expect(MCPSettingsManager.updateServer).not.toHaveBeenCalled();
    });

    it("should auto-connect configured enterprise connectors", async () => {
      mockServers = [
        {
          id: "salesforce-1",
          name: "Salesforce",
          enabled: true,
          transport: "stdio",
          command: process.execPath,
          args: ["/tmp/connectors/salesforce-mcp/dist/index.js"],
          env: {
            SALESFORCE_INSTANCE_URL: "https://example.my.salesforce.com",
            SALESFORCE_ACCESS_TOKEN: "token",
          },
        },
      ];

      await manager.initialize();
      const status = manager.getStatus();
      expect(status.find((s) => s.id === "salesforce-1")?.status).toBe("connected");
    });
  });

  describe("batch mode integration", () => {
    it("should use batch mode during initialization", async () => {
      await manager.initialize();

      expect(testState.beginBatchCalled).toBe(true);
      expect(testState.endBatchCalled).toBe(true);
    });

    it("should consolidate saves to one during initialization", async () => {
      resetState();
      await manager.initialize();

      // Only 1 save (from endBatch)
      expect(testState.saveCallCount).toBe(1);
    });
  });

  describe("tool map", () => {
    it("should aggregate tools from all connected servers", async () => {
      await manager.initialize();

      const tools = manager.getAllTools();
      expect(tools.length).toBe(3);
    });

    it("should make tools searchable by name", async () => {
      await manager.initialize();

      expect(manager.hasTool("tool-server-1")).toBe(true);
      expect(manager.hasTool("tool-server-2")).toBe(true);
      expect(manager.hasTool("tool-server-3")).toBe(true);
      expect(manager.hasTool("tool-server-4")).toBe(false);
    });

    it("makes tools immediately callable after tools_changed", async () => {
      await manager.initialize();

      const connection = (manager as Any).connections.get("server-1");
      connection.setTools([
        {
          name: "fresh-tool",
          description: "Fresh",
          inputSchema: { type: "object", properties: {}, required: [] },
        },
      ]);

      expect(manager.getAllTools().map((tool) => tool.name)).toContain("fresh-tool");
      expect(manager.hasTool("fresh-tool")).toBe(true);
      await expect(manager.callTool("fresh-tool", { ok: true })).resolves.toMatchObject({
        content: [
          {
            type: "text",
          },
        ],
      });
    });

    it("removes stale routing immediately when a server renames its tools", async () => {
      await manager.initialize();

      const connection = (manager as Any).connections.get("server-2");
      connection.setTools([
        {
          name: "renamed-tool",
          description: "Renamed",
          inputSchema: { type: "object", properties: {}, required: [] },
        },
      ]);

      expect(manager.hasTool("tool-server-2")).toBe(false);
      expect(manager.hasTool("renamed-tool")).toBe(true);
      await expect(manager.callTool("tool-server-2")).rejects.toThrow(/not found/i);
    });

    it("namespaces a tool name two servers share and routes each to its own server", async () => {
      await manager.initialize();
      const shared = (id: string) => [
        { name: "search", description: `Search on ${id}`, inputSchema: { type: "object" } },
        { name: `only-${id}`, description: "Unique", inputSchema: { type: "object" } },
      ];
      (manager as Any).connections.get("server-1").setTools(shared("server-1"));
      (manager as Any).connections.get("server-2").setTools(shared("server-2"));

      const names = manager.getAllTools().map((tool) => tool.name);
      const namespaced = names.filter((name) => name.endsWith("__search"));
      expect(namespaced).toHaveLength(2);
      expect(names).not.toContain("search");
      expect(names).toContain("only-server-1");
      await expect(manager.callTool("search")).rejects.toThrow(/several MCP servers/);

      const [first, second] = namespaced;
      const firstServer = manager.getServerIdForTool(first);
      const secondServer = manager.getServerIdForTool(second);
      expect(new Set([firstServer, secondServer]).size).toBe(2);
      expect(manager.getServerToolName(first)).toBe("search");
      const reply = await manager.callTool(first, { q: 1 });
      expect(JSON.parse(reply.content[0].text as string)).toEqual({
        tool: "search",
        args: { q: 1 },
      });

      // Once the collision is gone, the plain name returns.
      (manager as Any).connections.get("server-2").setTools([]);
      expect(manager.getAllTools().map((tool) => tool.name)).toContain("search");
      expect(manager.getServerToolName("search")).toBe("search");
    });

    it("leaves tools the person turned off out of the catalog, and lists them for Settings", async () => {
      await manager.initialize();
      const server = mockServers.find((s: Any) => s.id === "server-1");
      server.disabledTools = ["tool-server-1"];
      try {
        manager.refreshToolCatalog();
        expect(manager.hasTool("tool-server-1")).toBe(false);
        expect(manager.getAllTools().map((tool) => tool.name)).not.toContain("tool-server-1");
        await expect(manager.callTool("tool-server-1")).rejects.toThrow(/not found/i);
        expect(manager.getServerTools("server-1").map((tool: Any) => tool.name)).toContain(
          "tool-server-1",
        );
        server.disabledTools = [];
        manager.refreshToolCatalog();
        expect(manager.hasTool("tool-server-1")).toBe(true);
      } finally {
        delete server.disabledTools;
      }
    });

    it("refuses a turned-off tool to background callers too, and never renames another server's tool", async () => {
      await manager.initialize();
      const server = mockServers.find((s: Any) => s.id === "server-1");
      const shared = (id: string) => [
        { name: "search", description: `Search on ${id}`, inputSchema: { type: "object" } },
      ];
      (manager as Any).connections.get("server-1").setTools(shared("server-1"));
      (manager as Any).connections.get("server-2").setTools(shared("server-2"));
      server.disabledTools = ["search"];
      try {
        manager.refreshToolCatalog();
        await expect(manager.callServerTool("server-1", "search")).rejects.toThrow(/turned off/);
        const names = manager.getAllTools().map((tool) => tool.name);
        // server-2's copy keeps its namespaced name; the plain name still reaches no one.
        expect(names.filter((name) => name.endsWith("__search"))).toHaveLength(1);
        expect(names).not.toContain("search");
        await expect(manager.callTool("search")).rejects.toThrow();
      } finally {
        delete server.disabledTools;
      }
    });

    it("asks a connected server for its tools again", async () => {
      await manager.initialize();
      const tools = await manager.refreshServerTools("server-2");
      expect((manager as Any).connections.get("server-2").refreshed).toBe(1);
      expect(tools.map((tool: Any) => tool.name)).toContain("tool-server-2");
      await expect(manager.refreshServerTools("no-such-server")).rejects.toThrow(/isn't connected/);
    });

    it("removes disconnected tools from routing immediately", async () => {
      await manager.initialize();

      await manager.disconnectServer("server-3");

      expect(manager.hasTool("tool-server-3")).toBe(false);
      await expect(manager.callTool("tool-server-3")).rejects.toThrow(/not found/i);
    });
  });
});

describe("MCPClientManager singleton", () => {
  beforeEach(() => {
    // @ts-expect-error - reset singleton
    MCPClientManager.instance = null;
  });

  it("returns same instance", () => {
    const a = MCPClientManager.getInstance();
    const b = MCPClientManager.getInstance();
    expect(a).toBe(b);
  });
});
