import { describe, expect, it } from "vitest";
import {
  androidDevice,
  emulatorThatIsOff,
  inListOrder,
  parseAboutAndroid,
  parseAdbDevices,
  parseEmulators,
  parseSimulators,
  phoneName,
} from "../phone-list";

const simulator = (udid: string, name: string, more = {}) => ({
  udid,
  name,
  state: "Shutdown",
  isAvailable: true,
  ...more,
});
const A = "11111111-2222-3333-4444-555555555555";
const B = "AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE";
const C = "12345678-1234-1234-1234-123456789ABC";

describe("simulators from simctl", () => {
  it("lists iPhones and iPads, those used last first, then the newest iOS", () => {
    const listed = parseSimulators(
      JSON.stringify({
        devices: {
          "com.apple.CoreSimulator.SimRuntime.iOS-18-1": [
            simulator(A, "iPhone 16", { lastUsedAt: "2026-12-29T18:00:00Z" }),
          ],
          "com.apple.CoreSimulator.SimRuntime.iOS-27-2": [
            simulator(B, "iPhone 18", { state: "Booted" }),
            simulator(C, "Gone", { isAvailable: false }),
          ],
          "com.apple.CoreSimulator.SimRuntime.iOS-26-0": [simulator(C, "iPad")],
          "com.apple.CoreSimulator.SimRuntime.watchOS-13-0": [simulator(C, "Watch")],
        },
      }),
    );
    expect(listed.map(({ name }) => name)).toEqual(["iPhone 16", "iPhone 18", "iPad"]);
    expect(listed[1]).toEqual({
      id: `simulator:${B}`,
      name: "iPhone 18",
      detail: "iOS 27.2 simulator",
      kind: "simulator",
      state: "on",
    });
  });

  it("leaves out entries whose id could not be one", () => {
    const devices = { "x.iOS-27-0": [simulator("--help", "Bad"), null, simulator(A, "")] };
    expect(parseSimulators(JSON.stringify({ devices }))).toMatchObject([
      { id: `simulator:${A}`, name: "iPhone" },
    ]);
    expect(() => parseSimulators("{}")).toThrow("no devices");
  });
});

describe("Android phones from adb", () => {
  it("tells ready, not allowed and silent phones apart", () => {
    const output = [
      "* daemon started successfully",
      "List of devices attached",
      "R58M123ABC             device usb:1-1 product:a52 model:SM_A525F device:a52q transport_id:4",
      "0123456789ABCDEF       unauthorized usb:2-1 transport_id:5",
      "192.168.1.20:5555      offline transport_id:6",
      "emulator-5554          device product:sdk model:sdk_gphone64 transport_id:7",
      "????????????           no permissions; see [http://developer.android.com/tools/device.html]",
      "-s                     device",
      "",
    ].join("\r\n");
    expect(parseAdbDevices(output)).toEqual([
      { serial: "R58M123ABC", state: "on", model: "SM A525F" },
      { serial: "0123456789ABCDEF", state: "unauthorized", model: "Android phone" },
      { serial: "192.168.1.20:5555", state: "offline", model: "Android phone" },
      { serial: "emulator-5554", state: "on", model: "sdk gphone64" },
    ]);
  });

  it("knows an emulator by its name, and a phone by the name its owner gave it", () => {
    const phone = { serial: "R58M", state: "on" as const, model: "SM A525F" };
    expect(androidDevice(phone, parseAboutAndroid("14\n\n\nKitchen phone\n"))).toMatchObject({
      id: "phone:R58M",
      name: "Kitchen phone",
      detail: "Android 14",
      kind: "phone",
    });
    expect(androidDevice(phone, parseAboutAndroid("14\n\n\nnull\n")).name).toBe("SM A525F");
    const emulator = { serial: "emulator-5554", state: "on" as const, model: "sdk" };
    expect(androidDevice(emulator, parseAboutAndroid("14\nPixel_9\n\nsdk\n"))).toEqual({
      ...emulatorThatIsOff("Pixel_9"),
      detail: "Android 14 emulator",
      state: "on",
    });
    // Until it answers, it goes by its serial number.
    expect(androidDevice(emulator)).toMatchObject({ id: "phone:emulator-5554", kind: "emulator" });
  });

  it("reads emulator names and leaves out what the tool says around them", () => {
    const output = "INFO    | Storing crashdata in: /tmp/x\nPixel_9\nTablet-1.2\nPixel_9\n-avd\n";
    expect(parseEmulators(output)).toEqual(["Pixel_9", "Tablet-1.2"]);
  });
});

it("puts running phones first and keeps the order of the others", () => {
  const device = (name: string, state: "on" | "off" | "unauthorized") => ({
    ...emulatorThatIsOff(name),
    state,
  });
  const order = inListOrder([
    device("a", "off"),
    device("b", "unauthorized"),
    device("c", "off"),
    device("d", "on"),
  ]);
  expect(order.map(({ name }) => name)).toEqual(["d", "b", "a", "c"]);
});

it("shows a phone's name as one short line that hides nothing", () => {
  const rightToLeft = String.fromCodePoint(0x202e);
  expect(phoneName(` My\n${rightToLeft}phone\t1 `, "Phone")).toBe("My phone 1");
  expect(phoneName("x".repeat(200), "Phone")).toHaveLength(60);
  expect(phoneName(undefined, "Phone")).toBe("Phone");
});
