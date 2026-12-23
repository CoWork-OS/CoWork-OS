/**
 * Background and foreground commands in the real macOS sandbox with shell
 * networking denied: the kernel denies listeners; authorized loopback servers work.
 */
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../admin/policies", () => ({
  loadPolicies: vi.fn(() => ({
    runtime: {
      allowedSandboxTypes: ["macos"],
      requireSandboxForShell: true,
      allowUnsandboxedShell: false,
      network: {
        defaultAction: "allow",
        allowedDomains: [],
        blockedDomains: [],
        allowShellNetwork: false,
      },
    },
  })),
}));

import { GuardrailManager } from "../../../guardrails/guardrail-manager";
import { BuiltinToolsSettingsManager } from "../builtin-settings";
import { ShellTools } from "../shell-tools";
import { getBackgroundProcessManager } from "../background-processes";
import { loadPolicies } from "../../../admin/policies";
import { isLikelyNetworkShellCommand } from "../../../../shared/shell-network";
import type { AgentDaemon } from "../../daemon";
import type { Workspace } from "../../../../shared/types";

const node = JSON.stringify(process.execPath);
const defaultPolicies = loadPolicies();

function scriptCommand(root: string, name: string, script: string, executable = node): string {
  const file = path.join(root, name);
  fs.writeFileSync(file, script);
  return `${executable} ${JSON.stringify(file)}`;
}

function serverCommand(root: string): string {
  const script = `const s = require("net").createServer((c) => c.end("pong")); s.on("error", e => { console.error("LISTEN_ERR " + e.code); process.exit(1); }); s.listen(0, "127.0.0.1", () => console.log("listening on port " + s.address().port));`;
  return scriptCommand(root, "server.cjs", script);
}

function fetchOnce(port: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, "127.0.0.1");
    let data = "";
    socket.on("data", (chunk) => (data += chunk.toString()));
    socket.on("end", () => resolve(data));
    socket.on("error", reject);
  });
}

