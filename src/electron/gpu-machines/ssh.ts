/**
 * Runs commands on a GPU machine with the system's own `ssh`, so the person's keys, agent and
 * ~/.ssh/config work as they do in a terminal. The agent never sees or supplies any of it: it
 * names a machine the person added, and the sandbox still keeps ~/.ssh out of its shell.
 *
 * Nothing here can prompt or trust a new host key. A key is accepted only when it is in the
 * person's known_hosts or they trusted its fingerprint in Settings.
 */
import { spawn } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { PassThrough, Readable } from "stream";
import type { SSHHostKeyIssue, SSHHostKeyScanResult } from "../../shared/types";
import type { GpuMachine } from "../../shared/gpu-machines";
import { parseSshHostKey } from "../../shared/ssh-host-key";
import {
  classifyHostKeyFailure,
  isSafeSshHost,
  quoteSshOptionPath,
  scanSshHostKey,
} from "../control-plane/ssh-tunnel";

/** Simultaneous connections to one machine; sshd drops new ones past its own small limit. */
const MAX_CONNECTIONS_PER_MACHINE = 6;
const CONNECT_TIMEOUT_SECONDS = 20;
/**
 * How long each attempt to connect may take. On some networks a part of the connections to a rented
 * machine never opens while the next one opens at once, so a new one soon helps more than patience.
 * The last attempt is for a machine that is only slow.
 */
const CONNECT_ATTEMPTS_SECONDS = [5, 5, 8, CONNECT_TIMEOUT_SECONDS];
const KILL_GRACE_MS = 5_000;
const STDERR_LIMIT = 64 * 1024;
const DEFAULT_OUTPUT_LIMIT = 256 * 1024;

// ssh needs these to find keys, its config and the agent. Provider keys and tokens in the
// app's own environment stay out, since a config with SendEnv could pass them on.
const ENVIRONMENT_KEYS = [
  "PATH",
  "HOME",
  "USER",
  "LOGNAME",
  "LANG",
  "TMPDIR",
  "SSH_AUTH_SOCK",
  "SystemRoot",
  "USERPROFILE",
  "USERNAME",
  "TEMP",
];

export class GpuMachineSshError extends Error {
  constructor(
    message: string,
    readonly hostKeyIssue?: SSHHostKeyIssue,
    /** The connection never opened, so the command did not start and can be sent again. */
    readonly unanswered = false,
  ) {
    super(message);
    this.name = "GpuMachineSshError";
  }
}

export interface RemoteResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  /** Output past the limit was dropped from the start; the end is kept. */
  truncated: boolean;
}

export interface RemoteOptions {
  /** Sent to the command's standard input, which is then closed. */
  input?: string | Readable;
  timeoutMs: number;
  /**
   * One attempt to connect, this long. For a caller whose input can be read only once: it makes
   * new input for each attempt with `retryUnanswered`.
   */
  connectSeconds?: number;
  signal?: AbortSignal;
  /** Receives standard output instead of collecting it. A rejection ends the command. */
  onStdout?: (stdout: Readable) => Promise<void>;
  maxOutputBytes?: number;
}

/** Runs one remote command line. Tests replace it to avoid a network. */
export type RemoteRunner = (
  machine: GpuMachine,
  command: string,
  options: RemoteOptions,
) => Promise<RemoteResult>;

/** Quotes one word for a POSIX shell. */
export function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

/** `bash -c <script> cowork <args...>`: arguments reach the script as $1, $2 and never as code. */
export function remoteScript(script: string, args: readonly string[] = []): string {
  return ["bash", "-c", script, "cowork", ...args].map(shellQuote).join(" ");
}

// Turns the folder from Settings into a path. Quoted text never expands "~" by itself.
const BASE_FOLDER_PRELUDE = `
base="$1"; shift
case "$base" in "") base="$HOME" ;; "~/"*) base="$HOME/\${base#??}" ;; esac
`;

/** A script that finds the folder CoWork may write to on this machine in `$base`. */
export function machineScript(
  machine: Pick<GpuMachine, "baseFolder">,
  script: string,
  args: readonly string[] = [],
): string {
  return remoteScript(`${BASE_FOLDER_PRELUDE}${script}`, [machine.baseFolder ?? "", ...args]);
}

function sshEnvironment(): NodeJS.ProcessEnv {
  const environment: NodeJS.ProcessEnv = {};
  for (const key of ENVIRONMENT_KEYS) {
    if (process.env[key]) environment[key] = process.env[key];
  }
  return environment;
}

function expandHome(file: string): string {
  return file.startsWith("~/") ? path.join(os.homedir(), file.slice(2)) : file;
}

/** The name a trusted key is stored under; it never depends on the machine's address. */
function hostKeyAlias(machine: GpuMachine): string {
  return `cowork-gpu-${machine.id.toLowerCase()}`;
}

