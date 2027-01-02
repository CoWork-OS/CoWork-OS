/**
 * ShellTools execution paths exercised with real shells: the persistent shell
 * and the one-shot spawn used by full-access profiles.
 */
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as pause from "../../../mcp/connector-pause";
import { missDeadline } from "../../../mcp/__tests__/helpers/miss-deadline";

// Each test removes its simulated profile. Give its SQLite journal the same lifetime.
beforeEach(() => {
  const store = new pause.ConnectorPauseStore(":memory:");
  const spy = vi.spyOn(pause, "connectorPauseStore").mockReturnValue(store);
  return () => {
    spy.mockRestore();
    store.close();
  };
});

const { testUserDataDir, spawnCalls, execSyncOverride } = vi.hoisted(() => ({
  testUserDataDir: `/tmp/cowork-shell-tools-execution-test-${process.pid}-${Date.now()}`,
  spawnCalls: [] as Array<{ command: string; args: string[] }>,
  execSyncOverride: { current: null as ((command: string) => string) | null },
}));

vi.mock("child_process", async (importOriginal) => {
  const actual = await importOriginal<typeof import("child_process")>();
  const spawn = (command: string, args: readonly string[], options: Any) => {
    spawnCalls.push({ command, args: [...args] });
    return actual.spawn(command, args, options);
  };
  const execSync = (command: string, options: Any) =>
    execSyncOverride.current
      ? execSyncOverride.current(command)
      : actual.execSync(command, options);
  return { ...actual, spawn, execSync };
});

vi.mock("../../../utils/user-data-dir", () => ({
  getUserDataDir: () => testUserDataDir,
}));

vi.mock("../../../admin/policies", () => ({
  loadPolicies: vi.fn(() => ({
    runtime: {
      allowedSandboxTypes: ["macos", "docker"],
      requireSandboxForShell: false,
      allowUnsandboxedShell: false,
      network: {
        defaultAction: "allow",
        allowedDomains: [],
        blockedDomains: [],
        allowShellNetwork: true,
      },
    },
  })),
}));

vi.mock("../../sandbox/sandbox-factory", () => ({
  createSandbox: vi.fn(async () => {
    throw new Error("full-access commands in this test must not use the OS sandbox");
  }),
  hasNoSandbox: vi.fn(async () => false),
}));

import { GuardrailManager } from "../../../guardrails/guardrail-manager";
import { BuiltinToolsSettingsManager } from "../builtin-settings";
import { ShellSessionManager } from "../shell-session-manager";
import { withExternalAction } from "../../runtime/external-action";
import { ShellTools, _testUtils } from "../shell-tools";
import { AgentDaemon } from "../../daemon";
import { PermissionEngine } from "../../runtime/PermissionEngine";
import type { Workspace } from "../../../../shared/types";
import { loadPolicies } from "../../../admin/policies";
import { createSandbox, hasNoSandbox } from "../../sandbox/sandbox-factory";
import { buildAssistantApprovalRequest } from "../../assistant-approval";

const workspacePath = path.join(testUserDataDir, "workspace");

function createWorkspace(): Workspace {
  return {
    id: `workspace-${randomUUID()}`,
    name: "Shell execution",
    path: workspacePath,
    createdAt: Date.now(),
    permissions: {
      shell: true,
      read: true,
      write: true,
      delete: true,
      network: true,
      accessSandboxMode: "danger-full-access",
      accessApprovalPolicy: "never",
    },
  } as Workspace;
}

function createDaemon() {
  return {
    requestApproval: vi.fn().mockResolvedValue(true),
    logEvent: vi.fn(),
  };
}

async function waitFor<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_resolve, reject) => {
        timeout = setTimeout(() => reject(new Error(`Timed out waiting for ${label}.`)), timeoutMs);
      }),
    ]);
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

