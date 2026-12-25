/** Starting and stopping the installed program, without a shell and with everything it started. */
import { execFile, spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { redactSecrets } from "../../memory/sensitive-content";
import { redactShellOutput } from "../tools/shell-tools";
import type { ClaudeLauncher } from "./locate";

const FORCE_KILL_AFTER_MS = 3_000;
/** How long output may keep coming after the program itself has ended. */
const DRAIN_AFTER_EXIT_MS = 2_000;
const live = new Set<ChildProcessWithoutNullStreams>();

function signalGroup(pid: number, signal: NodeJS.Signals): void {
  try {
    // A negative id is the whole process group; the program leads its own.
    process.kill(process.platform === "win32" ? pid : -pid, signal);
  } catch {
    // Already gone.
  }
}

// Last resort when the app exits without stopping its tasks first. Must stay synchronous.
process.once("exit", () => {
  for (const child of live) if (child.pid) signalGroup(child.pid, "SIGKILL");
});

export function spawnClaude(
  launcher: ClaudeLauncher,
  args: readonly string[],
  options: { cwd: string; env: NodeJS.ProcessEnv },
): ChildProcessWithoutNullStreams {
  const child = spawn(launcher.command, [...launcher.prefixArgs, ...args], {
    cwd: options.cwd,
    env: options.env,
    stdio: ["pipe", "pipe", "pipe"],
    shell: false,
    windowsHide: true,
    detached: process.platform !== "win32",
  });
  live.add(child);
  let drain: NodeJS.Timeout | undefined;
  child.once("exit", () => {
    // Something it started can outlive it and hold its output open. Without this, "close" would
    // never come and the turn could neither end nor be cancelled.
    drain = setTimeout(() => {
      if (child.pid && process.platform !== "win32") signalGroup(child.pid, "SIGKILL");
      child.stdout.destroy();
      child.stderr.destroy();
    }, DRAIN_AFTER_EXIT_MS);
  });
  child.once("close", () => {
    clearTimeout(drain);
    live.delete(child);
  });
  // The program may exit before it reads its input.
  child.stdin.on("error", () => {});
  return child;
}

function run(command: string, args: string[]): Promise<string> {
  return new Promise((resolve) => {
    execFile(command, args, { timeout: 5_000, maxBuffer: 8 * 1024 * 1024 }, (error, stdout) =>
      resolve(error ? "" : String(stdout)),
    );
  });
}

/** Commands get their own process group, so the group signal alone would miss them. */
async function descendants(root: number): Promise<number[]> {
  const children = new Map<number, number[]>();
  for (const line of (await run("ps", ["-axo", "pid=,ppid="])).split("\n")) {
    const [pid, parent] = line.trim().split(/\s+/).map(Number);
    if (pid && parent) children.set(parent, [...(children.get(parent) ?? []), pid]);
  }
  const found: number[] = [];
  const queue = [root];
  for (let next = queue.pop(); next !== undefined; next = queue.pop()) {
    const direct = children.get(next) ?? [];
    found.push(...direct);
    queue.push(...direct);
  }
  return found;
}

/** Ends the program and everything it started. Resolves once it has exited. */
export async function stopClaude(
  child: ChildProcessWithoutNullStreams,
  forceAfterMs = FORCE_KILL_AFTER_MS,
): Promise<void> {
  const pid = child.pid;
  if (!pid || child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
  if (process.platform === "win32") {
    await run("taskkill", ["/pid", String(pid), "/T", "/F"]);
    child.kill("SIGKILL");
    return exited;
  }
  const started = await descendants(pid);
  signalGroup(pid, "SIGTERM");
  for (const item of started) {
    try {
      process.kill(item, "SIGTERM");
    } catch {
      // Already gone.
    }
  }
  await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, forceAfterMs))]);
  signalGroup(pid, "SIGKILL");
  for (const item of started) {
    try {
      process.kill(item, "SIGKILL");
    } catch {
      // Already gone.
    }
  }
  return exited;
}

export interface ShortRunResult {
  code: number | null;
  stdout: string;
  timedOut: boolean;
}

/** A short question to the program (`--version`, sign-in state), with bounded output and time. */
export async function runClaudeOnce(
  launcher: ClaudeLauncher,
  args: readonly string[],
  options: { cwd: string; env: NodeJS.ProcessEnv; timeoutMs: number; maxBytes?: number },
): Promise<ShortRunResult> {
  const maxBytes = options.maxBytes ?? 1024 * 1024;
  let child: ChildProcessWithoutNullStreams;
  try {
    child = spawnClaude(launcher, args, options);
  } catch {
    return { code: null, stdout: "", timedOut: false };
  }
  child.stdin.end();
  child.stderr.resume();
  const chunks: Buffer[] = [];
  let size = 0;
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    void stopClaude(child);
  }, options.timeoutMs);
  child.stdout.on("data", (chunk: Buffer) => {
    size += chunk.length;
    if (size > maxBytes) void stopClaude(child);
    else chunks.push(chunk);
  });
  const code = await new Promise<number | null>((resolve) => {
    child.once("error", () => {
      live.delete(child);
      resolve(null);
    });
    child.once("close", (value) => resolve(value));
  });
  clearTimeout(timer);
  return {
    code: size > maxBytes ? null : code,
    stdout: Buffer.concat(chunks).toString("utf8"),
    timedOut,
  };
}

/** Program output is written to CoWork's log only after this. */
export function redactForLog(output: string, maxLength = 2_000): string {
  return redactSecrets(redactShellOutput(output)).text.slice(-maxLength);
}

/**
 * The start of a tool's output, for the task's history. Secrets are replaced before the cut, so
 * one that lies across it is still recognized; twice the length is enough text for that.
 */
export function redactForHistory(output: string, maxLength: number): string {
  return redactSecrets(redactShellOutput(output.slice(0, maxLength * 2))).text.slice(0, maxLength);
}