/** Writes the trusted key to a private known_hosts file of its own, or returns null without one. */
function writeKnownHosts(machine: GpuMachine): string | null {
  if (!machine.hostKey) return null;
  const key = parseSshHostKey(machine.hostKey);
  if (!key) throw new GpuMachineSshError(`The trusted host key of ${machine.name} is damaged.`);
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-gpu-"));
  fs.writeFileSync(
    path.join(directory, "known_hosts"),
    `${hostKeyAlias(machine)} ${key.keyType} ${key.base64}\n`,
    { mode: 0o600, flag: "wx" },
  );
  return directory;
}

export function buildSshArguments(
  machine: GpuMachine,
  command: string,
  knownHostsDirectory: string | null,
  connectSeconds = CONNECT_TIMEOUT_SECONDS,
): string[] {
  const options = [
    "BatchMode=yes",
    "StrictHostKeyChecking=yes",
    `ConnectTimeout=${connectSeconds}`,
    "ServerAliveInterval=15",
    "ServerAliveCountMax=4",
    // The remote machine runs code the agent wrote: give it no way back to this computer,
    // whatever the person's ssh config says for their own sessions.
    "ForwardAgent=no",
    "ForwardX11=no",
    "ClearAllForwardings=yes",
    "PermitLocalCommand=no",
    "RequestTTY=no",
    "RemoteCommand=none",
    // A shared connection would outlive this call.
    "ControlMaster=no",
  ];
  if (knownHostsDirectory) {
    const file = path.join(knownHostsDirectory, "known_hosts");
    options.push(
      `UserKnownHostsFile=${quoteSshOptionPath(file, { percent: true })}`,
      `GlobalKnownHostsFile=${quoteSshOptionPath(file, { percent: false })}`,
      `HostKeyAlias=${hostKeyAlias(machine)}`,
      "CheckHostIP=no",
      "UpdateHostKeys=no",
      // A connection that is already open would be used without looking at the machine's key.
      "ControlPath=none",
    );
  }
  const args = options.flatMap((option) => ["-o", option]);
  if (machine.identityFile) {
    args.push("-o", "IdentitiesOnly=yes", "-i", expandHome(machine.identityFile));
  }
  if (machine.port) args.push("-p", String(machine.port));
  if (machine.user) args.push("-l", machine.user);
  return [...args, "--", machine.host.replace(/^\[(.*)\]$/, "$1"), command];
}

/**
 * Whether ssh itself says that this machine did not answer. A command that did run can print such
 * a line about another computer, so the line has to name this one.
 */
function neverAnswered(machine: GpuMachine, stderr: string): boolean {
  const host = machine.host.replace(/^\[(.*)\]$/, "$1").toLowerCase();
  const lines = stderr.split("\n").map((line) => line.trim().toLowerCase());
  return lines.some(
    (line, index) =>
      (line.startsWith(`ssh: connect to host ${host} port `) && line.endsWith(" timed out")) ||
      (line === "connection timed out during banner exchange" &&
        (lines[index + 1] ?? "").startsWith(`connection to ${host} port `)),
  );
}

/** Tries again while the machine does not answer. Nothing was run by an attempt that failed so. */
export async function retryUnanswered<T>(
  attempt: (connectSeconds: number) => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  for (const seconds of CONNECT_ATTEMPTS_SECONDS.slice(0, -1)) {
    try {
      return await attempt(seconds);
    } catch (error) {
      if (!(error instanceof GpuMachineSshError) || !error.unanswered || signal?.aborted) {
        throw error;
      }
    }
  }
  return attempt(CONNECT_TIMEOUT_SECONDS);
}

