import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LocalPreviewProcessInfo } from "../../../shared/local-preview";
import {
  VISUAL_CHECK_CHANNELS as channels,
  type VisualCheckDetail,
  type VisualCheckSource,
} from "../../../shared/visual-checks";
import type { AgentDaemon } from "../../agent/daemon";
import { beginPrivateSurface } from "../../browser/credentials/private-capture-guard";
import type { SecureSettingsRepository } from "../../database/SecureSettingsRepository";
import { setupVisualCheckHandlers } from "../visual-check-handlers";

const {
  handlers,
  getTabContents,
  getSession,
  findTabOwner,
  passwordRecentlyFilled,
  resolvePreviewCheckout,
  remove,
} = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, data: unknown) => Promise<unknown>>(),
  getTabContents: vi.fn(),
  getSession: vi.fn(),
  findTabOwner: vi.fn(),
  passwordRecentlyFilled: vi.fn(),
  resolvePreviewCheckout: vi.fn(),
  remove: Symbol("delete"),
}));

vi.mock("electron", () => ({
  ipcMain: {
    handle: (name: string, handler: (event: unknown, data: unknown) => Promise<unknown>) =>
      handlers.set(name, handler),
  },
}));
vi.mock("../../browser/browser-workbench-service", () => ({
  getBrowserWorkbenchService: () => ({ getTabContents, getSession }),
}));
vi.mock("../../browser/browser-session-manager", () => ({
  getBrowserSessionManager: () => ({ findTabOwner }),
}));
vi.mock("../../browser/credentials/autofill", () => ({ passwordRecentlyFilled }));
vi.mock("../../preview/preview-checkout", async (importOriginal) => {
  const original = await importOriginal<typeof import("../../preview/preview-checkout")>();
  return { ...original, resolvePreviewCheckout };
});
vi.mock("../../database/SecureSettingsRepository", () => ({ DELETE_SECURE_SETTINGS: remove }));

