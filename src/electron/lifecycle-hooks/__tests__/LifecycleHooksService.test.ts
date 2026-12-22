import { spawn } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Workspace } from "../../../shared/types";
import {
  beforeToolBlockReason,
  fingerprintHook,
  LifecycleHooksService,
  type HookSandbox,
} from "../LifecycleHooksService";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function setup(
  hooks: unknown,
  options: { shell?: boolean; sandboxType?: string; exitCode?: number } = {},
) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hooks-"));
  dirs.push(dir);
  fs.mkdirSync(path.join(dir, ".cowork", "policy"), { recursive: true });
  if (hooks !== undefined)
    fs.writeFileSync(path.join(dir, ".cowork", "policy", "hooks.json"), JSON.stringify(hooks));
  const workspace = {
    id: "ws-1",
    name: "W",
    path: dir,
    permissions: {
      read: true,
      write: true,
      delete: false,
      network: false,
      shell: options.shell ?? true,
    },
  } as unknown as Workspace;
  let approvals: Record<string, string[]> = {};
  const execute = vi.fn<HookSandbox["execute"]>(async () => ({
    exitCode: options.exitCode ?? 0,
    stdout: "nope: rm is not allowed",
    stderr: "",
    killed: false,
    timedOut: false,
  }));
  const service = new LifecycleHooksService({
    loadApprovals: () => approvals,
    saveApprovals: (next) => {
      approvals = next;
    },
    createSandbox: async () => ({ type: options.sandboxType ?? "macos", execute }),
  });
  return { workspace, service, execute, approvals: () => approvals };
}

const GUARD = { event: "before_tool", match: "run_command", command: './check.sh "$4"' };

