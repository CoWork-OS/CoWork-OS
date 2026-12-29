import type { PhoneDevice, PhoneDeviceState } from "../../shared/phone-screen";

const MAX_NAME = 60;

/** A name comes from the phone or its files: one short line, without characters that hide or flip. */
export function phoneName(raw: unknown, fallback: string): string {
  const text = typeof raw === "string" ? raw : "";
  const name = text
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_NAME)
    .trim();
  return name || fallback;
}

const SIMULATOR_STATES: Record<string, PhoneDeviceState> = {
  Booted: "on",
  Booting: "starting",
  // Until it is off it can't be started again.
  "Shutting Down": "starting",
};

/** iPhone and iPad simulators in the answer of `simctl list devices -j`, those used last first. */
export function parseSimulators(json: string): PhoneDevice[] {
  const runtimes = (JSON.parse(json) as { devices?: unknown }).devices;
  if (!runtimes || typeof runtimes !== "object") throw new Error("simctl listed no devices");
  const found: Array<{ version: number[]; used: number; device: PhoneDevice }> = [];
  for (const [runtime, devices] of Object.entries(runtimes)) {
    const version = /\.iOS-(\d+)-(\d+)/.exec(runtime);
    if (!version || !Array.isArray(devices)) continue;
    for (const entry of devices as Array<Record<string, unknown>>) {
      const udid = String(entry?.udid ?? "");
      if (!/^[0-9A-F]{8}(?:-[0-9A-F]{4}){3}-[0-9A-F]{12}$/i.test(udid)) continue;
      if (entry.isAvailable === false) continue;
      found.push({
        version: [Number(version[1]), Number(version[2])],
        used: Date.parse(String(entry.lastUsedAt)) || 0,
        device: {
          id: `simulator:${udid}`,
          name: phoneName(entry.name, "iPhone"),
          detail: `iOS ${version[1]}.${version[2]} simulator`,
          kind: "simulator",
          state: SIMULATOR_STATES[String(entry.state)] ?? "off",
        },
      });
    }
  }
  return found
    .sort((a, b) => b.used - a.used || b.version[0] - a.version[0] || b.version[1] - a.version[1])
    .map(({ device }) => device);
}

export interface AdbDevice {
  serial: string;
  state: Exclude<PhoneDeviceState, "off" | "starting">;
  model: string;
}

/** The answer of `adb devices -l`. Serial numbers with other characters are left out. */
export function parseAdbDevices(output: string): AdbDevice[] {
  return output.split(/\r?\n/).flatMap((line) => {
    const match =
      /^([A-Za-z0-9][A-Za-z0-9._:-]{0,127})\s+(device|offline|unauthorized|authorizing|connecting|recovery|sideload|bootloader|no permissions)\b(.*)$/.exec(
        line,
      );
    if (!match) return [];
    const [, serial, state, more] = match;
    return [
      {
        serial,
        state:
          state === "device"
            ? "on"
            : state === "unauthorized" || state === "authorizing"
              ? "unauthorized"
              : "offline",
        model: phoneName(/\bmodel:(\S+)/.exec(more)?.[1].replace(/_/g, " "), "Android phone"),
      },
    ];
  });
}

/** The names that `emulator -list-avds` prints, without the notes it mixes in. */
export function parseEmulators(output: string): string[] {
  const names = output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(line));
  return [...new Set(names)];
}

/** What the list asks each Android phone, in one command. */
export const ABOUT_ANDROID =
  "getprop ro.build.version.release; getprop ro.boot.qemu.avd_name; getprop ro.kernel.qemu.avd_name; settings get global device_name";

export interface AboutAndroid {
  version?: string;
  /** The name of the emulator it runs in. */
  emulator?: string;
  name?: string;
}

export function parseAboutAndroid(output: string): AboutAndroid {
  const [version, boot, kernel, name] = output.split(/\r?\n/).map((line) => line.trim());
  const emulator = boot || kernel;
  return {
    version: /^\d[\w.]{0,9}$/.test(version ?? "") ? version : undefined,
    emulator: /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(emulator ?? "") ? emulator : undefined,
    name: name && name !== "null" ? phoneName(name, "") || undefined : undefined,
  };
}

const spoken = (emulator: string) => emulator.replace(/_/g, " ");

/** A connected phone or running emulator, as the list shows it. */
export function androidDevice(device: AdbDevice, about: AboutAndroid = {}): PhoneDevice {
  const version = about.version ? `Android ${about.version}` : "Android";
  if (about.emulator || device.serial.startsWith("emulator-")) {
    return {
      // By its name, which it also has while it is off.
      id: about.emulator ? `emulator:${about.emulator}` : `phone:${device.serial}`,
      name: about.emulator ? spoken(about.emulator) : device.model,
      detail: `${version} emulator`,
      kind: "emulator",
      state: device.state,
    };
  }
  return {
    id: `phone:${device.serial}`,
    name: about.name ?? device.model,
    detail: version,
    kind: "phone",
    state: device.state,
  };
}

export const emulatorThatIsOff = (name: string): PhoneDevice => ({
  id: `emulator:${name}`,
  name: spoken(name),
  detail: "Android emulator",
  kind: "emulator",
  state: "off",
});

const ORDER: Record<PhoneDeviceState, number> = {
  on: 0,
  starting: 1,
  unauthorized: 2,
  offline: 3,
  off: 4,
};

/** Running phones first; otherwise the order they were found in. */
export const inListOrder = (devices: readonly PhoneDevice[]): PhoneDevice[] =>
  [...devices].sort((a, b) => ORDER[a.state] - ORDER[b.state]);
