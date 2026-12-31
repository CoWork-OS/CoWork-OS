/**
 * Tests for SSH Tunnel Manager
 */

import { describe, it, expect, beforeEach, afterEach, vi, type Mock } from "vitest";
import { EventEmitter } from "events";

// Mock child_process
const mockSpawn = vi.fn();
const mockSpawnSync = vi.fn();
vi.mock("child_process", () => ({
  spawn: (...args: unknown[]) => mockSpawn(...args),
  spawnSync: (...args: unknown[]) => mockSpawnSync(...args),
}));

// Mock fs
const fsMock = vi.hoisted(() => ({
  existsSync: vi.fn(() => true),
  mkdtempSync: vi.fn(() => "/tmp/cowork-ssh-test"),
  chmodSync: vi.fn(),
  writeFileSync: vi.fn(),
  rmSync: vi.fn(),
}));
vi.mock("fs", () => ({
  default: fsMock,
  ...fsMock,
}));

// Mock net
const mockSocket = {
  setTimeout: vi.fn(),
  on: vi.fn(),
  connect: vi.fn(),
  destroy: vi.fn(),
};

vi.mock("net", () => ({
  default: {
    Socket: vi.fn(() => mockSocket),
  },
  Socket: vi.fn(() => mockSocket),
}));

// Import after mocking
import {
  SSHTunnelManager,
  SSHHostKeyError,
  getSSHTunnelManager,
  initSSHTunnelManager,
  shutdownSSHTunnelManager,
  DEFAULT_SSH_TUNNEL_CONFIG,
} from "../ssh-tunnel";
import type { SSHTunnelConfig } from "../../../shared/types";

// Helper to create a mock process
function createMockProcess(options?: { emitCloseOnKill?: boolean }) {
  const { emitCloseOnKill = false } = options || {};
  const proc = new EventEmitter() as EventEmitter & {
    pid: number;
    killed: boolean;
    kill: Mock;
    stdin: null;
    stdout: EventEmitter | null;
    stderr: EventEmitter | null;
  };
  proc.pid = 12345;
  proc.killed = false;
  proc.kill = vi.fn((signal) => {
    proc.killed = true;
    // Only emit close if explicitly requested to avoid unhandled errors
    if (emitCloseOnKill) {
      proc.emit("close", signal === "SIGTERM" ? 0 : 1, signal);
    }
  });
  proc.stdin = null;
  proc.stdout = new EventEmitter();
  proc.stderr = new EventEmitter();
  return proc;
}

