/**
 * `cowork tools auto-approve run_command on` tells the person that shell commands, `rm`
 * included, then run without asking. These tests hold ShellTools to that: the setting widens
 * the lane for `rm`, and never for taking another identity or wiping a device.
 */
import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

const { testUserDataDir } = vi.hoisted(() => ({
  testUserDataDir: `/tmp/cowork-shell-auto-approve-test-${process.pid}-${Date.now()}`,
}));

vi.mock("../../../utils/user-data-dir", () => ({
  getUserDataDir: () => testUserDataDir,
}));

vi.mock("../../sandbox/sandbox-factory", () => ({
  createSandbox: vi.fn(async () => {
    throw new Error("these commands must never reach a sandbox: none of them is approved");
  }),
}));

import type { AgentDaemon } from "../../daemon";
import type { Workspace } from "../../../../shared/types";
import { BuiltinToolsSettingsManager } from "../builtin-settings";
import { ShellTools } from "../shell-tools";

function createWorkspace(): Workspace {
  return {
    id: `workspace-${randomUUID()}`,
    name: "Auto-approve",
    path: testUserDataDir,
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

/** Off, on from the desktop switch, or on from `cowork tools auto-approve run_command on`. */
type Setting = "off" | "desktop" | "cli";

/**
 * Runs `command` with the setting in the given state and reports what ShellTools asked the
 * daemon for. `authorizeToolAction` refuses, standing in for a headless run where no card can
 * be answered, so nothing is ever executed.
 */
async function authorizationFor(
  command: string,
  setting: Setting,
): Promise<{ allowAutoApprove?: boolean } | null> {
  vi.spyOn(BuiltinToolsSettingsManager, "getToolAutoApprove").mockImplementation(
    (tool: string) =>
      (tool === "run_command" && setting !== "off") ||
      (tool === "run_command:rm" && setting === "cli"),
  );
  const authorizeToolAction = vi.fn().mockResolvedValue(false);
  const tools = new ShellTools(
    createWorkspace(),
    {
      authorizeToolAction,
      requestApproval: vi.fn().mockResolvedValue(false),
      logEvent: vi.fn(),
    } as unknown as AgentDaemon,
    `task-${randomUUID()}`,
  );
  await tools.runCommand(command).catch(() => undefined);
  // A guardrail can refuse a command before authorization is ever requested; that is a
  // stronger refusal than a card, so the caller treats it as "not auto-approved".
  if (!authorizeToolAction.mock.calls.length) return null;
  return authorizeToolAction.mock.calls[0][1] as { allowAutoApprove?: boolean };
}

/** True when ShellTools would let this command run with no one answering for it. */
async function runsUnattended(command: string, setting: Setting): Promise<boolean> {
  return (await authorizationFor(command, setting))?.allowAutoApprove === true;
}

afterEach(() => vi.restoreAllMocks());

describe("run_command auto-approve setting", () => {
  it.each([
    "rm -rf build",
    "rm -rf /tmp/scandi-mteb",
    "rm -f .venv/bin/activate",
    "rm -rf node_modules && npm ci",
  ])("lets %s through once the person turns the setting on", async (command) => {
    expect(await runsUnattended(command, "cli")).toBe(true);
  });

  it.each(["rm -rf build", "rm -rf ~/Documents", "bash -c 'rm -rf build'"])(
    "still asks for %s when only the desktop switch is on",
    async (command) => {
      expect(await runsUnattended(command, "desktop")).toBe(false);
    },
  );

  it.each(["rm -rf build", "rm -rf /tmp/scandi-mteb"])(
    "still asks for %s while the setting is off",
    async (command) => {
      expect(await runsUnattended(command, "off")).toBe(false);
    },
  );

  it.each([
    "sudo apt-get install -y nginx",
    "sudo rm -rf build",
    "doas rm -rf build",
    // `doas` is barred in its own right, not only when it carries `rm`.
    "doas apt-get install -y nginx",
    "dd if=/dev/zero of=/dev/disk2",
    "mkfs.ext4 /dev/sda1",
    "shutdown -h now",
    'bash -c "sudo rm -rf /var/lib/data"',
  ])("never clears %s, whatever the setting says", async (command) => {
    expect(await runsUnattended(command, "cli")).toBe(false);
  });

  it.each([
    'for x in ls cat dd od; do command -v "$x"; done',
    "dd if=a.bin bs=1 count=160 2>/dev/null | od -c",
  ])("does not hold %s, where dd writes nothing", async (command) => {
    expect(await runsUnattended(command, "off")).toBe(true);
    expect(await runsUnattended(command, "cli")).toBe(true);
  });

  it("leaves an ordinary command auto-approvable either way", async () => {
    expect(await runsUnattended("ls -la", "off")).toBe(true);
    expect(await runsUnattended("ls -la", "cli")).toBe(true);
  });

  it("bars a privilege escalation the sensitive-command list does not name", async () => {
    // `doas` is absent from SENSITIVE_COMMAND_NAMES, so the older check alone would clear it.
    expect(await runsUnattended("doas apt-get install -y nginx", "off")).toBe(false);
  });
});
