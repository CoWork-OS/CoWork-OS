import type { ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { killPhoneProcess, PhoneToolError, runPhoneTool, startPhoneToolApart } from "./phone-tools";

/** The first start of a new simulator prepares it, which can take minutes. */
const START_TIMEOUT_MS = 6 * 60_000;
const ASK_EVERY_MS = 1_000;

/** Turns a simulator on, without the Simulator app's window, and waits until it can be used. */
export async function startSimulator(
  simctl: string,
  udid: string,
  signal: AbortSignal,
): Promise<void> {
  // Not stopped halfway when the view closes: the simulator would be left between off and on.
  await runPhoneTool(simctl, ["boot", udid], { timeoutMs: START_TIMEOUT_MS }).catch(
    (error: unknown) => {
      // It is on already, or was just being turned on.
      if (error instanceof PhoneToolError && /current state: Boot/i.test(error.output)) return;
      throw error;
    },
  );
  await runPhoneTool(simctl, ["bootstatus", udid], { signal, timeoutMs: START_TIMEOUT_MS });
}

export const stopSimulator = (simctl: string, udid: string): Promise<unknown> =>
  runPhoneTool(simctl, ["shutdown", udid], { timeoutMs: 60_000 });

/** Emulators listen on an even port, and adb names them after it. */
export function freeEmulatorPort(serials: readonly string[]): number {
  for (let port = 5554; port <= 5682; port += 2)
    if (!serials.includes(`emulator-${port}`)) return port;
  throw new Error("Too many emulators are running.");
}

export interface RunningEmulator {
  child: ChildProcess;
  serial: string;
  /** What the emulator prints. */
  log: string;
}

/**
 * Starts an emulator without a window. The process is the emulator itself: it runs until the phone
 * is turned off, also when nobody looks at it, and saves its state after CoWork has quit.
 */
export function startEmulator(
  emulator: string,
  name: string,
  port: number,
  folder: string,
): RunningEmulator {
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  const log = path.join(folder, `emulator-${port}.log`);
  const file = fs.openSync(log, "w", 0o600);
  try {
    const args = ["-avd", name, "-port", String(port)];
    const quiet = ["-no-window", "-no-audio", "-no-boot-anim"];
    const child = startPhoneToolApart(emulator, [...args, ...quiet], file);
    return { child, serial: `emulator-${port}`, log };
  } finally {
    fs.closeSync(file);
  }
}

/** The last thing the emulator complained about, in its own words. */
export function emulatorComplaint(log: string): string | undefined {
  const line = log.split(/\r?\n/).findLast((one) => /\b(?:FATAL|ERROR|PANIC)\b/.test(one));
  return line?.replace(/^.*?\b(?:FATAL|ERROR|PANIC)\b[\s|:]*/, "").trim() || undefined;
}

/** Waits until the emulator has started; throws with its own words when it ends before. */
export async function emulatorReady(
  adb: string,
  { child, serial, log }: RunningEmulator,
  signal: AbortSignal,
): Promise<void> {
  let failed: Error | undefined;
  child.once("error", (error) => (failed = error));
  const deadline = Date.now() + START_TIMEOUT_MS;
  while (Date.now() < deadline) {
    signal.throwIfAborted();
    if (failed || child.exitCode !== null || child.signalCode !== null) {
      const said = await fs.promises.readFile(log, "utf8").catch(() => "");
      throw new Error(emulatorComplaint(said) ?? failed?.message ?? "The emulator ended early.");
    }
    const answer = await runPhoneTool(
      adb,
      ["-s", serial, "shell", "getprop", "sys.boot_completed"],
      { signal, timeoutMs: 10_000 },
    ).catch(() => undefined);
    if (answer?.toString("utf8").trim() === "1") return;
    await delay(ASK_EVERY_MS, undefined, { signal });
  }
  killPhoneProcess(child);
  throw new Error("The emulator did not finish starting.");
}

/** Asks the emulator to end, so that it saves what is on it first. */
export const stopEmulator = (adb: string, serial: string): Promise<unknown> =>
  runPhoneTool(adb, ["-s", serial, "emu", "kill"], { timeoutMs: 30_000 });
