import { EventEmitter } from "node:events";
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import type { IpcMain, IpcMainInvokeEvent } from "electron";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { IPC_CHANNELS } from "../../../shared/types";
import { followUpAccessOptions } from "../../ipc/follow-up-access";
import { visibleWorkspaces } from "../../ipc/workspace-visibility";
import { SessionMembershipService } from "../../workspaces/workspaces-repository-facades";
import { GUEST_IPC_ALLOWLIST } from "../guest-ipc-allowlist";
import { installGuestIpcGate, setGuestClientLookup } from "../guest-ipc-gate";

const OWNER = 1;
const GUEST = 7;
const REFUSED = /guest/;

type Handler = (event: unknown, ...args: unknown[]) => unknown;

/** Stands in for Electron's ipcMain: invoke handlers in a map, messages through emit. */
class FakeIpcMain extends EventEmitter {
  readonly handlers = new Map<string, Handler>();
  handle(channel: string, handler: Handler) {
    this.handlers.set(channel, handler);
  }
  handleOnce(channel: string, handler: Handler) {
    this.handlers.set(channel, handler);
  }
  /** Like Electron, a handler that throws rejects the renderer's promise. */
  async invoke(channel: string, windowId: number, ...args: unknown[]) {
    return this.handlers.get(channel)!({ sender: { id: windowId } }, ...args);
  }
}

