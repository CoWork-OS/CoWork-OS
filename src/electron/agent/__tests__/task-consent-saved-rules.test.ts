import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as policies from "../../admin/policies";
import {
  clearGpuMachineConsentsForTesting,
  hasGpuMachineConsent,
  requestGpuMachineConsent,
} from "../../gpu-machines/consent";
import type { PermissionRule } from "../../../shared/types";
import { AgentDaemon } from "../daemon";
import { BuiltinToolsSettingsManager } from "../tools/builtin-settings";

/** Real permission code with an in-memory rule table: which saved rules end a task consent. */
const machine = { id: "m1", name: "Lambda A10", host: "203.0.113.5", user: "ubuntu" };

let root: string;
let rules: Array<PermissionRule & { workspaceId: string }>;
let tasks: Record<string, Record<string, Any>>;
let workspace: Record<string, Any>;
let daemon: Any;

beforeEach(() => {
  clearGpuMachineConsentsForTesting();
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cowork-task-consent-")));
  fs.writeFileSync(path.join(root, "a.png"), "a");
  rules = [];
  const settings = BuiltinToolsSettingsManager.getDefaultSettings();
  vi.spyOn(BuiltinToolsSettingsManager, "loadSettings").mockImplementation(() => settings);
  tasks = {
    main: { workspaceId: "home" },
    "sub-agent": { workspaceId: "home", parentTaskId: "main" },
  };
  workspace = {
    id: "home",
    name: "Home",
    path: root,
    permissions: { read: true, write: true, delete: true, network: true, shell: true },
    createdAt: 0,
  };
  daemon = Object.assign(Object.create(AgentDaemon.prototype), {
    taskRepo: {
      findById: (id: string) =>
        tasks[id] && { id, source: "manual", status: "executing", ...tasks[id] },
    },
    workspaceRepo: { findById: () => workspace },
    workspacePermissionRuleRepo: {
      listByWorkspaceId: (id: string) => rules.filter((rule) => rule.workspaceId === id),
      create: vi.fn((rule: Any) => void rules.push({ source: "workspace_db", ...rule })),
    },
    warnedUntrustedManifestWorkspaces: new Set(),
    getExecutorForTask: () => null,
    logEvent: vi.fn(),
    requestApproval: vi.fn(async () => true),
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(root, { recursive: true, force: true });
});

const save = (effect: PermissionRule["effect"], scope: PermissionRule["scope"]) =>
  void rules.push({ workspaceId: "home", source: "workspace_db", effect, scope });
const allowed = (taskId: string) => hasGpuMachineConsent(daemon, taskId, machine);

/** The person allows the machine once, and the task and a sub-agent both use it. */
async function allowMachine() {
  expect(await requestGpuMachineConsent(daemon, "main", machine)).toBe(true);
  expect(await requestGpuMachineConsent(daemon, "sub-agent", machine)).toBe(true);
  expect(daemon.requestApproval).toHaveBeenCalledTimes(1);
}

/** What answering "Always allow" on a picture's card saves. */
async function alwaysAllowPictures() {
  const details = { tool: "analyze_image", params: { path: "a.png" } };
  const { promptDetails } = await daemon.evaluatePermissionRequest("main", "data_export", details);
  await daemon.persistApprovalActionRule("allow_workspace", {
    taskId: "main",
    type: "data_export",
    details: { ...details, permissionPrompt: promptDetails },
  });
  expect(rules.map(({ scope }) => (scope as Any).toolName)).toEqual([
    "analyze_image",
    "read_pdf_visual",
  ]);
}

describe("a GPU machine allowed for the task", () => {
  it("stays allowed after Always allow on a picture", async () => {
    await allowMachine();
    await alwaysAllowPictures();
    for (const taskId of ["main", "sub-agent"]) {
      expect(await allowed(taskId), taskId).toBe(true);
      expect(await requestGpuMachineConsent(daemon, taskId, machine)).toBe(true);
    }
    expect(daemon.requestApproval).toHaveBeenCalledTimes(1);

    // Taking the picture rules away again changes nothing for the machine either.
    rules = [];
    expect(await allowed("main")).toBe(true);
  });

  it.each<[string, PermissionRule["scope"]]>([
    ["one path", { kind: "path", path: "/tmp/x", toolName: "write_file" }],
    ["one domain", { kind: "domain", domain: "example.com", toolName: "web_fetch" }],
  ])("stays allowed after an allow rule for another tool on %s", async (_name, scope) => {
    await allowMachine();
    save("allow", scope);
    expect(await allowed("main")).toBe(true);
    expect(await allowed("sub-agent")).toBe(true);
  });

  it.each<[string, PermissionRule["effect"], PermissionRule["scope"]]>([
    ["deny for the consent", "deny", { kind: "tool", toolName: "gpu_machines" }],
    ["deny for a GPU tool", "deny", { kind: "tool", toolName: "gpu_run_command" }],
    ["ask for a GPU tool", "ask", { kind: "tool", toolName: "gpu_upload" }],
    ["allow for a GPU tool", "allow", { kind: "tool", toolName: "gpu_run_command" }],
    ["allow for the approval type", "allow", { kind: "tool", toolName: "external_service" }],
    ["deny for the shell", "deny", { kind: "tool", toolName: "run_command" }],
    ["deny for a path", "deny", { kind: "path", path: "/" }],
    ["ask for a domain", "ask", { kind: "domain", domain: "example.com" }],
    ["allow for any tool on a path", "allow", { kind: "path", path: "/" }],
    ["allow for a tool prefix", "allow", { kind: "domain", domain: "x.test", toolPrefix: "gpu_" }],
    ["allow for commands", "allow", { kind: "command_prefix", prefix: "python" }],
    ["allow for a server", "allow", { kind: "mcp_server", serverName: "files" }],
  ])("asks again after a new rule: %s", async (_name, effect, scope) => {
    await allowMachine();
    save(effect, scope);
    expect(await allowed("main")).toBe(false);
    expect(await allowed("sub-agent")).toBe(false);
  });

  it("asks again once a rule that restricted something is gone", async () => {
    save("ask", { kind: "tool", toolName: "gpu_upload" });
    await allowMachine();
    rules = [];
    expect(await allowed("main")).toBe(false);
  });

  it.each<[string, () => void]>([
    ["access profile", () => (tasks.main.agentConfig = { accessProfileId: "full_access" })],
    ["tool restrictions", () => (tasks.main.agentConfig = { toolRestrictions: ["run_command"] })],
    ["allowed tools", () => (tasks.main.agentConfig = { allowedTools: ["gpu_machines"] })],
    ["workspace path", () => (workspace = { ...workspace, path: os.tmpdir() })],
    [
      "workspace permissions",
      () =>
        (workspace = { ...workspace, permissions: { ...workspace.permissions, delete: false } }),
    ],
    [
      "runtime policy",
      () => {
        const current = policies.loadPolicies();
        vi.spyOn(policies, "loadPolicies").mockReturnValue({
          ...current,
          runtime: { ...current.runtime, allowedPermissionModes: ["default"] },
        });
      },
    ],
  ])("asks again after a changed %s", async (_name, change) => {
    await allowMachine();
    await alwaysAllowPictures();
    change();
    expect(await allowed("main")).toBe(false);
    // The sub-agent works on the main task's answer.
    expect(await allowed("sub-agent")).toBe(false);
  });
});

describe("a connector's screen after its run ended", () => {
  const details = { tool: "mcp_close_ticket", params: { id: "T-1" } };

  it("keeps authority only for the screen, and never past a deny", async () => {
    tasks.main.status = "completed";
    expect(await daemon.getToolEffectAuthority("main", details)).toBeNull();
    expect(
      await daemon.getToolEffectAuthority("main", details, { finishedRunToo: true }),
    ).toBeTruthy();
    save("deny", { kind: "tool", toolName: "mcp_close_ticket" });
    expect(
      await daemon.getToolEffectAuthority("main", details, { finishedRunToo: true }),
    ).toBeNull();
    delete tasks.main;
    expect(
      await daemon.getToolEffectAuthority("main", details, { finishedRunToo: true }),
    ).toBeNull();
  });

  it("knows a profile that never asks the person", () => {
    expect(daemon.neverAsksPerson("main")).toBe(false);
    vi.spyOn(daemon, "getEffectiveAccessProfile").mockReturnValue({
      definition: { approval: "never" },
    });
    expect(daemon.neverAsksPerson("main")).toBe(true);
  });
});

describe("checks bound to one exact action", () => {
  it("still see every rule", async () => {
    const details = { tool: "http_request", params: { url: "https://example.com" } };
    const read = async () => [
      (await daemon.evaluatePermissionRequest("main", "external_service", details))
        .authorizationKey,
      await daemon.getToolEffectAuthority("main", details),
      await daemon.getTaskConsentAuthority("main", details, "data_export", { everyRule: true }),
    ];
    const before = await read();
    await alwaysAllowPictures();
    const after = await read();
    before.forEach((key, index) => {
      expect(key).toBeTruthy();
      expect(after[index]).not.toBe(key);
    });
  });
});
