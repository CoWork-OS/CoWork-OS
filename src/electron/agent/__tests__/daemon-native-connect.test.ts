import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  readConnectorConnectTarget,
  type ConnectorConnectTarget,
} from "../../../shared/connector-connect";

// The stored sign-in of the built-in integration, as the card's checks see it.
const native = { fingerprint: "fp-a", ready: true };
vi.mock("../../mcp/connect/native-integration-connect", () => ({
  NATIVE_CONNECT_CHECK_MS: 2_000,
  nativeCredentialFingerprint: vi.fn(() => native.fingerprint),
  isNativeIntegrationReady: vi.fn(() => native.ready),
}));
vi.mock("../../mcp/client/MCPClientManager", () => ({
  MCPClientManager: {
    getInstance: () => {
      throw new Error("MCP isn't involved in a built-in integration's card");
    },
  },
}));

const { AgentDaemon } = await import("../daemon");

function createRepo() {
  const store = new Map<string, Any>();
  let next = 0;
  return {
    create: vi.fn(async (request: Any) => {
      const created = { id: `req-${++next}`, ...request };
      store.set(created.id, created);
      return created;
    }),
    findPendingByTaskId: vi.fn(async (taskId: string) =>
      [...store.values()].filter((item) => item.taskId === taskId && item.status === "pending"),
    ),
    findById: vi.fn(async (id: string) => store.get(id)),
    resolve: vi.fn(async (id: string, status: "submitted" | "dismissed", answers?: Any) => {
      const existing = store.get(id);
      if (!existing || existing.status !== "pending") return false;
      store.set(id, { ...existing, status, answers });
      return true;
    }),
    __store: store,
  };
}

function daemonLike(task: Any = { id: "task-1", status: "executing", source: "manual" }) {
  const daemon = {
    inputRequestRepo: createRepo(),
    taskRepo: { findById: vi.fn(() => task) },
    liveConnectorConnectWaits: new Map(),
    updateTask: vi.fn(),
    logEvent: vi.fn(),
  } as Any;
  daemon.settleConnectorConnect = AgentDaemon.prototype.settleConnectorConnect.bind(daemon);
  daemon.requestConnectorConnect = AgentDaemon.prototype.requestConnectorConnect.bind(daemon);
  daemon.requestNativeIntegrationConnect = (
    AgentDaemon.prototype as Any
  ).requestNativeIntegrationConnect.bind(daemon);
  return daemon;
}

const failed: ConnectorConnectTarget = {
  kind: "native",
  serverId: "googleworkspace",
  serverName: "Google Workspace",
  signIn: "settings",
  reason: "call_failed",
};

const pendingId = async (daemon: Any) =>
  (await daemon.inputRequestRepo.findPendingByTaskId("task-1"))[0]?.id as string;

beforeEach(() => {
  vi.useFakeTimers();
  native.fingerprint = "fp-a";
  native.ready = true;
});
afterEach(() => vi.useRealTimers());

describe("connect card for a built-in integration", () => {
  it("shows a card for it and continues once a new sign-in is saved", async () => {
    const daemon = daemonLike();
    const outcome = daemon.requestConnectorConnect("task-1", failed);
    await vi.advanceTimersByTimeAsync(0);
    const id = await pendingId(daemon);
    expect(readConnectorConnectTarget(daemon.inputRequestRepo.__store.get(id))).toEqual(failed);

    // Still the same sign-in that failed: the card stays open.
    await vi.advanceTimersByTimeAsync(6_000);
    expect(daemon.inputRequestRepo.__store.get(id).status).toBe("pending");

    native.fingerprint = "fp-b";
    await vi.advanceTimersByTimeAsync(2_000);
    await expect(outcome).resolves.toBe("connected");
    expect(daemon.inputRequestRepo.__store.get(id).status).toBe("submitted");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("waits while a new sign-in is saved but the integration is turned off", async () => {
    const daemon = daemonLike();
    const outcome = daemon.requestConnectorConnect("task-1", failed);
    await vi.advanceTimersByTimeAsync(0);
    native.fingerprint = "fp-b";
    native.ready = false;
    await vi.advanceTimersByTimeAsync(4_000);
    expect(daemon.inputRequestRepo.__store.get(await pendingId(daemon)).status).toBe("pending");
    native.ready = true;
    await vi.advanceTimersByTimeAsync(2_000);
    await expect(outcome).resolves.toBe("connected");
  });

  it("is declined by Not now or by the call ending, and then stops checking", async () => {
    const daemon = daemonLike();
    const first = daemon.requestConnectorConnect("task-1", failed);
    await vi.advanceTimersByTimeAsync(0);
    await daemon.settleConnectorConnect(await pendingId(daemon), false);
    await expect(first).resolves.toBe("declined");
    expect(vi.getTimerCount()).toBe(0);

    const controller = new AbortController();
    const second = daemon.requestConnectorConnect("task-1", failed, controller.signal);
    await vi.advanceTimersByTimeAsync(0);
    controller.abort();
    await expect(second).resolves.toBe("declined");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("asks no one where no one can answer, and needs no card when it is already ready", async () => {
    const bot = daemonLike({
      id: "task-1",
      source: "manual",
      agentConfig: { botConversation: true },
    });
    await expect(bot.requestConnectorConnect("task-1", failed)).resolves.toBe("unavailable");

    const daemon = daemonLike();
    await expect(
      daemon.requestConnectorConnect("task-1", { ...failed, reason: "requested" }),
    ).resolves.toBe("connected");
    expect(daemon.inputRequestRepo.create).not.toHaveBeenCalled();
  });

  it("refuses a built-in target it doesn't know", async () => {
    const daemon = daemonLike();
    await expect(
      daemon.requestConnectorConnect("task-1", { ...failed, serverId: "../../etc" }),
    ).resolves.toBe("unavailable");
  });
});
