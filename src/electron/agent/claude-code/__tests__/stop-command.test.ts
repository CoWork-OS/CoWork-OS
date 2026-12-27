import { execFileSync, spawn } from "node:child_process";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BackgroundGroups, stopCommand } from "../process";

const gone = (pid: number) =>
  vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow(), { timeout: 8_000 });

describe.skipIf(process.platform === "win32")("stopping one command", () => {
  const started: number[] = [];
  const run = (command: string, detached = false) => {
    const child = spawn("/bin/sh", ["-c", command], { stdio: "ignore", detached });
    started.push(child.pid!);
    return child;
  };
  afterEach(() => {
    for (const pid of started.splice(0)) {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        // Already gone.
      }
    }
  });

  it("ends the one that is asked for and leaves the other running", async () => {
    const wanted = run("sleep 41;\necho 'first one'");
    const other = run("sleep 42; echo other");
    expect(await stopCommand(process.pid, "sleep 41;\necho 'first one'")).toBe(true);
    await gone(wanted.pid!);
    expect(() => process.kill(other.pid!, 0)).not.toThrow();
    expect(await stopCommand(process.pid, "echo not running")).toBe(false);
    expect(await stopCommand(process.pid, "")).toBe(false);
  });

  it("ends one that ignores the first signal", async () => {
    const stubborn = run("trap '' TERM; while true; do sleep 1; done");
    await new Promise((resolve) => setTimeout(resolve, 200));
    const command = "trap '' TERM; while true; do sleep 1; done";
    expect(await stopCommand(process.pid, command, false, 300)).toBe(true);
    await gone(stubborn.pid!);
  });

  it("tells a command from a longer one with the same text", async () => {
    const longer = run("sleep 45; echo built");
    const wanted = run("sleep 45");
    await new Promise((resolve) => setTimeout(resolve, 200));
    const others = ["sleep 45; echo built"];
    expect(await stopCommand(process.pid, "sleep 45", false, 300, others)).toBe(true);
    await gone(wanted.pid!);
    expect(() => process.kill(longer.pid!, 0)).not.toThrow();
    expect(await stopCommand(process.pid, "sleep 45", false, 300, others)).toBe(false);
  });

  it("ends a stubborn program whose shell is gone", async () => {
    const child = spawn(
      "/bin/sh",
      ["-c", "sh -c \"trap '' TERM; while true; do sleep 1; done\" & echo $!; wait"],
      { stdio: ["ignore", "pipe", "ignore"] },
    );
    started.push(child.pid!);
    const pid = Number(
      await new Promise((resolve) => child.stdout.once("data", (data) => resolve(String(data)))),
    );
    started.push(pid);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(await stopCommand(process.pid, "echo $!; wait", false, 500)).toBe(true);
    await gone(child.pid!);
    expect(() => process.kill(pid, 0)).not.toThrow();
    await gone(pid);
  });

  it("ends the groups it remembered, and nothing else", async () => {
    const groups = new BackgroundGroups();
    const mine = run("sleep 43; true", true);
    await groups.remember(process.pid);
    const later = run("sleep 44; true", true);
    await groups.end();
    await gone(mine.pid!);
    expect(() => process.kill(later.pid!, 0)).not.toThrow();
  });

  it("ends a group whose start Linux reports two seconds early", async () => {
    const groups = new BackgroundGroups();
    const mine = run("sleep 46; true", true);
    await groups.remember(process.pid);
    // Counted from what the system reports, which on Linux may already be early.
    const reported = execFileSync("ps", ["-o", "lstart=", "-p", String(mine.pid)], {
      encoding: "utf8",
      env: { ...process.env, LC_ALL: "C" },
    });
    Object.assign(groups, { startedAt: Date.parse(reported) + 2_000 });
    await groups.end();
    await gone(mine.pid!);
  });
});
