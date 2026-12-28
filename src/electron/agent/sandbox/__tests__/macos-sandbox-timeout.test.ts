import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Workspace } from "../../../../shared/types";
import { MacOSSandbox } from "../macos-sandbox";

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** A killed process can linger briefly (signal delivery, reaping) on slow CI runners. */
async function stopsWithin(pid: number, ms: number): Promise<boolean> {
  const deadline = Date.now() + ms;
  while (isRunning(pid)) {
    if (Date.now() >= deadline) return false;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return true;
}

// Runs real sandbox-exec processes: a timeout must end the command, not only its shell.
describe.skipIf(process.platform !== "darwin")("macOS sandbox command timeouts", () => {
  let base: string;
  let workspace: Workspace;

  beforeEach(() => {
    base = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-sandbox-timeout-"));
    const root = path.join(base, "workspace");
    fs.mkdirSync(root);
    workspace = {
      id: "sandbox-timeout",
      name: "Sandbox timeout",
      path: root,
      permissions: {
        read: true,
        write: true,
        delete: true,
        shell: true,
        network: false,
        accessSandboxMode: "workspace-write",
      },
      createdAt: 0,
      updatedAt: 0,
    } as Workspace;
  });

  afterEach(() => {
    fs.rmSync(base, { recursive: true, force: true });
  });

  it("stops the child processes of a timed-out command", async () => {
    const sandbox = new MacOSSandbox(workspace);
    const startedAt = Date.now();
    try {
      const result = await sandbox.execute('sleep 20 & echo "child:$!"; wait', [], {
        cwd: workspace.path,
        timeout: 3_000,
      });

      expect(result.timedOut).toBe(true);
      // Without killing the tree, the orphaned child keeps the output pipes open
      // and the call returns only when it exits on its own.
      expect(Date.now() - startedAt).toBeLessThan(10_000);
      const childPid = Number(result.stdout.match(/child:(\d+)/)?.[1]);
      expect(childPid).toBeGreaterThan(0);
      // An orphaned child would run for the full 20 s.
      expect(await stopsWithin(childPid, 3_000)).toBe(true);
    } finally {
      sandbox.cleanup();
    }
  }, 30_000);

  it("ends a timed-out command whose daemon still holds its output", async () => {
    const sandbox = new MacOSSandbox(workspace);
    const startedAt = Date.now();
    let daemonPid = 0;
    try {
      const result = await sandbox.execute(
        // LC_ALL=C: perl refuses to start in the sandbox under some inherited locales.
        `LC_ALL=C perl -MPOSIX -e '$|=1; if (my $p = fork) { print "daemon:$p\\n"; exit } setsid; sleep 20'; sleep 20`,
        [],
        // Long enough for perl to start and print the pid on a busy Mac.
        { cwd: workspace.path, timeout: 3_000 },
      );
      daemonPid = Number(result.stdout.match(/daemon:(\d+)/)?.[1]);

      expect(result.timedOut).toBe(true);
      expect(daemonPid).toBeGreaterThan(0);
      expect(Date.now() - startedAt).toBeLessThan(10_000);
    } finally {
      if (daemonPid && isRunning(daemonPid)) process.kill(daemonPid, "SIGKILL");
      sandbox.cleanup();
    }
  }, 30_000);
});
