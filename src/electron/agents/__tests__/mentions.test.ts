import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { AgentRole, Task } from "../../../shared/types";
import { buildProjectTaskPrompt } from "../../../shared/workspace-project";
import { AgentDaemon } from "../../agent/daemon";
import { DatabaseManager } from "../../database/schema";
import { TaskStore, WorkspaceStore } from "../../database/repositories";
import { resolveSelectedAgentRoleIds } from "../mentions";

vi.mock("../../utils/safe-storage", () => ({
  getSafeStorage: () => ({
    isEncryptionAvailable: () => true,
    encryptString: (value: string) => Buffer.from(value, "utf8"),
    decryptString: (value: Buffer) => value.toString("utf8"),
  }),
}));

const roles = ["QA", "Security Analyst", "Jane", "Designer", "Reviewer", "Disabled"].map(
  (displayName, index) =>
    ({
      id: String(index),
      displayName,
      name: displayName.toLowerCase(),
      isActive: index !== 5,
      capabilities: ["review"],
      toolRestrictions: { allowedTools: ["read_file"], deniedTools: ["run_command"] },
    }) as AgentRole,
);
const qa = { source: "agent", id: "0", label: "QA", iconKey: "agent" } as const;
const everyone = {
  source: "everyone",
  id: "everyone",
  label: "everybody",
  iconKey: "agent",
} as const;
const projectPrompt = buildProjectTaskPrompt(
  { name: "@everyone", goal: "Use @QA", constraints: "Do not alert @all" },
  {
    key: "work",
    title: "@QA",
    instructions: "Explain the message.",
    output: "A note",
    check: "Review",
    dependsOn: [],
  },
);

