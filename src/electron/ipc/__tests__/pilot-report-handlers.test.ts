import { beforeEach, describe, expect, it, vi } from "vitest";
import { IPC_CHANNELS } from "../../../shared/types";
import { setupPilotReportHandlers } from "../pilot-report-handlers";

const { handlers, execute } = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, input: unknown) => Promise<unknown>>(),
  execute: vi.fn(),
}));
vi.mock("electron", () => ({ ipcMain: { handle: handlers.set.bind(handlers) } }));
vi.mock("../../database/async/runtime", () => ({ getReportingReader: async () => ({ execute }) }));
const sender = { mainFrame: {} };
const event = { sender, senderFrame: sender.mainFrame };
const request = { workspaceId: "aa7a0043-bcec-4369-b844-9bbebdd45191", periodDays: 7 };
const invoke = (input: unknown, source: unknown = event) =>
  handlers.get(IPC_CHANNELS.USAGE_PILOT_REPORT)!(source, input);

beforeEach(() => {
  execute.mockReset();
  setupPilotReportHandlers({
    db: {} as never,
    checkRateLimit: vi.fn(),
    getMainWindow: () => ({ webContents: sender, isDestroyed: () => false }) as Any,
    findWorkspace: async (id) => (id === request.workspaceId ? { id } : null),
  });
});
describe("desktop pilot reports", () => {
  it("denies child frames, other windows, broad scopes and invalid ranges before reading", async () => {
    for (const source of [
      { ...event, sender: {} },
      { ...event, senderFrame: {} },
    ])
      await expect(invoke(request, source)).rejects.toThrow();
    for (const override of [
      { workspaceId: "__all__" },
      { workspaceId: "aa7a0043-bcec-4369-b844-9bbebdd45192" },
      { result: "verified" },
      { periodDays: 366 },
      { periodDays: 0 },
      { range: { startMs: 1, endMs: 0 } },
      { range: { startMs: 1, endMs: 367 * 86400000 } },
    ])
      await expect(invoke({ ...request, ...override })).rejects.toThrow();
    expect(execute).not.toHaveBeenCalled();
  });
  it("uses the reporting reader and propagates outages without manufacturing an empty report", async () => {
    const args = { ...request, range: { startMs: 10, endMs: 20 } };
    execute.mockRejectedValueOnce(new Error("reader offline"));
    await expect(invoke(args)).rejects.toThrow("reader offline");
    expect(execute).toHaveBeenCalledWith("usage.pilotReport", args);
  });
});
