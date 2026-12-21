import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IPC_CHANNELS as channels } from "../../../shared/types";
import * as pause from "../../mcp/connector-pause";
import { setupConnectorPauseHandlers } from "../connector-pause-handlers";

const { handlers, confirm, read } = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, input: unknown) => Promise<Any>>(),
  confirm: vi.fn(),
  read: vi.fn(),
}));
vi.mock("../../database/async/runtime", () => ({
  getReportingReader: async () => ({ execute: read }),
}));
vi.mock("electron", () => ({
  ipcMain: { handle: handlers.set.bind(handlers) },
  dialog: { showMessageBox: confirm },
}));
vi.mock("../../mcp/settings", () => ({
  MCPSettingsManager: {
    loadSettings: () => ({ servers: [{ id: "server", name: "CRM", enabled: true }] }),
  },
}));

const request = { workspaceId: "sales", reason: "incident" };
const sender = { mainFrame: {} };
const event = { sender, senderFrame: sender.mainFrame };
const invoke = (name: string, input: unknown, source: unknown = event) =>
  handlers.get(name)!(source, input);
let store: pause.ConnectorPauseStore;
const attempts = vi.fn();

beforeEach(() => {
  store = new pause.ConnectorPauseStore(":memory:");
  vi.spyOn(pause, "connectorPauseStore").mockReturnValue(store);
  setupConnectorPauseHandlers({
    db: {} as Any,
    getMainWindow: () => ({ webContents: sender, isDestroyed: () => false }) as Any,
    findWorkspace: async (id) => (id === "sales" ? { id, name: "Sales" } : null),
    attempts,
  });
});
afterEach(() => {
  store.close();
  vi.restoreAllMocks();
  attempts.mockReset();
  confirm.mockReset();
  read.mockReset();
  handlers.clear();
});

describe("desktop pause authority", () => {
  it("limits coverage to one known workspace and the desktop main frame", async () => {
    for (const source of [
      { ...event, sender: {} },
      { ...event, senderFrame: {} },
    ]) {
      await expect(
        invoke(channels.INCIDENT_COVERAGE, { workspaceId: "sales" }, source),
      ).rejects.toThrow(/desktop/);
    }
    for (const input of [
      { workspaceId: "__all__" },
      { workspaceId: "missing" },
      { workspaceId: "sales", serverId: "server" },
      { workspaceId: "sales", since: 0 },
    ]) {
      await expect(invoke(channels.INCIDENT_COVERAGE, input)).rejects.toThrow();
    }
  });
  it("denies other windows and child frames and rejects forged actors or scopes", async () => {
    for (const source of [
      { ...event, sender: {} },
      { ...event, senderFrame: {} },
    ]) {
      await expect(invoke(channels.MCP_PAUSE_CONNECTOR_WRITES, request, source)).rejects.toThrow(
        /desktop/,
      );
      await expect(
        invoke(channels.MCP_RESUME_CONNECTOR_WRITES, { workspaceId: "sales", revision: 1 }, source),
      ).rejects.toThrow(/desktop/);
    }
    for (const input of [
      { actor: "forged" },
      { workspaceId: "unknown" },
      { serverId: "missing" },
      { serverId: "" },
      { reason: "free text" },
    ]) {
      await expect(
        invoke(channels.MCP_PAUSE_CONNECTOR_WRITES, { ...request, ...input }),
      ).rejects.toThrow();
    }
    expect(store.revision()).toBe(0);
    expect(confirm).not.toHaveBeenCalled();
  });

  it("checks the revision again after a newer incident during native confirmation", async () => {
    const result = await invoke(channels.MCP_PAUSE_CONNECTOR_WRITES, request);
    confirm.mockImplementationOnce(async () => {
      await invoke(channels.MCP_PAUSE_CONNECTOR_WRITES, request);
      return { response: 1 };
    });
    await expect(
      invoke(channels.MCP_RESUME_CONNECTOR_WRITES, {
        workspaceId: "sales",
        revision: result.pauses[0].revision,
      }),
    ).rejects.toThrow(/changed/);
    expect(store.status("sales").pauses[0].revision).toBe(2);
  });

  it("preserves uncertainty if the task ledger is unavailable and matches manual review by task and attempt", async () => {
    const guard = store.track(
      { workspaceId: "sales", serverId: "server", taskId: "a", attemptId: "key", tool: "write" },
      0,
      () => undefined,
    );
    guard.dispatch(() => true);
    guard.finish(false);
    const check = async () =>
      (await invoke(channels.MCP_CONNECTOR_PAUSE_STATUS, { workspaceId: "sales" })).calls[0].state;
    attempts.mockRejectedValueOnce(new Error("ledger unavailable"));
    expect(await check()).toBe("unknown");
    attempts.mockResolvedValueOnce([{ id: "other", resolution: "operator_observed" }]);
    expect(await check()).toBe("unknown");
    for (const decision of ["observed", "not_applied"]) {
      attempts.mockResolvedValueOnce([{ id: "key", resolution: "operator_" + decision }]);
      expect(await check()).toBe(decision);
    }
    expect(attempts).toHaveBeenCalledWith("a");
  });
});