describe("SSHTunnelManager", () => {
  let manager: SSHTunnelManager;

  const defaultConfig: Partial<SSHTunnelConfig> = {
    host: "test-host.example.com",
    username: "testuser",
    sshPort: 22,
    localPort: 18789,
    remotePort: 18789,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    mockSpawn.mockReturnValue(createMockProcess());
    mockSpawnSync.mockReturnValue({ status: 0, stderr: "", stdout: "" });
  });

  afterEach(() => {
    vi.useRealTimers();
    if (manager) {
      manager.disconnect();
    }
    shutdownSSHTunnelManager();
  });

  describe("constructor", () => {
    it("should initialize with default config", () => {
      manager = new SSHTunnelManager({});
      const status = manager.getStatus();

      expect(status.state).toBe("disconnected");
      expect(status.config?.localPort).toBe(DEFAULT_SSH_TUNNEL_CONFIG.localPort);
      expect(status.config?.remotePort).toBe(DEFAULT_SSH_TUNNEL_CONFIG.remotePort);
    });

    it("should merge provided config with defaults", () => {
      manager = new SSHTunnelManager({
        host: "custom-host.com",
        username: "customuser",
        localPort: 9999,
      });

      const status = manager.getStatus();
      expect(status.config?.host).toBe("custom-host.com");
      expect(status.config?.username).toBe("customuser");
      expect(status.config?.localPort).toBe(9999);
      expect(status.config?.remotePort).toBe(DEFAULT_SSH_TUNNEL_CONFIG.remotePort);
    });
  });

  describe("getStatus", () => {
    it("should return disconnected status initially", () => {
      manager = new SSHTunnelManager(defaultConfig);
      const status = manager.getStatus();

      expect(status.state).toBe("disconnected");
      expect(status.connectedAt).toBeUndefined();
      expect(status.error).toBeUndefined();
      expect(status.pid).toBeUndefined();
      expect(status.localEndpoint).toBeUndefined();
    });

    it("should include config in status", () => {
      manager = new SSHTunnelManager(defaultConfig);
      const status = manager.getStatus();

      expect(status.config?.host).toBe("test-host.example.com");
      expect(status.config?.username).toBe("testuser");
      expect(status.config?.sshPort).toBe(22);
      expect(status.config?.localPort).toBe(18789);
      expect(status.config?.remotePort).toBe(18789);
    });

    it("should not include reconnect attempts initially", () => {
      manager = new SSHTunnelManager(defaultConfig);
      const status = manager.getStatus();

      expect(status.reconnectAttempts).toBeUndefined();
    });
  });

  describe("getLocalUrl", () => {
    it("should return local WebSocket URL", () => {
      manager = new SSHTunnelManager(defaultConfig);
      expect(manager.getLocalUrl()).toBe("ws://127.0.0.1:18789");
    });

    it("should use configured local port", () => {
      manager = new SSHTunnelManager({ ...defaultConfig, localPort: 9999 });
      expect(manager.getLocalUrl()).toBe("ws://127.0.0.1:9999");
    });
  });

  describe("connect", () => {
    it("should reject when host is missing", async () => {
      manager = new SSHTunnelManager({ username: "user" });

      await expect(manager.connect()).rejects.toThrow("Invalid SSH tunnel configuration");
      expect(manager.getStatus().state).toBe("error");
    });

    it("should reject when username is missing", async () => {
      manager = new SSHTunnelManager({ host: "host.com" });

      await expect(manager.connect()).rejects.toThrow("Invalid SSH tunnel configuration");
      expect(manager.getStatus().state).toBe("error");
    });

    it("should transition to connecting state", () => {
      manager = new SSHTunnelManager(defaultConfig);

      const stateChanges: string[] = [];
      manager.on("stateChange", (state: string) => {
        stateChanges.push(state);
      });

      // Start connect (don't await)
      manager.connect().catch(() => {});

      // Should have transitioned to connecting immediately
      expect(stateChanges).toContain("connecting");

      // Clean up
      manager.disconnect();
    });

    it("should not connect if already connecting", () => {
      manager = new SSHTunnelManager(defaultConfig);

      // Start first connection (don't await)
      manager.connect().catch(() => {});

      // Try to connect again (should return immediately without spawning)
      manager.connect().catch(() => {});

      // Only one spawn should have happened
      expect(mockSpawn).toHaveBeenCalledTimes(1);

      // Clean up
      manager.disconnect();
    });

    it("should spawn ssh with correct arguments", async () => {
      manager = new SSHTunnelManager({
        ...defaultConfig,
        keyPath: "~/.ssh/id_rsa",
      });

      // Start connect
      manager.connect().catch(() => {});

      expect(mockSpawn).toHaveBeenCalledWith(
        "ssh",
        expect.arrayContaining([
          "-o",
          "BatchMode=yes",
          "-v",
          "-i",
          expect.stringContaining(".ssh/id_rsa"),
          "-N",
          "-L",
          "18789:127.0.0.1:18789",
          "testuser@test-host.example.com",
        ]),
        expect.any(Object),
      );

      manager.disconnect();
    });

    it("should let encrypted keys reach ssh so ssh-agent can authenticate", async () => {
      mockSpawnSync.mockReturnValue({
        status: 255,
        stdout: "",
        stderr: 'Enter passphrase for "/Users/test/.ssh/id_rsa":',
      });

      manager = new SSHTunnelManager({
        ...defaultConfig,
        keyPath: "~/.ssh/id_rsa",
      });

      manager.connect().catch(() => {});

      expect(mockSpawn).toHaveBeenCalledWith(
        "ssh",
        expect.arrayContaining(["-i", expect.stringContaining(".ssh/id_rsa")]),
        expect.any(Object),
      );

      manager.disconnect();
    });

    it("should include custom SSH port in arguments", async () => {
      manager = new SSHTunnelManager({
        ...defaultConfig,
        sshPort: 2222,
      });

      manager.connect().catch(() => {});

      expect(mockSpawn).toHaveBeenCalledWith(
        "ssh",
        expect.arrayContaining(["-p", "2222"]),
        expect.any(Object),
      );

      manager.disconnect();
    });
  });

  describe("disconnect", () => {
    it("should transition to disconnected state", () => {
      manager = new SSHTunnelManager(defaultConfig);
      manager.disconnect();

      expect(manager.getStatus().state).toBe("disconnected");
    });

    it("should kill SSH process if running", async () => {
      const mockProcess = createMockProcess();
      mockSpawn.mockReturnValue(mockProcess);

      manager = new SSHTunnelManager(defaultConfig);
      manager.connect().catch(() => {});

      manager.disconnect();

      expect(mockProcess.kill).toHaveBeenCalledWith("SIGTERM");
    });

    it("should emit disconnected event", () => {
      manager = new SSHTunnelManager(defaultConfig);
      const onDisconnect = vi.fn();
      manager.on("disconnected", onDisconnect);

      manager.disconnect();

      expect(onDisconnect).toHaveBeenCalledWith("User requested disconnect");
    });

    it("should clear connectedAt and error", () => {
      manager = new SSHTunnelManager(defaultConfig);
      manager.disconnect();

      const status = manager.getStatus();
      expect(status.connectedAt).toBeUndefined();
      expect(status.error).toBeUndefined();
    });
  });

  describe("testConnection", () => {
    it("should return error on timeout", async () => {
      const mockProcess = createMockProcess();
      // Don't emit close event to simulate timeout
      mockProcess.kill = vi.fn();
      mockSpawn.mockReturnValue(mockProcess);

      manager = new SSHTunnelManager(defaultConfig);
      const testPromise = manager.testConnection();

      // Fast forward past timeout
      await vi.advanceTimersByTimeAsync(31000);

      const result = await testPromise;
      expect(result.success).toBe(false);
      expect(result.error).toBe("Connection timeout");
    });

    it("should return success on code 0", async () => {
      const mockProcess = createMockProcess();
      mockSpawn.mockReturnValue(mockProcess);

      manager = new SSHTunnelManager(defaultConfig);
      const testPromise = manager.testConnection();

      // Simulate successful exit
      mockProcess.emit("close", 0, null);

      const result = await testPromise;
      expect(result.success).toBe(true);
      expect(result.latencyMs).toBeDefined();
    });

    it("should return error on non-zero exit code", async () => {
      const mockProcess = createMockProcess();
      mockSpawn.mockReturnValue(mockProcess);

      manager = new SSHTunnelManager(defaultConfig);
      const testPromise = manager.testConnection();

      // Simulate failed exit
      mockProcess.emit("close", 255, null);

      const result = await testPromise;
      expect(result.success).toBe(false);
      expect(result.error).toBe("SSH exited with code 255");
    });

    it("should parse SSH error from stderr", async () => {
      const mockProcess = createMockProcess();
      mockSpawn.mockReturnValue(mockProcess);

      manager = new SSHTunnelManager(defaultConfig);
      const testPromise = manager.testConnection();

      // Emit error to stderr
      mockProcess.stderr?.emit("data", Buffer.from("Permission denied (publickey)"));
      mockProcess.emit("close", 255, null);

      const result = await testPromise;
      expect(result.success).toBe(false);
      expect(result.error).toContain("Permission denied");
    });

    it("should handle spawn error", async () => {
      const mockProcess = createMockProcess();
      mockSpawn.mockReturnValue(mockProcess);

      manager = new SSHTunnelManager(defaultConfig);
      const testPromise = manager.testConnection();

      // Emit error
      mockProcess.emit("error", new Error("Command not found"));

      const result = await testPromise;
      expect(result.success).toBe(false);
      expect(result.error).toBe("Command not found");
    });
  });

  describe("updateConfig", () => {
    it("should update configuration", () => {
      manager = new SSHTunnelManager(defaultConfig);
      manager.updateConfig({ host: "new-host.com" });

      expect(manager.getStatus().config?.host).toBe("new-host.com");
    });

    it("should preserve other config values", () => {
      manager = new SSHTunnelManager(defaultConfig);
      manager.updateConfig({ host: "new-host.com" });

      expect(manager.getStatus().config?.username).toBe("testuser");
      expect(manager.getStatus().config?.localPort).toBe(18789);
    });
  });

  describe("event emission", () => {
    it("should emit stateChange on state transitions", () => {
      manager = new SSHTunnelManager(defaultConfig);
      const onStateChange = vi.fn();
      manager.on("stateChange", onStateChange);

      manager.disconnect();

      // Already disconnected, so no state change
      expect(onStateChange).not.toHaveBeenCalled();
    });

    it("should emit output event on stderr data", async () => {
      const mockProcess = createMockProcess();
      mockSpawn.mockReturnValue(mockProcess);

      manager = new SSHTunnelManager(defaultConfig);
      const onOutput = vi.fn();
      manager.on("output", onOutput);

      manager.connect().catch(() => {});

      // Emit some output
      mockProcess.stderr?.emit("data", Buffer.from("debug1: Connection established"));

      expect(onOutput).toHaveBeenCalledWith("debug1: Connection established");

      manager.disconnect();
    });
  });
});

