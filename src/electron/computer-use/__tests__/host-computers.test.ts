import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BotDesktopManager } from "../bot-desktop-manager";
import { ComputerViewService } from "../computer-view-service";
import { HostComputers, type HostComputersDaemon } from "../host-computers";

describe("HostComputers", () => {
  const view = () => ComputerViewService.getInstance();
  let desktops: {
    viewerUrl: ReturnType<typeof vi.fn>;
    desktopKey: (id: string) => string;
    stop: ReturnType<typeof vi.fn>;
    captureIfRunning: ReturnType<typeof vi.fn>;
  };
  let computers: HostComputers;

  beforeEach(() => {
    ComputerViewService.resetForTesting({ encodeFrame: () => null });
    desktops = {
      viewerUrl: vi.fn(async () => "http://127.0.0.1:4100/vnc.html?password=x"),
      desktopKey: (id) => `key-${id}`,
      stop: vi.fn(async () => undefined),
      captureIfRunning: vi.fn(async () => Buffer.from("png")),
    };
    vi.spyOn(BotDesktopManager, "getInstance").mockReturnValue(
      desktops as unknown as BotDesktopManager,
    );
    const tasks: Record<string, object> = {
      t1: { id: "t1", assignedAgentRoleId: "bot-1" },
      t2: { id: "t2", assignedAgentRoleId: "bot-2" },
    };
    computers = new HostComputers({
      getTask: (id: string) => tasks[id],
      getTaskById: async (id: string) => tasks[id],
      getAgentRoleById: (id: string) => ({
        id,
        displayName: "Alpha",
        worksOn: id === "bot-1" ? "own_desktop" : "browser",
      }),
    } as unknown as HostComputersDaemon);
  });

  afterEach(() => {
    ComputerViewService.resetForTesting();
    vi.restoreAllMocks();
  });

  it("opens a bot's screen view-only until the person takes over", async () => {
    expect(await computers.openScreen("t1")).toMatchObject({
      name: "Alpha",
      viewerId: "bot-1",
      desktopKey: "key-bot-1",
      viewOnly: true,
    });
    await computers.takeOver("t1");
    expect((await computers.openScreen("t1")).viewOnly).toBe(false);
    expect(desktops.viewerUrl).toHaveBeenLastCalledWith("bot-1", { viewOnly: false });
  });

  it("refuses control that was handed back while the screen was opening", async () => {
    await computers.takeOver("t1");
    desktops.viewerUrl.mockImplementationOnce(async () => {
      computers.handBack("t1");
      return "http://127.0.0.1:4100/vnc.html";
    });
    await expect(computers.openScreen("t1")).rejects.toThrow("control changed");
  });

  it("refuses tasks that have no screen of their own", async () => {
    await expect(computers.openScreen("t2")).rejects.toThrow("doesn't work on its own desktop");
    await expect(computers.takeOver("missing")).rejects.toThrow("Task not found");
  });

  it("stops the desktop and frees the task's view", async () => {
    view().noteWorking("t1", "own_desktop");
    await computers.stop("t1");
    expect(desktops.stop).toHaveBeenCalledWith("bot-1");
    expect(view().getState("t1").status).toBe("idle");
    expect((await computers.capture("t1"))?.label).toBe("Its own desktop");
  });
});