async function waitUntil(check: () => boolean, timeoutMs: number, label: string): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${label}.`);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

describe.skipIf(process.platform === "win32")("ShellTools execution with real shells", () => {
  const sessions: Array<{ taskId: string; workspaceId: string }> = [];

  beforeEach(async () => {
    spawnCalls.length = 0;
    await mkdir(workspacePath, { recursive: true });
    vi.spyOn(GuardrailManager, "isCommandBlocked").mockReturnValue({ blocked: false });
    vi.spyOn(GuardrailManager, "isCommandTrusted").mockReturnValue({ trusted: false });
    vi.spyOn(BuiltinToolsSettingsManager, "getToolAutoApprove").mockReturnValue(false);
    vi.spyOn(BuiltinToolsSettingsManager, "getRunCommandApprovalMode").mockReturnValue(
      "per_command",
    );
  });

  afterEach(async () => {
    execSyncOverride.current = null;
    vi.restoreAllMocks();
    const manager = ShellSessionManager.getInstance();
    for (const { taskId, workspaceId } of sessions.splice(0)) {
      const session = manager.getSessionInfo(taskId, workspaceId);
      if (session) await manager.stopSessionById(session.id);
    }
    // Session state persistence may still be flushing into the directory.
    await rm(testUserDataDir, { recursive: true, force: true, maxRetries: 5 });
  });

  it("runs a literal search through the real guardrail and typed Full access authorization", async () => {
    vi.mocked(GuardrailManager.isCommandBlocked).mockRestore();
    const workspace = createWorkspace();
    workspace.permissions.accessNetworkMode = "enabled";
    const taskId = randomUUID();
    sessions.push({ taskId, workspaceId: workspace.id });
    const daemon = {
      ...createDaemon(),
      authorizeToolAction: AgentDaemon.prototype.authorizeToolAction,
      evaluateToolPermission: vi.fn(async (_id: string, request: Any) =>
        PermissionEngine.evaluate({
          workspace,
          mode: "bypass_permissions",
          rules: [],
          toolName: request.toolName,
          approvalType: request.approvalType,
          toolInput: request.details,
        }),
      ),
    };
    daemon.requestApproval.mockResolvedValue(false);
    await writeFile(
      path.join(workspacePath, "guide.txt"),
      "Explain mkfs and shutdown in documentation.\n",
    );
    const tools = new ShellTools(workspace, daemon as unknown as AgentDaemon, taskId);
    const result = await tools.runCommand('grep "mkfs and shutdown" guide.txt', {
      cwd: workspacePath,
    });
    expect(result.success).toBe(true);
    expect(result.output ?? result.stdout).toContain("Explain mkfs and shutdown");
    expect(daemon.evaluateToolPermission).toHaveBeenCalled();
    expect(daemon.requestApproval).not.toHaveBeenCalled();
  });

  it("does not re-run a command after the persistent shell times out", async () => {
    const workspace = createWorkspace();
    const taskId = `task-${randomUUID()}`;
    sessions.push({ taskId, workspaceId: workspace.id });
    await writeFile(
      path.join(workspacePath, "record-run.sh"),
      'echo run >> "$(dirname "$0")/runs.log"\nsleep 20\n',
    );
    const shellTools = new ShellTools(workspace, createDaemon() as unknown as AgentDaemon, taskId);

    const result = await waitFor(
      shellTools.runCommand("sh record-run.sh", { cwd: workspacePath, timeout: 1_000 }),
      8_000,
      "the timed-out command",
    );

    expect(result).toMatchObject({ success: false, terminationReason: "timeout" });
    expect(result.hint).toContain("It hit its 1s limit.");
    const runs = await readFile(path.join(workspacePath, "runs.log"), "utf8");
    expect(runs.trim().split("\n")).toEqual(["run"]);
    expect(spawnCalls.some(({ args }) => args.includes("sh record-run.sh"))).toBe(false);
  }, 15_000);

  it("does not re-run a command that was sent when the pause journal missed its deadline", async () => {
    const workspace = createWorkspace();
    const taskId = `task-${randomUUID()}`;
    sessions.push({ taskId, workspaceId: workspace.id });
    const shellTools = new ShellTools(workspace, createDaemon() as unknown as AgentDaemon, taskId);
    const run = (command: string) =>
      withExternalAction(
        { workspaceId: workspace.id, taskId, tool: "run_command", route: "shell" },
        () => shellTools.runCommand(command, { cwd: workspacePath }),
      );
    await run("echo ready");

    missDeadline(pause.connectorPauseStore(), "release");
    await expect(run("echo run >> runs.log")).rejects.toThrow(/timed out/);

    const log = path.join(workspacePath, "runs.log");
    await vi.waitFor(async () => expect(await readFile(log, "utf8")).toContain("run"), 5_000);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(await readFile(log, "utf8")).toBe("run\n");
    expect(spawnCalls.some(({ args }) => args.includes("echo run >> runs.log"))).toBe(false);
  }, 15_000);

  it("keeps an explicit SPACE selection remote even under full access and enabled local networking", async () => {
    const previous = loadPolicies();
    vi.mocked(loadPolicies).mockReturnValue({
      ...previous,
      runtime: { ...previous.runtime, allowedSandboxTypes: ["space"] },
    });
    const execute = vi
      .fn()
      .mockResolvedValue({ stdout: "remote", stderr: "", exitCode: 0, timedOut: false });
    const cleanup = vi.fn().mockResolvedValue(undefined);
    vi.mocked(createSandbox).mockResolvedValueOnce({ type: "space", execute, cleanup } as never);
    const workspace = createWorkspace();
    workspace.permissions.sandboxType = "space";
    try {
      const tools = new ShellTools(
        workspace,
        createDaemon() as unknown as AgentDaemon,
        `task-${randomUUID()}`,
      );
      expect(await tools.runCommand("printf remote", { cwd: workspacePath })).toMatchObject({
        success: true,
        stdout: "remote",
      });
      expect(execute).toHaveBeenCalledWith(
        "printf remote",
        [],
        expect.objectContaining({ allowNetwork: false, signal: expect.any(AbortSignal) }),
      );
      expect(spawnCalls).toEqual([]);
      expect(cleanup).toHaveBeenCalled();
    } finally {
      vi.mocked(loadPolicies).mockReturnValue(previous);
    }
  });

  it("shows the exact command on the unsandboxed one-time approval", async () => {
    const workspace = createWorkspace();
    workspace.permissions.accessSandboxMode = "workspace-write";
    workspace.permissions.accessApprovalPolicy = "on-request";
    const policies = loadPolicies();
    const cleanup = vi.fn().mockResolvedValue(undefined);
    vi.mocked(createSandbox).mockResolvedValueOnce({ type: "none", cleanup } as never);
    const daemon = createDaemon();
    const tools = new ShellTools(workspace, daemon as unknown as AgentDaemon, randomUUID());
    const command = 'printf "proof details"';

    await (tools as Any).acquireCommandSandbox(command, {
      cwd: workspacePath,
      policies: { ...policies, runtime: { ...policies.runtime, allowUnsandboxedShell: true } },
      networkApproved: true,
    });

    const args = daemon.requestApproval.mock.calls[0];
    expect(args[4]).toMatchObject({ allowAutoApprove: false, requireExplicitApproval: true });
    const approval = buildAssistantApprovalRequest("run_command", args[2], args[3]);
    expect(approval.questions[0].preview).toEqual({ label: "Command", text: command });
  });

  describe("on a computer without an OS sandbox", () => {
    const run = async (sandboxType: "none" | "docker", answer: boolean) => {
      const previous = loadPolicies();
      vi.mocked(loadPolicies).mockReturnValue({
        ...previous,
        runtime: { ...previous.runtime, allowUnsandboxedShell: true },
      });
      const execute = vi.fn().mockResolvedValue({ exitCode: 0, stdout: "boxed", stderr: "" });
      const real = vi.mocked(createSandbox).getMockImplementation();
      vi.mocked(createSandbox).mockImplementation(
        async () =>
          ({
            type: sandboxType,
            execute,
            cleanup: vi.fn().mockResolvedValue(undefined),
          }) as never,
      );
      vi.mocked(hasNoSandbox).mockResolvedValueOnce(sandboxType === "none");
      const started = vi.mocked(createSandbox).mock.calls.length;
      const workspace = createWorkspace();
      workspace.permissions.accessSandboxMode = "workspace-write";
      workspace.permissions.accessApprovalPolicy = "on-request";
      workspace.permissions.accessNetworkMode = "on-request";
      const daemon = createDaemon();
      daemon.requestApproval.mockResolvedValue(answer);
      const tools = new ShellTools(workspace, daemon as unknown as AgentDaemon, randomUUID());
      try {
        const result = await tools
          .runCommand("printf once; printf done", { cwd: workspacePath })
          .catch((error: Error) => error);
        return {
          result,
          requests: daemon.requestApproval.mock.calls,
          sandboxesStarted: vi.mocked(createSandbox).mock.calls.length - started,
        };
      } finally {
        vi.mocked(loadPolicies).mockReturnValue(previous);
        vi.mocked(createSandbox).mockImplementation(real!);
      }
    };

    it("asks once, for the network and the missing sandbox together", async () => {
      const { result, requests } = await run("none", true);

      expect(result).toMatchObject({ success: true, stdout: "oncedone" });
      expect(requests).toHaveLength(1);
      const [, , description, details, options] = requests[0];
      expect(description).toContain("network access");
      expect(description).toContain("no OS sandbox");
      expect(details).toMatchObject({ unsandboxed: true, reason: "no_os_sandbox_available" });
      expect(options).toMatchObject({
        allowAutoApprove: false,
        requireExplicitApproval: true,
        noStandingApproval: true,
      });
      // The card clips long text, and the warning is the part that must not be lost.
      const { question } = buildAssistantApprovalRequest("run_command", description, details)
        .questions[0];
      expect(question).toContain("Approve only if you trust it.");
    });

    it("runs nothing, starts no sandbox and asks nothing more after a no", async () => {
      const { result, requests, sandboxesStarted } = await run("none", false);

      expect(result).toBeInstanceOf(Error);
      expect(requests).toHaveLength(1);
      expect(sandboxesStarted).toBe(0);
      expect(spawnCalls).toEqual([]);
    });

    it("does not mention a missing sandbox when there is one", async () => {
      const { requests } = await run("docker", true);

      expect(requests).toHaveLength(1);
      expect(requests[0][2]).not.toContain("sandbox");
      expect(requests[0][3]).not.toHaveProperty("unsandboxed");
    });
  });

  it("signals a shell before its children so it cannot go on to the next command", () => {
    // A shell whose child dies before the shell is signalled runs the next
    // command of its script (`sleep 30; rm -rf build`).
    execSyncOverride.current = (command) => (command.startsWith("pgrep -P 4242 ") ? "4343\n" : "");
    const kill = vi.spyOn(process, "kill").mockImplementation(() => true);

    _testUtils.killProcessTree(4242, "SIGKILL");

    const signalled = kill.mock.calls.filter(([, signal]) => signal !== 0).map(([pid]) => pid);
    expect(signalled).toEqual([4242, 4343]);
  });

  it.each([
    { label: "when the tool call is aborted", discoveryFails: false, userStop: false },
    {
      label: "when the tool call is aborted and process discovery fails",
      discoveryFails: true,
      userStop: false,
    },
    {
      label: "when the user stops it and process discovery fails",
      discoveryFails: true,
      userStop: true,
    },
  ])(
    "stops the one-shot process tree $label",
    async ({ discoveryFails, userStop }) => {
      const workspace = createWorkspace();
      const daemon = createDaemon();
      const shellTools = new ShellTools(
        workspace,
        daemon as unknown as AgentDaemon,
        `task-${randomUUID()}`,
      );
      const controller = new AbortController();

      // Shell operators route the command to the one-shot spawn path.
      const pending = shellTools.runCommand('sleep 30 & echo "child:$!"; wait; echo finished', {
        cwd: workspacePath,
        timeout: 60_000,
        signal: controller.signal,
      });
      let childPid = 0;
      try {
        await waitUntil(
          () => {
            for (const [, eventType, payload] of daemon.logEvent.mock.calls) {
              const match =
                eventType === "command_output" && typeof payload?.output === "string"
                  ? payload.output.match(/child:(\d+)/)
                  : null;
              if (match) childPid = Number(match[1]);
            }
            return childPid > 0;
          },
          5_000,
          "the background child PID",
        );
        expect(isRunning(childPid)).toBe(true);

        if (discoveryFails) {
          // Simulate pgrep timing out under CI load. Cancellation must not leave
          // the child holding stdout/stderr open when discovery is unavailable.
          execSyncOverride.current = () => {
            throw new Error("Process discovery unavailable");
          };
        }

        if (userStop) shellTools.killProcess();
        else controller.abort();
        const result = await waitFor(pending, 8_000, "the aborted command");

        expect(result.success).toBe(false);
        expect(result.terminationReason).toBe(userStop ? "user_stopped" : "timeout");
        expect(result.stdout).not.toContain("finished");
        await waitUntil(() => !isRunning(childPid), 5_000, "the child process to exit");
      } finally {
        // Keep a failing regression from leaking its real fixture process.
        execSyncOverride.current = null;
        shellTools.killProcess(true, "system");
        if (childPid > 0 && isRunning(childPid)) {
          try {
            process.kill(childPid, "SIGKILL");
          } catch {
            /* Already exited. */
          }
        }
        await waitFor(pending, 2_000, "fixture cleanup").catch(() => {});
      }
    },
    20_000,
  );

  it("reports an aborted persistent-shell command as a timeout, not a user stop", async () => {
    const workspace = createWorkspace();
    const taskId = `task-${randomUUID()}`;
    sessions.push({ taskId, workspaceId: workspace.id });
    const daemon = createDaemon();
    const shellTools = new ShellTools(workspace, daemon as unknown as AgentDaemon, taskId);
    const controller = new AbortController();

    const pending = shellTools.runCommand("sleep 30", {
      cwd: workspacePath,
      timeout: 60_000,
      signal: controller.signal,
    });
    await waitUntil(
      () =>
        daemon.logEvent.mock.calls.some(
          ([, eventType, payload]) => eventType === "command_output" && payload?.type === "start",
        ),
      5_000,
      "the command to start",
    );
    await new Promise((resolve) => setTimeout(resolve, 200));

    controller.abort();
    const result = await waitFor(pending, 8_000, "the aborted command");

    // The executor aborts a call at its own or the step's deadline; "user_stopped"
    // would tell the model the user interrupted it and not to retry.
    expect(result).toMatchObject({ success: false, terminationReason: "timeout" });
    expect(spawnCalls.some(({ args }) => args.includes("sleep 30"))).toBe(false);
  }, 15_000);

  it("ends a timed-out command whose daemon still holds its output", async () => {
    // A daemon leaves the command's process group, so stopping the command does not reach it.
    await writeFile(
      path.join(workspacePath, "daemon.cjs"),
      `const child = require("node:child_process").spawn("sleep", ["30"], {
        detached: true,
        stdio: ["ignore", "inherit", "inherit"],
      });
      require("node:fs").writeFileSync("daemon.pid", String(child.pid));
      child.unref();`,
    );
    const shellTools = new ShellTools(
      createWorkspace(),
      createDaemon() as unknown as AgentDaemon,
      `task-${randomUUID()}`,
    );
    let daemonPid: number | undefined;
    try {
      const result = await waitFor(
        shellTools.runCommand(`"${process.execPath}" daemon.cjs 2>&1 && echo started && sleep 30`, {
          cwd: workspacePath,
          timeout: 2_000,
        }),
        10_000,
        "the timed-out command",
      );
      expect(result).toMatchObject({ success: false, terminationReason: "timeout" });
      expect(result.stdout).toContain("started");
    } finally {
      daemonPid = Number(await readFile(path.join(workspacePath, "daemon.pid"), "utf8"));
      if (isRunning(daemonPid)) process.kill(daemonPid, "SIGKILL");
    }
  }, 15_000);

  describe("long output", () => {
    const writeNoisyScript = () =>
      writeFile(
        path.join(workspacePath, "noisy.sh"),
        'echo BEGIN\nhead -c 300000 /dev/zero | tr "\\0" "x"\necho\necho "SUMMARY: 3 failed"\n',
      );

    it("keeps the end of long one-shot command output", async () => {
      await writeNoisyScript();
      const shellTools = new ShellTools(
        createWorkspace(),
        createDaemon() as unknown as AgentDaemon,
        `task-${randomUUID()}`,
      );

      // The redirect routes the command to the one-shot spawn path.
      const result = await shellTools.runCommand("sh noisy.sh 2>&1", { cwd: workspacePath });

      expect(result.stdout.startsWith("BEGIN")).toBe(true);
      expect(result.stdout).toContain("SUMMARY: 3 failed");
      expect(result.stdout).toMatch(/\[Output truncated\] \[\.\.\. \d+ chars omitted \.\.\.\]/);
      expect(result.stdout.length).toBeLessThan(110 * 1024);
      expect(result.truncated).toBe(true);
    });

    it("bounds long persistent shell output and keeps its end", async () => {
      await writeNoisyScript();
      const workspace = createWorkspace();
      const taskId = `task-${randomUUID()}`;
      sessions.push({ taskId, workspaceId: workspace.id });
      const shellTools = new ShellTools(
        workspace,
        createDaemon() as unknown as AgentDaemon,
        taskId,
      );

      const result = await shellTools.runCommand("sh noisy.sh", { cwd: workspacePath });

      expect(spawnCalls.some(({ args }) => args.includes("sh noisy.sh"))).toBe(false);
      expect(result.stdout.startsWith("BEGIN")).toBe(true);
      expect(result.stdout).toContain("SUMMARY: 3 failed");
      expect(result.stdout.length).toBeLessThan(110 * 1024);
      expect(result.truncated).toBe(true);
    });
  });

  it("says that no test ran when python only loads a pytest file", async () => {
    await writeFile(path.join(workspacePath, "test_app.py"), "def test_app():\n    assert False\n");
    const shellTools = new ShellTools(
      createWorkspace(),
      createDaemon() as unknown as AgentDaemon,
      `task-${randomUUID()}`,
    );

    const result = await shellTools.runCommand("python3 test_app.py | cat", {
      cwd: workspacePath,
    });

    expect(result.exitCode).toBe(0);
    expect(result.hint).toContain("No test ran");
  });

  describe("non-interactive environment", () => {
    const defaults = [
      "GIT_TERMINAL_PROMPT=0",
      "GIT_EDITOR=true",
      "GIT_PAGER=cat",
      "PIP_NO_INPUT=1",
      "DEBIAN_FRONTEND=noninteractive",
    ];

    it("sets non-interactive defaults for one-shot commands, keeping explicit values", async () => {
      const shellTools = new ShellTools(
        createWorkspace(),
        createDaemon() as unknown as AgentDaemon,
        `task-${randomUUID()}`,
      );

      // The pipe routes the command to the one-shot spawn path.
      const result = await shellTools.runCommand("env | sort", {
        cwd: workspacePath,
        env: { PAGER: "less" },
      });

      const lines = result.stdout.split("\n");
      expect(lines).toEqual(expect.arrayContaining([...defaults, "PAGER=less"]));
      expect(lines).not.toContain("PAGER=cat");
      expect(lines.some((line) => line.startsWith("CI="))).toBe(false);
    });

    it.skipIf(!existsSync("/bin/bash"))("does not load .bashrc into a command", async () => {
      const home = path.join(workspacePath, "home");
      await mkdir(home, { recursive: true });
      await writeFile(
        path.join(home, ".bashrc"),
        "export BASHRC_VALUE=loaded\nexport PATH=/from-bashrc:$PATH\n",
      );
      vi.stubEnv("SHELL", "/bin/bash");
      try {
        const shellTools = new ShellTools(
          createWorkspace(),
          createDaemon() as unknown as AgentDaemon,
          `task-${randomUUID()}`,
        );

        const result = await shellTools.runCommand("env | sort", {
          cwd: workspacePath,
          env: { HOME: home },
        });

        expect(spawnCalls).toContainEqual({ command: "/bin/bash", args: ["-c", "env | sort"] });
        expect(result.stdout).toContain(`HOME=${home}`);
        expect(result.stdout).not.toContain("BASHRC_VALUE");
        expect(result.stdout).not.toContain("/from-bashrc");
      } finally {
        vi.unstubAllEnvs();
      }
    });

    it("sets non-interactive defaults in the persistent shell, keeping inherited values", async () => {
      const previous = { PAGER: process.env.PAGER, GIT_EDITOR: process.env.GIT_EDITOR };
      process.env.PAGER = "less";
      delete process.env.GIT_EDITOR;
      try {
        const workspace = createWorkspace();
        const taskId = `task-${randomUUID()}`;
        sessions.push({ taskId, workspaceId: workspace.id });
        const shellTools = new ShellTools(
          workspace,
          createDaemon() as unknown as AgentDaemon,
          taskId,
        );

        const result = await shellTools.runCommand("env", { cwd: workspacePath });

        const lines = result.stdout.split("\n");
        expect(spawnCalls.some(({ args }) => args.includes("env"))).toBe(false);
        expect(lines).toEqual(expect.arrayContaining([...defaults, "PAGER=less"]));
      } finally {
        for (const [key, value] of Object.entries(previous)) {
          if (value === undefined) delete process.env[key];
          else process.env[key] = value;
        }
      }
    });
  });
});