describe("incident review", () => {
  const query = { workspaceId: "sales" };
  const report = () => invoke(channels.INCIDENT_REPORT, query);
  async function seed() {
    const guard = store.track(
      { ...query, serverId: "server", taskId: "a", attemptId: "key", tool: "write" },
      0,
      () => undefined,
    );
    guard.dispatch(() => true);
    guard.finish(true);
    store.pause(request, "operator", []);
    read.mockResolvedValue([{ taskId: "a", agent: "QA", outcome: "mismatched" }]);
    const [row] = (await report()).entries;
    return {
      ...query,
      revision: 1,
      member: row.member,
      version: row.version,
      decision: "investigate",
    };
  }
  it("requires the desktop main frame, a valid incident member and a current review", async () => {
    const input = await seed();
    for (const source of [
      { ...event, sender: {} },
      { ...event, senderFrame: {} },
    ]) {
      await expect(invoke(channels.INCIDENT_REPORT, query, source)).rejects.toThrow(/desktop/);
      await expect(invoke(channels.INCIDENT_REVIEW, input, source)).rejects.toThrow(/desktop/);
    }
    for (const patch of [
      { member: 2 },
      { actor: "other" },
      { revision: 3 },
      { workspaceId: "missing" },
      { decision: "corrected" },
      { version: "a".repeat(64) },
    ]) {
      await expect(invoke(channels.INCIDENT_REVIEW, { ...input, ...patch })).rejects.toThrow();
    }
    expect(confirm).not.toHaveBeenCalled();
  });
  it("keeps an append-only manual decision history and never changes the pause or task", async () => {
    const input = await seed();
    confirm.mockResolvedValueOnce({ response: 0 }).mockResolvedValue({ response: 1 });
    expect(await invoke(channels.INCIDENT_REVIEW, input)).toBe(false);
    expect((await report()).entries[0].reviews).toEqual([]);
    expect(await invoke(channels.INCIDENT_REVIEW, input)).toBe(true);
    await expect(invoke(channels.INCIDENT_REVIEW, input)).rejects.toThrow(/changed/);
    const flagged = (await report()).entries[0];
    expect(flagged.pending).toBe(true);
    read.mockResolvedValue([
      {
        taskId: "a",
        agent: "QA",
        outcome: "mismatched",
        subsequent: { taskId: "b", at: 123, outcome: "confirmed", unresolved: false },
      },
    ]);
    const later = (await report()).entries[0];
    expect(later.reviews[0].current).toBe(false);
    expect(later.pending).toBe(true);
    await invoke(channels.INCIDENT_REVIEW, {
      ...input,
      version: later.version,
      decision: "corrected",
    });
    expect((await report()).entries[0]).toMatchObject({
      outcome: "mismatched",
      pending: false,
      reviews: [{ decision: "investigate" }, { decision: "corrected", current: true }],
    });
    expect(store.status("sales").pauses).toHaveLength(1);
    expect(attempts).not.toHaveBeenCalled();
    read.mockResolvedValue([{ taskId: "a", outcome: "unknown", unresolved: true }]);
    expect((await report()).entries[0].pending).toBe(true);
  });
  it("refuses stale evidence during confirmation and prevents review from resolving outstanding tasks", async () => {
    const input = await seed();
    confirm.mockImplementationOnce(async () => {
      read.mockResolvedValue([{ taskId: "a", outcome: "unknown", unresolved: true }]);
      return { response: 1 };
    });
    await expect(invoke(channels.INCIDENT_REVIEW, input)).rejects.toThrow(/changed/);
    const item = (await report()).entries[0];
    expect(item.reviews).toHaveLength(0);
    await expect(
      invoke(channels.INCIDENT_REVIEW, { ...input, version: item.version, decision: "no_change" }),
    ).rejects.toThrow(/outstanding/);
    expect(confirm).toHaveBeenCalledTimes(1);
  });
});
