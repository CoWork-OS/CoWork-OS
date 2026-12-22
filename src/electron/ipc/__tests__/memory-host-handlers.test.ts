import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ ipcMain: { handle: vi.fn() } }));

import { IPC_CHANNELS } from "../../../shared/types";
import {
  MemoryHostTokenStore,
  hashMemoryHostToken,
  memoryHostTokenBackingInMemory,
} from "../../settings/memory-host-tokens";
import { createMemoryHostIpcHandlers } from "../memory-host-handlers";
import type {
  MemoryHostCreateResult,
  MemoryHostListResult,
} from "../../../shared/memory-host-types";

describe("memory host IPC handlers", () => {
  let backing: ReturnType<typeof memoryHostTokenBackingInMemory>;
  let store: MemoryHostTokenStore;
  let running: boolean;
  let syncs: boolean[];
  let handlers: ReturnType<typeof createMemoryHostIpcHandlers>;

  beforeEach(() => {
    backing = memoryHostTokenBackingInMemory();
    store = new MemoryHostTokenStore(backing);
    running = false;
    syncs = [];
    handlers = createMemoryHostIpcHandlers({
      store: () => store,
      endpoint: {
        status: () => ({ url: "http://127.0.0.1:7313/mcp", running }),
        sync: async (wanted) => {
          syncs.push(wanted);
          running = wanted;
        },
      },
      workspaceExists: async (id) => id === "ws-1",
      historyAvailable: () => false,
      checkRateLimit: () => undefined,
    });
  });

  const create = (raw: unknown) =>
    handlers[IPC_CHANNELS.MEMORY_HOST_CREATE_TOKEN](raw) as Promise<MemoryHostCreateResult>;
  const list = () =>
    handlers[IPC_CHANNELS.MEMORY_HOST_LIST](undefined) as Promise<MemoryHostListResult>;

  it("creates a token, returns the secret once, and starts the endpoint", async () => {
    const created = await create({ name: "Editor", workspaceId: "ws-1", includeHistory: true });
    expect(created.secret).toMatch(/^cwm_/);
    expect(created.token).toMatchObject({
      name: "Editor",
      workspaceId: "ws-1",
      includeHistory: true,
    });
    expect(created.endpoint.running).toBe(true);
    expect(syncs).toEqual([true]);
    const listed = await list();
    const text = JSON.stringify(listed);
    expect(text).not.toContain(created.secret);
    expect(text).not.toContain(hashMemoryHostToken(created.secret));
    expect(text).not.toContain("hash");
    expect(listed.stdioCommand).toBe("cowork mcp serve --memory");
    expect(listed.historyAvailable).toBe(false);
    expect(JSON.stringify(backing.raw())).not.toContain(created.secret);
  });

  it("history is off by default and the scope is global unless a workspace is named", async () => {
    const created = await create({ name: "Agent" });
    expect(created.token).toMatchObject({ workspaceId: null, includeHistory: false });
  });

  it("refuses extra fields, bad names and unknown workspaces", async () => {
    await expect(create({ name: "A", secret: "cwm_mine" })).rejects.toThrow(/Invalid/);
    await expect(create({ name: "A", hash: "00" })).rejects.toThrow(/Invalid/);
    await expect(create({ name: "   " })).rejects.toThrow(/Invalid/);
    await expect(create({ name: "x".repeat(61) })).rejects.toThrow(/Invalid/);
    await expect(create({ name: "A", workspaceId: "ws-9" })).rejects.toThrow(/no longer exists/);
    await expect(handlers[IPC_CHANNELS.MEMORY_HOST_LIST]({ extra: 1 })).rejects.toThrow(/Invalid/);
    await expect(
      handlers[IPC_CHANNELS.MEMORY_HOST_REVOKE_TOKEN]({ id: "not-a-uuid" }),
    ).rejects.toThrow(/Invalid/);
    await expect(
      handlers[IPC_CHANNELS.MEMORY_HOST_REVOKE_TOKEN]({
        id: "11111111-1111-4111-8111-111111111111",
        force: true,
      }),
    ).rejects.toThrow(/Invalid/);
    expect(store.list()).toEqual([]);
  });

  it("revokes a token and stops the endpoint after the last one", async () => {
    const a = await create({ name: "A" });
    const b = await create({ name: "B" });
    const revoke = (id: string) =>
      handlers[IPC_CHANNELS.MEMORY_HOST_REVOKE_TOKEN]({ id }) as Promise<{ success: boolean }>;
    expect(await revoke(a.token.id)).toEqual({ success: true });
    expect(store.verify(a.secret)).toBeNull();
    expect(running).toBe(true);
    expect(await revoke(b.token.id)).toEqual({ success: true });
    expect(running).toBe(false);
    expect((await list()).tokens).toEqual([]);
    expect(await revoke(b.token.id)).toEqual({ success: false });
  });
});
