import type {
  ManagedDevice,
  RemoteGatewayConnectionState,
  RemoteGatewayStatus,
  SSHTunnelStatus,
} from "../../shared/types";
import { ConnectivityWatch } from "./connectivity-watch";
import { ConnectionStoppedError, Reconnector } from "./reconnector";
import { RemoteGatewayClient } from "./remote-client";
import { SSHTunnelManager } from "./ssh-tunnel";

export interface FleetObserverEntry {
  id: string;
  timestamp: number;
  title: string;
  detail?: string;
  level: "none" | "info" | "warning" | "critical";
}

export interface FleetConnectionManagerCallbacks {
  onStateChange?: (params: {
    deviceId: string;
    state: RemoteGatewayConnectionState;
    error?: string;
    status: RemoteGatewayStatus;
  }) => void;
  onEvent?: (params: {
    deviceId: string;
    event: string;
    payload: unknown;
    status: RemoteGatewayStatus;
  }) => void;
  /** The saved devices changed, from this app or the browser app. */
  onDevicesChanged?: () => void;
  onTunnelStateChange?: (params: {
    deviceId: string;
    status: SSHTunnelStatus;
    error?: string;
  }) => void;
}

interface FleetConnectionEntry {
  /** The device as last saved; the next try uses its current address and token. */
  device: ManagedDevice;
  client: RemoteGatewayClient | null;
  tunnel?: SSHTunnelManager;
  reconnector: Reconnector;
  observer: FleetObserverEntry[];
  /** Set when trying again cannot help, with what the person can do about it. */
  stopped?: ConnectionStoppedError;
  /** When the computer last answered, kept while it is out of reach. */
  lastActivityAt?: number;
  /** Why the last try failed, for the activity log only. */
  lastFailure?: string;
  /** What was last reported, so that repeated tries do not report the same state again. */
  reported?: string;
}

/**
 * One state for the tunnel and the gateway connection together. While a computer is off, the
 * tries in between stay "reconnecting" instead of flickering through "connecting".
 */
function connectionStatus(entry: FleetConnectionEntry): RemoteGatewayStatus {
  const client = entry.client?.getStatus() ?? { state: "disconnected" as const };
  const status: RemoteGatewayStatus = {
    ...client,
    url: client.url ?? entry.device.config?.url,
    lastActivityAt: client.lastActivityAt ?? entry.lastActivityAt,
    error: undefined,
    ...(entry.tunnel ? { sshTunnel: entry.tunnel.getStatus() } : {}),
  };
  if (entry.stopped) {
    status.state = "error";
    status.error = entry.stopped.message;
    status.stopReason = entry.stopped.reason;
  } else if (client.state !== "connected" && entry.reconnector.isWanted) {
    if (entry.reconnector.isRetrying) {
      status.state = "reconnecting";
      status.reconnectAttempts = entry.reconnector.attempts;
    } else if (client.state !== "authenticating") {
      status.state = "connecting";
    }
  }
  return status;
}

function toLevelForState(state: RemoteGatewayConnectionState): FleetObserverEntry["level"] {
  switch (state) {
    case "connected":
      return "info";
    case "error":
      return "critical";
    case "reconnecting":
    case "authenticating":
    case "connecting":
      return "info";
    default:
      return "none";
  }
}

function toLevelForTunnelState(state: SSHTunnelStatus["state"]): FleetObserverEntry["level"] {
  if (state === "error") return "critical";
  return state === "disconnected" ? "none" : "info";
}

function pushObserver(
  entry: FleetConnectionEntry,
  next: Omit<FleetObserverEntry, "id" | "timestamp"> & { timestamp?: number },
): void {
  entry.observer.unshift({
    id: `${entry.device.id}:${Date.now()}:${Math.random().toString(16).slice(2, 8)}`,
    timestamp: next.timestamp ?? Date.now(),
    title: next.title,
    detail: next.detail,
    level: next.level,
  });
  if (entry.observer.length > 60) {
    entry.observer.length = 60;
  }
}

/**
 * Connections to the paired computers. A computer stays wanted from `connectDevice` until
 * `disconnectDevice` or `removeDevice`: whenever it is out of reach it is tried again, at most
 * five minutes apart, and at once when this computer wakes or gets a new network address.
 */
export class FleetConnectionManager {
  private connections = new Map<string, FleetConnectionEntry>();
  private callbacks: FleetConnectionManagerCallbacks = {};
  private readonly watch = new ConnectivityWatch({
    onNetwork: () => this.retryNow(),
    onWake: () => this.checkConnections(),
  });