/** What to do about an ssh failure, in words for the person and the agent. */
export function explainSshFailure(machine: GpuMachine, stderr: string): GpuMachineSshError {
  const issue = classifyHostKeyFailure(stderr, Boolean(machine.hostKey));
  const where = "Settings > Integrations > GPU Machines";
  if (issue === "changed") {
    return new GpuMachineSshError(
      `${machine.name} did not present the host key that was trusted before, so CoWork OS did not ` +
        `connect. Rented machines often reuse addresses. If this is a new machine, the person can ` +
        `check it and trust its key in ${where}.`,
      issue,
    );
  }
  if (issue === "unknown") {
    return new GpuMachineSshError(
      `The host key of ${machine.name} is not trusted yet. The person can check and trust it in ${where}.`,
      issue,
    );
  }
  const detail = stderr
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !/^(Warning|debug\d): /i.test(line) && !line.startsWith("**"))
    .at(-1)
    // The agent reads this too, and it knows machines by name only.
    ?.replace(/\b(host|by|to|with) \S+ port \d+/gi, "$1 the machine")
    .replace(/\b\d{1,3}(?:\.\d{1,3}){3}\b/g, "the machine")
    .replaceAll(machine.host, machine.name)
    .slice(0, 300);
  if (/permission denied|too many authentication failures/i.test(stderr)) {
    return new GpuMachineSshError(
      `${machine.name} refused the SSH key. Check the user name and key file in ${where}.`,
    );
  }
  if (/unprotected private key|bad permissions/i.test(stderr)) {
    return new GpuMachineSshError(
      `ssh refuses the key file for ${machine.name} because other accounts can read it. Set its permissions to 600.`,
    );
  }
  if (neverAnswered(machine, stderr)) {
    // Worded without "timed out": that would leave open whether the command ran.
    return new GpuMachineSshError(
      `Could not reach ${machine.name}: it did not answer, so nothing was run there. Check that it is running and that its address is still the same.`,
      undefined,
      true,
    );
  }
  const unreachable =
    /could not resolve hostname|connection refused|timed out|no route to host|network is unreachable/i.exec(
      stderr,
    );
  if (unreachable) {
    return new GpuMachineSshError(
      `Could not reach ${machine.name} (${unreachable[0].toLowerCase()}). Check that it is running and that its address is still the same.`,
    );
  }
  return new GpuMachineSshError(`SSH to ${machine.name} failed${detail ? `: ${detail}` : "."}`);
}

const connections = new Map<string, { active: number; waiting: Array<() => void> }>();

async function acquireConnection(machineId: string, signal?: AbortSignal): Promise<() => void> {
  const slot = connections.get(machineId) ?? { active: 0, waiting: [] };
  connections.set(machineId, slot);
  if (slot.active >= MAX_CONNECTIONS_PER_MACHINE) {
    await new Promise<void>((resolve, reject) => {
      const ready = () => {
        signal?.removeEventListener("abort", cancel);
        resolve();
      };
      const cancel = () => {
        slot.waiting = slot.waiting.filter((entry) => entry !== ready);
        reject(new GpuMachineSshError("Cancelled."));
      };
      signal?.addEventListener("abort", cancel, { once: true });
      slot.waiting.push(ready);
    });
  } else {
    slot.active += 1;
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    // A waiting call takes over this one's place, so the count stays the same.
    const next = slot.waiting.shift();
    if (next) next();
    else slot.active -= 1;
  };
}

/** Keeps the last `limit` bytes of what it is given. */
class TailBuffer {
  private chunks: Buffer[] = [];
  private size = 0;
  truncated = false;

  constructor(private readonly limit: number) {}

  push(chunk: Buffer): void {
    this.chunks.push(chunk);
    this.size += chunk.length;
    while (this.chunks.length > 1 && this.size - this.chunks[0].length >= this.limit) {
      this.size -= this.chunks.shift()!.length;
      this.truncated = true;
    }
  }

  toString(): string {
    const all = Buffer.concat(this.chunks);
    if (all.length <= this.limit) return all.toString("utf8");
    this.truncated = true;
    return all.subarray(all.length - this.limit).toString("utf8");
  }
}

export const runRemote: RemoteRunner = async (machine, command, options) => {
  if (options.signal?.aborted) throw new GpuMachineSshError("Cancelled.");
  const release = await acquireConnection(machine.id, options.signal);
  let knownHosts: string | null = null;
  try {
    // The view may have closed while the connection slot was being granted. A listener
    // installed by spawnSsh after that cancellation would never receive the abort.
    if (options.signal?.aborted) throw new GpuMachineSshError("Cancelled.");
    knownHosts = writeKnownHosts(machine);
    const attempt = (connectSeconds?: number) =>
      spawnSsh(machine, buildSshArguments(machine, command, knownHosts, connectSeconds), options);
    return options.connectSeconds !== undefined || options.input instanceof Readable
      ? await attempt(options.connectSeconds)
      : await retryUnanswered(attempt, options.signal);
  } finally {
    if (knownHosts) fs.rmSync(knownHosts, { recursive: true, force: true });
    release();
  }
};

