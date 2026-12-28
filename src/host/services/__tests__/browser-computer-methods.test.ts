import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Task, Workspace } from "../../../shared/types";
import { ComputerScreens } from "../../../electron/computer-use/computer-screens";
import { ComputerViewService } from "../../../electron/computer-use/computer-view-service";
import type { HostComputers } from "../../../electron/computer-use/host-computers";
import type { WebRequestContext } from "../../web/WebApplication";
import { BrowserComputers } from "../browser-computer-methods";

const context = (sessionId = "session-1", audience = "app") =>
  ({ audience, sessionId }) as WebRequestContext;

describe("browser computers", () => {
  let permissions: { read: boolean; write: boolean };
  let view: ComputerViewService;
  let screens: ComputerScreens;
  let service: BrowserComputers;
  let now: number;
  const openScreen = vi.fn();

  beforeEach(() => {
    vi.useFakeTimers();
    now = 1_000;
    permissions = { read: true, write: true };
    screens = new ComputerScreens();
    view = new ComputerViewService({
      encodeFrame: () => ({ dataUrl: "data:image/png;base64,AA", width: 2, height: 1 }),
      revokeViewer: (taskId) => screens.revokeControl(taskId),
      now: () => now,
    });
    openScreen.mockReset().mockImplementation(async (taskId: string) => {
      const viewOnly = !view.ownsControl(taskId);
      return {
        name: "Alpha",
        viewerId: "bot-1",
        desktopKey: "bot-1",
        viewOnly,
        url: `http://127.0.0.1:4100/vnc.html?password=${viewOnly ? "look" : "full"}`,
      };
    });
    service = new BrowserComputers({
      computers: {
        syncEnvironment: vi.fn(),
        openScreen,
        takeOver: async (taskId: string) => view.takeOver(taskId),
        handBack: (taskId: string) => view.handBack(taskId),
        stop: async () => {
          throw new Error("Install Docker or Podman first.");
        },
      } as unknown as HostComputers,
      getTask: async (id) => (id === "gone" ? null : ({ id, workspaceId: "w" } as Task)),
      getWorkspace: async () => ({ id: "w", permissions }) as unknown as Workspace,
      view: () => view,
      screens,
      now: () => now,
    });
  });

  afterEach(() => {
    service.dispose();
    view.dispose();
    vi.useRealTimers();
  });

  const call = async (name: string, args: unknown[], from = context()) => {
    const definition = service.definitions()[name]!;
    return (await definition.handler(definition.validate!(args), from)) as Record<string, never>;
  };

  it("sends a picture once and stops capturing when the page stops asking", async () => {
    view.publishFrame("t1", "own_desktop", Buffer.from("png"));
    const first = (await call("getComputerView", ["t1"])) as unknown as {
      state: { frame?: { capturedAt: number } };
    };
    expect(first).toMatchObject({ frameUnchanged: false, state: { frame: { capturedAt: 1_000 } } });
    const again = await call("getComputerView", ["t1", 1_000]);
    expect(again).toMatchObject({ frameUnchanged: true });
    expect(again.state).not.toHaveProperty("frame");

    expect(view.isWatched("t1")).toBe(true);
    vi.advanceTimersByTime(10_000);
    await call("getComputerView", ["t1", 1_000]);
    vi.advanceTimersByTime(10_000);
    expect(view.isWatched("t1")).toBe(true);
    vi.advanceTimersByTime(6_000);
    expect(view.isWatched("t1")).toBe(false);
  });

  it("gives out a one-use screen name for the session that asked, never the address", async () => {
    const opened = await call("openComputerScreen", ["t1"]);
    expect(opened).toMatchObject({ name: "Alpha", viewOnly: true, password: "look" });
    expect(JSON.stringify(opened)).not.toContain("4100");

    const id = String(opened.screenId);
    expect(service.takeScreen(context("session-2"), id)).toBeNull();
    expect(service.takeScreen(context("session-1", "other"), id)).toBeNull();
    expect(service.takeScreen(context(), id)?.url).toBe("ws://127.0.0.1:4100/websockify");
    expect(service.takeScreen(context(), id)).toBeNull();

    const late = await call("openComputerScreen", ["t1"]);
    now += 31_000;
    expect(service.takeScreen(context(), String(late.screenId))).toBeNull();

    const revoked = await call("openComputerScreen", ["t1"]);
    service.revokeSession("session-1");
    expect(service.takeScreen(context(), String(revoked.screenId))).toBeNull();
  });

  it("connects to the screen the viewer page names, for a sub-agent on a shared desktop", async () => {
    openScreen.mockResolvedValueOnce({
      name: "Task computer",
      viewerId: "t1",
      desktopKey: "task-computer:a#b",
      viewOnly: true,
      url: "http://127.0.0.1:4100/vnc.html?password=look&path=websockify%3Ftoken%3D2",
    });
    const opened = await call("openComputerScreen", ["t1"]);
    const screen = service.takeScreen(context(), String(opened.screenId))!;
    expect(screen.url).toBe("ws://127.0.0.1:4100/websockify?token=2");
    screen.onOpen(vi.fn());
    expect(
      ["task-computer:a#b", "task-computer:a", "task-computer:a#c"].map((key) =>
        screens.isOpen(key),
      ),
    ).toEqual([true, true, false]);
  });

  it("cuts control the moment the person hands back, and leaves watching open", async () => {
    const watching = await call("openComputerScreen", ["t1"]);
    const cutWatching = vi.fn();
    service.takeScreen(context(), String(watching.screenId))!.onOpen(cutWatching);

    await call("takeOverComputer", ["t1"]);
    const control = await call("openComputerScreen", ["t1"]);
    expect(control).toMatchObject({ viewOnly: false, password: "full" });
    const unused = await call("openComputerScreen", ["t1"]);
    const cutControl = vi.fn();
    service.takeScreen(context(), String(control.screenId))!.onOpen(cutControl);
    expect(screens.isOpen("bot-1")).toBe(true);

    await call("handBackComputer", ["t1"]);
    expect(cutControl).toHaveBeenCalledOnce();
    expect(cutWatching).not.toHaveBeenCalled();
    // One that was opened with control but not connected yet cannot be used any more.
    expect(service.takeScreen(context(), String(unused.screenId))).toBeNull();
  });

  it("needs write access to take over and read access to look", async () => {
    permissions = { read: true, write: false };
    await expect(call("takeOverComputer", ["t1"])).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(call("handBackComputer", ["t1"])).resolves.toBeDefined();
    permissions = { read: false, write: false };
    await expect(call("getComputerView", ["t1"])).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(call("openComputerScreen", ["gone"])).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(openScreen).not.toHaveBeenCalled();
  });

  it("passes on why a computer cannot be used", async () => {
    await expect(call("stopBotDesktop", ["t1"])).rejects.toMatchObject({
      code: "CONFLICT",
      message: "Install Docker or Podman first.",
    });
  });
});
