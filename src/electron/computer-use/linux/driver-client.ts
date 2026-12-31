/**
 * Talks to the desktop driver over its standard input and output: no port and no socket. The
 * driver runs only while computer use needs it and ends when its input closes, so it can't
 * outlive the app, even after a crash.
 */

import { spawn, type ChildProcessWithoutNullStreams } from "child_process";
import * as path from "path";
import { createLogger } from "../../utils/logger";
import { getUserDataDir } from "../../utils/user-data-dir";
import { Utf8LineBuffer } from "../../utils/utf8-line-buffer";
import { HelperCommandError } from "../helper-runtime";
import { resolveLinuxDriver } from "./driver-binary";

const log = createLogger("LinuxDesktopDriver");

type Json = Record<string, unknown>;

const REQUEST_TIMEOUT_MS = 20_000;
/**
 * What the driver allows itself for typing, on top of 12 seconds: this much for each character,
 * and a pause where the text changes between ASCII and other characters. The limit here has to be
 * longer, so that the driver finishes, or reports how far it got, before it is given up on.
 */
const TYPING_MS_PER_CHARACTER = 40;
const TYPING_MS_PER_CHANGE = 100;
/** A running action gets this long to finish, so no key or mouse button stays held down. */
const STOP_GRACE_MS = 1_500;
/** A 32 MB picture in base64, with room for the element list. */
const MAX_LINE_BYTES = 64 * 1024 * 1024;

/** No socket, no on-screen pointer, and its own process instead of a shared one. */
const DRIVER_ARGS = ["mcp", "--direct", "--legacy-mcp", "--no-overlay"];

/**
 * The only variables the driver gets: where the desktop, its message bus and its settings are.
 * API keys and anything that could loosen the driver's own limits stay out.
 */
const PASSED_VARIABLES = [
  "HOME",
  "USER",
  "LOGNAME",
  "LANG",
  "LC_ALL",
  "LC_CTYPE",
  "DISPLAY",
  "XAUTHORITY",
  "WAYLAND_DISPLAY",
  "XDG_RUNTIME_DIR",
  "XDG_SESSION_TYPE",
  "XDG_SESSION_DESKTOP",
  "XDG_CURRENT_DESKTOP",
  "XDG_CONFIG_HOME",
  "XDG_CONFIG_DIRS",
  "XDG_DATA_HOME",
  "XDG_DATA_DIRS",
  "DESKTOP_SESSION",
  "DBUS_SESSION_BUS_ADDRESS",
  "AT_SPI_BUS_ADDRESS",
  "SWAYSOCK",
  "HYPRLAND_INSTANCE_SIGNATURE",
  "NIRI_SOCKET",
  "KDE_FULL_SESSION",
  "KDE_SESSION_VERSION",
] as const;

export function driverEnvironment(source: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const name of PASSED_VARIABLES) if (source[name]) env[name] = source[name];
  return {
    ...env,
    PATH: "/usr/local/bin:/usr/bin:/bin",
    DO_NOT_TRACK: "1",
    CUA_DRIVER_RS_TELEMETRY_ENABLED: "0",
    CUA_TELEMETRY_ENABLED: "0",
    CUA_DRIVER_DISABLE_UNRESTRICTED: "1",
    CUA_DRIVER_RS_HOME: path.join(getUserDataDir(), "computer-use-helper", "linux"),
  };
}

export function requestTimeoutMs(args: Json): number {
  if (typeof args.text !== "string") return REQUEST_TIMEOUT_MS;
  const changes = 2 * (args.text.match(/[\u0080-\uffff]+/g)?.length ?? 0);
  return (
    REQUEST_TIMEOUT_MS +
    Array.from(args.text).length * TYPING_MS_PER_CHARACTER +
    changes * TYPING_MS_PER_CHANGE
  );
}

export interface DriverResult {
  isError: boolean;
  data: Json;
  text: string;
  image?: { data: string; mimeType: string };
}

export interface LinuxDriverClientLike {
  isRunning(): boolean;
  start(): Promise<void>;
  /** `cutShort`: stopping ends the driver in the middle of this call. */
  call(tool: string, args: Json, cutShort?: boolean): Promise<DriverResult>;
  stop(reason?: string): void;
}

interface Pending {
  resolve(value: unknown): void;
  reject(error: Error): void;
  timer: ReturnType<typeof setTimeout>;
  cutShort: boolean;
}

