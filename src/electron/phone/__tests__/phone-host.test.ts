import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PhoneDevice } from "../../../shared/phone-screen";
import { PhoneHost } from "../phone-host";
import { runPhoneTool, startPhoneTool } from "../phone-tools";
import { emulatorComplaint, freeEmulatorPort } from "../phone-switch";
import { settle } from "./fake-tools";

const tools = await vi.hoisted(async () => (await import("./fake-tools")).fakeTools());
vi.mock("node:child_process", async (original) => ({
  ...(await original<typeof import("node:child_process")>()),
  spawn: tools.spawn,
}));

const started = () =>
  tools.children.map(({ file, args }) => [path.basename(file), ...args].join(" "));
const none = { frame: () => {}, ended: () => {} };

describe("the phones of this computer", () => {
  const before = { ...process.env };
  let folder = "";
  let connected = "";
  let booted = "1";

  beforeEach(() => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), "phone-host-"));
    // Only these places are searched, so nothing that is installed here is found.
    for (const name of Object.keys(process.env)) delete process.env[name];
    const windows = process.platform === "win32" ? ".exe" : "";
    const sdk = path.join(folder, "sdk");
    for (const file of [`platform-tools/adb${windows}`, `emulator/emulator${windows}`]) {
      fs.mkdirSync(path.dirname(path.join(sdk, file)), { recursive: true });
      fs.writeFileSync(path.join(sdk, file), "", { mode: 0o755 });
    }
    Object.assign(process.env, {
      HOME: folder,
      USERPROFILE: folder,
      ANDROID_HOME: sdk,
      PATH: folder,
      COWORK_USER_DATA_DIR: path.join(folder, "data"),
      OPENAI_API_KEY: "never-pass-this-on",
    });
    connected = "";
    booted = "1";
    tools.children.length = 0;
    tools.answer = (file, args) => {
      if (file.includes("xcode-select")) return "/no/xcode/here\n";
      if (args[0] === "devices") return `List of devices attached\n${connected}`;
      if (args[0] === "-list-avds") return "Pixel_9\nTablet\n";
      if (args.includes("sys.boot_completed")) return `${booted}\n`;
      if (args[3]?.startsWith("getprop ro.build"))
        return args[1] === "R58M" ? "14\n\n\nKitchen phone\n" : "16\nPixel_9\n\nsdk\n";
      return null;
    };
  });
  afterEach(() => {
    for (const name of Object.keys(process.env)) delete process.env[name];
    Object.assign(process.env, before);
    fs.rmSync(folder, { recursive: true, force: true });
  });

  const names = async (host: PhoneHost) =>
    (await host.list()).devices.map(({ id, state }) => `${id} ${state}`);
  const pick = async (host: PhoneHost, id: string): Promise<PhoneDevice> =>
    (await host.list()).devices.find((device) => device.id === id)!;

  it("lists phones, running emulators under their own name, and those that can be started", async () => {
    connected = "R58M device usb:1\nemulator-5554 device\nXYZ unauthorized\n";
    expect(await names(new PhoneHost())).toEqual([
      "phone:R58M on",
      "emulator:Pixel_9 on",
      "phone:XYZ unauthorized",
      "emulator:Tablet off",
    ]);
  });

  it("looks once for everyone who asks at the same time", async () => {
    const host = new PhoneHost();
    await Promise.all([host.list(), host.list(), host.list()]);
    expect(started().filter((one) => one.endsWith("devices -l"))).toHaveLength(1);
  });

  it("says so when a tool fails, and still lists the rest", async () => {
    tools.answer = (file, args) => {
      if (args[0] === "devices") {
        const child = tools.children.at(-1)!;
        setImmediate(() => child.end(1));
      }
      return file.includes("xcode-select") ? "/no/xcode/here\n" : null;
    };
    expect(await new PhoneHost().list()).toEqual({
      devices: [],
      problem: "Android's adb did not answer.",
    });
  });

  it("uses only serial numbers that adb named itself", async () => {
    const host = new PhoneHost();
    connected = "R58M device\n";
    const phone = await pick(host, "phone:R58M");
    (await host.open(phone, { side: 1000, wake: false }, none)).stop();
    expect(started().at(-1)).toMatch(/^adb(\.exe)? -s R58M shell -T$/);
    await expect(
      host.open({ ...phone, id: "phone:other" }, { side: 1000, wake: false }, none),
    ).rejects.toThrow("not connected");
    expect(tools.running()).toEqual([]);
  });

  it("starts an emulator without a window, and turns off at the end only what it started", async () => {
    const host = new PhoneHost();
    connected = "emulator-5554 device\n";
    const tablet = await pick(host, "emulator:Tablet");
    booted = "";
    const abort = new AbortController();
    const start = host.start(tablet, abort.signal);
    await settle();
    const emulator = tools.children.find(({ args }) => args.includes("-avd"))!;
    expect(emulator.args.join(" ")).toBe(
      "-avd Tablet -port 5556 -no-window -no-audio -no-boot-anim",
    );
    // It answers adb long before it can be used.
    connected += "emulator-5556 device\n";
    expect(await names(host)).toContain("emulator:Tablet starting");
    booted = "1";
    await start;
    expect(await names(host)).toContain("emulator:Tablet on");
    tools.children.length = 0;
    host.quit();
    expect(started()).toEqual([expect.stringMatching(/^adb(\.exe)? -s emulator-5556 emu kill$/)]);
    host.quit();
    expect(started()).toHaveLength(1);
  });

  it.skipIf(process.platform !== "darwin")(
    "leaves a simulator on that was turned off and on again outside CoWork",
    async () => {
      const xcode = path.join(folder, "Xcode");
      fs.mkdirSync(path.join(xcode, "usr/bin"), { recursive: true });
      fs.writeFileSync(path.join(xcode, "usr/bin/simctl"), "");
      const udid = "11111111-2222-3333-4444-555555555555";
      let state = "Shutdown";
      tools.answer = (file, args) => {
        if (file.includes("xcode-select")) return `${xcode}\n`;
        if (args[0] === "list")
          return JSON.stringify({
            devices: { "com.apple.CoreSimulator.SimRuntime.iOS-27-2": [{ udid, state }] },
          });
        return "";
      };
      const shutdowns = () => started().filter((one) => one === `simctl shutdown ${udid}`);
      const host = new PhoneHost();
      const start = async () => {
        await host.start(await pick(host, `simulator:${udid}`), new AbortController().signal);
        state = "Booted";
        await host.list();
      };
      await start();
      host.quit();
      expect(shutdowns()).toHaveLength(1);
      state = "Shutdown";
      await start();
      state = "Shutdown";
      await host.list();
      state = "Booted";
      host.quit();
      expect(shutdowns()).toHaveLength(1);
    },
  );

  it("goes on starting when the view closed, and tells why an emulator ended early", async () => {
    const host = new PhoneHost();
    booted = "";
    const pixel = await pick(host, "emulator:Pixel_9");
    const abort = new AbortController();
    const first = host.start(pixel, abort.signal);
    const canceled = expect(first).rejects.toThrow();
    await settle();
    abort.abort();
    await canceled;
    const emulators = () => tools.children.filter(({ args }) => args.includes("-avd"));
    expect(emulators()[0].running).toBe(true);
    const again = host.start(pixel, new AbortController().signal);
    const failed = expect(again).rejects.toThrow("Not enough space to create the data partition");
    await settle();
    expect(emulators()).toHaveLength(1);
    fs.writeFileSync(
      path.join(folder, "data/phone-screen/emulator-5554.log"),
      "INFO | ok\nFATAL        | Not enough space to create the data partition\nINFO | bye\n",
    );
    emulators()[0].end(1);
    await failed;
    host.quit();
    expect(await names(host)).toContain("emulator:Pixel_9 off");
  });

  it("never turns off a real phone", async () => {
    const host = new PhoneHost();
    connected = "R58M device\n";
    const phone = await pick(host, "phone:R58M");
    await expect(host.turnOff(phone)).rejects.toThrow("only simulators and emulators");
    await expect(host.start(phone, new AbortController().signal)).rejects.toThrow(
      "Only simulators",
    );
  });

  it("gives tools no provider keys and no shell", async () => {
    startPhoneTool("/tool", ["a b", "$(c)"]);
    const { options, args } = tools.children[0];
    expect(args).toEqual(["a b", "$(c)"]);
    expect(options.shell).toBeUndefined();
    expect(options.env).toMatchObject({ HOME: folder });
    expect(JSON.stringify(options.env)).not.toContain("never-pass-this-on");
  });

  it("stops a tool that is canceled or takes too long", async () => {
    const abort = new AbortController();
    const canceled = runPhoneTool("/tool", [], { signal: abort.signal });
    abort.abort();
    await expect(canceled).rejects.toThrow("Canceled");
    await expect(runPhoneTool("/bin/tool", [], { timeoutMs: 5 })).rejects.toThrow(
      "tool did not answer in time",
    );
    expect(tools.running()).toEqual([]);
  });
});

it("finds a free port and the emulator's last complaint", () => {
  expect(freeEmulatorPort(["emulator-5554", "emulator-5558", "R58M"])).toBe(5556);
  expect(emulatorComplaint("ERROR | first\nINFO | x\nPANIC: Broken AVD")).toBe("Broken AVD");
  expect(emulatorComplaint("INFO | all fine")).toBeUndefined();
});
