import { beforeEach, describe, expect, it, vi } from "vitest";

const registeredHandlers = new Map<string, (...args: unknown[]) => unknown>();

vi.mock("electron", () => ({
  ipcMain: {
    handle: vi.fn((channel: string, handler: (...args: unknown[]) => unknown) => {
      registeredHandlers.set(channel, handler);
    }),
  },
}));

import { IPC_CHANNELS } from "../../../shared/types";
import { setupFileHubHandlers } from "../../ipc/file-hub-handlers";
import type { FileHubService } from "../FileHubService";
import type { UnifiedFile } from "../types";

function setup(isLocalOwner = true) {
  const service = {
    listFiles: vi.fn(async () => []),
    listLibraryArtifacts: vi.fn(async () => ({ files: [], nextCursor: null })),
    searchFiles: vi.fn(async () => []),
    searchWorkspaceFiles: vi.fn(async () => null),
    getRecentFiles: vi.fn(async (): Promise<UnifiedFile[]> => []),
    trackAccess: vi.fn(async () => undefined),
    getAvailableSources: vi.fn(() => ["local", "artifacts"]),
  };
  const thumbnail = vi.fn(async () => null);
  setupFileHubHandlers(service as unknown as FileHubService, {
    isLocalOwner: () => isLocalOwner,
    visibleTaskIds: async () => (isLocalOwner ? undefined : ["visible"]),
    thumbnail,
  });
  const invoke = (channel: string, ...args: unknown[]) => {
    const handler = registeredHandlers.get(channel);
    if (!handler) throw new Error(`No handler for ${channel}`);
    return handler({}, ...args);
  };
  return { service, thumbnail, invoke };
}

