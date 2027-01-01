import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it, expect, vi, afterEach } from "vitest";
import type { Task, Workspace, TaskEvent } from "../../../../shared/types";
import {
  formatHandoff,
  type AgentHandoffPreview,
  type HandoffCreateInput,
} from "../../../../shared/agent-handoff";
import type { AgentDaemon } from "../../daemon";
import { LLMProviderFactory } from "../../llm/provider-factory";
import { continuationConfig, resolveHandoffRoute } from "../route";
import { materializeSelection, AgentHandoffService } from "../service";
import { hashText, progressFrom } from "../snapshot";

const task = {
  id: "source",
  status: "paused",
  agentConfig: {
    modelKey: "original",
    providerType: "openai",
    modelPinned: true,
    accessProfileId: "scoped",
    accessCeilingProfileId: "upper",
    inheritedAccessCeilingProfileIds: ["parent", "scoped"],
    compareCheckCommand: "npm test",
    compareGroupId: "old",
    shellAccess: false,
    allowedTools: ["read_file"],
    permissionMode: "plan",
    autonomousMode: true,
    retainMemory: true,
  },
} as Task;
const workspace = { id: "project", permissions: { accessProfileId: "default" } } as Workspace;
const action: HandoffCreateInput = {
  taskId: task.id,
  destination: { kind: "model", providerType: "ollama", modelKey: "local" },
  revision: "revision",
  confirmAccess: true,
  paths: ["a", "b"],
  note: "Verify.",
};

describe("independent continuation", () => {
  afterEach(() => vi.restoreAllMocks());

  it("preserves ceilings, limits and test requirements without reusing the previous agent, comparison, or grants", () => {
    const draft = continuationConfig(task, workspace, true);
    expect(draft).toMatchObject({
      accessProfileId: "scoped",
      accessCeilingProfileId: "upper",
      inheritedAccessCeilingProfileIds: ["parent", "scoped"],
      shellAccess: false,
      allowedTools: ["read_file"],
      permissionMode: "plan",
      worktreeCheckCommand: "npm test",
      requireWorktree: true,
      autonomousMode: false,
      retainMemory: false,
    });
    for (const key of [
      "modelKey",
      "providerType",
      "modelPinned",
      "externalRuntime",
      "compareGroupId",
      "compareCheckCommand",
      "agentHandoff",
    ]) {
      expect(draft).not.toHaveProperty(key);
    }
    const local = continuationConfig({ ...task, agentConfig: undefined }, workspace, false);
    expect(local.accessProfileId).toBe("default");
    expect(local.worktreeCheckCommand).toBeUndefined();
    expect(task.agentConfig?.compareCheckCommand).toBe("npm test");
  });

  it("declines an external program when tool limits cannot follow", () => {
    expect(() => resolveHandoffRoute(task, workspace, { kind: "claude-code" }, true)).toThrow(
      /tool restrictions/,
    );
  });

  it("keeps the person who asked in a chat, and only when the record is the app's own", () => {
    const selection = { providerType: "ollama", modelKey: "local" };
    const provider = { type: "ollama", name: "Ollama", configured: true };
    vi.spyOn(LLMProviderFactory, "getAvailableProviders").mockReturnValue([provider] as never);
    vi.spyOn(LLMProviderFactory, "loadSettings").mockReturnValue({} as never);
    vi.spyOn(LLMProviderFactory, "getProviderModelStatus").mockReturnValue({
      models: [{ key: "local", displayName: "Local" }],
    } as never);
    vi.spyOn(LLMProviderFactory, "resolveTaskModelSelection").mockReturnValue(selection as never);
    const handedOn = (gatewayRequester: unknown) =>
      resolveHandoffRoute(
        { ...task, agentConfig: { ...task.agentConfig, gatewayRequester } } as Task,
        workspace,
        { kind: "model", ...selection } as HandoffCreateInput["destination"],
        false,
      ).config;
    const dana = { name: "Dana", channel: "slack" };
    expect(handedOn(dana).gatewayRequester).toEqual(dana);
    for (const other of [undefined, { name: "Dana", channel: "pigeon" }]) {
      expect(handedOn(other)).not.toHaveProperty("gatewayRequester");
    }
    // A fork into its own checkout starts from the same settings, and nobody waits for that.
    const asked = { ...task, agentConfig: { ...task.agentConfig, gatewayRequester: dana } } as Task;
    expect(continuationConfig(asked, workspace, true)).not.toHaveProperty("gatewayRequester");
  });

  it("identifies which files need fresh checks and excludes the attachment name and unrelated files", () => {
    const preview: AgentHandoffPreview = {
      taskId: "source",
      revision: "revision",
      profile: "narrow",
      rules: "local",
      goal: "Fix duplicate rows",
      checkout: {
        branch: "fix",
        target: "main",
        head: "a".repeat(40),
        earlierCheck: { head: "b".repeat(40), at: 10, matched: true },
      },
      files: [
        { path: "a.csv", version: hashText("a"), pending: true, deleted: false },
        { path: "excluded.csv", version: "older", pending: true, deleted: false },
      ],
      progress: ["npm test · exit 0"],
      constraints: ["No send"],
      superseded: ["Old order"],
      remaining: ["Confirm date"],
      tests: ["npm test"],
      attachments: ["invoice.png"],
      omissions: [],
    };
    const prompt = formatHandoff(preview, ["a.csv"], "Check order.");
    expect(prompt).toContain("matched the source only");
    expect(prompt).toContain("Copied edits need retesting.");
    expect(prompt).toContain("1 pending change left");
    expect(prompt).toContain("1 attachment omitted");
    expect(prompt).toContain(hashText("a"));
    expect(prompt).toContain("No send");
    expect(prompt).toContain("Old order");
    expect(prompt).not.toContain("excluded.csv");
    expect(prompt).not.toContain("invoice.png");
    expect(formatHandoff(preview, [], "")).toContain("Run fresh checks");
  });

  it("carries command outcomes only, without raw output or other conversation", () => {
    const events = [
      {
        type: "tool_call",
        payload: { toolUseId: "test", tool: "run_command", input: { command: "npm test" } },
      },
      { type: "user_message", payload: { message: "Private aside" } },
      {
        type: "tool_result",
        payload: { toolUseId: "test", result: { exitCode: 1, stdout: "Full test output" } },
      },
      { type: "verification_failed", payload: { description: "Total changed" } },
    ] as TaskEvent[];
    expect(progressFrom(events).progress).toEqual(["npm test · exit 1", "Total changed"]);
  });

  it("reuses a completed receipt even with a different file order, and blocks incomplete transfers", async () => {
    const binding = hashText(
      JSON.stringify([task.id, action.revision, action.destination, action.paths, action.note]),
    );
    const child = {
      ...task,
      id: "target",
      agentConfig: { agentHandoff: { binding, ready: true } },
    };
    const host = {
      getTask: () => child,
      findTaskHandoffs: async () => [child],
    } as unknown as AgentDaemon;
    const callbacks = { create: vi.fn(), save: vi.fn(), carry: vi.fn() };
    const service = new AgentHandoffService(host, callbacks);
    expect(await service.create({ ...action, paths: ["b", "a"] })).toBe(child);
    child.agentConfig.agentHandoff.ready = false;
    await expect(service.create(action)).rejects.toThrow(/interrupted/);
    expect(callbacks.create).not.toHaveBeenCalled();
    expect(callbacks.carry).not.toHaveBeenCalled();
  });

  it.each([
    { agentConfig: { deviceRun: {} } },
    { agentConfig: { roomJob: { room: "project", id: "job" } } },
    { outcomeReason: "device_run_moved:target" },
  ])("keeps coordinated work with its recorded owner %#", async (change) => {
    const host = { getTask: () => ({ ...task, ...change }) } as unknown as AgentDaemon;
    const service = new AgentHandoffService(host, {
      create: vi.fn(),
      save: vi.fn(),
      carry: vi.fn(),
    });
    await expect(service.preview({ taskId: task.id })).rejects.toThrow(/coordinated task/);
  });

  it("cannot begin while the original is running", async () => {
    const host = { getTask: () => ({ ...task, status: "executing" }) } as unknown as AgentDaemon;
    const service = new AgentHandoffService(host, {
      create: vi.fn(),
      save: vi.fn(),
      carry: vi.fn(),
    });
    await expect(service.preview({ taskId: task.id })).rejects.toThrow(/Pause/);
  });
});

