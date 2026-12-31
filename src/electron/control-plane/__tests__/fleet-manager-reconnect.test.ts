import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ManagedDevice, RemoteGatewayStatus } from "../../../shared/types";

const HOUR = 60 * 60_000;

/** The other computer, as the fake client and tunnel see it. */
const remote = vi.hoisted(() => ({
  gatewayError: null as Error | null,
  tunnelError: null as Error | null,
  clients: [] as Any[],
  tunnels: [] as Any[],
}));

vi.mock("../remote-client", () => ({
  RemoteGatewayClient: class {
    state = "disconnected";
    checkAlive = vi.fn(async () => true);
    constructor(readonly options: Any) {
      remote.clients.push(this);
    }
    async connect() {
      this.set("connecting");
      if (remote.gatewayError) {
        this.set("error");
        throw remote.gatewayError;
      }
      this.set("connected");
    }
    disconnect() {
      this.set("disconnected");
    }
    getStatus() {
      return { state: this.state, url: this.options.url };
    }
    set(state: string) {
      if (this.state === state) return;
      this.state = state;
      this.options.onStateChange(state);
    }
  },
}));
vi.mock("../ssh-tunnel", () => ({
  SSHTunnelManager: class {
    state = "disconnected";
    listener: (state: string, error?: string) => void = () => undefined;
    constructor(readonly config: Any) {
      remote.tunnels.push(this);
    }
    on(event: string, listener: Any) {
      if (event === "stateChange") this.listener = listener;
    }
    async connect() {
      if (remote.tunnelError) throw remote.tunnelError;
      this.set("connected");
    }
    disconnect() {
      this.set("disconnected");
    }
    getLocalUrl() {
      return `ws://127.0.0.1:${this.config.localPort}`;
    }
    getStatus() {
      return { state: this.state, config: this.config };
    }
    set(state: string) {
      if (this.state === state) return;
      this.state = state;
      this.listener(state);
    }
  },
}));

import { FleetConnectionManager } from "../fleet-manager";
import { ConnectionStoppedError } from "../reconnector";

const offline = () => new Error("connect ECONNREFUSED");
const open = <T extends { state: string }>(items: T[]) =>
  items.filter((item) => item.state === "connected");

function device(id = "studio", config: Record<string, unknown> = {}): ManagedDevice {
  return {
    id,
    name: id,
    role: "remote",
    // What a device saved by an earlier release holds.
    config: { url: `ws://${id}:18789`, token: "fixture", maxReconnectAttempts: 10, ...config },
  } as ManagedDevice;
}
const overSsh = (id: string, localPort: number) =>
  device(id, { sshTunnel: { enabled: true, host: id, username: "me", localPort } });

let states: Array<RemoteGatewayStatus["state"]>;
let manager: FleetConnectionManager;
const onDevicesChanged = vi.fn();

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(remote, { gatewayError: null, tunnelError: null, clients: [], tunnels: [] });
  states = [];
  manager = new FleetConnectionManager({
    onStateChange: ({ state }) => states.push(state),
    onDevicesChanged,
  });
});
afterEach(() => {
  manager.disconnectAll();
  vi.useRealTimers();
});

describe("a computer that is off", () => {
  it("is tried past the old limit and connects when it is back", async () => {
    remote.gatewayError = offline();
    await expect(manager.connectDevice(device())).rejects.toThrow("ECONNREFUSED");
    await vi.advanceTimersByTimeAsync(24 * HOUR);
    expect(remote.clients.length).toBeGreaterThan(24 * 12);
    expect(manager.getStatus("studio")).toMatchObject({ state: "reconnecting" });
    expect(manager.getStatus("studio").error).toBeUndefined();
    // Said once, not at every try.
    expect(states).toEqual(["connecting", "reconnecting"]);

    remote.gatewayError = null;
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(manager.getStatus("studio").state).toBe("connected");
    expect(states).toEqual(["connecting", "reconnecting", "connected"]);
  });

  it("is tried at once when someone looks", async () => {
    remote.gatewayError = offline();
    await manager.connectDevice(device()).catch(() => undefined);
    await vi.advanceTimersByTimeAsync(2 * HOUR);
    remote.gatewayError = null;
    manager.retryNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(manager.getStatus("studio").state).toBe("connected");
  });
});