function spawnSsh(
  machine: GpuMachine,
  args: string[],
  options: RemoteOptions,
): Promise<RemoteResult> {
  return new Promise((resolve, reject) => {
    const child = spawn("ssh", args, { stdio: ["pipe", "pipe", "pipe"], env: sshEnvironment() });
    const stdout = new TailBuffer(options.maxOutputBytes ?? DEFAULT_OUTPUT_LIMIT);
    const stderr = new TailBuffer(STDERR_LIMIT);
    let failure: Error | null = null;
    let consumed: Promise<void> = Promise.resolve();
    let forceKill: NodeJS.Timeout | undefined;

    const stop = (error: Error) => {
      failure ??= error;
      child.kill("SIGTERM");
      forceKill ??= setTimeout(() => child.kill("SIGKILL"), KILL_GRACE_MS);
    };
    const onAbort = () => stop(new GpuMachineSshError("Cancelled."));
    options.signal?.addEventListener("abort", onAbort, { once: true });
    const timer = setTimeout(
      () =>
        stop(
          new GpuMachineSshError(
            `${machine.name} did not finish within ${Math.round(options.timeoutMs / 1000)} seconds.`,
          ),
        ),
      options.timeoutMs,
    );
    const cleanUp = () => {
      clearTimeout(timer);
      clearTimeout(forceKill);
      options.signal?.removeEventListener("abort", onAbort);
    };

    child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));
    // Starts with the first output: what reads it must not see an attempt that never connected.
    let output: PassThrough | undefined;
    const readOutput = (onStdout: NonNullable<RemoteOptions["onStdout"]>): PassThrough => {
      const stream = new PassThrough();
      consumed = onStdout(stream).catch((error: unknown) => {
        stop(error instanceof Error ? error : new Error(String(error)));
        stream.resume();
      });
      return stream;
    };
    const { onStdout } = options;
    if (onStdout) {
      child.stdout.once("data", (first: Buffer) => {
        output = readOutput(onStdout);
        output.write(first);
        child.stdout.pipe(output);
      });
    } else {
      child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk));
    }
    // The command may finish without reading its input; that shows in its exit code.
    child.stdin.on("error", () => undefined);
    if (options.input === undefined || typeof options.input === "string") {
      child.stdin.end(options.input ?? "");
    } else {
      options.input.on("error", (error) => stop(error));
      options.input.pipe(child.stdin);
    }
    child.on("error", (error) => {
      cleanUp();
      reject(new GpuMachineSshError(`Could not start ssh: ${error.message}`));
    });
    child.on("close", (code) => {
      const errorText = stderr.toString();
      // What was not sent is never read again, so the files behind it can be closed.
      if (options.input instanceof Readable) options.input.destroy();
      if (onStdout && !output && !failure) {
        if (code === 255 && neverAnswered(machine, errorText)) {
          cleanUp();
          return reject(explainSshFailure(machine, errorText));
        }
        readOutput(onStdout).end();
      }
      void consumed.then(() => {
        cleanUp();
        if (failure) return reject(failure);
        // 255 is ssh's own failure code. A remote command can return it too, but then ssh
        // prints nothing of its own, and the message below still shows what the command said.
        if (code === 255 || code === null) return reject(explainSshFailure(machine, errorText));
        const text = stdout.toString();
        resolve({
          exitCode: code,
          stdout: text,
          stderr: errorText,
          truncated: stdout.truncated || stderr.truncated,
        });
      });
    });
  });
}

/** The address ssh would really connect to, after the person's ssh config is applied. */
export async function resolveSshAddress(
  machine: GpuMachine,
): Promise<{ host: string; port: number; proxied: boolean }> {
  const args = ["-G"];
  if (machine.port) args.push("-p", String(machine.port));
  if (machine.user) args.push("-l", machine.user);
  args.push("--", machine.host.replace(/^\[(.*)\]$/, "$1"));
  const output = await new Promise<string>((resolve, reject) => {
    const child = spawn("ssh", args, {
      stdio: ["ignore", "pipe", "ignore"],
      env: sshEnvironment(),
    });
    const collected = new TailBuffer(256 * 1024);
    const timer = setTimeout(() => child.kill("SIGKILL"), 10_000);
    child.stdout.on("data", (chunk: Buffer) => collected.push(chunk));
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(new GpuMachineSshError(`Could not start ssh: ${error.message}`));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(collected.toString());
      else reject(new GpuMachineSshError(`ssh could not read its settings for ${machine.name}.`));
    });
  });
  const value = (key: string) => new RegExp(`^${key} (.+)$`, "m").exec(output)?.[1]?.trim();
  const direct = (setting: string | undefined) => !setting || setting === "none";
  return {
    host: value("hostname") ?? machine.host,
    port: Number(value("port") ?? 22),
    proxied: !direct(value("proxyjump")) || !direct(value("proxycommand")),
  };
}

/** Reads the key a machine presents, for the person to check. It is unverified by definition. */
export async function scanMachineHostKey(machine: GpuMachine): Promise<SSHHostKeyScanResult> {
  const address = await resolveSshAddress(machine);
  if (address.proxied || !isSafeSshHost(address.host)) {
    throw new GpuMachineSshError(
      `CoWork OS can't read the host key of ${machine.name} through your SSH config. Run "ssh ${machine.host}" once in a terminal to check and accept it.`,
    );
  }
  return scanSshHostKey({ host: address.host, sshPort: address.port });
}