describe("Singleton functions", () => {
  beforeEach(() => {
    shutdownSSHTunnelManager();
    vi.clearAllMocks();
  });

  afterEach(() => {
    shutdownSSHTunnelManager();
  });

  describe("getSSHTunnelManager", () => {
    it("should return null when not initialized", () => {
      expect(getSSHTunnelManager()).toBeNull();
    });

    it("should return manager after initialization", () => {
      const manager = initSSHTunnelManager({
        host: "localhost",
        username: "user",
      });

      expect(getSSHTunnelManager()).toBe(manager);
    });
  });

  describe("initSSHTunnelManager", () => {
    it("should create a new manager", () => {
      const manager = initSSHTunnelManager({
        host: "localhost",
        username: "testuser",
      });

      expect(manager).toBeInstanceOf(SSHTunnelManager);
      expect(getSSHTunnelManager()).toBe(manager);
    });

    it("should disconnect previous manager when reinitializing", () => {
      const manager1 = initSSHTunnelManager({
        host: "host1.com",
        username: "user1",
      });

      const disconnectSpy = vi.spyOn(manager1, "disconnect");

      const manager2 = initSSHTunnelManager({
        host: "host2.com",
        username: "user2",
      });

      expect(disconnectSpy).toHaveBeenCalled();
      expect(getSSHTunnelManager()).toBe(manager2);
      expect(manager1).not.toBe(manager2);
    });

    it("should create manager with all options", () => {
      const manager = initSSHTunnelManager({
        host: "localhost",
        username: "testuser",
        sshPort: 2222,
        keyPath: "~/.ssh/custom_key",
        localPort: 9999,
        remotePort: 8888,
        autoReconnect: true,
        reconnectDelayMs: 10000,
        maxReconnectAttempts: 5,
      });

      expect(manager).toBeDefined();
      const status = manager.getStatus();
      expect(status.config?.sshPort).toBe(2222);
      expect(status.config?.localPort).toBe(9999);
      expect(status.config?.remotePort).toBe(8888);
    });
  });

  describe("shutdownSSHTunnelManager", () => {
    it("should disconnect and clear the manager", () => {
      const manager = initSSHTunnelManager({
        host: "localhost",
        username: "testuser",
      });

      const disconnectSpy = vi.spyOn(manager, "disconnect");

      shutdownSSHTunnelManager();

      expect(disconnectSpy).toHaveBeenCalled();
      expect(getSSHTunnelManager()).toBeNull();
    });

    it("should do nothing when no manager exists", () => {
      expect(() => shutdownSSHTunnelManager()).not.toThrow();
    });

    it("should allow reinitialization after shutdown", () => {
      const manager1 = initSSHTunnelManager({
        host: "host1.com",
        username: "user1",
      });

      shutdownSSHTunnelManager();
      expect(getSSHTunnelManager()).toBeNull();

      const manager2 = initSSHTunnelManager({
        host: "host2.com",
        username: "user2",
      });

      expect(getSSHTunnelManager()).toBe(manager2);
      expect(manager1).not.toBe(manager2);
    });
  });
});

