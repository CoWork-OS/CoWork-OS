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
    execFile(
      command,
      args,
      // Dates in one known form.
      { timeout: 5_000, maxBuffer: 32 * 1024 * 1024, env: { ...process.env, LC_ALL: "C" } },
      (error, stdout) => resolve(error ? "" : String(stdout)),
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

/** What `ps` shows as one line per process, without line breaks and quoting. */
const plain = (command: string): string => command.replace(/\\012|[^A-Za-z0-9]/g, "");

async function listProcesses(): Promise<Array<{ pid: number; group: number; startedAt: number }>> {
  const lines = (await run("ps", ["-axo", "pid=,pgid=,lstart="])).split("\n");
  return lines.flatMap((line) => {
    const match = /^\s*(\d+)\s+(\d+)\s+(.+?)\s*$/.exec(line);
    return match
      ? [{ pid: Number(match[1]), group: Number(match[2]), startedAt: Date.parse(match[3]) }]
      : [];
  });
}

/** Ends one command that the program runs, and what that command started. */
export async function stopCommand(
  root: number,
  command: string,
  force = false,
  forceAfterMs = FORCE_KILL_AFTER_MS,
  /** The other commands that run now. One of them may contain the text of this one. */
  others: readonly string[] = [],
): Promise<boolean> {
  if (process.platform === "win32") return false;
  const text = (value: string) => plain(value).slice(0, 2_000);
  const wanted = text(command);
  if (!wanted) return false;
  const longer = others.map(text).filter((other) => other !== wanted && other.includes(wanted));
  const inside = new Set(await descendants(root));
  const list = await run("ps", ["-axww", "-o", "pid=,args="]);
  const found = list.split("\n").flatMap((line) => {
    const match = /^\s*(\d+)\s+(.*)$/.exec(line);
    const shown = match ? plain(match[2]) : "";
    return match && inside.has(Number(match[1])) && shown.includes(wanted)
      ? [{ pid: Number(match[1]), shown }]
      : [];
  });
  // A longer command with the same text, and what it started, is left alone.
  const spared = new Set<number>();
  for (const { pid, shown } of found) {
    if (!longer.some((other) => shown.includes(other))) continue;
    for (const id of [pid, ...(await descendants(pid))]) spared.add(id);
  }
  const shell = found.find(({ pid }) => !spared.has(pid));
  if (!shell) return false;
  const { pid } = shell;
  const targets = [pid, ...(await descendants(pid))];
  const before = force ? [] : (await listProcesses()).filter(({ pid: id }) => targets.includes(id));
  const send = (signal: NodeJS.Signals) => {
    for (const target of targets) {
      try {
        process.kill(target, signal);
      } catch {
        // Already gone.
      }
    }
  };
  send(force ? "SIGKILL" : "SIGTERM");
  if (!force) {
    // Known by its start time: a number can be given out again, and a program whose shell has
    // ended is no longer below the shell.
    setTimeout(() => {
      void listProcesses().then((now) => {
        for (const { pid: target, startedAt } of before) {
          if (!now.some((entry) => entry.pid === target && entry.startedAt === startedAt)) continue;
          try {
            process.kill(target, "SIGKILL");
          } catch {
            // Already gone.
          }
        }
      });
    }, forceAfterMs).unref();
  }
  return true;
}

/**
 * Remembers the process groups of background commands. The program stops them itself when it
 * ends; if it crashed instead, `end` does it, so that nothing outlives the task.
 */
export class BackgroundGroups {
  private readonly groups = new Set<number>();
  private readonly startedAt = Date.now();

  async remember(root: number): Promise<void> {
    if (process.platform === "win32") return;
    const inside = new Set(await descendants(root));
    for (const { pid, group } of await listProcesses()) {
      if (inside.has(pid) && group !== root) this.groups.add(group);
    }
  }

  async end(): Promise<void> {
    if (this.groups.size === 0) return;
    for (const { pid, group, startedAt } of await listProcesses()) {
      // A process from before this turn can't belong to it, even if the numbers match. Linux works
      // out the start from two times in whole seconds, so it can read up to two seconds early.
      if (!this.groups.has(group) || !(startedAt >= this.startedAt - 3_000)) continue;
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        // Already gone.
      }
    }
    this.groups.clear();
  }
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
  options: {
    cwd: string;
    env: NodeJS.ProcessEnv;
    timeoutMs: number;
    maxBytes?: number;
    /** Adds what the program writes to its error output, for one that answers there. */
    includeStderr?: boolean;
  },
): Promise<ShortRunResult> {
  const maxBytes = options.maxBytes ?? 1024 * 1024;
  let child: ChildProcessWithoutNullStreams;
  try {
    child = spawnClaude(launcher, args, options);
  } catch {
    return { code: null, stdout: "", timedOut: false };
  }
  child.stdin.end();
  const chunks: Buffer[] = [];
  let size = 0;
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    void stopClaude(child);
  }, options.timeoutMs);
  const collect = (chunk: Buffer) => {
    size += chunk.length;
    if (size > maxBytes) void stopClaude(child);
    else chunks.push(chunk);
  };
  child.stdout.on("data", collect);
  if (options.includeStderr) child.stderr.on("data", collect);
  else child.stderr.resume();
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