describe("visual check IPC", () => {
  const workspaceId = randomUUID();
  const taskId = randomUUID();
  const page = { taskId, sessionId: "session", tabId: "tab" };
  const checkout = {
    taskId,
    workspaceId,
    branch: "feature",
    root: "/project",
    cwd: "/project",
    head: "head",
    contentKey: "contents",
    revision: "revision",
  };
  const preview = {
    id: "server",
    taskId,
    workspaceId,
    workspacePath: checkout.root,
    workingDirectory: checkout.cwd,
    branch: checkout.branch,
    checkoutKey: checkout.contentKey,
    status: "ready",
    url: "http://127.0.0.1:4123/",
  } as LocalPreviewProcessInfo;
  const image = {
    isEmpty: () => false,
    getSize: () => ({ width: 540, height: 360 }),
    toJPEG: () => Buffer.from("screen"),
  };
  const contents = {
    id: 123,
    getURL: vi.fn(),
    isDestroyed: () => false,
    isLoadingMainFrame: () => false,
    capturePage: vi.fn(),
  };
  const rows = new Map<string, unknown>();
  const authorizeTask = vi.fn();
  const isOwner = vi.fn();
  const list = vi.fn();
  const send = <T = unknown>(name: string, input: unknown) =>
    handlers.get(name)!({}, input) as Promise<T>;
  const inspect = () => send<VisualCheckSource>(channels.PAGE, page);
  const draft = async () => {
    const source = await inspect();
    return {
      ...page,
      gesture: "Click Add one",
      expected: "Count increases",
      revision: source.revision,
      binding: source.binding,
    };
  };
  const save = async () => send<VisualCheckDetail>(channels.SAVE, await draft());

  beforeEach(() => {
    rows.clear();
    vi.resetAllMocks();
    contents.getURL.mockReturnValue(preview.url);
    contents.capturePage.mockResolvedValue(image);
    getSession.mockReturnValue({ ...page, webContentsId: 123 });
    getTabContents.mockResolvedValue(contents);
    findTabOwner.mockReturnValue(page);
    passwordRecentlyFilled.mockReturnValue(false);
    resolvePreviewCheckout.mockResolvedValue(checkout);
    isOwner.mockReturnValue(true);
    list.mockReturnValue([preview]);
    const settings = {
      update: (category: string, change: (current: unknown) => unknown) => {
        const value = change(rows.get(category));
        if (value === remove) rows.delete(category);
        else rows.set(category, value);
        return { value };
      },
      loadWithStatus: (category: string) =>
        rows.has(category)
          ? { status: "success", data: rows.get(category) }
          : { status: "not_found" },
    } as unknown as SecureSettingsRepository;
    setupVisualCheckHandlers({
      agentDaemon: {
        getTaskById: async (id: string) => ({ id, workspaceId }),
        getWorkspaceById: () => ({ id: workspaceId }),
      } as unknown as AgentDaemon,
      settings,
      previews: { list },
      authorizeTask,
      isOwner,
    });
  });

  it("uses only the host's captured images and keeps a task-local reviewed attempt", async () => {
    const start = await save();
    expect(start.status).toBe("pending");
    expect(start.start.dataUrl).toContain("data:image/jpeg;base64,");
    expect(authorizeTask).toHaveBeenCalledWith({}, taskId, "manage");
    expect(rows.has("visual-checks:" + taskId)).toBe(true);
    contents.getURL.mockReturnValue(preview.url + "after");
    contents.capturePage.mockResolvedValue({ ...image, toJPEG: () => Buffer.from("result") });
    const result = await send<VisualCheckDetail>(channels.REVIEW, {
      ...page,
      id: start.id,
      verdict: "passed",
    });
    expect(result.status).toBe("passed");
    expect(result.result?.dataUrl).not.toBe(result.start.dataUrl);
    const saved = await send(channels.READ, { taskId, id: start.id });
    expect(saved).toEqual(result);
    expect(JSON.stringify(await send(channels.LIST, { taskId }))).not.toContain("data:image/");
    await expect(send(channels.READ, { taskId: randomUUID(), id: start.id })).rejects.toThrow(
      "no longer available",
    );
    await expect(
      send(channels.REVIEW, { ...page, id: start.id, verdict: "failed" }),
    ).rejects.toThrow("original preview");
    await send(channels.REMOVE, { taskId, id: start.id });
    expect(rows.size).toBe(0);
  });

  it("rejects foreign tab ownership, guest windows and untrusted screenshot or path arguments", async () => {
    const input = await draft();
    await expect(send(channels.SAVE, { ...input, image: "fake", path: "other" })).rejects.toThrow();
    await expect(send(channels.SAVE, { ...input, gesture: " " })).rejects.toThrow();
    isOwner.mockReturnValueOnce(false);
    await expect(send(channels.LIST, { taskId })).rejects.toThrow("desktop app");
    authorizeTask.mockRejectedValueOnce(new Error("task denied"));
    await expect(send(channels.SAVE, input)).rejects.toThrow("task denied");
    findTabOwner.mockReturnValueOnce({ ...page, taskId: randomUUID() });
    await expect(send(channels.SAVE, input)).rejects.toThrow("browser tab");
    expect(contents.capturePage).not.toHaveBeenCalled();
  });

  it("allows an unmanaged reference but never accepts it as proof", async () => {
    contents.getURL.mockReturnValue("https://example.invalid/account?param=redacted#private");
    const start = await save();
    expect(start).toMatchObject({ status: "unverified", route: "https://example.invalid" });
    expect(start.currentRevision).toBeUndefined();
    await expect(
      send(channels.REVIEW, { ...page, id: start.id, verdict: "passed" }),
    ).rejects.toThrow("original preview");
    expect(contents.capturePage).toHaveBeenCalledTimes(1);
  });

  it("blocks mismatched and stale launches, including a change during capture", async () => {
    list.mockReturnValue([{ ...preview, taskId: randomUUID() }]);
    await expect(save()).rejects.toThrow("Wrong checkout");
    list.mockReturnValue([{ ...preview, checkoutKey: "old" }]);
    await expect(save()).rejects.toThrow("checkout changed");
    list.mockReturnValue([preview]);
    const input = await draft();
    contents.capturePage.mockImplementationOnce(async () => {
      resolvePreviewCheckout.mockResolvedValue({
        ...checkout,
        revision: "other",
        contentKey: "other",
      });
      return image;
    });
    await expect(send(channels.SAVE, input)).rejects.toThrow("during capture");
    expect(rows.size).toBe(0);
  });

  it("refuses a result on another launch and retains the old record when its branch is gone", async () => {
    const start = await save();
    list.mockReturnValue([{ ...preview, id: "another-launch" }]);
    await expect(
      send(channels.REVIEW, { ...page, id: start.id, verdict: "passed" }),
    ).rejects.toThrow("original preview");
    resolvePreviewCheckout.mockRejectedValue(new Error("checkout gone"));
    await expect(send(channels.READ, { taskId, id: start.id })).resolves.toMatchObject({
      status: "stale",
      start: start.start,
    });
    await expect(send(channels.LIST, { taskId })).resolves.toMatchObject({
      checks: [{ status: "stale" }],
    });
  });

  it("does not capture private browser input or store a frame interrupted by it", async () => {
    passwordRecentlyFilled.mockReturnValueOnce(true);
    await expect(save()).rejects.toThrow("private input");
    expect(contents.capturePage).not.toHaveBeenCalled();
    contents.capturePage.mockImplementationOnce(async () => {
      const close = beginPrivateSurface();
      close();
      return image;
    });
    await expect(save()).rejects.toThrow("Private browser input");
    expect(rows.size).toBe(0);
  });
});