describe("DEFAULT_SSH_TUNNEL_CONFIG", () => {
  it("should have correct default values", () => {
    expect(DEFAULT_SSH_TUNNEL_CONFIG.enabled).toBe(false);
    expect(DEFAULT_SSH_TUNNEL_CONFIG.sshPort).toBe(22);
    expect(DEFAULT_SSH_TUNNEL_CONFIG.localPort).toBe(18789);
    expect(DEFAULT_SSH_TUNNEL_CONFIG.remotePort).toBe(18789);
    expect(DEFAULT_SSH_TUNNEL_CONFIG.remoteBindAddress).toBe("127.0.0.1");
    expect(DEFAULT_SSH_TUNNEL_CONFIG.autoReconnect).toBe(true);
    expect(DEFAULT_SSH_TUNNEL_CONFIG.reconnectDelayMs).toBe(5000);
    expect(DEFAULT_SSH_TUNNEL_CONFIG.maxReconnectAttempts).toBeUndefined();
    expect(DEFAULT_SSH_TUNNEL_CONFIG.connectionTimeoutMs).toBe(30000);
  });
});

describe("reconnecting", () => {
  const config = { enabled: true, host: "studio", username: "me", reconnectDelayMs: 5000 };
  type MockProcess = ReturnType<typeof createMockProcess>;
  let processes: MockProcess[];

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    processes = [];
    mockSpawn.mockImplementation(() => {
      const proc = createMockProcess();
      processes.push(proc);
      return proc;
    });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  async function openTunnel(options: Partial<SSHTunnelConfig> = {}): Promise<SSHTunnelManager> {
    const manager = new SSHTunnelManager({ ...config, ...options });
    const connecting = manager.connect();
    processes[0].stderr?.emit("data", Buffer.from("Local forwarding listening"));
    await connecting;
    return manager;
  }

  it("keeps trying a lost tunnel past an old saved limit", async () => {
    const manager = await openTunnel({ maxReconnectAttempts: 10 });
    processes[0].emit("close", 255, null);
    expect(manager.getStatus().state).toBe("reconnecting");

    // Every new ssh ends at once because the other computer is off.
    mockSpawn.mockImplementation(() => {
      const proc = createMockProcess();
      processes.push(proc);
      setTimeout(() => {
        proc.stderr?.emit("data", Buffer.from("connect to host studio: Connection refused"));
        proc.emit("close", 255, null);
      }, 1);
      return proc;
    });
    await vi.advanceTimersByTimeAsync(3 * 60 * 60_000);
    expect(processes.length).toBeGreaterThan(30);
    expect(manager.getStatus().state).toBe("reconnecting");

    manager.disconnect();
    const spawned = processes.length;
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(processes).toHaveLength(spawned);
    expect(manager.getStatus().state).toBe("disconnected");
  });

  it("stops when the server refuses the sign-in", async () => {
    const manager = await openTunnel();
    processes[0].emit("close", 255, null);
    await vi.advanceTimersByTimeAsync(5000);
    processes[1].stderr?.emit("data", Buffer.from("me@studio: Permission denied (publickey)."));
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(processes).toHaveLength(2);
    expect(manager.getStatus()).toMatchObject({
      state: "error",
      error: expect.stringContaining("Permission denied"),
    });
  });

  it("kills an ssh process that does not leave by itself", async () => {
    const manager = await openTunnel();
    manager.disconnect();
    expect(processes[0].kill).toHaveBeenCalledWith("SIGTERM");
    await vi.advanceTimersByTimeAsync(5000);
    expect(processes[0].kill).toHaveBeenLastCalledWith("SIGKILL");
  });
});

