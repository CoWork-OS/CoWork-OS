import { describe, expect, it, vi } from "vitest";
import {
  listMicrophoneLabels,
  microphoneDeviceIdFor,
  normalizeMicrophoneLabel,
  OPEN_PREFERRED_MICROPHONE_SCRIPT,
  openPreferredMicrophone,
  type MicrophoneDeviceInfo,
} from "../microphone-choice";

const BUILT_IN = { deviceId: "built-in", kind: "audioinput", label: "MacBook Pro Microphone" };
const STUDIO = { deviceId: "studio", kind: "audioinput", label: "Studio Mic" };
const DEFAULT_ALIAS = {
  deviceId: "default",
  kind: "audioinput",
  label: "Default - MacBook Pro Microphone",
};
const SPEAKERS = { deviceId: "out", kind: "audiooutput", label: "Studio Mic" };

interface FakeOptions {
  devices: MicrophoneDeviceInfo[];
  /** Names are hidden until a microphone has been opened once, as in a fresh page. */
  namesHiddenUntilOpened?: boolean;
  /** Opening this device id fails with this error name. */
  failing?: Record<string, string>;
}

function fakeMediaDevices(options: FakeOptions) {
  let opened = false;
  const opens: (string | undefined)[] = [];
  const stopped: string[] = [];
  const getUserMedia = vi.fn(async (constraints: { audio: Record<string, unknown> }) => {
    const exact = (constraints.audio.deviceId as { exact?: string } | undefined)?.exact;
    opens.push(exact);
    const failure = exact ? options.failing?.[exact] : undefined;
    if (failure) throw Object.assign(new Error(failure), { name: failure });
    const device = exact
      ? options.devices.find((item) => item.deviceId === exact)
      : options.devices.find((item) => item.kind === "audioinput" && item.deviceId !== "default");
    if (!device) throw Object.assign(new Error("missing"), { name: "OverconstrainedError" });
    opened = true;
    const track = { label: device.label, stop: () => stopped.push(device.label) };
    return {
      getTracks: () => [track],
      getAudioTracks: () => [track],
      label: device.label,
    } as unknown as MediaStream & { label: string };
  });
  const enumerateDevices = vi.fn(async () =>
    options.devices.map((device) =>
      options.namesHiddenUntilOpened && !opened ? { ...device, label: "" } : device,
    ),
  );
  return { getUserMedia, enumerateDevices, opens, stopped };
}

type Opener = (
  devices: ReturnType<typeof fakeMediaDevices>,
  audio: Record<string, unknown>,
  label: string | undefined,
) => Promise<MediaStream>;

const fromModule: Opener = (devices, audio, label) =>
  openPreferredMicrophone(devices, audio, label);

// The recording pages run the script version; it must behave the same.
const fromScript: Opener = (devices, audio, label) => {
  const build = new Function(
    "navigator",
    `${OPEN_PREFERRED_MICROPHONE_SCRIPT}\nreturn openPreferredMicrophone;`,
  ) as (navigator: unknown) => (audio: unknown, label: unknown) => Promise<MediaStream>;
  return build({ mediaDevices: devices })(audio, normalizeMicrophoneLabel(label) ?? "");
};

const labelOf = (stream: MediaStream) => (stream as unknown as { label: string }).label;