describe("agent choices", () => {
  it.each([
    "me@qa.example",
    "@QA please do this",
    "Should I ask @everybody?",
    "Explain '@all', '@everyone', and '@QA'.",
    "No llames a @QA.",
    "Não chame @everyone.",
    "«@QA» etiketini açıkla.",
    "请不要通知 @everyone。",
    projectPrompt,
  ])("never infers an agent choice from %s", (text) => {
    expect(resolveSelectedAgentRoleIds(text, [], roles)).toEqual([]);
  });

  it("uses only the selected ID, even with aliases or identical names", () => {
    expect(
      resolveSelectedAgentRoleIds(
        "@QA @everyone",
        [qa, qa],
        [{ ...roles[0], id: "other" }, ...roles],
      ),
    ).toEqual(["0"]);
  });

  it("ranks only active agents on the explicit Everybody choice and keeps the selected agent", () => {
    const ids = resolveSelectedAgentRoleIds("Review @QA @everybody", [everyone, qa], roles);
    expect(ids).toHaveLength(4);
    expect(ids[0]).toBe("0");
    expect(ids).not.toContain("5");
    expect(() => resolveSelectedAgentRoleIds("@everybody", [everyone], [])).toThrow(
      /active agents/,
    );
  });

  it("rejects edited, missing, disabled and renamed choices", () => {
    expect(() => resolveSelectedAgentRoleIds("No agent", [qa], roles)).toThrow(/selection changed/);
    for (const available of [
      [],
      [{ ...roles[0], isActive: false }],
      [{ ...roles[0], displayName: "Other" }],
    ]) {
      expect(() => resolveSelectedAgentRoleIds("@QA", [qa], available)).toThrow(/unavailable/);
    }
  });

  it("commits explicit role IDs with the task and dispatches once with the role restrictions", async () => {
    const directory = mkdtempSync(join(tmpdir(), "cowork-role-dispatch-"));
    const previous = process.env.COWORK_USER_DATA_DIR;
    process.env.COWORK_USER_DATA_DIR = directory;
    const reopen = () => new DatabaseManager({ dbPath: join(directory, "tasks.db") });
    let owner: DatabaseManager | undefined;
    try {
      owner = reopen();
      const workspaceId = new WorkspaceStore(owner.getDatabase()).create("Local", directory, {
        read: true,
        write: true,
        delete: false,
        network: false,
        shell: false,
      }).id;
      const store = new TaskStore(owner.getDatabase());
      const base = {
        workspaceId,
        status: "executing" as const,
        title: "@everyone",
        prompt: "@QA please review",
      };
      const plain = store.create(base);
      const selected = store.create({
        ...base,
        mentionedAgentRoleIds: resolveSelectedAgentRoleIds(base.prompt, [qa], roles),
      });
      owner.close();
      owner = reopen();
      const tasks = new TaskStore(owner.getDatabase());
      expect(tasks.findById(selected.id)?.mentionedAgentRoleIds).toEqual(["0"]);
      expect(tasks.findById(plain.id)?.mentionedAgentRoleIds ?? []).toHaveLength(0);
      const children: Partial<Task>[] = [];
      const daemon = Object.assign(Object.create(AgentDaemon.prototype), {
        getTaskWithTransientAgentConfig: (task: Task) => task,
        taskRepo: { findById: (id: string) => tasks.findById(id), findByParent: () => children },
        workspaceRepo: { findById: vi.fn() },
        agentRoleRepo: { findAll: vi.fn(() => roles) },
        activityRepo: { create: vi.fn() },
        mentionRepo: { create: vi.fn(() => ({ id: "mention", context: "task" })) },
        emitActivityEvent: vi.fn(),
        emitMentionEvent: vi.fn(),
        createChildTask: vi.fn(async (child: Task) => {
          children.push(child);
          return child;
        }),
      });
      await daemon.dispatchMentionedAgents(plain.id);
      expect(daemon.agentRoleRepo.findAll).not.toHaveBeenCalled();
      await daemon.dispatchMentionedAgents(selected.id);
      await daemon.dispatchMentionedAgents(selected.id);
      expect(children).toHaveLength(1);
      expect(children[0]).toMatchObject({
        parentTaskId: selected.id,
        assignedAgentRoleId: "0",
        agentConfig: {
          retainMemory: false,
          allowedTools: ["read_file"],
          toolRestrictions: ["run_command"],
        },
      });
    } finally {
      owner?.close();
      if (previous === undefined) delete process.env.COWORK_USER_DATA_DIR;
      else process.env.COWORK_USER_DATA_DIR = previous;
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it.each([
    { status: "paused" },
    { status: "interrupted" },
    { status: "blocked" },
    { parentTaskId: "parent" },
    { agentConfig: { workspaceProjectRun: { projectId: "project", runId: "run" } } },
    { agentConfig: { workspaceProjectTask: { projectId: "project", runId: "run", key: "work" } } },
    { status: "cancelled" },
  ])("blocks legacy nested, terminal or project role dispatch %#", async (extra) => {
    const task = {
      id: "work",
      status: "executing",
      prompt: projectPrompt,
      mentionedAgentRoleIds: ["0"],
      ...extra,
    };
    const daemon = Object.assign(Object.create(AgentDaemon.prototype), {
      getTaskWithTransientAgentConfig: (task: Task) => task,
      taskRepo: { findById: vi.fn(() => task) },
      agentRoleRepo: { findAll: vi.fn(() => roles) },
    });
    await daemon.dispatchMentionedAgents("work");
    expect(daemon.agentRoleRepo.findAll).not.toHaveBeenCalled();
  });

  it.each(["active", "cancelled", "different-run", "removed", "disabled", "already-started"])(
    "rechecks the next assignment after starting a child (%s)",
    async (change) => {
      const task = {
        id: "request",
        workspaceId: "workspace",
        status: "planning",
        runId: "run-one",
        title: "Work",
        prompt: "Please help",
        mentionedAgentRoleIds: ["0", "1"],
      };
      let active = task;
      let next = roles[1];
      const children: Partial<Task>[] = [];
      const daemon = Object.assign(Object.create(AgentDaemon.prototype), {
        getTaskWithTransientAgentConfig: (task: Task) => task,
        taskRepo: { findById: () => active, findByParent: () => children },
        workspaceRepo: { findById: vi.fn() },
        agentRoleRepo: { findAll: () => roles, findById: () => next },
        activityRepo: { create: vi.fn() },
        mentionRepo: { create: vi.fn(() => ({ id: "mention", context: "task" })) },
        emitActivityEvent: vi.fn(),
        emitMentionEvent: vi.fn(),
        createChildTask: vi.fn(async (child: Task) => {
          children.push(child);
          if (change === "cancelled") active = { ...task, status: "cancelled" };
          if (change === "different-run") active = { ...task, runId: "different" };
          if (change === "removed") active = { ...task, mentionedAgentRoleIds: ["0"] };
          if (change === "disabled") next = { ...next, isActive: false };
          if (change === "already-started") children.push({ assignedAgentRoleId: "1" });
          if (change === "active") next = { ...next, toolRestrictions: { allowedTools: [] } };
          return child;
        }),
      });
      await daemon.dispatchMentionedAgents(task.id);
      expect(daemon.createChildTask).toHaveBeenCalledTimes(change === "active" ? 2 : 1);
      if (change === "active") expect(children[1].agentConfig?.allowedTools).toEqual([]);
    },
  );
});