describe("SSH argument building", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSpawn.mockReturnValue(createMockProcess());
  });

  afterEach(() => {
    shutdownSSHTunnelManager();
  });

  it("should include standard SSH options", () => {
    const manager = new SSHTunnelManager({
      host: "test.com",
      username: "user",
    });

    manager.connect().catch(() => {});

    expect(mockSpawn).toHaveBeenCalledWith(
      "ssh",
      expect.arrayContaining([
        "-o",
        "BatchMode=yes",
        "-o",
        "StrictHostKeyChecking=yes",
        "-o",
        "ServerAliveInterval=30",
        "-o",
        "ServerAliveCountMax=3",
        "-o",
        "ExitOnForwardFailure=yes",
        "-o",
        "ConnectTimeout=30",
      ]),
      expect.any(Object),
    );

    manager.disconnect();
  });

  it("should use custom remote bind address", () => {
    const manager = new SSHTunnelManager({
      host: "test.com",
      username: "user",
      localPort: 8080,
      remotePort: 9090,
      remoteBindAddress: "0.0.0.0",
    });

    manager.connect().catch(() => {});

    expect(mockSpawn).toHaveBeenCalledWith(
      "ssh",
      expect.arrayContaining(["-L", "8080:0.0.0.0:9090"]),
      expect.any(Object),
    );

    manager.disconnect();
  });

  it("never trusts a new host key on first use", () => {
    const manager = new SSHTunnelManager({ host: "test.com", username: "user" });

    manager.connect().catch(() => {});

    const args = mockSpawn.mock.calls[0][1] as string[];
    expect(args).toContain("StrictHostKeyChecking=yes");
    expect(args.join(" ")).not.toMatch(/accept-new|StrictHostKeyChecking=no/);
    // Without a pin, ssh uses the user's own known_hosts.
    expect(args.join(" ")).not.toContain("UserKnownHostsFile");
    expect(fsMock.writeFileSync).not.toHaveBeenCalled();

    manager.disconnect();
  });
});