describe("copy to a fresh checkout", () => {
  let dir: string;
  afterEach(async () => {
    if (dir) await fs.rm(dir, { recursive: true, force: true });
  });

  it("applies only the entries chosen, including additions, replacements, deletions and empty files", async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "agent-transfer-"));
    await fs.writeFile(path.join(dir, "old"), "old");
    await fs.writeFile(path.join(dir, "retire"), "old");
    const verify = vi.fn();
    const host = { assertTaskWorkspaceFilesystemAccess: verify } as unknown as AgentDaemon;
    await materializeSelection(
      host,
      task,
      dir,
      new Map([
        ["old", { bytes: Buffer.from("new") }],
        ["retire", {}],
        ["docs/info", { bytes: Buffer.alloc(0) }],
        ["skip", { bytes: Buffer.from("skip") }],
      ]),
      ["old", "docs/info", "retire", "committed"],
    );
    expect(verify.mock.calls.map((c) => c[2])).toEqual(["write", "write", "delete"]);
    expect(await fs.readdir(dir)).toEqual(["docs", "old"]);
    expect(await fs.readFile(path.join(dir, "old"), "utf8")).toBe("new");
    expect(await fs.readFile(path.join(dir, "docs", "info"), "utf8")).toBe("");
  });

  it("writes nothing when the receiving task cannot edit the selected file", async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "agent-transfer-"));
    const host = {
      assertTaskWorkspaceFilesystemAccess: () => {
        throw new Error("Read only");
      },
    } as unknown as AgentDaemon;
    await expect(
      materializeSelection(host, task, dir, new Map([["a", { bytes: Buffer.from("a") }]]), ["a"]),
    ).rejects.toThrow("Read only");
    expect(await fs.readdir(dir)).toEqual([]);
  });
});