  constructor(callbacks?: FleetConnectionManagerCallbacks) {
    if (callbacks) {
      this.callbacks = callbacks;
    }
  }

  setCallbacks(callbacks: FleetConnectionManagerCallbacks): void {
    this.callbacks = callbacks;
  }

  listDeviceIds(): string[] {
    return Array.from(this.connections.keys());
  }

  getClient(deviceId: string): RemoteGatewayClient | null {
    return this.connections.get(deviceId)?.client ?? null;
  }

  getObserver(deviceId: string): FleetObserverEntry[] {
    return [...(this.connections.get(deviceId)?.observer ?? [])];
  }

  getTunnelStatus(deviceId: string): SSHTunnelStatus | undefined {
    return this.connections.get(deviceId)?.tunnel?.getStatus();
  }

  getStatus(deviceId: string): RemoteGatewayStatus {
    const entry = this.connections.get(deviceId);
    return entry ? connectionStatus(entry) : { state: "disconnected" };
  }

  /**
   * Connect now and keep the computer connected from here on. Rejects when the first try fails;
   * unless trying again cannot help, the computer is still tried again (`getStatus` says which).
   */
  async connectDevice(device: ManagedDevice): Promise<RemoteGatewayStatus> {
    if (device.role !== "remote") {
      throw new Error("Only remote devices can be connected");
    }
    if (!device.config?.url || !device.config?.token) {
      throw new Error("Remote gateway URL and token are required");
    }

    const existing = this.connections.get(device.id);
    if (existing) {
      existing.reconnector.stop();
      this.close(existing);
    }

    const entry: FleetConnectionEntry = {
      device,
      client: null,
      observer: existing?.observer ?? [],
      reconnector: new Reconnector({
        connect: () => this.open(entry),
        baseDelayMs: device.config.reconnectIntervalMs,
        onWaiting: (_delayMs, _attempt, error) => {
          this.close(entry);
          entry.lastFailure = error?.message;
          this.report(entry);
        },
        onStopped: (error) => {
          this.close(entry);
          entry.stopped = error;
          this.report(entry);
        },
      }),
    };
    this.connections.set(device.id, entry);
    this.watch.start();
    await entry.reconnector.start();
    return this.getStatus(device.id);
  }

  /**
   * The saved devices changed: end the connections to the ones that were removed. The others keep
   * a running connection, and their next try uses the new settings.
   */
  syncDevices(devices: ManagedDevice[]): void {
    const saved = new Map(devices.map((device) => [device.id, device]));
    for (const [deviceId, entry] of this.connections) {
      const device = saved.get(deviceId);
      if (device) entry.device = device;
      else this.removeDevice(deviceId);
    }
    this.callbacks.onDevicesChanged?.();
  }

  /** Try every computer that is waiting for its next try now, for example because it is viewed. */
  retryNow(): void {
    for (const entry of this.connections.values()) entry.reconnector.retryNow();
  }

  /** After sleep a connection can look open and be dead: ask each one, and try the others. */
  checkConnections(): void {
    this.retryNow();
    for (const { client } of this.connections.values()) void client?.checkAlive();
  }

  disconnectDevice(deviceId: string): void {
    const entry = this.connections.get(deviceId);
    if (!entry) return;
    entry.reconnector.stop();
    entry.stopped = undefined;
    entry.lastFailure = undefined;
    this.close(entry);
    this.report(entry);
    this.stopWatchWhenIdle();
  }

  removeDevice(deviceId: string): void {
    this.disconnectDevice(deviceId);
    this.connections.delete(deviceId);
  }

  disconnectAll(): void {
    for (const deviceId of this.connections.keys()) {
      this.disconnectDevice(deviceId);
    }
    this.connections.clear();
    this.watch.stop();
  }

  private stopWatchWhenIdle(): void {
    for (const entry of this.connections.values()) {
      if (entry.reconnector.isWanted) return;
    }
    this.watch.stop();
  }

  /** End the client and the tunnel of an entry, without the changes this causes being reported. */
  private close(entry: FleetConnectionEntry): void {
    const { client, tunnel } = entry;
    entry.lastActivityAt = client?.getStatus().lastActivityAt ?? entry.lastActivityAt;
    entry.client = null;
    entry.tunnel = undefined;
    client?.disconnect();
    tunnel?.disconnect();
  }