describe("pinned host keys", () => {
  const HOST_KEY =
    "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIDkpjLzKK0VfvrIi2QHdKb29zQikzo+OSVD55/QJUAgj";

  beforeEach(() => {
    vi.clearAllMocks();
    mockSpawnSync.mockReturnValue({ status: 0, stderr: "", stdout: "" });
  });

  it("checks only against a private known_hosts file holding the pinned key", () => {
    const proc = createMockProcess();
    mockSpawn.mockReturnValue(proc);
    const manager = new SSHTunnelManager({
      host: "Gateway.Example.com",
      username: "user",
      sshPort: 2222,
      hostKey: HOST_KEY,
    });

    manager.connect().catch(() => {});

    expect(fsMock.writeFileSync).toHaveBeenCalledWith(
      expect.stringContaining("cowork-ssh-test"),
      `[gateway.example.com]:2222 ${HOST_KEY}\n`,
      { mode: 0o600, flag: "wx" },
    );
    const args = mockSpawn.mock.calls[0][1] as string[];
    expect(args).toEqual(
      expect.arrayContaining([
        "StrictHostKeyChecking=yes",
        'UserKnownHostsFile="/tmp/cowork-ssh-test/known_hosts"',
        'GlobalKnownHostsFile="/tmp/cowork-ssh-test/known_hosts"',
        "HostKeyAlias=[gateway.example.com]:2222",
        "UpdateHostKeys=no",
      ]),
    );

    proc.emit("close", 255, null);
    expect(fsMock.rmSync).toHaveBeenCalledWith("/tmp/cowork-ssh-test", {
      recursive: true,
      force: true,
    });
    manager.disconnect();
  });

  it("uses the bare host name on port 22", () => {
    mockSpawn.mockReturnValue(createMockProcess());
    const manager = new SSHTunnelManager({ host: "example.com", username: "u", hostKey: HOST_KEY });
    manager.connect().catch(() => {});
    expect(fsMock.writeFileSync).toHaveBeenCalledWith(
      expect.any(String),
      `example.com ${HOST_KEY}\n`,
      expect.any(Object),
    );
    expect(mockSpawn.mock.calls[0][1]).toContain("HostKeyAlias=example.com");
    manager.disconnect();
  });

  it("keeps the new process's known_hosts file when the previous process exits late", () => {
    const first = createMockProcess();
    const second = createMockProcess();
    mockSpawn.mockReturnValueOnce(first).mockReturnValueOnce(second);
    fsMock.mkdtempSync
      .mockReturnValueOnce("/tmp/cowork-ssh-first")
      .mockReturnValueOnce("/tmp/cowork-ssh-second");
    const manager = new SSHTunnelManager({ host: "example.com", username: "u", hostKey: HOST_KEY });

    manager.connect().catch(() => {});
    manager.disconnect();
    manager.connect().catch(() => {});
    fsMock.rmSync.mockClear();

    // The first ssh only reports its exit after the second has been started.
    first.emit("close", 0, "SIGTERM");
    expect(fsMock.rmSync).not.toHaveBeenCalledWith("/tmp/cowork-ssh-second", expect.anything());

    manager.disconnect();
    expect(fsMock.rmSync).toHaveBeenCalledWith("/tmp/cowork-ssh-second", {
      recursive: true,
      force: true,
    });
  });

  it("rejects malformed pinned keys before writing or spawning anything", async () => {
    for (const hostKey of [
      `${HOST_KEY}\n* ${HOST_KEY}`,
      `@cert-authority * ${HOST_KEY}`,
      `* ${HOST_KEY}`,
      `${HOST_KEY} extra`,
      "-oProxyCommand=id",
      "",
    ]) {
      const manager = new SSHTunnelManager({ host: "example.com", username: "u", hostKey });
      await expect(manager.connect()).rejects.toThrow("Invalid SSH tunnel configuration");
      const tested = await new SSHTunnelManager({
        host: "example.com",
        username: "u",
        hostKey,
      }).testConnection();
      expect(tested).toEqual({
        success: false,
        error: expect.stringMatching(/not a valid public key/),
      });
    }
    expect(fsMock.writeFileSync).not.toHaveBeenCalled();
    expect(mockSpawn).not.toHaveBeenCalled();
  });

  it("rejects an out-of-range or non-integer SSH port", async () => {
    for (const sshPort of [0, 65536, 22.5]) {
      const result = await new SSHTunnelManager({
        host: "example.com",
        username: "u",
        sshPort,
      }).testConnection();
      expect(result).toEqual({ success: false, error: expect.stringMatching(/SSH port/) });
    }
    expect(mockSpawn).not.toHaveBeenCalled();
  });
});

