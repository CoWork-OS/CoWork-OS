import { spawn, type ChildProcess, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";

export type PhoneTool = "adb" | "emulator" | "uv";

const windows = () => process.platform === "win32";

/** Folders of an Android SDK, the person's own choice first. */
function androidSdks(): string[] {
  const home = os.homedir();
  return [
    process.env.ANDROID_HOME,
    process.env.ANDROID_SDK_ROOT,
    path.join(home, "Library/Android/sdk"),
    ...(process.platform === "linux"
      ? [
          path.join(home, "Android/Sdk"),
          "/opt/android-sdk",
          "/usr/lib/android-sdk",
          "/usr/local/lib/android/sdk",
        ]
      : []),
    ...(windows() ? [path.join(home, "AppData/Local/Android/Sdk")] : []),
    windows() && process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "Android/Sdk"),
  ].filter((folder): folder is string => !!folder);
}

function candidates(tool: PhoneTool): string[] {
  const file = tool + (windows() ? ".exe" : "");
  if (tool === "uv")
    return [path.join(os.homedir(), ".local/bin/uv"), "/opt/homebrew/bin/uv", "/usr/local/bin/uv"];
  const folder = tool === "adb" ? "platform-tools" : "emulator";
  return [
    ...androidSdks().map((sdk) => path.join(sdk, folder, file)),
    ...(tool === "adb" ? ["/opt/homebrew/bin/adb", "/usr/local/bin/adb"] : []),
  ];
}

/** Where a tool is, or its plain name for the system to look up in PATH. */
export function phoneTool(tool: PhoneTool): string {
  return candidates(tool).find((file) => existsSync(file)) ?? tool + (windows() ? ".exe" : "");
}

/** Where a tool is on this computer; undefined when it is not installed. */
export function installedPhoneTool(tool: PhoneTool): string | undefined {
  const found = phoneTool(tool);
  if (path.isAbsolute(found)) return found;
  return (process.env.PATH ?? "")
    .split(path.delimiter)
    .filter((folder) => path.isAbsolute(folder))
    .map((folder) => path.join(folder, found))
    .find((file) => existsSync(file));
}

const PASSED_ON = [
  "PATH",
  "HOME",
  "USERPROFILE",
  "SYSTEMROOT",
  "SystemRoot",
  "TMPDIR",
  "TEMP",
  "TMP",
  "LOCALAPPDATA",
  "APPDATA",
  "ANDROID_HOME",
  "ANDROID_SDK_ROOT",
  "ADB_VENDOR_KEYS",
];
/** Where the person keeps their emulators and which Xcode they use. */
const PLACES = [
  "ANDROID_AVD_HOME",
  "ANDROID_EMULATOR_HOME",
  "ANDROID_USER_HOME",
  "DEVELOPER_DIR",
  "XDG_RUNTIME_DIR",
];

const pick = (names: readonly string[]): NodeJS.ProcessEnv =>
  Object.fromEntries(
    names.filter((name) => process.env[name]).map((name) => [name, process.env[name]]),
  );

/** What a phone tool may know of CoWork's environment: folders, and no provider keys. */
export const phoneEnvironment = (): NodeJS.ProcessEnv => pick(PASSED_ON);

/** Ends a process that leads its own group, with everything it started. */
export function killPhoneProcess(child: ChildProcess): void {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
  if (windows()) {
    spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true }).on(
      "error",
      () => child.kill("SIGKILL"),
    );
    return;
  }
  try {
    process.kill(-child.pid, "SIGKILL");
  } catch {
    child.kill("SIGKILL");
  }
}

const options = () => ({
  // simctl reads and writes the clipboard in the locale's character set.
  env: { ...phoneEnvironment(), ...pick(PLACES), LANG: "en_US.UTF-8" },
  detached: !windows(),
  windowsHide: true,
});

/** Starts a tool without a shell. It leads its own process group, for {@link killPhoneProcess}. */
export function startPhoneTool(file: string, args: string[]): ChildProcessWithoutNullStreams {
  const child = spawn(file, args, { ...options(), stdio: ["pipe", "pipe", "pipe"] });
  // A tool that has ended closes its input; what was still on the way doesn't matter then.
  child.stdin.on("error", () => {});
  return child;
}

/** Starts a tool that lives on without CoWork. What it prints goes to a file, or nowhere. */
export function startPhoneToolApart(file: string, args: string[], log?: number): ChildProcess {
  const out = log ?? "ignore";
  const child = spawn(file, args, { ...options(), stdio: ["ignore", out, out] });
  child.on("error", () => {});
  child.unref();
  return child;
}

export class PhoneToolError extends Error {
  constructor(
    message: string,
    readonly output: string,
  ) {
    super(message);
    this.name = "PhoneToolError";
  }
}

export interface PhoneToolOptions {
  input?: string;
  signal?: AbortSignal;
  timeoutMs?: number;
}

const MAX_OUTPUT = 64 * 1024 * 1024;

/** Runs a tool to its end and answers with what it printed. */
export function runPhoneTool(
  file: string,
  args: string[],
  { input = "", signal, timeoutMs = 20_000 }: PhoneToolOptions = {},
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const child = startPhoneTool(file, args);
    const printed: Buffer[] = [];
    let size = 0;
    let errors = "";
    let failure: Error | undefined;
    const end = (reason: Error) => {
      failure ??= reason;
      killPhoneProcess(child);
    };
    const abort = () => end(new Error("Canceled"));
    const timer = setTimeout(
      () => end(new PhoneToolError(`${path.basename(file)} did not answer in time`, errors)),
      timeoutMs,
    );
    signal?.addEventListener("abort", abort, { once: true });
    child.stdout.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_OUTPUT) end(new Error(`${path.basename(file)} printed too much`));
      else printed.push(chunk);
    });
    child.stderr.on("data", (chunk: Buffer) => {
      errors = (errors + chunk.toString()).slice(-4000);
    });
    child.on("error", (error) => {
      failure ??= error;
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      if (failure) reject(failure);
      else if (code !== 0)
        reject(new PhoneToolError(`${path.basename(file)} ended with ${code}`, errors.trim()));
      else resolve(Buffer.concat(printed));
    });
    child.stdin.end(input);
  });
}