function isRecord(value: unknown): value is Json {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export class LinuxDriverClient implements LinuxDriverClientLike {
  private child: ChildProcessWithoutNullStreams | null = null;
  private starting: Promise<void> | null = null;
  private readonly pending = new Map<number, Pending>();
  private nextId = 0;
  private generation = 0;

  constructor(
    private readonly resolveBinary: () => Promise<string> = resolveLinuxDriver,
    private readonly spawnDriver: typeof spawn = spawn,
  ) {}

  isRunning(): boolean {
    return this.child !== null && this.starting === null;
  }

  async start(): Promise<void> {
    if (this.isRunning()) return;
    this.starting ??= this.open().finally(() => {
      this.starting = null;
    });
    await this.starting;
  }

  private async open(): Promise<void> {
    const generation = ++this.generation;
    const binary = await this.resolveBinary();
    if (generation !== this.generation) throw stopped();
    const child = this.spawnDriver(binary, DRIVER_ARGS, {
      env: driverEnvironment(),
      stdio: ["pipe", "pipe", "pipe"],
    }) as ChildProcessWithoutNullStreams;
    this.child = child;
    const lines = new Utf8LineBuffer();
    let lineBytes = 0;
    child.stdout.on("data", (chunk: Buffer) => {
      lineBytes = chunk.includes(10) ? chunk.length : lineBytes + chunk.length;
      if (lineBytes > MAX_LINE_BYTES) {
        log.warn("The desktop driver sent more than 64 MB in one answer; stopping it.");
        child.kill("SIGKILL");
        return;
      }
      lines.push(chunk, (line) => this.receive(line));
    });
    // Drained so the driver never blocks. Not logged: it can name windows and their contents.
    child.stderr.resume();
    child.stdin.on("error", () => undefined);
    child.once("error", (error) => {
      log.warn("The desktop driver could not start:", (error as NodeJS.ErrnoException).code);
      this.closed(child, "The desktop driver could not start.");
    });
    child.once("exit", (code, signal) => {
      if (this.child === child) log.warn(`The desktop driver ended (${signal ?? code}).`);
      this.closed(child, "The desktop driver ended unexpectedly.");
    });
    try {
      await this.request("initialize", {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "cowork-os", version: "1.0.0" },
      });
      this.send({ jsonrpc: "2.0", method: "notifications/initialized" });
    } catch (error) {
      this.stop();
      throw error;
    }
  }

  private closed(child: ChildProcessWithoutNullStreams, reason: string): void {
    if (this.child !== child) return;
    this.child = null;
    this.rejectPending(new HelperCommandError(reason, "driver_stopped"));
  }

  private rejectPending(error: Error): void {
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(error);
    }
    this.pending.clear();
  }

  private receive(line: string): void {
    let message: unknown;
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }
    if (!isRecord(message) || typeof message.id !== "number") return;
    const entry = this.pending.get(message.id);
    if (!entry) return;
    this.pending.delete(message.id);
    clearTimeout(entry.timer);
    if (isRecord(message.error)) {
      entry.reject(
        new HelperCommandError(
          `The desktop driver refused the request: ${String(message.error.message ?? "")}`,
          "driver_error",
        ),
      );
    } else entry.resolve(message.result);
  }

  private send(message: Json): void {
    this.child?.stdin.write(`${JSON.stringify(message)}\n`);
  }

  private request(
    method: string,
    params: Json,
    cutShort = false,
    timeoutMs = REQUEST_TIMEOUT_MS,
  ): Promise<unknown> {
    if (!this.child) return Promise.reject(stopped());
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(
          new HelperCommandError(
            "The desktop didn't answer in time, so the last action may or may not have happened. Take a new screenshot before going on.",
            "outcome_unknown",
          ),
        );
        this.stop();
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer, cutShort });
      this.send({ jsonrpc: "2.0", id, method, params });
    });
  }

  async call(tool: string, args: Json, cutShort = false): Promise<DriverResult> {
    if (!this.isRunning()) throw stopped();
    const params = { name: tool, arguments: args };
    const result = await this.request("tools/call", params, cutShort, requestTimeoutMs(args));
    const record = isRecord(result) ? result : {};
    const content = Array.isArray(record.content) ? record.content.filter(isRecord) : [];
    const image = content.find((block) => block.type === "image" && typeof block.data === "string");
    return {
      isError: record.isError === true,
      data: isRecord(record.structuredContent) ? record.structuredContent : {},
      text: content
        .map((block) => (block.type === "text" && typeof block.text === "string" ? block.text : ""))
        .filter(Boolean)
        .join("\n"),
      ...(image
        ? { image: { data: image.data as string, mimeType: String(image.mimeType ?? "") } }
        : {}),
    };
  }

  stop(reason?: string): void {
    this.generation += 1;
    const child = this.child;
    this.child = null;
    const cutShort = [...this.pending.values()].some((entry) => entry.cutShort);
    this.rejectPending(stopped(reason));
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    child.stdin.end();
    // The driver finishes a call before it sees that its input closed. Text typed in the
    // background can be long and uses the driver's own keyboard, which goes away with it.
    // Anything else is short, and the driver still has to let go of the person's keys.
    if (cutShort) {
      child.kill("SIGKILL");
      return;
    }
    const kill = setTimeout(() => child.kill("SIGKILL"), STOP_GRACE_MS);
    child.once("exit", () => clearTimeout(kill));
  }
}

function stopped(reason = "Computer use was stopped."): HelperCommandError {
  return new HelperCommandError(reason, "computer_use_stopped");
}