describe("host key outcomes", () => {
  const UNKNOWN =
    "No ED25519 host key is known for example.com and you have requested strict checking.\r\nHost key verification failed.\r\n";
  const CHANGED =
    "@    WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED!     @\r\nHost key verification failed.\r\n";

  beforeEach(() => {
    vi.clearAllMocks();
    mockSpawnSync.mockReturnValue({ status: 0, stderr: "", stdout: "" });
  });

  it("reports an unknown host from testConnection", async () => {
    const proc = createMockProcess();
    mockSpawn.mockReturnValue(proc);
    const promise = new SSHTunnelManager({ host: "example.com", username: "u" }).testConnection();
    proc.stderr?.emit("data", Buffer.from(UNKNOWN));
    proc.emit("close", 255, null);
    const result = await promise;
    expect(result.success).toBe(false);
    expect(result.hostKeyIssue).toBe("unknown");
    expect(result.error).toMatch(/not trusted yet/);
  });

  it("reports a changed key from testConnection", async () => {
    const proc = createMockProcess();
    mockSpawn.mockReturnValue(proc);
    const promise = new SSHTunnelManager({ host: "example.com", username: "u" }).testConnection();
    proc.stderr?.emit("data", Buffer.from(CHANGED));
    proc.emit("close", 255, null);
    const result = await promise;
    expect(result.hostKeyIssue).toBe("changed");
    expect(result.error).toMatch(/does not match the trusted key/);
  });

  it("rejects connect with a structured host key error and exposes it in status", async () => {
    const proc = createMockProcess();
    mockSpawn.mockReturnValue(proc);
    const manager = new SSHTunnelManager({ host: "example.com", username: "u" });
    const promise = manager.connect();
    proc.stderr?.emit("data", Buffer.from(UNKNOWN));
    proc.emit("close", 255, null);
    const error = await promise.catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(SSHHostKeyError);
    expect((error as SSHHostKeyError).issue).toBe("unknown");
    expect(manager.getStatus()).toMatchObject({ state: "error", hostKeyIssue: "unknown" });
    manager.disconnect();
    expect(manager.getStatus().hostKeyIssue).toBeUndefined();
  });
});