describe("microphone names", () => {
  it("keeps plain text only, trimmed and capped", () => {
    expect(normalizeMicrophoneLabel("  Studio Mic  ")).toBe("Studio Mic");
    expect(
      normalizeMicrophoneLabel("Studio" + String.fromCharCode(0x202e, 0x2028, 7) + " Mic"),
    ).toBe("Studio Mic");
    expect(normalizeMicrophoneLabel("x".repeat(500))).toHaveLength(200);
    expect(normalizeMicrophoneLabel("   ")).toBeUndefined();
    expect(normalizeMicrophoneLabel(7)).toBeUndefined();
  });

  it("lists real microphones once each and notices hidden names", () => {
    expect(
      listMicrophoneLabels([
        DEFAULT_ALIAS,
        BUILT_IN,
        STUDIO,
        SPEAKERS,
        { ...STUDIO, deviceId: "x" },
      ]),
    ).toEqual({ labels: ["MacBook Pro Microphone", "Studio Mic"], namesHidden: false });
    expect(listMicrophoneLabels([{ ...BUILT_IN, label: "" }])).toEqual({
      labels: [],
      namesHidden: true,
    });
  });

  it("finds a microphone's id by name, never an alias or a speaker", () => {
    expect(microphoneDeviceIdFor([DEFAULT_ALIAS, BUILT_IN, STUDIO], "Studio Mic")).toBe("studio");
    expect(microphoneDeviceIdFor([SPEAKERS], "Studio Mic")).toBeUndefined();
    expect(
      microphoneDeviceIdFor([DEFAULT_ALIAS], "Default - MacBook Pro Microphone"),
    ).toBeUndefined();
    expect(microphoneDeviceIdFor([BUILT_IN], undefined)).toBeUndefined();
  });
});

describe.each([
  ["module", fromModule],
  ["page script", fromScript],
])("opening the picked microphone (%s)", (_name, open) => {
  const audio = { echoCancellation: true };

  it("opens the system default when none is picked", async () => {
    const devices = fakeMediaDevices({ devices: [BUILT_IN, STUDIO] });
    const stream = await open(devices, audio, undefined);
    expect(labelOf(stream)).toBe("MacBook Pro Microphone");
    expect(devices.opens).toEqual([undefined]);
    expect(devices.getUserMedia).toHaveBeenCalledWith({ audio });
  });

  it("opens the picked microphone by its id in this page", async () => {
    const devices = fakeMediaDevices({ devices: [BUILT_IN, STUDIO] });
    const stream = await open(devices, audio, "Studio Mic");
    expect(labelOf(stream)).toBe("Studio Mic");
    expect(devices.opens).toEqual(["studio"]);
    expect(devices.getUserMedia).toHaveBeenCalledWith({
      audio: { echoCancellation: true, deviceId: { exact: "studio" } },
    });
  });

  it("looks again once names show, and switches from the default", async () => {
    const devices = fakeMediaDevices({ devices: [BUILT_IN, STUDIO], namesHiddenUntilOpened: true });
    const stream = await open(devices, audio, "Studio Mic");
    expect(labelOf(stream)).toBe("Studio Mic");
    expect(devices.opens).toEqual([undefined, "studio"]);
    expect(devices.stopped).toEqual(["MacBook Pro Microphone"]);
  });

  it("keeps the default when it already is the picked one", async () => {
    const devices = fakeMediaDevices({ devices: [BUILT_IN], namesHiddenUntilOpened: true });
    const stream = await open(devices, audio, "MacBook Pro Microphone");
    expect(labelOf(stream)).toBe("MacBook Pro Microphone");
    expect(devices.opens).toEqual([undefined]);
    expect(devices.stopped).toEqual([]);
  });

  it("uses the system default when the picked one isn't connected", async () => {
    const devices = fakeMediaDevices({ devices: [BUILT_IN] });
    const stream = await open(devices, audio, "Studio Mic");
    expect(labelOf(stream)).toBe("MacBook Pro Microphone");
    expect(devices.stopped).toEqual([]);
  });

  it("falls back to the default when the picked one is unplugged or busy", async () => {
    const devices = fakeMediaDevices({
      devices: [BUILT_IN, STUDIO],
      failing: { studio: "NotReadableError" },
    });
    const stream = await open(devices, audio, "Studio Mic");
    expect(labelOf(stream)).toBe("MacBook Pro Microphone");
    expect(devices.opens).toEqual(["studio", undefined]);
  });

  it("still reports a refused microphone as refused", async () => {
    const devices = fakeMediaDevices({
      devices: [BUILT_IN, STUDIO],
      failing: { studio: "NotAllowedError" },
    });
    await expect(open(devices, audio, "Studio Mic")).rejects.toMatchObject({
      name: "NotAllowedError",
    });
  });
});