  /** One complete try: the tunnel first, then the gateway through it. */
  private async open(entry: FleetConnectionEntry): Promise<void> {
    const { device } = entry;
    const config = { ...device.config! };
    // The reconnector tries both together again. On their own they would wait for each other.
    if (config.sshTunnel?.enabled) {
      this.assertFreeLocalPort(entry, config.sshTunnel.localPort);
      const tunnel = new SSHTunnelManager({
        ...config.sshTunnel,
        enabled: true,
        autoReconnect: false,
      });
      entry.tunnel = tunnel;
      // An emitter with no "error" listener throws instead.
      tunnel.on("error", () => {});
      tunnel.on("stateChange", (state: string, error?: string) => {
        if (entry.tunnel !== tunnel) return;
        const status = tunnel.getStatus();
        // Repeated tries are one line in the activity log, written by report().
        if (!entry.reconnector.isRetrying) {
          pushObserver(entry, {
            title: `SSH tunnel ${status.state}`,
            detail: error || status.error,
            level: toLevelForTunnelState(status.state),
          });
        }
        this.callbacks.onTunnelStateChange?.({
          deviceId: device.id,
          status,
          error,
        });
        if (state === "disconnected") entry.reconnector.lost(new Error("SSH tunnel closed"));
      });
      await tunnel.connect();
      if (entry.tunnel !== tunnel) throw new Error("Remote device connection was cancelled");
      // The client copies its configuration. Resolve the tunnel first so that authentication
      // uses only its listener.
      config.url = tunnel.getLocalUrl();
    }
    const client = new RemoteGatewayClient({
      ...config,
      autoReconnect: false,
      onStateChange: (state) => {
        if (entry.client !== client) return;
        if (state === "disconnected") entry.reconnector.lost(new Error("Connection lost"));
        else if (state !== "error") this.report(entry);
      },
      onEvent: (event, payload) => {
        if (entry.client !== client) return;
        pushObserver(entry, {
          title: event,
          detail:
            payload && typeof payload === "object"
              ? JSON.stringify(payload).slice(0, 220)
              : undefined,
          level: event.includes("error") ? "critical" : "info",
        });
        this.callbacks.onEvent?.({
          deviceId: device.id,
          event,
          payload,
          status: this.getStatus(device.id),
        });
      },
    });
    entry.client = client;
    await client.connect();
  }

  /**
   * Two tunnels cannot share a local port: the second would reach the first computer and offer it
   * the wrong token.
   */
  private assertFreeLocalPort(entry: FleetConnectionEntry, localPort: number): void {
    for (const other of this.connections.values()) {
      if (other === entry || !other.tunnel) continue;
      if (other.tunnel.getStatus().config?.localPort !== localPort) continue;
      throw new ConnectionStoppedError(
        "configuration",
        `Local port ${localPort} is already used by the SSH tunnel to ${other.device.name}. Choose another local port for this computer.`,
      );
    }
  }

  private report(entry: FleetConnectionEntry): void {
    if (this.connections.get(entry.device.id) !== entry) return;
    const status = connectionStatus(entry);
    const detail =
      status.error ?? (status.state === "reconnecting" ? entry.lastFailure : undefined);
    const reported = `${status.state}\n${detail ?? ""}`;
    if (entry.reported === reported) return;
    const stateChanged = entry.reported?.split("\n")[0] !== status.state;
    entry.reported = reported;
    pushObserver(entry, {
      title: `Connection ${status.state}`,
      detail,
      level: toLevelForState(status.state),
    });
    if (!stateChanged && status.state !== "error") return;
    this.callbacks.onStateChange?.({
      deviceId: entry.device.id,
      state: status.state,
      error: status.error,
      status,
    });
  }
}

let fleetConnectionManager: FleetConnectionManager | null = null;

export function initFleetConnectionManager(
  callbacks?: FleetConnectionManagerCallbacks,
): FleetConnectionManager {
  if (!fleetConnectionManager) {
    fleetConnectionManager = new FleetConnectionManager(callbacks);
  } else if (callbacks) {
    fleetConnectionManager.setCallbacks(callbacks);
  }
  return fleetConnectionManager;
}

export function getFleetConnectionManager(): FleetConnectionManager | null {
  return fleetConnectionManager;
}

export function shutdownFleetConnectionManager(): void {
  if (!fleetConnectionManager) return;
  fleetConnectionManager.disconnectAll();
  fleetConnectionManager = null;
}
