import { beforeEach, describe, expect, it, vi } from "vitest";

const mockState = vi.hoisted(() => ({
  addServerMock: vi.fn(),
  execFileMock: vi.fn(),
  loadSettingsMock: vi.fn(),
  updateServerMock: vi.fn(),
  mockInstalledServers: [] as Any[],
  blockedConnectors: [] as string[],
}));

vi.mock("../../admin/policies", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../admin/policies")>()),
  loadPolicies: vi.fn(() => ({ connectors: { blocked: [...mockState.blockedConnectors] } })),
}));

vi.mock("electron", () => ({
  app: {
    isPackaged: false,
  },
}));

vi.mock("fs", () => ({
  default: {
    existsSync: vi.fn().mockReturnValue(true),
    mkdirSync: vi.fn(),
  },
  existsSync: vi.fn().mockReturnValue(true),
  mkdirSync: vi.fn(),
}));

vi.mock("../../utils/user-data-dir", () => ({
  getUserDataDir: () => "/tmp/cowork-user-data",
}));

vi.mock("child_process", () => ({
  execFile: mockState.execFileMock,
}));

vi.mock("../settings", () => ({
  MCPSettingsManager: {
    loadSettings: mockState.loadSettingsMock,
    addServer: mockState.addServerMock,
    updateServer: mockState.updateServerMock,
    removeServer: vi.fn(),
  },
}));

import { MCPRegistryManager, REGISTRY_ENTRY_PROVENANCE } from "../registry/MCPRegistryManager";

