/**
 * run_command background: true, process_output and stop_process with real
 * processes on the unsandboxed (full-access profile) path.
 */
import { randomUUID } from "node:crypto";
import { mkdir, rm } from "node:fs/promises";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { testUserDataDir } = vi.hoisted(() => ({
  testUserDataDir: `/tmp/cowork-shell-background-test-${process.pid}-${Date.now()}`,
}));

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
}));

import { spawn } from "node:child_process";
import { createSandbox } from "../../sandbox/sandbox-factory";
import { GuardrailManager } from "../../../guardrails/guardrail-manager";
import { BuiltinToolsSettingsManager } from "../builtin-settings";
import {
  ShellTools,
  LONG_RUNNING_COMMAND_HINT,
  SHELL_APPLESCRIPT_HINT,
  looksLikeLongRunningCommand,
  withShellAppleScriptHint,
} from "../shell-tools";
import {
  MAX_BACKGROUND_PROCESSES_PER_TASK,
  getBackgroundProcessManager,
} from "../background-processes";
import { settleBackgroundProcesses } from "../../../../cli/background-processes-at-exit";
import type { AgentDaemon } from "../../daemon";
import type { Workspace } from "../../../../shared/types";

const workspacePath = path.join(testUserDataDir, "workspace");
const node = JSON.stringify(process.execPath);