describe("guest IPC gate", () => {
  let ipcMain: FakeIpcMain;
  let handler: ReturnType<typeof vi.fn<Handler>>;

  beforeEach(() => {
    ipcMain = new FakeIpcMain();
    handler = vi.fn<Handler>(() => "done");
    setGuestClientLookup((id) => id === GUEST);
    installGuestIpcGate(ipcMain as unknown as IpcMain);
  });
  afterEach(() => setGuestClientLookup(() => false));

  it.each([
    IPC_CHANNELS.PERMISSIONS_SAVE_SETTINGS,
    IPC_CHANNELS.GUARDRAIL_SAVE_SETTINGS,
    IPC_CHANNELS.WORKSPACE_UPDATE_PERMISSIONS,
    IPC_CHANNELS.MCP_ADD_SERVER,
    IPC_CHANNELS.TASK_CREATE,
    IPC_CHANNELS.TASK_DELETE,
    IPC_CHANNELS.TASK_SEND_STDIN,
    IPC_CHANNELS.TASK_KILL_COMMAND,
    IPC_CHANNELS.TERMINAL_TAB_CREATE,
    IPC_CHANNELS.TERMINAL_TAB_WRITE,
    IPC_CHANNELS.MANAGED_AGENT_LIST_IPC,
    IPC_CHANNELS.MANAGED_AGENT_CREATE_IPC,
    IPC_CHANNELS.APPROVAL_SESSION_AUTO_APPROVE_SET,
    IPC_CHANNELS.APPROVAL_SESSION_AUTO_APPROVE_GET,
    IPC_CHANNELS.RECURRING_APPROVAL_LIST,
    IPC_CHANNELS.RECURRING_APPROVAL_REVOKE,
    IPC_CHANNELS.MANAGED_SESSION_CREATE_IPC,
    IPC_CHANNELS.MANAGED_SESSION_RESUME_IPC,
    IPC_CHANNELS.MANAGED_SESSION_CANCEL_IPC,
    IPC_CHANNELS.SESSION_HANDOFF_EXPORT_IPC,
    IPC_CHANNELS.SESSION_HANDOFF_CHECKOUT_PREVIEW,
    "a-channel-nobody-reviewed",
  ])("refuses a guest on %s and lets the owner through", async (channel) => {
    ipcMain.handle(channel, handler);

    await expect(ipcMain.invoke(channel, GUEST, "argument")).rejects.toThrow(REFUSED);
    expect(handler).not.toHaveBeenCalled();

    await expect(ipcMain.invoke(channel, OWNER, "argument", 2)).resolves.toBe("done");
    expect(handler).toHaveBeenCalledWith({ sender: { id: OWNER } }, "argument", 2);
  });

  it("covers handleOnce", async () => {
    ipcMain.handleOnce("once", handler);
    await expect(ipcMain.invoke("once", GUEST)).rejects.toThrow(REFUSED);
    await expect(ipcMain.invoke("once", OWNER)).resolves.toBe("done");
  });

  it.each([
    IPC_CHANNELS.TASK_GET,
    IPC_CHANNELS.INPUT_REQUEST_LIST,
    IPC_CHANNELS.INPUT_REQUEST_RESPOND,
    IPC_CHANNELS.MANAGED_SESSION_LIST_IPC,
    IPC_CHANNELS.MANAGED_SESSION_GET_IPC,
    IPC_CHANNELS.MANAGED_SESSION_EVENTS_LIST_IPC,
    IPC_CHANNELS.MANAGED_SESSION_WORKPAPER_GET_IPC,
    IPC_CHANNELS.MANAGED_SESSION_SEND_USER_MESSAGE_IPC,
    IPC_CHANNELS.MANAGED_SESSION_CORRECT_REQUIREMENT_IPC,
  ])("passes a guest's %s to its handler, which checks membership", async (channel) => {
    ipcMain.handle(channel, handler);
    await expect(ipcMain.invoke(channel, GUEST, "id-1")).resolves.toBe("done");
    expect(handler).toHaveBeenCalledWith({ sender: { id: GUEST } }, "id-1");
  });

  it.each([
    [IPC_CHANNELS.PROTECTED_CREDENTIAL_REQUEST_LIST, { taskId: "task-1" }, undefined],
    [IPC_CHANNELS.PROTECTED_CREDENTIAL_REQUEST_LIST, { taskId: "task-1" }, { taskId: "  " }],
    [IPC_CHANNELS.PROTECTED_CREDENTIAL_REQUEST_CREATE, { taskId: "task-1" }, { name: "Key" }],
    [
      IPC_CHANNELS.FILE_READ_FOR_VIEWER,
      { artifactId: "a" },
      { filePath: "/x", workspacePath: "/" },
    ],
    [IPC_CHANNELS.DOCUMENT_OPEN_EDITOR_SESSION, { artifactId: "a" }, { filePath: "/x" }],
    [IPC_CHANNELS.ANSWER_SURFACE_RESOLVE_IMAGES, { taskId: "task-1" }, { requests: [] }],
    [IPC_CHANNELS.WORKSPACE_GET_TEMP, undefined, { createNew: true }],
    [IPC_CHANNELS.APPROVAL_RESPOND, { action: "allow_once" }, { action: "allow_workspace" }],
    [IPC_CHANNELS.APPROVAL_RESPOND, { action: "allow_session" }, { action: "allow_profile" }],
    [IPC_CHANNELS.APPROVAL_RESPOND, { approved: true }, { action: "allow_recurring" }],
  ])("lets a guest use %s only for requests its handler checks", async (channel, ok, refused) => {
    ipcMain.handle(channel, handler);
    await expect(ipcMain.invoke(channel, GUEST, ok)).resolves.toBe("done");
    await expect(ipcMain.invoke(channel, GUEST, refused)).rejects.toThrow(REFUSED);
    await expect(ipcMain.invoke(channel, OWNER, refused)).resolves.toBe("done");
    expect(handler).toHaveBeenCalledTimes(2);
  });

  it("drops a guest's messages to ipcMain.on listeners and answers sendSync", () => {
    ipcMain.on(IPC_CHANNELS.CANVAS_LOG, handler);
    const fromGuest: { sender: { id: number }; returnValue?: unknown } = { sender: { id: GUEST } };
    expect(ipcMain.emit(IPC_CHANNELS.CANVAS_LOG, fromGuest, "x")).toBe(false);
    expect(handler).not.toHaveBeenCalled();
    expect(fromGuest.returnValue).toBeNull();

    const fromOwner = { sender: { id: OWNER } };
    expect(ipcMain.emit(IPC_CHANNELS.CANVAS_LOG, fromOwner, "x")).toBe(true);
    expect(handler).toHaveBeenCalledWith(fromOwner, "x");
    expect(fromOwner).not.toHaveProperty("returnValue");

    ipcMain.removeListener(IPC_CHANNELS.CANVAS_LOG, handler);
    expect(ipcMain.listenerCount(IPC_CHANNELS.CANVAS_LOG)).toBe(0);
  });

  it("applies to handlers registered before the window became a guest", async () => {
    setGuestClientLookup(() => false);
    ipcMain.handle(IPC_CHANNELS.TASK_DELETE, handler);
    await expect(ipcMain.invoke(IPC_CHANNELS.TASK_DELETE, GUEST)).resolves.toBe("done");
    setGuestClientLookup((id) => id === GUEST);
    await expect(ipcMain.invoke(IPC_CHANNELS.TASK_DELETE, GUEST)).rejects.toThrow(REFUSED);
  });
});

