import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CODE_EDITOR_CHANNELS as names } from "../../../shared/code-editors";
import { setupCodeEditorHandlers } from "../code-editor-handlers";

const { handlers, access, owner } = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, data?: unknown) => Promise<unknown>>(),
  access: vi.fn(),
  owner: vi.fn(),
}));
vi.mock("electron", () => ({
  ipcMain: {
    handle: (name: string, handler: (event: unknown, data?: unknown) => Promise<unknown>) =>
      handlers.set(name, handler),
  },
}));

const event = { sender: { id: 5 } };
const send = (name: string, data?: unknown) => handlers.get(name)!(event, data);
const taskId = randomUUID();
const editors = { state: vi.fn(), choose: vi.fn(), open: vi.fn() };

describe("code editor IPC", () => {
  let root: string;
  let outside: string;
  let task: Record<string, unknown>;

  beforeEach(() => {
    vi.clearAllMocks();
    owner.mockReturnValue(true);
    access.mockResolvedValue(undefined);
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "code-editor-")));
    outside = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "code-editor-out-")));
    fs.mkdirSync(path.join(root, ".cowork-worktrees/abc"), { recursive: true });
    for (const file of ["app.ts", "odd:12", ".cowork-worktrees/abc/app.ts"])
      fs.writeFileSync(path.join(root, file), "x");
    fs.writeFileSync(path.join(outside, "secret.txt"), "x");
    fs.symlinkSync(path.join(outside, "secret.txt"), path.join(root, "link.txt"));
    const workspace = { id: "ws", path: root, permissions: { read: true, write: true } };
    task = { id: taskId, workspaceId: "ws" };
    setupCodeEditorHandlers({
      agentDaemon: {
        getTaskById: async (id: string) => (id === taskId ? task : undefined),
        getWorkspaceById: () => workspace,
        getEffectiveWorkspaceForTask: () => workspace,
      } as never,
      editors,
      isOwner: owner,
      authorizeTask: access,
      projectRoot: async (folder) => (folder === root ? root : undefined),
      resolveFile: async (file, folder) => {
        const full = path.resolve(folder, file);
        if (!full.startsWith(root + path.sep)) throw new Error("outside the workspace");
        return fs.existsSync(full) ? full : null;
      },
    });
  });
  afterEach(() => {
    for (const folder of [root, outside]) fs.rmSync(folder, { recursive: true, force: true });
  });

  it("starts nothing for a guest, a stranger's session or a request it doesn't know", async () => {
    owner.mockReturnValue(false);
    for (const name of Object.values(names))
      await expect(send(name, { taskId })).rejects.toThrow("desktop app");
    owner.mockReturnValue(true);
    access.mockRejectedValueOnce(new Error("no access"));
    await expect(send(names.OPEN, { taskId })).rejects.toThrow("no access");
    for (const data of [
      {},
      { taskId, workspacePath: root },
      { workspacePath: root, command: "/bin/sh" },
      { taskId, line: 0 },
    ])
      await expect(send(names.OPEN, data)).rejects.toThrow();
    await expect(send(names.OPEN, { workspacePath: outside })).rejects.toThrow("doesn't know");
    expect(editors.open).not.toHaveBeenCalled();
  });

  it("opens a session's folder, or a file in it at a line", async () => {
    await send(names.OPEN, { taskId, editor: "zed" });
    expect(editors.open).toHaveBeenLastCalledWith({ root }, "zed");
    await send(names.OPEN, { taskId, path: "app.ts", line: 3 });
    expect(editors.open).toHaveBeenLastCalledWith(
      { root, file: path.join(root, "app.ts"), line: 3 },
      undefined,
    );
    editors.open.mockClear();
    await expect(send(names.OPEN, { taskId, path: "gone.ts" })).rejects.toThrow("isn't there");
    for (const file of ["link.txt", "../x", path.join(outside, "secret.txt")])
      await expect(send(names.OPEN, { taskId, path: file })).rejects.toThrow();
    // Its own checkout was removed without a merge: never the project folder instead.
    task.worktreeStatus = "cleaned";
    await expect(send(names.OPEN, { taskId })).rejects.toThrow("unavailable");
    expect(editors.open).not.toHaveBeenCalled();
    task.worktreeStatus = "merged";
    await send(names.OPEN, { taskId });
    expect(editors.open).toHaveBeenLastCalledWith({ root }, undefined);
  });

  it("reads the line off a link, and opens a checkout's file with its checkout", async () => {
    const open = async (file: string) => {
      await send(names.OPEN, { workspacePath: root, path: file });
      return editors.open.mock.lastCall![0];
    };
    expect(await open("app.ts:42:7")).toEqual({
      root,
      file: path.join(root, "app.ts"),
      line: 42,
      column: 7,
    });
    expect(await open("odd:12")).toEqual({ root, file: path.join(root, "odd:12") });
    const checkout = path.join(root, ".cowork-worktrees/abc");
    expect(await open(".cowork-worktrees/abc/app.ts:2")).toMatchObject({
      root: checkout,
      file: path.join(checkout, "app.ts"),
      line: 2,
    });
    // A link to a folder shows that folder, not a file inside the project.
    expect(await open(".cowork-worktrees/abc")).toEqual({ root: checkout });
    await expect(open("gone.ts:4")).rejects.toThrow("isn't there");
  });

  it("chooses an editor by its name only", async () => {
    await send(names.CHOOSE, { id: "vscode" });
    await send(names.CHOOSE, { id: null });
    expect(editors.choose.mock.calls).toEqual([["vscode"], [null]]);
    await expect(send(names.CHOOSE, { id: 4 })).rejects.toThrow();
  });
});
