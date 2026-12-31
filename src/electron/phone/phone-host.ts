import path from "node:path";
import type { PhoneDevice, PhoneList } from "../../shared/phone-screen";
import { createLogger } from "../utils/logger";
import { getUserDataDir } from "../utils/user-data-dir";
import { AndroidStream } from "./android-stream";
import {
  ABOUT_ANDROID,
  androidDevice,
  emulatorThatIsOff,
  inListOrder,
  parseAboutAndroid,
  parseAdbDevices,
  parseEmulators,
  parseSimulators,
} from "./phone-list";
import type { PhoneStream, StreamListener } from "./phone-stream";
import {
  emulatorReady,
  freeEmulatorPort,
  startEmulator,
  startSimulator,
  stopEmulator,
  stopSimulator,
  type RunningEmulator,
} from "./phone-switch";
import {
  installedPhoneTool,
  killPhoneProcess,
  runPhoneTool,
  startPhoneToolApart,
} from "./phone-tools";
import { simctl, simulatorViewer, xcodeFolder } from "./simulator-tools";
import { SimulatorStream } from "./simulator-stream";

const logger = createLogger("PhoneScreen");

export interface StreamRequest {
  side: number;
  /** Turns an Android screen on, for a view the person has just opened. */
  wake: boolean;
}

/** The phones of this computer, as `PhoneScreens` needs them. */
export interface Phones {
  available(): Promise<boolean>;
  list(): Promise<PhoneList>;
  /** Turns a simulator or an emulator on, and waits until it can be used. */
  start(device: PhoneDevice, signal: AbortSignal): Promise<void>;
  open(device: PhoneDevice, request: StreamRequest, listener: StreamListener): Promise<PhoneStream>;
  turnOff(device: PhoneDevice): Promise<void>;
  /** Turns off what `start` turned on, without waiting for it. */
  quit(): void;
}

const udidOf = (device: PhoneDevice) => device.id.replace(/^simulator:/, "");

/** Finds, starts and opens phones with the tools that are installed: `simctl`, `adb`, `emulator`. */
export class PhoneHost implements Phones {
  /** The Android phones of the last list, by the id that the window knows. */
  private serials = new Map<string, string>();
  /** What CoWork turned on and turns off when it quits: simulators by UDID, emulators by id. */
  private readonly simulatorsOn = new Set<string>();
  /** Still off in a list, though CoWork is starting them. */
  private readonly simulatorsStarting = new Set<string>();
  private readonly emulatorsOn = new Map<string, RunningEmulator & { ready: boolean }>();
  private lastXcode?: string;
  private listing?: Promise<PhoneList>;

  private get folder(): string {
    return path.join(getUserDataDir(), "phone-screen");
  }

  async available(): Promise<boolean> {
    return !!installedPhoneTool("adb") || !!(await xcodeFolder());
  }

  /** Asked by several places at once, it is made once. */
  list(): Promise<PhoneList> {
    this.listing ??= this.find().finally(() => {
      this.listing = undefined;
    });
    return this.listing;
  }

  private async find(): Promise<PhoneList> {
    const problems: string[] = [];
    const attempt = (what: string, find: Promise<PhoneDevice[]>) =>
      find.catch((error: unknown) => {
        logger.warn(`${what} did not answer:`, error);
        problems.push(`${what} did not answer.`);
        return [];
      });
    const [simulators, androids] = await Promise.all([
      attempt("Xcode's simulators", this.simulators()),
      attempt("Android's adb", this.androids()),
    ]);
    return {
      devices: inListOrder([...simulators, ...androids]),
      ...(problems.length ? { problem: problems.join(" ") } : {}),
    };
  }

  private async simulators(): Promise<PhoneDevice[]> {
    const xcode = await xcodeFolder();
    if (!xcode) return [];
    const printed = await runPhoneTool(simctl(xcode), ["list", "devices", "-j", "available"]);
    const found = parseSimulators(printed.toString("utf8"));
    // One that was turned off elsewhere is no longer CoWork's to turn off.
    for (const device of found)
      if (device.state === "off" && !this.simulatorsStarting.has(udidOf(device)))
        this.simulatorsOn.delete(udidOf(device));
    return found;
  }

  private async androids(): Promise<PhoneDevice[]> {
    const adb = installedPhoneTool("adb");
    if (!adb) return [];
    const [connected, emulators] = await Promise.all([
      runPhoneTool(adb, ["devices", "-l"]).then((printed) =>
        parseAdbDevices(printed.toString("utf8")),
      ),
      this.emulators(),
    ]);
    const own = new Map([...this.emulatorsOn].map(([id, one]) => [one.serial, id]));
    const serials = new Map<string, string>();
    const devices = await Promise.all(
      connected.map(async (one) => {
        const printed =
          one.state === "on"
            ? await runPhoneTool(adb, ["-s", one.serial, "shell", ABOUT_ANDROID], {
                timeoutMs: 5_000,
              }).catch(() => undefined)
            : undefined;
        const about = printed ? parseAboutAndroid(printed.toString("utf8")) : undefined;
        return { serial: one.serial, device: androidDevice(one, about) };
      }),
    );
    const listed = devices.flatMap(({ serial, device }) => {
      // One that CoWork is starting answers adb long before it can be used.
      const started = own.get(serial);
      if (started && !this.emulatorsOn.get(started)?.ready) return [];
      // The same emulator can run twice; the second one goes by its serial number.
      const id = started ?? (serials.has(device.id) ? `phone:${serial}` : device.id);
      serials.set(id, serial);
      return [{ ...device, id }];
    });
    this.serials = serials;
    const others = emulators.map(emulatorThatIsOff).flatMap((device): PhoneDevice[] => {
      if (serials.has(device.id)) return [];
      return [this.emulatorsOn.has(device.id) ? { ...device, state: "starting" } : device];
    });
    return [...listed, ...others];
  }