describe("guest IPC allowlist", () => {
  it.each([...GUEST_IPC_ALLOWLIST])("states why a guest may call %s", (_channel, rule) => {
    expect(["member", "harmless"]).toContain(rule.kind);
    expect(rule.reason.trim().length).toBeGreaterThanOrEqual(20);
    if (rule.only) expect(rule.only.describe.trim()).not.toBe("");
  });

  it("names only real channels", () => {
    const known = new Set<string>(Object.values(IPC_CHANNELS));
    for (const channel of GUEST_IPC_ALLOWLIST.keys()) expect(known).toContain(channel);
  });
});

describe("guest IPC gate wiring", () => {
  const electronDir = path.resolve(__dirname, "../..");
  const sources = fs
    .readdirSync(electronDir, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".ts") && !file.includes("__tests__"))
    .map((file) => ({ file, text: fs.readFileSync(path.join(electronDir, file), "utf8") }));

  it("is installed in main.ts before any handler is registered", () => {
    const main = sources.find(({ file }) => file === "main.ts")!.text;
    const installed = main.indexOf("\ninstallGuestIpcGate(ipcMain);");
    expect(installed).toBeGreaterThan(0);
    expect(main.search(/ipcMain\.(handle|on)/)).toBeGreaterThan(installed);
  });

  it("has no handler registered around it", () => {
    // Handlers on one window's own `webContents.ipc` or frame never reach ipcMain, so the gate
    // would miss them. A handler registered while a module loads would run before it.
    const scoped = sources.filter(({ text }) =>
      /\.ipc\s*\.\s*(handle|handleOnce|on|once)\(/.test(text),
    );
    expect(scoped.map(({ file }) => file)).toEqual([]);
    const atLoad = sources.filter(({ text }) => /^ipcMain\s*\.\s*(handle|on)/m.test(text));
    expect(atLoad.map(({ file }) => file)).toEqual([]);
  });
});

describe("followUpAccessOptions", () => {
  const message = {
    permissionMode: "bypass_permissions" as const,
    shellAccess: true,
    accessProfileId: ":danger-full-access",
  };

  it("keeps the owner's choices and ignores a guest's", () => {
    expect(followUpAccessOptions(message, true)).toEqual(message);
    expect(followUpAccessOptions({ shellAccess: false }, true)).toEqual({ shellAccess: false });
    expect(followUpAccessOptions(message, false)).toEqual({});
  });
});

describe("visibleWorkspaces", () => {
  const event = {} as IpcMainInvokeEvent;
  const workspaces = [{ id: "shared" }, { id: "private" }];

  it("gives the owner every folder and a guest only those of shared sessions", async () => {
    await expect(visibleWorkspaces(event, workspaces, async () => undefined)).resolves.toEqual(
      workspaces,
    );
    await expect(
      visibleWorkspaces(event, workspaces, async () => [{ workspaceId: "shared" }]),
    ).resolves.toEqual([{ id: "shared" }]);
    await expect(visibleWorkspaces(event, workspaces, async () => [])).resolves.toEqual([]);
  });
});

describe("SessionMembershipService.isGuestClient", () => {
  it("is true only for a window bound to someone other than the local owner", () => {
    const db = { prepare: vi.fn() } as unknown as Database.Database;
    const memberships = new SessionMembershipService(db);
    vi.spyOn(memberships, "getLocalPrincipal").mockReturnValue({
      principalId: "local-1",
      displayName: "Owner",
    });
    expect(memberships.isGuestClient(OWNER)).toBe(false);
    memberships.registerClientPrincipal(GUEST, "guest-1");
    memberships.registerClientPrincipal(OWNER, "local-1");
    expect(memberships.isGuestClient(GUEST)).toBe(true);
    expect(memberships.isGuestClient(OWNER)).toBe(false);
  });
});