describe("a lost connection", () => {
  it("comes back by itself, with a new tunnel", async () => {
    await manager.connectDevice(overSsh("studio", 18800));
    remote.tunnels[0].set("disconnected");
    expect(manager.getStatus("studio").state).toBe("reconnecting");
    await vi.advanceTimersByTimeAsync(5000);
    expect(manager.getStatus("studio").state).toBe("connected");
    expect(remote.tunnels).toHaveLength(2);
    expect(open(remote.tunnels)).toEqual([remote.tunnels[1]]);
    expect(open(remote.clients)).toEqual([remote.clients[1]]);
    expect(remote.clients[1].options.url).toBe("ws://127.0.0.1:18800");
  });

  it("is noticed after this computer slept", async () => {
    await manager.connectDevice(device());
    await vi.advanceTimersByTimeAsync(10_000);
    vi.setSystemTime(Date.now() + HOUR);
    await vi.advanceTimersByTimeAsync(5000);
    expect(remote.clients[0].checkAlive).toHaveBeenCalledTimes(1);
  });
});

describe("a problem that trying again cannot fix", () => {
  it.each(["token", "certificate", "version"] as const)("stops at %s", async (reason) => {
    remote.gatewayError = new ConnectionStoppedError(reason, "What to do");
    await expect(manager.connectDevice(overSsh("studio", 18800))).rejects.toThrow("What to do");
    manager.retryNow();
    await vi.advanceTimersByTimeAsync(24 * HOUR);
    expect(remote.clients).toHaveLength(1);
    expect(open(remote.tunnels)).toEqual([]);
    expect(manager.getStatus("studio")).toMatchObject({
      state: "error",
      error: "What to do",
      stopReason: reason,
    });
  });

  it("stops at a changed SSH host key without offering the token", async () => {
    remote.tunnelError = new ConnectionStoppedError("host_key", "The key changed");
    await expect(manager.connectDevice(overSsh("studio", 18800))).rejects.toThrow("key changed");
    await vi.advanceTimersByTimeAsync(24 * HOUR);
    expect(remote.tunnels).toHaveLength(1);
    expect(remote.clients).toHaveLength(0);
    expect(manager.getStatus("studio").stopReason).toBe("host_key");
  });

  it("does not send one computer's token through another computer's tunnel", async () => {
    await manager.connectDevice(overSsh("studio", 18800));
    await expect(manager.connectDevice(overSsh("laptop", 18800))).rejects.toThrow(
      "Local port 18800 is already used by the SSH tunnel to studio",
    );
    expect(remote.clients).toHaveLength(1);
    expect(manager.getStatus("studio").state).toBe("connected");
    expect(manager.getStatus("laptop").stopReason).toBe("configuration");
  });
});

describe("Disconnect and Remove", () => {
  it.each(["connected", "offline"])("end everything for a computer that is %s", async (kind) => {
    await manager.connectDevice(overSsh("studio", 18800));
    if (kind === "offline") {
      remote.gatewayError = offline();
      remote.clients[0].set("disconnected");
      await vi.advanceTimersByTimeAsync(HOUR);
      expect(manager.getStatus("studio").state).toBe("reconnecting");
    }
    remote.gatewayError = null;
    manager.disconnectDevice("studio");
    const clients = remote.clients.length;
    manager.retryNow();
    manager.checkConnections();
    await vi.advanceTimersByTimeAsync(24 * HOUR);
    expect(manager.getStatus("studio").state).toBe("disconnected");
    expect(remote.clients).toHaveLength(clients);
    expect(open(remote.clients)).toEqual([]);
    expect(open(remote.tunnels)).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("ends a removed computer and keeps the others", async () => {
    await manager.connectDevice(device("studio"));
    await manager.connectDevice(device("laptop"));
    onDevicesChanged.mockClear();
    manager.syncDevices([device("laptop")]);
    expect(manager.listDeviceIds()).toEqual(["laptop"]);
    // Its sessions leave the list whichever app removed it, also when it was already off.
    expect(onDevicesChanged).toHaveBeenCalledOnce();
    expect(remote.clients.map((client) => client.state)).toEqual(["disconnected", "connected"]);
  });

  it("uses a newly saved token at the next try", async () => {
    remote.gatewayError = offline();
    await manager.connectDevice(device()).catch(() => undefined);
    manager.syncDevices([device("studio", { token: "new-fixture" })]);
    manager.retryNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(remote.clients.at(-1).options.token).toBe("new-fixture");
  });
});