  private async emulators(): Promise<string[]> {
    const emulator = installedPhoneTool("emulator");
    if (!emulator) return [];
    const printed = await runPhoneTool(emulator, ["-list-avds"]).catch(() => Buffer.alloc(0));
    return parseEmulators(printed.toString("utf8"));
  }

  async start(device: PhoneDevice, signal: AbortSignal): Promise<void> {
    if (device.kind === "simulator") {
      const xcode = await this.xcode();
      const udid = udidOf(device);
      if (device.state === "off") this.simulatorsOn.add(udid);
      this.simulatorsStarting.add(udid);
      try {
        return await startSimulator(simctl(xcode), udid, signal);
      } finally {
        this.simulatorsStarting.delete(udid);
      }
    }
    const adb = installedPhoneTool("adb");
    const emulator = installedPhoneTool("emulator");
    if (device.kind !== "emulator" || !adb || !emulator)
      throw new Error("Only simulators and emulators can be started from here.");
    const running = this.emulatorsOn.get(device.id) ?? this.startEmulator(emulator, device.id);
    await emulatorReady(adb, running, signal);
    running.ready = true;
    this.serials.set(device.id, running.serial);
  }

  private startEmulator(emulator: string, id: string): RunningEmulator & { ready: boolean } {
    const taken = [
      ...this.serials.values(),
      ...[...this.emulatorsOn.values()].map((one) => one.serial),
    ];
    const running = {
      ...startEmulator(
        emulator,
        id.replace(/^emulator:/, ""),
        freeEmulatorPort(taken),
        this.folder,
      ),
      ready: false,
    };
    this.emulatorsOn.set(id, running);
    const forget = () => {
      if (this.emulatorsOn.get(id) === running) this.emulatorsOn.delete(id);
    };
    running.child.once("exit", forget);
    running.child.once("error", forget);
    return running;
  }

  async open(
    device: PhoneDevice,
    { side, wake }: StreamRequest,
    listener: StreamListener,
  ): Promise<PhoneStream> {
    if (device.kind === "simulator") {
      const xcode = await this.xcode();
      return new SimulatorStream(
        {
          viewer: await simulatorViewer(xcode, this.folder),
          xcode,
          simctl: simctl(xcode),
          udid: udidOf(device),
          side,
        },
        {
          frame: listener.frame,
          ended: (end) => {
            if (end.kind === "off") this.simulatorsOn.delete(udidOf(device));
            listener.ended(end);
          },
        },
      );
    }
    const { adb, serial } = this.android(device);
    return new AndroidStream({ adb, serial, emulator: device.kind === "emulator", wake }, listener);
  }

  async turnOff(device: PhoneDevice): Promise<void> {
    if (device.kind === "simulator") {
      await stopSimulator(simctl(await this.xcode()), udidOf(device));
      this.simulatorsOn.delete(udidOf(device));
    } else if (device.kind === "emulator") {
      const { adb, serial } = this.android(device);
      await stopEmulator(adb, serial);
    } else {
      throw new Error("CoWork OS turns off only simulators and emulators.");
    }
  }

  quit(): void {
    // These go on by themselves after CoWork has ended.
    for (const udid of this.simulatorsOn)
      if (this.lastXcode) startPhoneToolApart(simctl(this.lastXcode), ["shutdown", udid]);
    this.simulatorsOn.clear();
    const adb = installedPhoneTool("adb");
    for (const { serial, child, ready } of this.emulatorsOn.values()) {
      // One that is still starting has nothing to save, and may not listen yet.
      if (!ready) killPhoneProcess(child);
      else if (adb) startPhoneToolApart(adb, ["-s", serial, "emu", "kill"]);
    }
    this.emulatorsOn.clear();
  }

  private async xcode(): Promise<string> {
    const xcode = await xcodeFolder();
    if (!xcode) throw new Error("Xcode's simulators were not found on this computer.");
    this.lastXcode = xcode;
    return xcode;
  }

  private android(device: PhoneDevice): { adb: string; serial: string } {
    const adb = installedPhoneTool("adb");
    const serial = this.serials.get(device.id);
    if (!adb || !serial) throw new Error("This phone is not connected.");
    return { adb, serial };
  }
}