describe("MCPRegistryManager install defaults", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    MCPRegistryManager.setInstallConfirmationHandler(null);
    mockState.mockInstalledServers = [];
    mockState.addServerMock.mockImplementation((config) => ({ ...config, id: "stored-id" }));
    mockState.blockedConnectors = [];
    mockState.execFileMock.mockImplementation(
      (_file: string, _args: string[], _options: Any, callback: Any) =>
        callback(null, "2026.1.14\n", ""),
    );
    mockState.loadSettingsMock.mockImplementation(() => ({
      servers: mockState.mockInstalledServers,
      autoConnect: true,
      toolNamePrefix: "mcp_",
      maxReconnectAttempts: 5,
      reconnectDelayMs: 1000,
      registryEnabled: false,
      registryUrl: "https://registry.modelcontextprotocol.io/servers.json",
      hostEnabled: false,
    }));
    MCPRegistryManager.clearCache();
  });

  it("refuses to install a connector blocked by admin policy", async () => {
    mockState.blockedConnectors = ["salesforce"];

    await expect(MCPRegistryManager.installServer("salesforce")).rejects.toThrow(
      /blocked by your administrator/,
    );
    expect(mockState.addServerMock).not.toHaveBeenCalled();
  });

  it("installs manual connectors as disabled by default", async () => {
    const config = await MCPRegistryManager.installServer("salesforce");

    expect(config.enabled).toBe(false);
    expect(config.id).toBe("stored-id");
    expect(config.env?.SALESFORCE_ACCESS_MODE).toBe("guided");
    expect(config.args).not.toContain("--runAsNode");
    expect(config.args?.[0]).toContain("/connectors/salesforce-mcp/dist/index.js");
    expect(mockState.addServerMock).toHaveBeenCalledTimes(1);
    expect(mockState.addServerMock.mock.calls[0][0].enabled).toBe(false);
  });

  it("installs a separately named Salesforce org without copying primary credentials", async () => {
    const primary = await MCPRegistryManager.installServer("salesforce");
    mockState.mockInstalledServers.push({
      ...primary,
      env: { SALESFORCE_ACCESS_TOKEN: crypto.randomUUID() },
    });
    await expect(MCPRegistryManager.installServer("salesforce")).rejects.toThrow(
      "already installed",
    );
    const install = (name: string) =>
      MCPRegistryManager.installServer("salesforce", undefined, undefined, name);
    const sandbox = await install("QA");
    expect(sandbox).toMatchObject({
      name: "Salesforce · QA",
      enabled: false,
      env: {
        SALESFORCE_ACCESS_MODE: "guided",
        SALESFORCE_ACCESS_TOKEN: "",
        SALESFORCE_ORG_LABEL: "QA",
      },
    });
    mockState.mockInstalledServers.push(sandbox);
    await expect(install("qa")).rejects.toThrow("already installed");
    await expect(install("bad/name")).rejects.toThrow("org label");
    await expect(
      MCPRegistryManager.installServer("jira", undefined, undefined, "QA"),
    ).rejects.toThrow("org label");
  });

  it("installs npm servers as enabled by default", async () => {
    const verifySpy = vi
      .spyOn(MCPRegistryManager, "verifyNpmPackage")
      .mockResolvedValue({ exists: true, version: "2026.1.14" });

    const config = await MCPRegistryManager.installServer("postgres");

    expect(config.enabled).toBe(true);
    expect(mockState.addServerMock).toHaveBeenCalledTimes(1);
    expect(mockState.addServerMock.mock.calls[0][0].enabled).toBe(true);

    verifySpy.mockRestore();
  });

  it("installs Meshy pinned, in its own folder, asking before anything that is not a read", async () => {
    const verifySpy = vi
      .spyOn(MCPRegistryManager, "verifyNpmPackage")
      .mockResolvedValue({ exists: true, version: "0.7.0" });

    const config = await MCPRegistryManager.installServer("meshy");

    expect(config).toMatchObject({
      name: "Meshy",
      enabled: true,
      transport: "stdio",
      command: "npx",
      args: ["-y", "@meshy-ai/meshy-mcp-server@0.6.5"],
      env: { MESHY_API_KEY: "" },
      cwd: "/tmp/cowork-user-data/mcp-data/meshy",
      defaultToolsApprovalMode: "writes",
      requestTimeout: 360_000,
      registryId: "meshy",
    });
    verifySpy.mockRestore();
  });

  it("installs the hosted Box MCP server as a Streamable HTTP config", async () => {
    const config = await MCPRegistryManager.installServer("box");

    expect(config).toMatchObject({
      name: "Box",
      enabled: false,
      transport: "streamable-http",
      url: "https://mcp.box.com",
      registryId: "box",
    });
    expect(config.command).toBeUndefined();
    expect(config.args).toBeUndefined();
    expect(mockState.addServerMock).toHaveBeenCalledTimes(1);
  });

  it("installs a hosted OAuth server to register its own client on first sign-in", async () => {
    const config = await MCPRegistryManager.installServer("sentry");

    expect(config).toMatchObject({
      name: "Sentry",
      // On, because Sign in is unavailable while a server is off.
      enabled: true,
      transport: "streamable-http",
      url: "https://mcp.sentry.dev/mcp",
      registryId: "sentry",
      defaultToolsApprovalMode: "writes",
      auth: {
        type: "bearer",
        oauth: {
          grant: "authorization_code",
          redirectUri: "http://127.0.0.1:18768/oauth/callback",
          dynamicClientRegistration: true,
        },
      },
    });
    expect(config.auth?.clientId).toBeUndefined();
    expect(config.command).toBeUndefined();
  });

  it.each([
    ["deepwiki", "https://mcp.deepwiki.com/mcp"],
    ["signalbeam-sitelens", "https://signalbeam.dev/mcp"],
  ])("installs %s without sign-in or custom approval defaults", async (id, url) => {
    const config = await MCPRegistryManager.installServer(id);

    expect(config).toMatchObject({ transport: "streamable-http", url });
    expect(config.auth).toBeUndefined();
    expect(config.defaultToolsApprovalMode).toBeUndefined();
  });

  it("installs experimental musectl disabled with no quota or content access by default", async () => {
    const server = await MCPRegistryManager.installServer("musectl");
    expect(server).toMatchObject({
      enabled: false,
      transport: "stdio",
      command: "uvx",
      args: [
        "musectl==0.5.1",
        "mcp",
        "run",
        "--no-spend",
        "--no-content-reads",
        "--max-generations",
        "1",
      ],
      cwd: "/tmp/cowork-user-data/mcp-data/musectl",
      env: { MUSECTL_MCP_SPEND: "false" },
      defaultToolsApprovalMode: "prompt",
    });
    expect(server.auth).toBeUndefined();
  });

  it("installs the fal generation relay and the ElevenLabs audio server", async () => {
    expect(await MCPRegistryManager.installServer("fal")).toMatchObject({
      transport: "streamable-http",
      url: "https://mcp.fal.ai/mcp-relay",
      auth: { oauth: { dynamicClientRegistration: true } },
      defaultToolsApprovalMode: "writes",
    });
    expect(await MCPRegistryManager.installServer("elevenlabs")).toMatchObject({
      transport: "stdio",
      enabled: false,
      command: "uvx",
      args: ["elevenlabs-mcp==0.12.2"],
      env: { ELEVENLABS_API_KEY: "" },
      defaultToolsApprovalMode: "prompt",
    });
  });

  it("uses the published ElevenLabs client identity with creative scopes and PKCE", async () => {
    const { readFileSync } = await vi.importActual<typeof import("node:fs")>("node:fs");
    const client = JSON.parse(readFileSync("docs/elevenlabs-oauth-client.json", "utf8"));
    const server = await MCPRegistryManager.installServer("elevenlabs-hosted");
    expect(server).toMatchObject({
      transport: "streamable-http",
      enabled: true,
      url: "https://api.elevenlabs.io/v1/mcp",
      defaultToolsApprovalMode: "writes",
      auth: {
        clientId: client.client_id,
        tokenUrl: "https://api.us.elevenlabs.io/v1/oauth/token",
        oauth: {
          grant: "authorization_code",
          authorizationUrl: "https://elevenlabs.io/app/oauth/authorize",
          redirectUri: client.redirect_uris[0],
          tokenAuthMethod: "none",
          resource: server.url,
          scopes: ["text_to_speech", "flows", "image_video_generation", "voice_generation"],
        },
      },
    });
    expect(server.auth?.clientSecret).toBeUndefined();
    expect(server.auth?.oauth?.dynamicClientRegistration).toBeUndefined();
  });

  it("installs Runpod to sign in, asking before anything that is not a read", async () => {
    const config = await MCPRegistryManager.installServer("runpod");

    expect(config).toMatchObject({
      enabled: true,
      transport: "streamable-http",
      url: "https://mcp.runpod.io/",
      registryId: "runpod",
      defaultToolsApprovalMode: "writes",
      auth: { type: "bearer", oauth: { dynamicClientRegistration: true } },
    });
  });

  it("installs Shadeform off, with the header its key goes in and no key", async () => {
    const config = await MCPRegistryManager.installServer("shadeform");

    expect(config).toMatchObject({
      enabled: false,
      transport: "streamable-http",
      url: "https://mcp.shadeform.ai",
      registryId: "shadeform",
      defaultToolsApprovalMode: "writes",
    });
    expect(config.auth).toEqual({
      type: "api-key",
      headerName: "MCP-SHADEFORM-API-API-KEY-AUTH",
    });
  });

  it("lists the hosted MCP servers as bundled https entries", async () => {
    const registry = await MCPRegistryManager.fetchRegistry();
    const hosted = registry.servers.filter((server) => server.remoteAuth);

    expect(hosted).toHaveLength(53);
    expect(new Set(hosted.map((server) => server.id)).size).toBe(53);
    for (const server of hosted) {
      expect(server.transport).toBe("streamable-http");
      expect(server[REGISTRY_ENTRY_PROVENANCE as keyof typeof server]).toBe("bundled");
      const url = new URL(server.defaultUrl!);
      // The Unreal editor serves its MCP endpoint on this machine only.
      if (server.id === "unreal-engine") expect(url.hostname).toBe("127.0.0.1");
      else expect(url.protocol).toBe("https:");
    }
    expect(hosted.filter((server) => server.remoteAuth === "oauth")).toHaveLength(42);
    // Its slowest tools run for minutes, and a call that timed out was still billed.
    expect(hosted.find((server) => server.id === "automatio")?.defaultRequestTimeout).toBe(600_000);
    for (const server of hosted.filter((entry) => entry.remoteAuth === "api-key"))
      expect(server.apiKeyHeader, server.id).toBeTruthy();
  });

  it("curates overlapping official MCP servers out of the built-in registry", async () => {
    const registry = await MCPRegistryManager.fetchRegistry();
    const ids = registry.servers.map((server) => server.id);

    expect(ids).not.toContain("filesystem");
    expect(ids).not.toContain("github");
    expect(ids).not.toContain("puppeteer");
    expect(ids).not.toContain("memory");
    expect(ids).toContain("postgres");
  });

  it("only exposes shipped local connectors and the consolidated google-workspace connector", async () => {
    const registry = await MCPRegistryManager.fetchRegistry();
    const ids = registry.servers.map((server) => server.id);
    const googleWorkspace = registry.servers.find((server) => server.id === "google-workspace");
    const googleWorkspaceTools = googleWorkspace?.tools.map((tool) => tool.name) ?? [];

    expect(ids).toContain("google-workspace");
    expect(ids).toContain("maps");
    expect(ids).toContain("factset");
    expect(ids).toContain("daloopa");
    expect(ids).toContain("egnyte");
    expect(googleWorkspaceTools).toEqual(
      expect.arrayContaining([
        "google-workspace.calendar_events_list",
        "google-workspace.calendar_availability_get",
        "google-workspace.calendar_event_create",
        "google-workspace.tasks_create",
        "google-workspace.tasks_complete",
        "google-workspace.slides_create",
        "google-workspace.slides_batch_update",
      ]),
    );
    expect(ids).not.toContain("google-calendar");
    expect(ids).not.toContain("google-drive");
    expect(ids).not.toContain("gmail");
    expect(ids).not.toContain("slack");
    expect(ids).not.toContain("docusign");
    expect(ids).not.toContain("outreach");
  });

  it("installs finance presets through the shared finance-data connector", async () => {
    const config = await MCPRegistryManager.installServer("pitchbook");

    expect(config.enabled).toBe(false);
    expect(config.args?.some((arg) => arg.includes("finance-data-mcp"))).toBe(true);
    expect(config.args).toEqual(expect.arrayContaining(["--provider", "pitchbook"]));
    expect(config.env).toMatchObject({
      PITCHBOOK_API_KEY: "",
      PITCHBOOK_BASE_URL: "",
    });
  });

  it("uses a one-call launch-plan approval for remote installs without replacing the desktop fallback", async () => {
    const entry = {
      id: "qa-remote-echo",
      name: "QA Remote Echo",
      description: "Disposable fixture",
      version: "1.0.0",
      author: "CoWork OS QA",
      installMethod: "manual" as const,
      transport: "stdio" as const,
      defaultCommand: "node",
      defaultArgs: ["--qa-echo"],
      tools: [],
      tags: ["qa"],
      verified: true,
    };
    const lookup = vi.spyOn(MCPRegistryManager, "getServer").mockResolvedValue(entry);
    const desktopConfirmation = vi.fn(async () => false);
    const browserConfirmation = vi.fn(async () => true);
    MCPRegistryManager.setInstallConfirmationHandler(desktopConfirmation);

    await expect(
      MCPRegistryManager.installServer(entry.id, [], browserConfirmation),
    ).resolves.toMatchObject({
      registryId: entry.id,
      command: "node",
      args: ["--qa-echo"],
    });

    expect(browserConfirmation).toHaveBeenCalledWith({
      entryId: entry.id,
      name: entry.name,
      publisher: entry.author,
      transport: entry.transport,
      command: "node",
      args: ["--qa-echo"],
      envKeys: [],
      url: undefined,
    });
    expect(desktopConfirmation).not.toHaveBeenCalled();
    await expect(MCPRegistryManager.installServer(entry.id)).rejects.toThrow("was declined");
    expect(desktopConfirmation).toHaveBeenCalledTimes(1);
    lookup.mockRestore();
  });

  it("applies explicit browser approval to bundled entries while preserving native trust behavior", async () => {
    const entry = {
      id: "qa-bundled-echo",
      name: "QA Bundled Echo",
      description: "Disposable fixture",
      version: "1.0.0",
      author: "CoWork OS QA",
      installMethod: "manual" as const,
      transport: "stdio" as const,
      defaultCommand: "node",
      defaultArgs: ["--qa-echo"],
      tools: [],
      tags: ["qa"],
      verified: true,
      [REGISTRY_ENTRY_PROVENANCE]: "bundled" as const,
    };
    const lookup = vi.spyOn(MCPRegistryManager, "getServer").mockResolvedValue(entry);
    const browserConfirmation = vi.fn(async () => true);
    MCPRegistryManager.setInstallConfirmationHandler(null);

    await expect(
      MCPRegistryManager.installServer(entry.id, [], browserConfirmation),
    ).resolves.toMatchObject({ registryId: entry.id });
    expect(browserConfirmation).toHaveBeenCalledWith({
      entryId: entry.id,
      name: entry.name,
      publisher: entry.author,
      transport: entry.transport,
      command: "node",
      args: ["--qa-echo"],
      envKeys: [],
      url: undefined,
    });
    await expect(MCPRegistryManager.installServer(entry.id)).resolves.toMatchObject({
      registryId: entry.id,
    });
    lookup.mockRestore();
  });

  it("checks remote registry updates against a per-call launch-plan approval before mutating settings", async () => {
    const entry = {
      id: "qa-remote-echo",
      name: "QA Remote Echo",
      description: "Disposable fixture",
      version: "2.0.0",
      author: "CoWork OS QA",
      installMethod: "manual" as const,
      transport: "stdio" as const,
      defaultCommand: "node",
      defaultArgs: ["--qa-echo-v2"],
      tools: [],
      tags: ["qa"],
      verified: true,
    };
    const installed = {
      id: "installed-qa-echo",
      name: entry.name,
      description: entry.description,
      enabled: true,
      transport: "stdio" as const,
      command: "node",
      args: ["--qa-echo-v1"],
      registryId: entry.id,
      version: "1.0.0",
    };
    mockState.mockInstalledServers = [installed];
    const updated = { ...installed, args: entry.defaultArgs, version: entry.version };
    mockState.updateServerMock.mockReturnValue(updated);
    const registry = vi.spyOn(MCPRegistryManager, "fetchRegistry").mockResolvedValue({
      version: "qa",
      lastUpdated: "today",
      servers: [entry],
    });
    const desktopConfirmation = vi.fn(async () => false);
    const browserConfirmation = vi.fn(async () => true);
    MCPRegistryManager.setInstallConfirmationHandler(desktopConfirmation);

    await expect(
      MCPRegistryManager.updateServer(installed.id, browserConfirmation),
    ).resolves.toMatchObject({ args: ["--qa-echo-v2"], version: "2.0.0" });

    expect(browserConfirmation).toHaveBeenCalledWith({
      entryId: entry.id,
      name: entry.name,
      publisher: entry.author,
      transport: entry.transport,
      command: "node",
      args: ["--qa-echo-v2"],
      envKeys: [],
      url: undefined,
    });
    expect(mockState.updateServerMock).toHaveBeenCalledWith(installed.id, {
      version: "2.0.0",
      command: "node",
      args: ["--qa-echo-v2"],
    });
    expect(desktopConfirmation).not.toHaveBeenCalled();
    mockState.updateServerMock.mockClear();
    await expect(MCPRegistryManager.updateServer(installed.id)).rejects.toThrow("was declined");
    expect(desktopConfirmation).toHaveBeenCalledTimes(1);
    expect(mockState.updateServerMock).not.toHaveBeenCalled();
    registry.mockRestore();
  });

  it("exposes only read-only tools for finance connector presets", async () => {
    const registry = await MCPRegistryManager.fetchRegistry();
    const financeServers = registry.servers.filter((server) =>
      [
        "daloopa",
        "morningstar",
        "spglobal",
        "factset",
        "moodys",
        "mtnewswires",
        "aiera",
        "lseg",
        "pitchbook",
        "chronograph",
        "egnyte",
      ].includes(server.id),
    );

    expect(financeServers).toHaveLength(11);
    for (const server of financeServers) {
      expect(server.category).toBe("finance");
      expect(
        server.tools.every(
          (tool) => !/^(create|update|delete|post|send|approve|trade|execute)/i.test(tool.name),
        ),
      ).toBe(true);
    }
  });

  it("verifies npm packages with fixed argv instead of a shell command", async () => {
    const result = await MCPRegistryManager.verifyNpmPackage(
      "@modelcontextprotocol/server-postgres",
    );

    expect(result).toEqual({ exists: true, version: "2026.1.14" });
    expect(mockState.execFileMock).toHaveBeenCalledTimes(1);
    expect(mockState.execFileMock).toHaveBeenCalledWith(
      "npm",
      ["view", "@modelcontextprotocol/server-postgres", "version"],
      { timeout: 15000 },
      expect.any(Function),
    );
  });

  it("rejects malicious npm package names before spawning npm", async () => {
    const result = await MCPRegistryManager.verifyNpmPackage("--version; printf COWORK_INJECTED");

    expect(result.exists).toBe(false);
    expect(result.error).toContain("Invalid npm package name");
    expect(mockState.execFileMock).not.toHaveBeenCalled();
  });
});
