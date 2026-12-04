import os from "node:os";
import { describe, expect, it, vi } from "vitest";
import type { AgentConfig, SensitiveSourceRef } from "../../../shared/types";
import { TaskProposalService } from "../../task-proposals/TaskProposalService";
import { TaskCreateSchema } from "../../utils/validation";
import { ContextManager } from "../context-manager";
import { AgentDaemon } from "../daemon";
import { TaskExecutor } from "../executor";

// A session started from an email carries the email as a task-level untrusted source. Every
// task derived from it (sub-agents, delegates, a started suggestion) starts with that taint,
// so text the parent hands on never reaches a run that looks clean.

const EMAIL: SensitiveSourceRef = {
  path: "mailbox://gmail-thread:alpha",
  sourceKind: "unknown",
  trustLevel: "untrusted",
  sourceLabel: "mailbox",
  metadata: { tool: "inbox_create_task" },
};

async function childOf(parentConfig: AgentConfig, childConfig?: AgentConfig) {
  const taskRepo = {
    findById: vi.fn(() => ({ id: "parent", status: "executing", agentConfig: parentConfig })),
    update: vi.fn(),
    create: vi.fn((task: Any) => ({ id: "child", ...task })),
  };
  const daemonLike = {
    taskRepo,
    startTask: vi.fn(),
    ensureCollaborativeRunForParentTask: vi.fn(),
  } as Any;
  return AgentDaemon.prototype.createChildTask.call(daemonLike, {
    title: "Helper",
    prompt: "Summarize what the parent passed on",
    workspaceId: "ws",
    parentTaskId: "parent",
    agentType: "sub",
    ...(childConfig ? { agentConfig: childConfig } : {}),
  });
}

/** The child's run as the daemon builds it, read before any model call. */
function firstRuntimeRead(task: { id: string; title: string; agentConfig?: AgentConfig }) {
  const executor = Object.create(TaskExecutor.prototype) as Any;
  executor.task = { prompt: "Prompt", ...task };
  executor.workspace = { id: "ws", path: os.tmpdir(), permissions: {} };
  executor.contextManager = new ContextManager("claude-sonnet-4-5");
  executor.logTag = "[Executor:test]";
  executor.emitEvent = () => {};
  return (executor.runtime.listRecentSensitiveSources() as SensitiveSourceRef[]).map(
    (source) => source.path,
  );
}

describe("sub-agents of a session that carries an email", () => {
  it("start tainted with the parent's email at their first runtime read", async () => {
    const child = await childOf({ initialUntrustedSources: [EMAIL] });
    expect(child.agentConfig.initialUntrustedSources).toEqual([EMAIL]);
    expect(firstRuntimeRead(child)).toEqual([EMAIL.path]);
  });

  it("are not tainted when the parent carries nothing", async () => {
    const child = await childOf({});
    expect(child.agentConfig?.initialUntrustedSources).toBeUndefined();
    expect(firstRuntimeRead(child)).toEqual([]);
  });

  it("keep the parent's sources whatever the caller passes, and drop non-untrusted ones", async () => {
    const child = await childOf(
      { initialUntrustedSources: [EMAIL] },
      {
        initialUntrustedSources: [
          { ...EMAIL, path: "workspace://claims-trusted.md", trustLevel: "trusted" },
          { ...EMAIL, path: "web://extra.example/page" },
        ],
      },
    );
    expect(
      child.agentConfig.initialUntrustedSources.map((s: SensitiveSourceRef) => s.path),
    ).toEqual([EMAIL.path, "web://extra.example/page"]);
  });
});

describe("a suggested task started from a session that carries an email", () => {
  it("starts tainted with the same source", () => {
    const service = new TaskProposalService({} as Any);
    const config = (service as Any).startAgentConfig(
      { id: "origin", agentConfig: { initialUntrustedSources: [EMAIL] } },
      {},
      "local",
    ) as AgentConfig;
    expect(config.initialUntrustedSources).toEqual([EMAIL]);
    const clean = (service as Any).startAgentConfig(
      { id: "origin", agentConfig: {} },
      {},
      "local",
    ) as AgentConfig;
    expect(clean.initialUntrustedSources).toBeUndefined();
  });
});

describe("the renderer", () => {
  it("cannot set initialUntrustedSources when it creates a task", () => {
    const base = {
      title: "Task",
      prompt: "Prompt",
      workspaceId: "11111111-1111-4111-8111-111111111111",
    };
    expect(TaskCreateSchema.safeParse({ ...base, agentConfig: {} }).success).toBe(true);
    expect(
      TaskCreateSchema.safeParse({ ...base, agentConfig: { initialUntrustedSources: [EMAIL] } })
        .success,
    ).toBe(false);
  });
});
