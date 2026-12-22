/**
 * Tests for MCP Settings Manager - batch mode for startup optimization
 */

import { describe, it, expect, beforeEach, vi } from "vitest";

let writeCount = 0;
let mockStoredSettings: Record<string, unknown> | undefined = undefined;

const mockRepositorySave = vi.fn().mockImplementation((_category: string, settings: unknown) => {
  mockStoredSettings = settings as Record<string, unknown>;
  writeCount++;
});
const mockRepositoryLoad = vi.fn().mockImplementation(() => mockStoredSettings);
const mockRepositoryExists = vi.fn().mockImplementation(() => mockStoredSettings !== undefined);

// Mock SecureSettingsRepository
vi.mock("../../database/SecureSettingsRepository", () => ({
  SecureSettingsRepository: {
    isInitialized: vi.fn().mockReturnValue(true),
    getInstance: vi.fn().mockImplementation(() => ({
      save: mockRepositorySave,
      load: mockRepositoryLoad,
      exists: mockRepositoryExists,
      checkHealth: () => "ok",
    })),
  },
}));

// Mock fs module (legacy migration path)
vi.mock("node:fs", () => ({
  default: {
    existsSync: vi.fn().mockReturnValue(false),
    readFileSync: vi.fn().mockReturnValue("{}"),
    writeFileSync: vi.fn(),
    mkdirSync: vi.fn(),
    copyFileSync: vi.fn(),
    unlinkSync: vi.fn(),
  },
  existsSync: vi.fn().mockReturnValue(false),
  readFileSync: vi.fn().mockReturnValue("{}"),
  writeFileSync: vi.fn(),
  mkdirSync: vi.fn(),
  copyFileSync: vi.fn(),
  unlinkSync: vi.fn(),
}));

// Mock electron
vi.mock("electron", () => ({
  app: {
    getPath: vi.fn().mockReturnValue("/mock/user/data"),
  },
  safeStorage: {
    isEncryptionAvailable: vi.fn().mockReturnValue(false),
    encryptString: vi.fn(),
    decryptString: vi.fn(),
  },
}));

// Import after mocking
import { MASKED_VALUE, MCPSettingsManager } from "../settings";
import { mcpReadReviewVersion } from "../configuration-authority";

