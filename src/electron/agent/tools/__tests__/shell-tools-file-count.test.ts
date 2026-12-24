/**
 * Files a shell command changes count in the task's record, which only edit tools announced before.
 */
import { randomUUID } from "node:crypto";
import { mkdir, readdir, rm, symlink, writeFile } from "node:fs/promises";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { testUserDataDir } = vi.hoisted(() => ({
  testUserDataDir: `/tmp/cowork-shell-tools-file-count-test-${process.pid}-${Date.now()}`,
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

import { GuardrailManager } from "../../../guardrails/guardrail-manager";
import { BuiltinToolsSettingsManager } from "../builtin-settings";
import { ShellSessionManager } from "../shell-session-manager";
import { ShellTools } from "../shell-tools";
import { TaskMutationLedger } from "../../task-mutation-ledger";
import type { AgentDaemon } from "../../daemon";
import type { Workspace } from "../../../../shared/types";

const workspacePath = path.join(testUserDataDir, "workspace");
const ledgerPath = path.join(testUserDataDir, "ledgers");

const workspace = {
  id: `workspace-${randomUUID()}`,
  name: "File count",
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

describe.skipIf(process.platform === "win32")("files changed by run_command", () => {
  const taskId = `task-${randomUUID()}`;
  let ledger: TaskMutationLedger;

  beforeEach(async () => {
    await mkdir(path.join(workspacePath, "src"), { recursive: true });
    await writeFile(path.join(workspacePath, "src", "cart.js"), "return item.price;\n");
    await writeFile(path.join(workspacePath, "src", "notes.md"), "read only\n");
    ledger = new TaskMutationLedger({ storageRoot: ledgerPath });
    vi.spyOn(GuardrailManager, "isCommandBlocked").mockReturnValue({ blocked: false });
    vi.spyOn(GuardrailManager, "isCommandTrusted").mockReturnValue({ trusted: false });
    vi.spyOn(BuiltinToolsSettingsManager, "getToolAutoApprove").mockReturnValue(false);
    vi.spyOn(BuiltinToolsSettingsManager, "getRunCommandApprovalMode").mockReturnValue(
      "per_command",
    );
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    const manager = ShellSessionManager.getInstance();
    const session = manager.getSessionInfo(taskId, workspace.id);
    if (session) await manager.stopSessionById(session.id);
    await rm(testUserDataDir, { recursive: true, force: true, maxRetries: 5 });
  });

  async function run(command: string, cwd = workspacePath) {
    const daemon = {
      requestApproval: vi.fn().mockResolvedValue(true),
      logEvent: vi.fn(),
      trackCommandFiles: (id: string, files: string[]) =>
        ledger.trackCommandFiles(id, workspacePath, files),
    };
    const tools = new ShellTools(workspace, daemon as unknown as AgentDaemon, taskId);
    return tools.runCommand(command, { cwd, timeout: 20_000 });
  }

  async function finalCounts(): Promise<Record<string, number>> {
    const metrics = await ledger.recordMutation({
      taskId,
      workspaceRoot: workspacePath,
      candidatePaths: [],
      sourceEventId: "completed",
      final: true,
    });
    return Object.fromEntries(metrics.map((metric) => [metric.kind, metric.value]));
  }

  it("counts edited and created files with their lines, from any folder", async () => {
    await run(
      "printf 'return item.price * item.qty;\\n' > cart.js",
      path.join(workspacePath, "src"),
    );
    await run("printf 'one\\ntwo\\n' > new.md");
    expect(await finalCounts()).toEqual({ files_changed: 2, lines_added: 3, lines_removed: 1 });
  });

  it("still counts the edit when the command fails afterwards", async () => {
    await run("printf 'changed\\n' > src/cart.js && false");
    expect((await finalCounts()).files_changed).toBe(1);
  });

  it("keeps no trace of files a command only reads", async () => {
    await run("cat src/notes.md src/missing.md");
    const files = await readdir(ledgerPath, { recursive: true });
    expect(files.filter((file) => file.endsWith(".baseline"))).toEqual([]);

    // The user edits the file later; that is not the task's change.
    await writeFile(path.join(workspacePath, "src", "notes.md"), "edited by the user\n");
    expect((await finalCounts()).files_changed).toBe(0);
  });

  it("does not copy a file outside the workspace through a link", async () => {
    await writeFile(path.join(testUserDataDir, "outside.md"), "private\n");
    await symlink(path.join(testUserDataDir, "outside.md"), path.join(workspacePath, "link.md"));
    await run("printf 'changed\\n' > link.md");
    expect((await finalCounts()).files_changed).toBe(0);
  });
});
