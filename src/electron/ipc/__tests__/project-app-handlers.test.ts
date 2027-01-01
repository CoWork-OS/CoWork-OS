import { beforeEach, describe, expect, it, vi } from "vitest";
import { PROJECT_APP_CHANNELS as C } from "../../../shared/project-app";
import { GUEST_IPC_ALLOWLIST } from "../../security/guest-ipc-allowlist";
import { setupProjectAppHandlers } from "../project-app-handlers";

const mocks = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, data?: unknown) => Promise<unknown>>(),
  apps: [] as unknown[],
  sourceUnknown: false,
}));
vi.mock("electron", () => ({
  ipcMain: {
    handle: (name: string, handler: (event: unknown, data?: unknown) => Promise<unknown>) =>
      mocks.handlers.set(name, handler),
  },
}));
vi.mock("../../preview/preview-checkout", () => {
  const folder = async (_daemon: unknown, _workspace: unknown, _task: unknown, cwd?: string) => ({
    root: "/repo",
    cwd: cwd ?? "/repo",
    branch: "main",
    contentKey: "",
  });
  return {
    resolvePreviewFolder: folder,
    resolvePreviewCheckout: async (...args: Parameters<typeof folder>) => {
      if (mocks.sourceUnknown) throw new Error("too many new files");
      return { ...(await folder(...args)), contentKey: "key" };
    },
  };
});
vi.mock("../../preview/project-apps", () => ({ findProjectApps: async () => mocks.apps }));
vi.mock("../../preview/shell-path", () => ({ shellPath: async () => "/shell/bin" }));

const taskId = "3f0e8f7a-1d8c-4c6b-9a34-6f1f6d1d2c11";
const otherId = "3f0e8f7a-1d8c-4c6b-9a34-6f1f6d1d2c12";
const web = {
  folder: "web",
  cwd: "/repo/web",
  name: "web",
  manager: "pnpm",
  templateId: "pnpm-dev",
  args: ["run", "dev"],
  command: "pnpm run dev",
  installArgs: ["install"],
  needsInstall: true,
};
const previews = {
  list: vi.fn(() => [] as unknown[]),
  stop: vi.fn(),
  start: vi.fn(async (r) => r),
};
const authorizeTask = vi.fn(async () => undefined);
const assertShellAllowed = vi.fn();
let owner = true;

const call = (channel: string, data: unknown) => mocks.handlers.get(channel)!({}, data);
const run = (data: object) => call(C.RUN, { taskId, folder: "web", ...data });

beforeEach(() => {
  vi.clearAllMocks();
  owner = true;
  mocks.sourceUnknown = false;
  mocks.apps = [web];
  previews.list.mockReturnValue([]);
  assertShellAllowed.mockReset();
  setupProjectAppHandlers({
    agentDaemon: {} as never,
    previews: previews as never,
    isOwner: () => owner,
    authorizeTask,
    findTask: async (id) => ({ id, title: `Session ${id.at(-1)}`, workspaceId: "ws" }) as never,
    findWorkspace: async () => ({ id: "ws" }) as never,
    assertShellAllowed,
  });
});

describe("the Run button's channels", () => {
  it("are the owner's, and need a profile that allows commands", async () => {
    expect(Object.values(C).some((channel) => GUEST_IPC_ALLOWLIST.has(channel))).toBe(false);
    owner = false;
    await expect(call(C.FIND, { taskId })).rejects.toThrow("Only the owner");
    await expect(run({})).rejects.toThrow("Only the owner");
    owner = true;
    assertShellAllowed.mockImplementation(() => {
      throw new Error("no command tools");
    });
    await expect(run({})).rejects.toThrow("no command tools");
    expect(previews.start).not.toHaveBeenCalled();
  });

  it("take a folder that has an app, and never a command", async () => {
    await expect(run({ command: "rm" })).rejects.toThrow();
    await expect(run({ folder: "../elsewhere" })).rejects.toThrow("no longer has an app");
    await run({});
    expect(authorizeTask).toHaveBeenLastCalledWith({}, taskId, "contribute");
    expect(previews.start).toHaveBeenCalledWith(
      expect.objectContaining({
        workingDirectory: "/repo/web",
        launch: {
          executable: "pnpm",
          args: ["run", "dev"],
          label: "pnpm run dev",
          path: "/shell/bin",
        },
      }),
    );
    await run({ install: true });
    expect(previews.start.mock.lastCall![0].launch.installArgs).toEqual(["install"]);
  });

  it("run an app whose source can't be confirmed, without claiming it for a visual check", async () => {
    await run({});
    expect(previews.start.mock.lastCall![0].checkoutKey).toBe("key");
    mocks.sourceUnknown = true;
    expect(await call(C.FIND, { taskId })).toHaveLength(1);
    await run({});
    expect(previews.start.mock.lastCall![0]).toMatchObject({
      checkoutKey: "",
      workingDirectory: "/repo/web",
    });
  });

  it("stop another session's only when asked", async () => {
    previews.list.mockReturnValue([
      { id: "p1", taskId: otherId, status: "ready", workingDirectory: "/repo/web" },
    ]);
    expect(await call(C.FIND, { taskId })).toEqual([
      {
        folder: "web",
        name: "web",
        command: "pnpm run dev",
        install: "pnpm install",
        runningIn: "Session 2",
      },
    ]);
    await expect(run({})).rejects.toThrow("Another session already runs");
    expect(previews.stop).not.toHaveBeenCalled();
    await run({ replace: true });
    expect(previews.stop).toHaveBeenCalledWith("p1");
  });
});