describe("MCPSettingsManager batch mode", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    writeCount = 0;
    mockStoredSettings = undefined;
    MCPSettingsManager.clearCache();
    (MCPSettingsManager as Any).migrationCompleted = false;
  });

  it("keeps Salesforce credentials when editing a masked scope and reloading settings", () => {
    const token = crypto.randomUUID();
    const server = MCPSettingsManager.addServer({
      name: "Salesforce",
      registryId: "salesforce",
      transport: "stdio",
      enabled: true,
      command: "node",
      env: {
        SALESFORCE_INSTANCE_URL: "https://example.my.salesforce.com",
        SALESFORCE_ACCESS_TOKEN: token,
        SALESFORCE_ACCESS_MODE: "guided",
      },
    });
    const display = MCPSettingsManager.getSettingsForDisplay().servers.find(
      (item) => item.id === server.id,
    );
    expect(display?.env?.SALESFORCE_ACCESS_TOKEN).toBe(MASKED_VALUE);
    MCPSettingsManager.updateServer(server.id, {
      env: { ...display?.env, SALESFORCE_GUIDED_OBJECTS: "Case" },
    });
    MCPSettingsManager.clearCache();
    expect(MCPSettingsManager.getServer(server.id)?.env).toMatchObject({
      SALESFORCE_GUIDED_OBJECTS: "Case",
      SALESFORCE_ACCESS_TOKEN: token,
    });
  });

  it("binds saved read reviews to the reviewed server launch", () => {
    const server = MCPSettingsManager.addServer({
      name: "Fixture reader",
      transport: "stdio",
      enabled: true,
      command: "node",
      args: ["first.cjs"],
    });
    const reviewed = MCPSettingsManager.updateServer(
      server.id,
      {
        reviewedReadOnlyTools: ["read_rows", "read_rows"],
      },
      mcpReadReviewVersion(server),
    );
    expect(reviewed?.reviewedReadOnlyTools).toEqual(["read_rows"]);
    expect(reviewed?.reviewedReadOnlyRoute).toMatch(/^[a-f0-9]{64}$/);
    MCPSettingsManager.clearCache();
    expect(MCPSettingsManager.getServer(server.id)?.reviewedReadOnlyRoute).toBe(
      reviewed?.reviewedReadOnlyRoute,
    );
    const renamed = MCPSettingsManager.updateServer(server.id, { name: "Renamed reader" });
    expect(renamed?.reviewedReadOnlyTools).toEqual(["read_rows"]);
    const moved = MCPSettingsManager.updateServer(
      server.id,
      {
        args: ["different.cjs"],
        reviewedReadOnlyTools: ["read_rows"],
      },
      mcpReadReviewVersion(renamed!),
    );
    expect(moved?.reviewedReadOnlyTools).toBeUndefined();
    expect(moved?.reviewedReadOnlyRoute).toBeUndefined();
    expect(() =>
      MCPSettingsManager.updateServer(
        server.id,
        { reviewedReadOnlyTools: ["read_rows"] },
        mcpReadReviewVersion(renamed!),
      ),
    ).toThrow("Reopen this editor");
    const current = MCPSettingsManager.updateServer(
      server.id,
      { reviewedReadOnlyTools: ["read_rows"] },
      mcpReadReviewVersion(moved!),
    );
    const versionBeforeRevocation = mcpReadReviewVersion(current!);
    MCPSettingsManager.updateServer(
      server.id,
      { reviewedReadOnlyTools: [] },
      versionBeforeRevocation,
    );
    expect(() =>
      MCPSettingsManager.updateServer(
        server.id,
        { reviewedReadOnlyTools: ["read_rows", "read_other"] },
        versionBeforeRevocation,
      ),
    ).toThrow("Reopen this editor");
  });

  it("should defer saves when in batch mode", () => {
    MCPSettingsManager.beginBatch();

    const settings = MCPSettingsManager.loadSettings();
    settings.autoConnect = false;
    MCPSettingsManager.saveSettings(settings);

    // Should not have written to disk yet
    expect(writeCount).toBe(0);
  });

  it("should save once when ending batch mode with pending changes", () => {
    MCPSettingsManager.beginBatch();

    const settings = MCPSettingsManager.loadSettings();
    MCPSettingsManager.saveSettings(settings);
    MCPSettingsManager.saveSettings(settings);
    MCPSettingsManager.saveSettings(settings);

    // Still no writes yet
    expect(writeCount).toBe(0);

    MCPSettingsManager.endBatch();

    // Should have written exactly once
    expect(writeCount).toBe(1);
  });

  it("should not save when ending batch mode without changes", () => {
    MCPSettingsManager.beginBatch();
    MCPSettingsManager.endBatch();

    expect(writeCount).toBe(0);
  });

  it("should update cache immediately even in batch mode", () => {
    MCPSettingsManager.beginBatch();

    const settings = MCPSettingsManager.loadSettings();
    settings.autoConnect = false;
    MCPSettingsManager.saveSettings(settings);

    // Cache should be updated immediately
    const cached = MCPSettingsManager.loadSettings();
    expect(cached.autoConnect).toBe(false);

    MCPSettingsManager.endBatch();
  });

  it("should save normally after batch mode ends", () => {
    MCPSettingsManager.beginBatch();
    MCPSettingsManager.endBatch();

    writeCount = 0; // Reset counter

    const settings = MCPSettingsManager.loadSettings();
    MCPSettingsManager.saveSettings(settings);

    expect(writeCount).toBe(1);
  });

  it("reloads the saved settings after a write fails", () => {
    mockStoredSettings = {
      ...MCPSettingsManager.getDefaults(),
      servers: [
        {
          id: "existing-server",
          name: "Existing server",
          transport: "stdio",
          command: "node",
          enabled: true,
        },
      ],
    };
    const savedSettings = MCPSettingsManager.loadSettings();
    const unsavedSettings = {
      ...savedSettings,
      servers: [...savedSettings.servers, { ...savedSettings.servers[0], id: "unsaved-server" }],
    };
    mockRepositorySave.mockImplementationOnce(() => {
      throw new Error("settings are unreadable");
    });

    expect(() => MCPSettingsManager.saveSettings(unsavedSettings)).toThrow(
      "settings are unreadable",
    );

    expect(MCPSettingsManager.loadSettings().servers.map((server) => server.id)).toEqual([
      "existing-server",
    ]);
  });

  it("should normalize local connector command paths to current runtime", () => {
    mockStoredSettings = {
      servers: [
        {
          id: "salesforce-1",
          name: "Salesforce",
          enabled: true,
          transport: "stdio",
          command:
            "/Users/example/project/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron",
          args: ["--runAsNode", "/Users/example/project/connectors/salesforce-mcp/dist/index.js"],
        },
      ],
      autoConnect: true,
      toolNamePrefix: "mcp_",
      maxReconnectAttempts: 5,
      reconnectDelayMs: 1000,
      registryEnabled: true,
      registryUrl: "https://registry.modelcontextprotocol.io/servers.json",
      hostEnabled: false,
    };

    const settings = MCPSettingsManager.loadSettings();
    const server = settings.servers[0];

    expect(server.command).toBe(process.execPath);
    expect(server.args).not.toContain("--runAsNode");
    expect(server.args?.[0]).toContain("/connectors/salesforce-mcp/dist/index.js");
    expect(writeCount).toBe(1);
  });
});
