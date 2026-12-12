import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { IPC_CHANNELS } from "../../../shared/types";
import { setupWorkspaceProjectHandlers } from "../workspace-project-handlers";
import type { WorkspaceProjectService } from "../../projects/WorkspaceProjectService";

const handlers = vi.hoisted(
  () => new Map<string, (event: unknown, data: unknown) => Promise<unknown>>(),
);
vi.mock("electron", () => ({
  ipcMain: { handle: (name: string, handler: never) => handlers.set(name, handler) },
}));
vi.mock("../../utils/rate-limiter", () => ({
  RATE_LIMIT_CONFIGS: { frequent: {}, expensive: {} },
  rateLimiter: { check: () => true, configure: vi.fn() },
}));
const original = {
  projectId: randomUUID(),
  runId: randomUUID(),
  taskId: randomUUID(),
  taskKey: "brief",
  artifactId: "artifact",
  path: "brief.md",
  sha256: "a".repeat(64),
};
const service = { preview: vi.fn(), accept: vi.fn(), savePlan: vi.fn() };
const local = {};
const preview = (data: unknown, event: unknown = local) =>
  handlers.get(IPC_CHANNELS.WORKSPACE_PROJECT_PREVIEW)!(event, data);
const accept = (data: unknown, event: unknown = local) =>
  handlers.get(IPC_CHANNELS.WORKSPACE_PROJECT_ACCEPT)!(event, data);

describe("project review IPC boundary", () => {
  beforeEach(() => {
    handlers.clear();
    vi.clearAllMocks();
    setupWorkspaceProjectHandlers({
      service: service as unknown as WorkspaceProjectService,
      requireLocalWindow: (event) => {
        if (event !== local) throw new Error("local desktop required");
      },
    });
  });
  it("accepts only local, well formed revision references and preview capabilities", async () => {
    const request = { ...original, reviewedSha256: original.sha256, reviewId: randomUUID() };
    await expect(preview(original, {})).rejects.toThrow("local desktop");
    await expect(accept(request, {})).rejects.toThrow("local desktop");
    for (const patch of [
      { path: "../private" },
      { path: "/outside" },
      { taskId: "bad" },
      { sha256: "bad" },
      { bytes: new Uint8Array() },
    ]) {
      await expect(preview({ ...original, ...patch })).rejects.toThrow();
      await expect(accept({ ...request, ...patch })).rejects.toThrow();
    }
    await expect(accept(original)).rejects.toThrow();
    await expect(accept({ ...request, reviewId: "bad" })).rejects.toThrow();
    await expect(preview({ ...original, reviewSha256: "wrong" })).rejects.toThrow();
    await preview(original);
    await accept(request);
    expect(service.preview).toHaveBeenCalledExactlyOnceWith(original);
    expect(service.accept).toHaveBeenCalledExactlyOnceWith(request);
  });
  it("rejects ambiguous or malformed checks before the service sees the plan", async () => {
    const save = (delivery: unknown) =>
      handlers.get(IPC_CHANNELS.WORKSPACE_PROJECT_SAVE_PLAN)!(local, {
        projectId: original.projectId,
        baseRevision: 0,
        tasks: [
          {
            key: "brief",
            title: "Brief",
            output: "notes",
            instructions: "Write",
            check: "Check",
            dependsOn: [],
            delivery,
          },
        ],
      });
    for (const delivery of [
      undefined,
      { version: 2, kind: "text" },
      { version: 1, kind: "text", path: "extra" },
      { version: 1, kind: "file", path: "../outside" },
    ]) {
      await expect(save(delivery)).rejects.toThrow();
    }
    await save({ version: 1, kind: "file", path: "brief.md" });
    expect(service.savePlan).toHaveBeenCalledTimes(1);
  });
});