describe.skipIf(process.platform !== "darwin")(
  "shell commands serving on loopback in the macOS sandbox",
  () => {
    let base: string;
    let workspace: Workspace;
    const taskIds: string[] = [];

    function newShellTools() {
      const taskId = `task-${randomUUID()}`;
      taskIds.push(taskId);
      const daemon = { requestApproval: vi.fn().mockResolvedValue(true), logEvent: vi.fn() };
      return new ShellTools(workspace, daemon as unknown as AgentDaemon, taskId);
    }

    function enableNetwork() {
      workspace.permissions.network = true;
      workspace.permissions.accessNetworkMode = "enabled";
      loadPolicies().runtime.network.allowShellNetwork = true;
    }

    beforeEach(() => {
      vi.mocked(loadPolicies).mockReturnValue(structuredClone(defaultPolicies));
      base = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-shell-loopback-"));
      const root = path.join(base, "workspace");
      fs.mkdirSync(root);
      workspace = {
        id: "shell-loopback",
        name: "Shell loopback",
        path: root,
        permissions: {
          read: true,
          write: true,
          delete: true,
          shell: true,
          network: false,
          accessSandboxMode: "workspace-write",
          sandboxType: "macos",
        },
        createdAt: 0,
      } as Workspace;
      vi.spyOn(GuardrailManager, "isCommandBlocked").mockReturnValue({ blocked: false });
      vi.spyOn(GuardrailManager, "isCommandTrusted").mockReturnValue({ trusted: false });
      vi.spyOn(BuiltinToolsSettingsManager, "getToolAutoApprove").mockReturnValue(false);
      vi.spyOn(BuiltinToolsSettingsManager, "getRunCommandApprovalMode").mockReturnValue(
        "per_command",
      );
    });

    afterEach(async () => {
      vi.restoreAllMocks();
      for (const taskId of taskIds.splice(0)) {
        await getBackgroundProcessManager().stopAllForTask(taskId, "test_cleanup");
      }
      fs.rmSync(base, { recursive: true, force: true });
    });

    it("serves an authorized background loopback server the host can reach", async () => {
      enableNetwork();
      const shellTools = newShellTools();
      const started = await shellTools.startBackgroundCommand(serverCommand(workspace.path), {
        cwd: workspace.path,
      });

      expect(started).toMatchObject({ success: true, running: true, sandbox: "macos" });
      const port = Number(String(started.startup_output).match(/port (\d+)/)?.[1]);
      expect(port).toBeGreaterThan(0);
      expect(await fetchOnce(port)).toBe("pong");
    }, 30_000);

    it.each(["node", "python"])(
      "enforces administrator network denial for a readable %s script after consent",
      async (language) => {
        const command =
          language === "node"
            ? scriptCommand(
                workspace.path,
                "network.cjs",
                'const s = require("net").connect(80, "192.0.2.1"); s.on("error", e => { console.log(e.code); process.exit(e.code === "EPERM" || e.code === "EACCES" ? 0 : 1); }); setTimeout(() => process.exit(2), 2000);',
              )
            : scriptCommand(
                workspace.path,
                "network.py",
                "import socket\ns = socket.socket()\ns.connect(('192.0.2.1', 80))\n",
                "python3",
              );
        workspace.permissions.network = true;
        workspace.permissions.accessNetworkMode = "on-request";
        workspace.permissions.accessSandboxMode = "danger-full-access";
        workspace.permissions.accessApprovalPolicy = "never";
        const policies = loadPolicies();
        // Keep the same policy through admission and effect revalidation.
        vi.mocked(loadPolicies).mockReturnValue({
          ...policies,
          runtime: {
            ...policies.runtime,
            requireSandboxForShell: false,
            // Invocation consent cannot override the administrator network denial.
            network: { ...policies.runtime.network, allowShellNetwork: false },
          },
        });
        expect(isLikelyNetworkShellCommand(command)).toBe(false);
        const shellTools = newShellTools();
        const result = await shellTools.runCommand(command, { timeout: 10_000 });
        expect(result.stdout + result.stderr).toMatch(
          /EPERM|EACCES|Operation not permitted|Permission denied/,
        );
        expect(await shellTools.runCommand("printf local", { timeout: 10_000 })).toMatchObject({
          success: true,
          stdout: "local",
        });
        const background = await shellTools.startBackgroundCommand(command, {
          startupWaitMs: 1000,
        });
        expect(background.sandbox).toBe("macos");
        // A loaded runner can take longer than the startup window to start the interpreter.
        await vi.waitFor(async () => {
          const { output } = await shellTools.getBackgroundProcessOutput({
            process_id: background.process_id as string,
            since_offset: 0,
          });
          expect(output).toMatch(/EPERM|EACCES|Operation not permitted|Permission denied/);
        }, 10_000);
      },
      30_000,
    );

    it("rejects a background loopback listener at the kernel boundary when networking is denied", async () => {
      const shellTools = newShellTools();
      const started = await shellTools.startBackgroundCommand(serverCommand(workspace.path), {
        cwd: workspace.path,
      });
      const processId = started.process_id as string;
      const manager = getBackgroundProcessManager();
      const deadline = Date.now() + 10_000;
      let status = await shellTools.getBackgroundProcessOutput({
        process_id: processId,
        since_offset: 0,
      });
      while (status.running && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 100));
        status = await shellTools.getBackgroundProcessOutput({
          process_id: processId,
          since_offset: 0,
        });
      }

      expect(started).toMatchObject({ success: false, sandbox: "macos" });
      expect(status).toMatchObject({ running: false, status: "exited", exit_code: 1 });
      expect(status.output).toMatch(/LISTEN_ERR (EPERM|EACCES)/);
      expect(status.output).not.toContain("listening on port");
      expect(manager.list("nobody")).toEqual([]);
    }, 30_000);

    it("lets an authorized foreground test server listen on loopback", async () => {
      enableNetwork();
      const shellTools = newShellTools();
      const script =
        'const s = require("net").createServer((c) => c.end("pong")); s.listen(0, "127.0.0.1", () => { require("net").connect(s.address().port, "127.0.0.1").on("data", (d) => { console.log("got " + d); process.exit(0); }); });';

      const result = await shellTools.runCommand(
        scriptCommand(workspace.path, "foreground.cjs", script),
        {
          cwd: workspace.path,
          timeout: 20_000,
        },
      );

      expect(result).toMatchObject({ success: true, exitCode: 0 });
      expect(result.stdout).toContain("got pong");
    }, 30_000);

    it("denies foreground listeners even when the shell masks the process failure", async () => {
      const shellTools = newShellTools();
      const startedAt = Date.now();

      const result = await shellTools.runCommand(`${serverCommand(workspace.path)}; true`, {
        cwd: workspace.path,
        timeout: 20_000,
      });

      expect(Date.now() - startedAt).toBeLessThan(10_000);
      expect(result).toMatchObject({ success: true, exitCode: 0 });
      expect(result.stderr).toMatch(/LISTEN_ERR (EPERM|EACCES)/);
      expect(result.stdout).not.toContain("listening on port");
    }, 30_000);
  },
);