function createWorkspace(): Workspace {
  return {
    id: `workspace-${randomUUID()}`,
    name: "Shell background",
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

function createDaemon(approve = true) {
  return {
    requestApproval: vi.fn().mockResolvedValue(approve),
    logEvent: vi.fn(),
  };
}

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitUntil(check: () => boolean, timeoutMs: number, label: string): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${label}.`);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

const TICKER = `${node} -e "console.log('Server listening on http://127.0.0.1:4321'); setInterval(() => console.log('tick'), 100)"`;

describe.skipIf(process.platform === "win32")("run_command background processes", () => {
  const taskIds: string[] = [];

  function newShellTools(daemon = createDaemon()) {
    const taskId = `task-${randomUUID()}`;
    taskIds.push(taskId);
    return {
      shellTools: new ShellTools(createWorkspace(), daemon as unknown as AgentDaemon, taskId),
      daemon,
      taskId,
    };
  }

  beforeEach(async () => {
    await mkdir(workspacePath, { recursive: true });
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
    await rm(testUserDataDir, { recursive: true, force: true, maxRetries: 5 });
  });

  it("delivers a real quiet job's final output after two empty polls", async () => {
    const daemon = {
      ...createDaemon(),
      canReceiveBackgroundProcessCompletion: vi.fn(() => true),
      notifyBackgroundProcessCompletion: vi.fn(),
    };
    const { shellTools, taskId } = newShellTools(daemon);
    const started = await shellTools.startBackgroundCommand(
      `${node} -e "setTimeout(() => console.log('finished'), 1500)"`,
      { cwd: workspacePath, startupWaitMs: 0 },
    );
    const input = { process_id: started.process_id };
    expect((await shellTools.getBackgroundProcessOutput(input)).notify_on_complete).toBeUndefined();
    expect((await shellTools.getBackgroundProcessOutput(input)).notify_on_complete).toBe(true);
    await waitUntil(
      () => daemon.notifyBackgroundProcessCompletion.mock.calls.length === 1,
      5000,
      "completion notification",
    );
    expect(daemon.notifyBackgroundProcessCompletion).toHaveBeenCalledWith(
      taskId,
      expect.objectContaining({ exit_code: 0 }),
      expect.stringContaining("finished"),
    );
  });

  it("tells a child or automation task to keep waiting instead of ending its turn", async () => {
    const daemon = {
      ...createDaemon(),
      canReceiveBackgroundProcessCompletion: vi.fn(() => true),
      canReceiveCompletionAfterTurn: vi.fn(() => false),
      notifyBackgroundProcessCompletion: vi.fn(),
    };
    const { shellTools } = newShellTools(daemon);
    const started = await shellTools.startBackgroundCommand("sleep 30", {
      cwd: workspacePath,
      startupWaitMs: 0,
    });
    const input = { process_id: started.process_id };
    await shellTools.getBackgroundProcessOutput(input);
    const armed = await shellTools.getBackgroundProcessOutput(input);
    expect(armed.notify_on_complete).toBe(true);
    expect(armed.note).toContain("This task ends when your turn ends");
    expect(armed.note).not.toContain("end this turn");
  });

  it("authorizes the original trailing ampersand and tracks the actual job", async () => {
    const { shellTools, daemon } = newShellTools();
    const started = await shellTools.startBackgroundCommand("sleep 30 &", {
      cwd: workspacePath,
      startupWaitMs: 0,
    });
    expect(started).toMatchObject({ background: true, running: true });
    expect(daemon.requestApproval.mock.calls[0][3]).toMatchObject({
      command: "sleep 30 &",
      background: true,
    });
    expect(
      (await shellTools.stopBackgroundProcess({ process_id: started.process_id })).status,
    ).toBe("stopped");
  });

  it("leaves a kept process running, with its output still accepted after CoWork is gone", async () => {
    const manager = getBackgroundProcessManager();
    manager.setKeepAfterExit(true);
    let pid = 0;
    try {
      const start = vi.spyOn(manager, "start");
      const { shellTools, taskId } = newShellTools();
      const started = await shellTools.startBackgroundCommand(TICKER, { cwd: workspacePath });
      pid = started.pid as number;
      expect(started.startup_output).toContain("Server listening");
      expect(started.next_steps).toContain("also after this run ends");

      const messages: string[] = [];
      settleBackgroundProcesses(true, (text) => messages.push(text));
      expect(messages.join("")).toMatch(new RegExp(`^Left running: .* kill -- -${pid}\\n$`));
      expect(manager.list(taskId)).toEqual([]);
      await manager.stopAll("app_shutdown");
      manager.killAllSync();
      // Closing the reading end is what the command sees of CoWork exiting.
      start.mock.calls[0][0].launch.output!.destroy();
      await new Promise((resolve) => setTimeout(resolve, 600));
      expect(isRunning(pid)).toBe(true);
    } finally {
      manager.setKeepAfterExit(false);
      if (pid) process.kill(-pid, "SIGKILL");
    }
  }, 15_000);

  it("stops everything by default and says so", async () => {
    const { shellTools } = newShellTools();
    const started = await shellTools.startBackgroundCommand(TICKER, {
      cwd: workspacePath,
      title: "dev server",
    });
    const messages: string[] = [];
    settleBackgroundProcesses(false, (text) => messages.push(text));
    expect(messages).toEqual([
      "Stopping dev server, started in the background by this run. Use --keep-background to leave such processes running.\n",
    ]);
    await getBackgroundProcessManager().stopAll("app_shutdown");
    expect(isRunning(started.pid as number)).toBe(false);
  }, 15_000);

  it("returns promptly with startup output once the server prints a ready line", async () => {
    const { shellTools } = newShellTools();
    const startedAt = Date.now();

    const result = await shellTools.startBackgroundCommand(TICKER, { cwd: workspacePath });

    expect(Date.now() - startedAt).toBeLessThan(4_000);
    expect(result).toMatchObject({
      success: true,
      background: true,
      status: "running",
      running: true,
      sandbox: "none",
      urls: ["http://127.0.0.1:4321"],
    });
    expect(result.startup_output).toContain("Server listening on http://127.0.0.1:4321");
    expect(isRunning(result.pid as number)).toBe(true);
  }, 15_000);

  it("shows the process as a named terminal tab and tells the agent how to link it", async () => {
    const { shellTools } = newShellTools();

    const result = await shellTools.startBackgroundCommand(TICKER, {
      cwd: workspacePath,
      title: "ticker server",
    });

    const processId = result.process_id as string;
    expect(result).toMatchObject({
      title: "ticker server",
      terminal_tab: {
        id: processId,
        title: "ticker server",
        link: `[ticker server](#terminal/${processId})`,
      },
    });
    expect(result.next_steps).toContain(`[ticker server](#terminal/${processId})`);
  }, 15_000);

  it("waits only the startup window for a process that prints no ready line", async () => {
    const { shellTools } = newShellTools();
    const startedAt = Date.now();

    const result = await shellTools.startBackgroundCommand(
      `${node} -e "setInterval(() => console.log('tick'), 100)"`,
      { cwd: workspacePath, startupWaitMs: 600 },
    );

    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(550);
    expect(Date.now() - startedAt).toBeLessThan(3_000);
    expect(result).toMatchObject({ success: true, running: true });
    expect(result.startup_output).toContain("tick");
  }, 15_000);

  it("pages output with process_output", async () => {
    const { shellTools } = newShellTools();
    const started = await shellTools.startBackgroundCommand(TICKER, { cwd: workspacePath });
    const processId = started.process_id as string;

    const next = await shellTools.getBackgroundProcessOutput({
      process_id: processId,
      wait_ms: 2_000,
    });
    expect(next).toMatchObject({ success: true, process_id: processId, running: true });
    expect(next.output).toContain("tick");
    expect(next.output).not.toContain("Server listening");
    expect(next.next_offset as number).toBeGreaterThan(started.next_offset as number);

    const fromStart = await shellTools.getBackgroundProcessOutput({
      process_id: processId,
      since_offset: 0,
    });
    expect(String(fromStart.output).startsWith("Server listening")).toBe(true);

    const tail = await shellTools.getBackgroundProcessOutput({
      process_id: processId,
      since_offset: 0,
      tail_lines: 1,
    });
    expect(tail.output).toBe("tick\n");

    const list = await shellTools.getBackgroundProcessOutput({});
    expect(list.processes).toEqual([expect.objectContaining({ process_id: processId })]);
  }, 15_000);

  it("stop_process kills the whole process tree", async () => {
    const { shellTools } = newShellTools();
    const started = await shellTools.startBackgroundCommand(
      `sleep 30 & echo "child:$!"; ${node} -e "console.log('ready on http://localhost:9'); setInterval(() => {}, 1000)"`,
      { cwd: workspacePath },
    );
    const childPid = Number(String(started.startup_output).match(/child:(\d+)/)?.[1]);
    expect(childPid).toBeGreaterThan(0);
    expect(isRunning(childPid)).toBe(true);

    const stopped = await shellTools.stopBackgroundProcess({ process_id: started.process_id });

    expect(stopped).toMatchObject({ success: true, status: "stopped", running: false });
    await waitUntil(() => !isRunning(childPid), 5_000, "the child process to exit");
    expect(isRunning(started.pid as number)).toBe(false);
    const again = await shellTools.stopBackgroundProcess({ process_id: started.process_id });
    expect(again).toMatchObject({ success: true, already_exited: true });
  }, 20_000);

  it("reports a command that exits during startup and leaves nothing behind", async () => {
    const { shellTools } = newShellTools();
    const result = await shellTools.startBackgroundCommand(
      'sleep 30 & echo "child:$!"; echo "boom" >&2; exit 3',
      { cwd: workspacePath },
    );
    const childPid = Number(String(result.startup_output).match(/child:(\d+)/)?.[1]);

    expect(result).toMatchObject({ success: false, status: "exited", exit_code: 3 });
    expect(result.error).toMatch(/exited during startup with code 3/);
    expect(result.stdout).toContain("boom");
    await waitUntil(() => !isRunning(childPid), 5_000, "the orphaned child to be killed");
  }, 15_000);

  it("redacts secrets in background output", async () => {
    const { shellTools } = newShellTools();
    // The ready line follows the key on the same stream, so startup returns once the key is
    // buffered instead of after a fixed window a loaded runner can miss.
    const result = await shellTools.startBackgroundCommand(
      "printf -- '-----BEGIN PRIVATE KEY-----\\nabc\\n-----END PRIVATE KEY-----\\n'; echo 'Server listening'; sleep 30",
      { cwd: workspacePath, startupWaitMs: 10_000 },
    );
    expect(result).toMatchObject({ success: true, running: true });
    expect(result.startup_output).toContain("Server listening");
    expect(result.startup_output).toContain("[REDACTED_PRIVATE_KEY]");
    expect(result.startup_output).not.toContain("BEGIN PRIVATE KEY");
  }, 15_000);

  it("asks for approval exactly like run_command and starts nothing when denied", async () => {
    const { shellTools, daemon, taskId } = newShellTools(createDaemon(false));

    await expect(shellTools.startBackgroundCommand(TICKER, { cwd: workspacePath })).rejects.toThrow(
      "Command execution was not approved",
    );

    expect(daemon.requestApproval).toHaveBeenCalledWith(
      taskId,
      "run_command",
      expect.stringContaining("keeps running in the background"),
      expect.objectContaining({ command: TICKER, background: true }),
      expect.anything(),
    );
    expect(getBackgroundProcessManager().list(taskId)).toEqual([]);
  });

  it("goes through the typed daemon authorization when available", async () => {
    const authorizeToolAction = vi.fn().mockResolvedValue(false);
    const daemon = { ...createDaemon(), authorizeToolAction };
    const { shellTools, taskId } = newShellTools(daemon);

    await expect(shellTools.startBackgroundCommand(TICKER, { cwd: workspacePath })).rejects.toThrow(
      "Command execution was not approved",
    );
    expect(authorizeToolAction).toHaveBeenCalledWith(
      taskId,
      expect.objectContaining({
        toolName: "run_command",
        approvalType: "run_command",
        details: expect.objectContaining({ command: TICKER, background: true }),
      }),
    );
    expect(daemon.requestApproval).not.toHaveBeenCalled();
  });

  it("allows approved on-request background commands in full filesystem access", async () => {
    const workspace = createWorkspace();
    workspace.permissions.accessNetworkMode = "on-request";
    const taskId = `task-${randomUUID()}`;
    taskIds.push(taskId);
    const daemon = createDaemon();
    const shellTools = new ShellTools(workspace, daemon as unknown as AgentDaemon, taskId);
    const result = await shellTools.startBackgroundCommand("printf local", { cwd: workspacePath });
    expect(result.success).toBe(true);
    expect(result.sandbox).toBe("none");
    expect(daemon.requestApproval).toHaveBeenCalledOnce();
    expect(createSandbox).not.toHaveBeenCalled();
  });

  it("keeps guardrail-blocked commands blocked", async () => {
    vi.mocked(GuardrailManager.isCommandBlocked).mockReturnValue({
      blocked: true,
      pattern: "rm -rf",
    });
    const { shellTools, daemon } = newShellTools();

    await expect(
      shellTools.startBackgroundCommand("rm -rf / --no-preserve-root", { cwd: workspacePath }),
    ).rejects.toThrow(/blocked by guardrails/);
    expect(daemon.requestApproval).not.toHaveBeenCalled();
  });

  it("refuses a sixth process before asking for approval", async () => {
    const { shellTools, daemon, taskId } = newShellTools();
    for (let i = 0; i < MAX_BACKGROUND_PROCESSES_PER_TASK; i += 1) {
      await shellTools.startBackgroundCommand(`sleep 30 # ${i}`, {
        cwd: workspacePath,
        startupWaitMs: 0,
      });
    }
    const approvals = daemon.requestApproval.mock.calls.length;
    expect(approvals).toBeGreaterThan(0);

    await expect(
      shellTools.startBackgroundCommand("sleep 31", { cwd: workspacePath, startupWaitMs: 0 }),
    ).rejects.toThrow(/maximum/);
    expect(daemon.requestApproval).toHaveBeenCalledTimes(approvals);
    expect(daemon.logEvent).not.toHaveBeenCalledWith(
      taskId,
      "tool_call",
      expect.objectContaining({ command: "sleep 31" }),
    );

    const pids = getBackgroundProcessManager()
      .list(taskId)
      .map((entry) => entry.pid as number);
    expect(await shellTools.stopAllBackgroundProcesses("task_cancelled")).toBe(
      MAX_BACKGROUND_PROCESSES_PER_TASK,
    );
    expect(getBackgroundProcessManager().list(taskId)).toEqual([]);
    await waitUntil(() => pids.every((pid) => !isRunning(pid)), 5_000, "all processes to exit");
  }, 30_000);

  it("rejects unknown and other tasks' process ids", async () => {
    const owner = newShellTools();
    const other = newShellTools();
    const started = await owner.shellTools.startBackgroundCommand("sleep 30", {
      cwd: workspacePath,
      startupWaitMs: 0,
    });

    await expect(
      other.shellTools.getBackgroundProcessOutput({ process_id: started.process_id }),
    ).rejects.toThrow(/No background process/);
    await expect(
      other.shellTools.stopBackgroundProcess({ process_id: started.process_id }),
    ).rejects.toThrow(/No background process/);
    expect(isRunning(started.pid as number)).toBe(true);
  }, 15_000);

  it("runs in the Docker sandbox through spawnProcess and says the host cannot reach it", async () => {
    const containerClient = spawn("sleep", ["30"], { stdio: ["pipe", "pipe", "pipe"] });
    const stopContainer = vi.fn(() => containerClient.kill("SIGKILL"));
    const spawnProcess = vi.fn(() => ({ process: containerClient, cleanup: stopContainer }));
    const cleanupSandbox = vi.fn();
    vi.mocked(createSandbox).mockResolvedValueOnce({
      type: "docker",
      spawnProcess,
      cleanup: cleanupSandbox,
    } as never);
    const taskId = `task-${randomUUID()}`;
    taskIds.push(taskId);
    const workspace = createWorkspace();
    workspace.permissions.accessSandboxMode = "workspace-write";
    workspace.permissions.network = false;
    const shellTools = new ShellTools(workspace, createDaemon() as unknown as AgentDaemon, taskId);

    const started = await shellTools.startBackgroundCommand("npm run dev", {
      cwd: path.join(workspacePath, "app"),
      startupWaitMs: 0,
    });

    expect(spawnProcess).toHaveBeenCalledWith("/bin/sh", ["-c", "npm run dev"], {
      cwd: "/workspace/app",
      allowNetwork: false,
      allowLoopbackListen: false,
      detached: false,
    });
    expect(started).toMatchObject({
      success: true,
      sandbox: "docker",
      reachable_from_host: false,
      notes: [expect.stringMatching(/Docker container with no published ports/)],
    });

    await shellTools.stopBackgroundProcess({ process_id: started.process_id });
    expect(stopContainer).toHaveBeenCalled();
    expect(cleanupSandbox).toHaveBeenCalledTimes(1);
  }, 15_000);

  it("requires network consent for an unrecognized background command", async () => {
    const child = spawn("sleep", ["30"], { stdio: ["pipe", "pipe", "pipe"] });
    const spawnProcess = vi.fn(() => ({ process: child, cleanup: () => child.kill("SIGKILL") }));
    vi.mocked(createSandbox).mockResolvedValueOnce({
      type: "docker",
      spawnProcess,
      cleanup: vi.fn(),
    } as never);
    const taskId = `task-${randomUUID()}`;
    taskIds.push(taskId);
    const workspace = createWorkspace();
    workspace.permissions.accessSandboxMode = "workspace-write";
    workspace.permissions.accessApprovalPolicy = "on-request";
    workspace.permissions.accessNetworkMode = "on-request";
    const authorizeToolAction = vi.fn().mockResolvedValue(true);
    const tools = new ShellTools(
      workspace,
      { ...createDaemon(), authorizeToolAction } as unknown as AgentDaemon,
      taskId,
    );
    const command = "python3 worker.py";
    const result = await tools.startBackgroundCommand(command, { startupWaitMs: 0 });
    expect(authorizeToolAction).toHaveBeenCalledWith(
      taskId,
      expect.objectContaining({
        allowAutoApprove: false,
        requireExplicitApproval: true,
        noStandingApproval: true,
        details: expect.objectContaining({ command, background: true, network: true }),
      }),
    );
    expect(spawnProcess).toHaveBeenCalledWith(
      "/bin/sh",
      ["-c", command],
      expect.objectContaining({ allowNetwork: true }),
    );
    expect(result).toMatchObject({ sandbox: "docker", running: true });
  }, 15_000);

  it("starts no background process when consent for an unknown script is denied", async () => {
    const taskId = `task-${randomUUID()}`;
    taskIds.push(taskId);
    const workspace = createWorkspace();
    workspace.permissions.accessNetworkMode = "on-request";
    const tools = new ShellTools(workspace, createDaemon(false) as unknown as AgentDaemon, taskId);
    await expect(
      tools.startBackgroundCommand("python3 worker.py", { startupWaitMs: 0 }),
    ).rejects.toThrow("Command execution was not approved");
    expect(getBackgroundProcessManager().list(taskId)).toEqual([]);
  });

  it("does not grant listener authority to a network-disabled macOS background command", async () => {
    const child = spawn("sleep", ["30"], { stdio: ["pipe", "pipe", "pipe"] });
    const spawnProcess = vi.fn(() => ({ process: child, cleanup: () => child.kill("SIGKILL") }));
    vi.mocked(createSandbox).mockResolvedValueOnce({
      type: "macos",
      spawnProcess,
      cleanup: vi.fn(),
    } as never);
    const taskId = `task-${randomUUID()}`;
    taskIds.push(taskId);
    const workspace = createWorkspace();
    workspace.permissions.accessSandboxMode = "workspace-write";
    workspace.permissions.network = false;
    const tools = new ShellTools(workspace, createDaemon() as unknown as AgentDaemon, taskId);
    const result = await tools.startBackgroundCommand("sleep 30", { startupWaitMs: 0 });
    expect(spawnProcess).toHaveBeenCalledWith(
      "/bin/sh",
      ["-c", "sleep 30"],
      expect.objectContaining({ allowNetwork: false, allowLoopbackListen: false }),
    );
    expect(result.notes).toContainEqual(expect.stringMatching(/TCP listeners are denied/));
    await tools.stopBackgroundProcess({ process_id: result.process_id });
  });

  it("passes an approved background network grant to the sandbox", async () => {
    const child = spawn("sleep", ["30"], { stdio: ["pipe", "pipe", "pipe"] });
    const spawnProcess = vi.fn(() => ({ process: child, cleanup: () => child.kill("SIGKILL") }));
    vi.mocked(createSandbox).mockResolvedValueOnce({
      type: "docker",
      spawnProcess,
      cleanup: vi.fn(),
    } as never);
    const taskId = `task-${randomUUID()}`;
    taskIds.push(taskId);
    const workspace = createWorkspace();
    workspace.permissions.accessSandboxMode = "workspace-write";
    workspace.permissions.accessApprovalPolicy = "on-request";
    workspace.permissions.accessNetworkMode = "on-request";
    const authorizeToolAction = vi.fn().mockResolvedValue(true);
    const tools = new ShellTools(
      workspace,
      { ...createDaemon(), authorizeToolAction } as unknown as AgentDaemon,
      taskId,
    );
    const command = "curl https://example.com";
    await tools.startBackgroundCommand(command, { startupWaitMs: 0 });
    expect(authorizeToolAction).toHaveBeenCalledWith(
      taskId,
      expect.objectContaining({
        allowAutoApprove: false,
        details: expect.objectContaining({ command, background: true, network: true }),
      }),
    );
    expect(spawnProcess).toHaveBeenCalledWith(
      "/bin/sh",
      ["-c", command],
      expect.objectContaining({ allowNetwork: true }),
    );
  }, 15_000);

  it("preserves caller environment values on an approved direct foreground invocation", async () => {
    const taskId = `task-${randomUUID()}`;
    taskIds.push(taskId);
    const workspace = createWorkspace();
    workspace.permissions.accessNetworkMode = "on-request";
    const daemon = createDaemon();
    const tools = new ShellTools(workspace, daemon as unknown as AgentDaemon, taskId);
    const result = await tools.runCommand('printf "%s\\n" "$BUILD_LABEL"; true', {
      env: { BUILD_LABEL: "approved-build" },
    });
    expect(result).toMatchObject({ success: true, stdout: "approved-build\n" });
    expect(daemon.requestApproval).toHaveBeenCalledWith(
      taskId,
      "run_command",
      expect.any(String),
      expect.objectContaining({ network: true }),
      expect.objectContaining({ allowAutoApprove: false }),
    );
  });

  it("preserves caller environment values on an approved direct background invocation", async () => {
    const taskId = `task-${randomUUID()}`;
    taskIds.push(taskId);
    const workspace = createWorkspace();
    workspace.permissions.accessNetworkMode = "on-request";
    const tools = new ShellTools(workspace, createDaemon() as unknown as AgentDaemon, taskId);
    // Same ready-line handshake as the redaction test: a 200 ms window races process startup.
    const result = await tools.startBackgroundCommand(
      'printf "%s\\n" "$BUILD_LABEL"; echo "Server listening"; sleep 30',
      {
        env: { BUILD_LABEL: "approved-background-build" },
        startupWaitMs: 10_000,
      },
    );
    expect(result).toMatchObject({ sandbox: "none", running: true });
    expect(result.startup_output).toContain("Server listening");
    expect(result.startup_output).toContain("approved-background-build");
  }, 15_000);

  describe("foreground timeouts", () => {
    it("suggests background: true when a server-like command times out", async () => {
      const { shellTools } = newShellTools();
      // The separator keeps the command off the persistent shell.
      const result = await shellTools.runCommand("tail -f /dev/null; true", {
        cwd: workspacePath,
        timeout: 800,
      });
      expect(result).toMatchObject({
        terminationReason: "timeout",
        hint: `It hit its 0.8s limit. ${LONG_RUNNING_COMMAND_HINT}`,
      });
    }, 15_000);

    it("names the limit and the ways past it when any other command times out", async () => {
      const { shellTools } = newShellTools();
      const result = await shellTools.runCommand("sleep 5; true", {
        cwd: workspacePath,
        timeout: 800,
      });
      expect(result.terminationReason).toBe("timeout");
      expect(result.hint).toContain("It hit its 0.8s limit.");
      expect(result.hint).toContain("up to 1800000 ms, 30 minutes");
      expect(result.hint).toContain("background: true");
      expect(result.hint).not.toContain("server or watcher");
    }, 15_000);

    it("does not claim a limit was hit when the call was aborted", async () => {
      const { shellTools } = newShellTools();
      const controller = new AbortController();
      setTimeout(() => controller.abort(), 500);
      const result = await shellTools.runCommand("sleep 5; true", {
        cwd: workspacePath,
        timeout: 60_000,
        signal: controller.signal,
      });
      expect(result.terminationReason).toBe("timeout");
      expect(result.hint).toBeUndefined();
    }, 15_000);

    it.each([
      ["npm run dev", true],
      ["pnpm dev", true],
      ["yarn start", true],
      ["npx vite --port 5173", true],
      ["next dev", true],
      ["python3 -m http.server 8000", true],
      ["npx serve dist", true],
      ["nodemon server.js", true],
      ["tsc --watch", true],
      ["npx vite build", false],
      ["npm run build", false],
      ["npm test", false],
      ["git status", false],
    ])("classifies %s as long-running=%s", (command, expected) => {
      expect(looksLikeLongRunningCommand(command)).toBe(expected);
    });
  });
});

describe("withShellAppleScriptHint", () => {
  const failed = { success: false, stdout: "", stderr: "syntax error (-2741)", exitCode: 1 };

  it("points a failed shell osascript at run_applescript", () => {
    const command = `osascript -e 'tell application "Pages"' -e 'end tell'`;
    expect(withShellAppleScriptHint(command, failed as Any).hint).toBe(SHELL_APPLESCRIPT_HINT);
    expect(withShellAppleScriptHint(`command -v brew; osascript -e 'x'`, failed as Any).hint).toBe(
      SHELL_APPLESCRIPT_HINT,
    );
  });

  it("leaves successful and unrelated commands alone", () => {
    expect(
      withShellAppleScriptHint("osascript -e 'x'", { ...failed, success: true } as Any).hint,
    ).toBeUndefined();
    expect(withShellAppleScriptHint("node build.js", failed as Any).hint).toBeUndefined();
  });
});
