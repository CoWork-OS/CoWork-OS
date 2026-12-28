import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BotDesktopManager } from "../bot-desktop-manager";
import { BotTaskRecordings } from "../bot-task-recordings";
import { ComputerViewService } from "../computer-view-service";
import { encodePngFrame, isDesktopInUse, startHostDesktops } from "../host-desktops";

const PNG = (() => {
  const header = Buffer.alloc(24);
  header.write("IHDR", 12, "ascii");
  header.writeUInt32BE(1280, 16);
  header.writeUInt32BE(800, 20);
  return header;
})();
const out = (text: string) => ({ stdout: Buffer.from(text), stderr: "" });

describe("isDesktopInUse", () => {
  it("keeps a sub-agent's screen that a person holds, without its viewer open", () => {
    const view = ComputerViewService.resetForTesting({ encodeFrame: () => null });
    view.bindEnvironment("child", "bot-desktop:local:task-computer:a#b");
    view.takeOver("child");
    expect(isDesktopInUse("task-computer:a#b")).toBe(true);
    expect(isDesktopInUse("task-computer:a#c")).toBe(false);
    view.handBack("child");
    expect(isDesktopInUse("task-computer:a#b")).toBe(false);
    ComputerViewService.resetForTesting();
  });
});

describe("startHostDesktops", () => {
  let dataDir: string;
  let resourcesDir: string;
  let calls: string[][];
  let listed: string;

  const run = vi.fn(async (_command: string, args: string[]) => {
    calls.push(args);
    if (args[0] === "version") return out("29.0.0");
    if (args[0] === "ps") return out(listed);
    if (args[0] === "inspect") return out("true");
    if (args.includes("/etc/resolv.conf")) return out("nameserver 192.168.65.7\n");
    if (args.some((arg) => arg.includes("scrot"))) return { stdout: PNG, stderr: "" };
    return out("1280 800");
  });

  beforeEach(() => {
    calls = [];
    listed = "";
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "host-desktops-data-"));
    resourcesDir = fs.mkdtempSync(path.join(os.tmpdir(), "host-desktops-res-"));
    fs.writeFileSync(path.join(resourcesDir, "Dockerfile"), "FROM scratch\n");
  });

  afterEach(() => {
    BotDesktopManager.resetForTesting();
    BotTaskRecordings.resetForTesting();
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.rmSync(resourcesDir, { recursive: true, force: true });
  });

  const start = (runner: typeof run = run, stopWaitMs?: number) =>
    startHostDesktops({
      roles: {
        getAgentRoleById: (id) => (id === "offline-bot" ? { desktopNetwork: "off" } : undefined),
        getActiveAgentRoles: () => [],
      },
      dataDir: () => dataDir,
      deps: { run: runner, resourcesDir: () => resourcesDir, runtimeCandidates: ["docker"] },
      stopWaitMs,
    });

  it("makes bots' desktops and taught tasks available on a host without the desktop app", async () => {
    expect(() => BotDesktopManager.getInstance()).toThrow("not ready");
    const host = start();

    const png = await BotDesktopManager.getInstance().withDesktop("bot-1", (d) => d.screenshot());
    expect(png).toEqual(PNG);
    expect(BotTaskRecordings.getInstance().list("bot-1")).toEqual([]);
    expect(host.desktops.networkFor("offline-bot")).toBe("off");
    await host.stop();
  });

  it("stops desktops left by a crash, and the running ones when the host stops", async () => {
    listed = "cowork-desktop-left\n";
    const host = start();
    await vi.waitFor(() =>
      expect(calls).toContainEqual(["stop", "--time", "5", "cowork-desktop-left"]),
    );
    await host.desktops.withDesktop("bot-1", async () => undefined);

    await host.stop();
    expect(calls).toContainEqual(["stop", "--time", "5", host.desktops.containerName("bot-1")]);
  });

  it("does not hold up the host's shutdown when the container engine hangs", async () => {
    const hanging = vi.fn(async (command: string, args: string[]) =>
      args[0] === "stop" ? new Promise<never>(() => undefined) : run(command, args),
    ) as unknown as typeof run;
    const host = start(hanging, 20);
    await host.desktops.withDesktop("bot-1", async () => undefined);
    await expect(host.stop()).resolves.toBeUndefined();
  });
});

describe("encodePngFrame", () => {
  it("keeps the picture and its size without Electron", () => {
    expect(encodePngFrame(PNG)).toEqual({
      dataUrl: `data:image/png;base64,${PNG.toString("base64")}`,
      width: 1280,
      height: 800,
    });
    expect(encodePngFrame(Buffer.from("not a png"))).toBeNull();
  });
});