describe("file hub IPC handlers", () => {
  beforeEach(() => {
    registeredHandlers.clear();
  });

  it("passes a valid list request through without unknown fields", async () => {
    const { service, invoke } = setup();
    await invoke(IPC_CHANNELS.FILEHUB_LIST, {
      source: "local",
      path: "/workspace/docs",
      injected: true,
    });
    expect(service.listFiles).toHaveBeenCalledWith({ source: "local", path: "/workspace/docs" });
  });

  it("passes the selected workspace id through", async () => {
    const { service, invoke } = setup();
    await invoke(IPC_CHANNELS.FILEHUB_LIST, { source: "local", workspaceId: "ws-1" });
    expect(service.listFiles).toHaveBeenCalledWith({ source: "local", workspaceId: "ws-1" });

    await invoke(IPC_CHANNELS.FILEHUB_SEARCH, {
      query: "plan",
      sources: ["local"],
      workspaceId: "ws-1",
    });
    expect(service.searchFiles).toHaveBeenCalledWith("plan", ["local"], "ws-1", undefined);
  });

  it("asks for the small view of one file, by its record or its folder", async () => {
    const { thumbnail, invoke } = setup();
    await invoke(IPC_CHANNELS.FILEHUB_THUMBNAIL, { path: "/a.mp4", artifactId: "a", width: 9 });
    expect(thumbnail).toHaveBeenCalledWith(expect.anything(), { path: "/a.mp4", artifactId: "a" });
    await expect(invoke(IPC_CHANNELS.FILEHUB_THUMBNAIL, { artifactId: "a" })).rejects.toThrow();
    await expect(invoke(IPC_CHANNELS.FILEHUB_ARTIFACTS, { kind: "films" })).rejects.toThrow();
  });

  it("rejects a workspace id that is not a short string", async () => {
    const { service, invoke } = setup();
    for (const workspaceId of [42, { id: "ws-1" }, "w".repeat(257)]) {
      await expect(
        invoke(IPC_CHANNELS.FILEHUB_LIST, { source: "local", workspaceId }),
      ).rejects.toThrow(/Invalid file hub list options/);
      await expect(
        invoke(IPC_CHANNELS.FILEHUB_SEARCH, { query: "plan", workspaceId }),
      ).rejects.toThrow(/Invalid file hub search/);
    }
    expect(service.listFiles).not.toHaveBeenCalled();
    expect(service.searchFiles).not.toHaveBeenCalled();
  });

  it("rejects malformed list requests from the renderer", async () => {
    const { service, invoke } = setup();
    await expect(invoke(IPC_CHANNELS.FILEHUB_LIST, { source: "elsewhere" })).rejects.toThrow(
      /Invalid file hub list options/,
    );
    await expect(invoke(IPC_CHANNELS.FILEHUB_LIST, { source: "local", path: 42 })).rejects.toThrow(
      /Invalid file hub list options/,
    );
    await expect(invoke(IPC_CHANNELS.FILEHUB_LIST, undefined)).rejects.toThrow();
    expect(service.listFiles).not.toHaveBeenCalled();
  });

  it("validates search and recent requests", async () => {
    const { service, invoke } = setup();
    await invoke(IPC_CHANNELS.FILEHUB_SEARCH, { query: "report", sources: ["local"] });
    expect(service.searchFiles).toHaveBeenCalledWith("report", ["local"], undefined, undefined);

    await expect(
      invoke(IPC_CHANNELS.FILEHUB_SEARCH, { query: "report", sources: ["nowhere"] }),
    ).rejects.toThrow(/Invalid file hub search/);

    await invoke(IPC_CHANNELS.FILEHUB_RECENT, 10);
    await invoke(IPC_CHANNELS.FILEHUB_RECENT);
    expect(service.getRecentFiles).toHaveBeenNthCalledWith(1, 10);
    expect(service.getRecentFiles).toHaveBeenNthCalledWith(2, undefined);
    await expect(invoke(IPC_CHANNELS.FILEHUB_RECENT, "ten")).rejects.toThrow(
      /Invalid file hub recent limit/,
    );
  });

  it("records a viewed file and rejects malformed access records", async () => {
    const { service, invoke } = setup();
    const file = {
      id: "local:/workspace/README.md",
      name: "README.md",
      path: "/workspace/README.md",
      source: "local",
      mimeType: "text/markdown",
      size: 100,
      modifiedAt: 1234,
      metadata: { workspacePath: "/workspace" },
    };

    await invoke(IPC_CHANNELS.FILEHUB_TRACK_ACCESS, { ...file, injected: true });
    expect(service.trackAccess).toHaveBeenCalledWith(file);

    await expect(
      invoke(IPC_CHANNELS.FILEHUB_TRACK_ACCESS, { ...file, source: "invalid" }),
    ).rejects.toThrow(/Invalid file hub accessed file/);
    await expect(
      invoke(IPC_CHANNELS.FILEHUB_TRACK_ACCESS, { ...file, isDirectory: true }),
    ).rejects.toThrow(/Invalid file hub accessed file/);
    expect(service.trackAccess).toHaveBeenCalledTimes(1);
  });

  it("uses the caller's memberships for every artifact listing and ignores injected ids", async () => {
    const { service, invoke } = setup(false);
    await invoke(IPC_CHANNELS.FILEHUB_ARTIFACTS, {
      query: " report ",
      visibleTaskIds: ["private"],
    });
    expect(service.listLibraryArtifacts).toHaveBeenCalledWith({ query: "report" }, ["visible"]);
    await invoke(IPC_CHANNELS.FILEHUB_LIST, { source: "artifacts" });
    expect(service.listFiles).toHaveBeenCalledWith({ source: "artifacts" }, ["visible"]);
    await invoke(IPC_CHANNELS.FILEHUB_SEARCH, { query: "report" });
    expect(service.searchFiles).toHaveBeenCalledWith("report", undefined, undefined, ["visible"]);
    await expect(
      invoke(IPC_CHANNELS.FILEHUB_ARTIFACTS, { cursor: { createdAt: 10 } }),
    ).rejects.toThrow();
    await expect(invoke(IPC_CHANNELS.FILEHUB_ARTIFACTS, { limit: 0 })).rejects.toThrow();
  });

  it("keeps the owner's recent artifacts private when a collaborator opens the Library", async () => {
    const { service, invoke } = setup(false);
    const artifact: UnifiedFile = {
      id: "artifact:report",
      name: "report",
      path: "/workspace/report",
      source: "artifacts",
      mimeType: "text/plain",
      size: 20,
      modifiedAt: 123,
      metadata: { taskId: "private" },
    };
    service.getRecentFiles.mockResolvedValue([artifact]);
    expect(await invoke(IPC_CHANNELS.FILEHUB_RECENT)).toEqual([]);
    await invoke(IPC_CHANNELS.FILEHUB_TRACK_ACCESS, artifact);
    expect(service.trackAccess).not.toHaveBeenCalled();
  });

  it("validates workspace file searches and drops unknown fields", async () => {
    const { service, invoke } = setup();
    await invoke(IPC_CHANNELS.FILEHUB_SEARCH_WORKSPACE, {
      workspaceId: "ws-1",
      query: "  plan  ",
      limit: 10,
      root: "/etc",
    });
    expect(service.searchWorkspaceFiles).toHaveBeenCalledWith("plan", "ws-1", 10);
    await invoke(IPC_CHANNELS.FILEHUB_SEARCH_WORKSPACE, { workspaceId: "ws-1", query: "plan" });
    expect(service.searchWorkspaceFiles).toHaveBeenLastCalledWith("plan", "ws-1", 20);

    for (const bad of [
      undefined,
      { query: "plan" },
      { workspaceId: "", query: "plan" },
      { workspaceId: "ws-1", query: "   " },
      { workspaceId: "ws-1", query: "x".repeat(201) },
      { workspaceId: "ws-1", query: "plan", limit: 51 },
      { workspaceId: "ws-1", query: "plan", limit: 1.5 },
      { workspaceId: 7, query: "plan" },
    ]) {
      await expect(invoke(IPC_CHANNELS.FILEHUB_SEARCH_WORKSPACE, bad)).rejects.toThrow(
        /Invalid workspace file search/,
      );
    }
    expect(service.searchWorkspaceFiles).toHaveBeenCalledTimes(2);
  });
});