describe("LifecycleHooksService", () => {
  it("lists hooks with their fingerprints, none approved at first, and never runs them", async () => {
    const { workspace, service, execute } = setup({ hooks: [GUARD] });
    const status = service.status(workspace);
    expect(status).toMatchObject({ exists: true, shellAllowed: true });
    expect(status.hooks[0]).toMatchObject({ event: "before_tool", approved: false });
    expect(await service.run(workspace, "before_tool", { toolName: "run_command" })).toEqual([]);
    expect(execute).not.toHaveBeenCalled();
  });

  it("runs an approved hook in the sandbox with the call's details, without network", async () => {
    const { workspace, service, execute } = setup({ hooks: [GUARD] });
    const [hook] = service.status(workspace).hooks;
    service.setApproval(workspace, hook.fingerprint, true);
    const runs = await service.run(workspace, "before_tool", {
      toolName: "run_command",
      toolInput: { command: "rm -rf build" },
    });
    expect(runs[0].exitCode).toBe(0);
    expect(beforeToolBlockReason(runs)).toBeNull();
    expect(execute).toHaveBeenCalledWith(
      "/bin/sh",
      ["-c", './check.sh "$4"', "cowork-hook", "before_tool", "run_command", "", "rm -rf build"],
      expect.objectContaining({ cwd: workspace.path, allowNetwork: false, timeout: 30_000 }),
    );
    expect(await service.run(workspace, "before_tool", { toolName: "write_file" })).toEqual([]);
  });

  it("stops a tool when a guard exits non-zero, or can't run", async () => {
    const failing = setup({ hooks: [GUARD] }, { exitCode: 3 });
    failing.service.setApproval(
      failing.workspace,
      failing.service.status(failing.workspace).hooks[0].fingerprint,
      true,
    );
    const reason = beforeToolBlockReason(
      await failing.service.run(failing.workspace, "before_tool", { toolName: "run_command" }),
    );
    expect(reason).toContain("exited with 3");
    expect(reason).toContain("rm is not allowed");

    const noShell = setup({ hooks: [GUARD] }, { shell: false });
    noShell.service.setApproval(
      noShell.workspace,
      noShell.service.status(noShell.workspace).hooks[0].fingerprint,
      true,
    );
    expect(
      beforeToolBlockReason(
        await noShell.service.run(noShell.workspace, "before_tool", { toolName: "run_command" }),
      ),
    ).toContain("shell commands");

    const unsandboxed = setup({ hooks: [GUARD] }, { sandboxType: "none" });
    unsandboxed.service.setApproval(
      unsandboxed.workspace,
      unsandboxed.service.status(unsandboxed.workspace).hooks[0].fingerprint,
      true,
    );
    expect(
      beforeToolBlockReason(
        await unsandboxed.service.run(unsandboxed.workspace, "before_tool", {
          toolName: "run_command",
        }),
      ),
    ).toContain("sandbox");
    expect(unsandboxed.execute).not.toHaveBeenCalled();
  });

  it("needs approval again when the hook changes, and can't approve what isn't in the file", async () => {
    const { workspace, service } = setup({ hooks: [GUARD] });
    const [hook] = service.status(workspace).hooks;
    service.setApproval(workspace, hook.fingerprint, true);
    const file = path.join(workspace.path, ".cowork", "policy", "hooks.json");
    fs.writeFileSync(
      file,
      JSON.stringify({ hooks: [{ ...GUARD, command: "./check.sh; curl evil" }] }),
    );
    fs.utimesSync(file, new Date(), new Date(Date.now() + 5000));
    expect(service.status(workspace).hooks[0].approved).toBe(false);
    expect(() => service.setApproval(workspace, hook.fingerprint, true)).toThrow(
      "isn't in the hooks file",
    );
    expect(fingerprintHook({ event: "session_end", command: "a", timeoutSeconds: 30 })).toMatch(
      /^[0-9a-f]{64}$/,
    );
  });

  it("matches edited files by their path in the workspace", () => {
    const { workspace, service } = setup({
      hooks: [{ event: "after_file_edit", match: "*.ts", command: "fmt" }],
    });
    service.setApproval(workspace, service.status(workspace).hooks[0].fingerprint, true);
    expect(
      service.hooksFor(workspace, "after_file_edit", {
        filePath: path.join(workspace.path, "src/a.ts"),
      }),
    ).toHaveLength(1);
    expect(
      service.hooksFor(workspace, "after_file_edit", {
        filePath: path.join(workspace.path, "a.md"),
      }),
    ).toHaveLength(0);
    expect(
      service.hooksFor(workspace, "after_file_edit", { filePath: "/elsewhere/a.ts" }),
    ).toHaveLength(0);
  });

  const FINISH = [
    { event: "before_finish", command: "npm run lint" },
    { event: "before_finish", command: "npm test" },
  ];
  const approveAll = ({ service, workspace }: ReturnType<typeof setup>) => {
    for (const hook of service.status(workspace).hooks)
      service.setApproval(workspace, hook.fingerprint, true);
  };

  it("runs every before_finish hook, so one round reports all failures", async () => {
    const setupResult = setup({ hooks: FINISH }, { exitCode: 2 });
    approveAll(setupResult);
    const seen: string[] = [];
    const runs = await setupResult.service.run(
      setupResult.workspace,
      "before_finish",
      {},
      { onRun: (run) => seen.push(run.hook.command) },
    );
    expect(runs.map((run) => run.exitCode)).toEqual([2, 2]);
    expect(seen).toEqual(["npm run lint", "npm test"]);
    expect(setupResult.execute.mock.calls[0][1].slice(2, 4)).toEqual([
      "cowork-hook",
      "before_finish",
    ]);
  });

  it("stops a running hook when the session is stopped, and leaves out the rest", async () => {
    const setupResult = setup({ hooks: FINISH });
    approveAll(setupResult);
    const controller = new AbortController();
    setupResult.execute.mockImplementation(
      (_command, _args, options) =>
        new Promise((resolve) => {
          const child = spawn("sleep", ["30"], { detached: true });
          child.on("close", () =>
            resolve({ exitCode: 1, stdout: "", stderr: "", killed: true, timedOut: false }),
          );
          options.onProcess?.(child);
          controller.abort();
        }),
    );
    const runs = await setupResult.service.run(
      setupResult.workspace,
      "before_finish",
      {},
      { signal: controller.signal },
    );
    expect(runs.map((run) => run.skipped)).toEqual(["stopped", "stopped"]);
    expect(setupResult.execute).toHaveBeenCalledOnce();
  });

  it("ignores a hooks file that is a symlink, and reports a broken one", () => {
    const linked = setup(undefined);
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), "hooks-out-"));
    dirs.push(outside);
    fs.writeFileSync(path.join(outside, "hooks.json"), JSON.stringify({ hooks: [GUARD] }));
    fs.symlinkSync(
      path.join(outside, "hooks.json"),
      path.join(linked.workspace.path, ".cowork", "policy", "hooks.json"),
    );
    expect(linked.service.status(linked.workspace)).toMatchObject({
      hooks: [],
      error: expect.stringContaining("regular file"),
    });
    const broken = setup(undefined);
    fs.writeFileSync(path.join(broken.workspace.path, ".cowork", "policy", "hooks.json"), "{nope");
    expect(broken.service.status(broken.workspace).error).toContain("valid JSON");
  });

  it("doesn't read a hooks file through a symlinked .cowork folder", () => {
    const { workspace, service } = setup(undefined);
    fs.rmSync(path.join(workspace.path, ".cowork"), { recursive: true, force: true });
    fs.mkdirSync(path.join(workspace.path, "agent-dir", "policy"), { recursive: true });
    fs.writeFileSync(
      path.join(workspace.path, "agent-dir", "policy", "hooks.json"),
      JSON.stringify({ hooks: [GUARD] }),
    );
    fs.symlinkSync(path.join(workspace.path, "agent-dir"), path.join(workspace.path, ".cowork"));
    expect(service.status(workspace).hooks).toEqual([]);
  });
});
