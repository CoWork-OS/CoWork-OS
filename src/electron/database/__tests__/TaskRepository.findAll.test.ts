import { describe, expect, it, vi } from "vitest";

import { TaskStore } from "../repositories";

describe("TaskStore.findAll", () => {
  it("preserves Build origin independently of the bounded sidebar prompt", () => {
    const { repository, all, prepare } = createRepository();
    all.mockReturnValue([
      {
        id: "build-1",
        title: "Build",
        status: "completed",
        workspace_id: "ws",
        created_at: 1,
        sidebar_prompt_preview: "x".repeat(1024),
        agent_config_task_origin: "build",
      } as Any,
    ]);
    expect(repository.findSidebarSummaries(10, 0)[0].agentConfig?.taskOrigin).toBe("build");
    expect(prepare.mock.calls[0][0]).toContain("'$.taskOrigin'");
    expect(prepare.mock.calls[0][0]).toContain("INSTR(COALESCE(prompt, '')");
  });
  it("carries the schedule and a short failure reason into the task list", () => {
    const { repository, all, prepare } = createRepository();
    all.mockReturnValue([
      {
        id: "task-1",
        title: "Drift check",
        status: "failed",
        workspace_id: "ws",
        created_at: 1,
        scheduled_job_id: "drift",
        failure_error: "fetch failed",
      } as Any,
    ]);
    const task = repository.findSidebarSummaries(10, 0)[0];
    expect(task.agentConfig?.scheduledJobId).toBe("drift");
    expect(task.error).toBe("fetch failed");
    all.mockReturnValue([{ id: "task-2", status: "paused", workspace_id: "ws" } as Any]);
    expect(repository.findSidebarSummaries(10, 0)[0]).not.toHaveProperty("error");
    const sql = prepare.mock.calls[0][0];
    expect(sql).toContain("CASE WHEN status = 'failed' THEN SUBSTR(error, 1, 512) END");
    expect(sql).toContain("'$.scheduledJobId'");
  });
  it("carries the session a child session was started from", () => {
    const { repository, all, prepare } = createRepository();
    const row = { id: "child", title: "Compare", status: "executing", workspace_id: "ws" };
    const startedFrom = { taskId: "parent", kind: "asked" };
    all.mockReturnValue([{ ...row, started_from: JSON.stringify(startedFrom) } as Any]);
    expect(repository.findSidebarSummaries(10, 0)[0].agentConfig?.startedFrom).toEqual(startedFrom);
    all.mockReturnValue([{ ...row, started_from: '{"taskId":7}' } as Any]);
    expect(repository.findSidebarSummaries(10, 0)[0].agentConfig?.startedFrom).toBeUndefined();
    expect(prepare.mock.calls[0][0]).toContain("'$.startedFrom'");
  });
  it("carries who asked for a session in a chat, for the queue", () => {
    const { repository, all, prepare } = createRepository();
    const row = { id: "chat", title: "Quote", status: "paused", workspace_id: "ws" };
    const requester = { name: "Dana", channel: "slack" };
    all.mockReturnValue([{ ...row, gateway_requester: JSON.stringify(requester) } as Any]);
    expect(repository.findSidebarSummaries(10, 0)[0].agentConfig?.gatewayRequester).toEqual(
      requester,
    );
    all.mockReturnValue([{ ...row, gateway_requester: '{"name":7}' } as Any]);
    expect(repository.findSidebarSummaries(10, 0)[0].agentConfig?.gatewayRequester).toBeUndefined();
    expect(prepare.mock.calls[0][0]).toContain("'$.gatewayRequester'");
  });
  it("queries exact cron occurrences independently of sidebar limits and task status", () => {
    const { repository, prepare, all } = createRepository();
    expect(repository.findByScheduledRun("ws", "job", 123)?.id).toBe("task-1");
    expect(all).toHaveBeenCalledWith("ws", "job", 123);
    expect(prepare.mock.calls[0][0]).toContain("source = 'cron'");
    expect(prepare.mock.calls[0][0]).toContain("$.scheduledRunAtMs");
    expect(prepare.mock.calls[0][0]).toContain("LIMIT 2");
    all.mockReturnValue([{} as Any, {} as Any]);
    expect(repository.findByScheduledRun("ws", "job", 123)).toBeNull();
    prepare.mockClear();
    expect(repository.findByScheduledRun("ws", "job", NaN)).toBeNull();
    expect(prepare).not.toHaveBeenCalled();
  });
  it("preserves the user preference independently of inferred execution in sidebar rows", () => {
    const { repository, all, prepare } = createRepository();
    all.mockReturnValue([
      {
        id: "task-1",
        title: "Proposal",
        status: "completed",
        workspace_id: "workspace-1",
        created_at: 1,
        agent_config_interaction_mode: JSON.stringify({ mode: "smart" }),
        agent_config_execution_mode: "plan",
        agent_config_execution_mode_source: "user",
      } as Any,
    ]);
    const task = repository.findSidebarSummaries(10, 0)[0];
    expect(task.agentConfig).toMatchObject({
      interactionMode: { mode: "smart" },
      executionMode: "plan",
    });
    expect(prepare).toHaveBeenCalledWith(expect.stringContaining("'$.interactionMode'"));
  });
  it("uses latest-activity-first order by default", () => {
    const { repository, prepare, all } = createRepository();

    expect(repository.findAll(25, 50).map((task) => task.title)).toEqual(["Task"]);
    expect(prepare).toHaveBeenCalledWith(
      expect.stringContaining("ORDER BY COALESCE(updated_at, created_at) DESC, created_at DESC"),
    );
    expect(prepare).not.toHaveBeenCalledWith(expect.stringContaining("COALESCE(is_pinned"));
    expect(all).toHaveBeenCalledWith(25, 50);
  });

  it("can prioritize pinned and active sessions for sidebar pagination", () => {
    const { repository, prepare, all } = createRepository();

    repository.findAll(100, 0, { prioritizeSidebar: true });

    const sql = prepare.mock.calls[0]?.[0] || "";
    expect(sql).toContain("COALESCE(is_pinned, 0) = 1");
    expect(sql).toContain(
      "status IN ('executing', 'planning', 'interrupted', 'paused', 'blocked')",
    );
    expect(sql).toContain("COALESCE(updated_at, created_at) DESC");
    expect(sql).toContain("created_at DESC");
    expect(all).toHaveBeenCalledWith(100, 0);
  });

  it("can exclude archived sessions from task queries", () => {
    const { repository, prepare, all } = createRepository();

    repository.findAll(25, 0, { includeArchivedSessions: false });

    const sql = prepare.mock.calls[0]?.[0] || "";
    expect(sql).toContain("task_session_metadata");
    expect(sql).toContain("archived_at IS NOT NULL");
    expect(sql).toContain("COALESCE(NULLIF(tasks.session_id, ''), tasks.id)");
    expect(all).toHaveBeenCalledWith(25, 0);
  });

  it("filters sidebar summaries by workspace and excludes archived sessions", () => {
    const { repository, prepare, all } = createRepository();

    repository.findSidebarSummaries(25, 0, {
      workspaceId: "workspace-1",
      includeArchivedSessions: false,
    });

    const sql = prepare.mock.calls[0]?.[0] || "";
    expect(sql).toContain("workspace_id = ?");
    expect(sql).toContain("task_session_metadata");
    expect(sql).toContain("archived_at IS NOT NULL");
    expect(all).toHaveBeenCalledWith("workspace-1", 25, 0);
  });

  it("can query bot conversations by workspace and assigned role", () => {
    const { repository, prepare, all } = createRepository();

    repository.findAll(10, 0, {
      botConversation: { workspaceId: "workspace-1", agentRoleId: "agent-1" },
      includeArchivedSessions: false,
    });

    const sql = prepare.mock.calls[0]?.[0] || "";
    expect(sql).toContain("assigned_agent_role_id = ?");
    expect(sql).toContain("json_extract(agent_config, '$.botConversation') = 1");
    expect(sql).toContain("task_session_metadata");
    expect(all).toHaveBeenCalledWith("workspace-1", "agent-1", 10, 0);
  });

  it("touches a task updated timestamp", () => {
    const beforeRow = {
      id: "task-1",
      title: "Task",
      prompt: "Task",
      status: "pending",
      workspace_id: "workspace-1",
      created_at: 1,
      updated_at: 1,
      is_pinned: 0,
    };
    const afterRow = { ...beforeRow, updated_at: 1234 };
    const get = vi.fn().mockReturnValueOnce(beforeRow).mockReturnValueOnce(afterRow);
    const run = vi.fn(() => ({ changes: 1 }));
    const prepare = vi.fn((sql: string) => {
      if (sql.includes("SELECT * FROM tasks WHERE id = ?")) return { get };
      return { run };
    });
    const repository = new TaskStore({ prepare } as unknown as ConstructorParameters<
      typeof TaskStore
    >[0]);

    const touched = repository.touch("task-1", 1234);

    expect(run).toHaveBeenCalledWith(1234, "task-1");
    expect(touched?.updatedAt).toBe(1234);
  });

  it("maps agent and board fields when updating tasks", () => {
    const row = {
      id: "task-1",
      title: "Task",
      prompt: "Task",
      status: "pending",
      workspace_id: "workspace-1",
      created_at: 1,
      updated_at: 1,
      is_pinned: 0,
    };
    const get = vi.fn(() => row);
    const run = vi.fn(() => ({ changes: 1 }));
    const prepare = vi.fn((sql: string) => {
      if (sql.includes("SELECT * FROM tasks WHERE id = ?")) return { get };
      return { run };
    });
    const repository = new TaskStore({ prepare } as unknown as ConstructorParameters<
      typeof TaskStore
    >[0]);

    repository.update("task-1", {
      assignedAgentRoleId: "agent-1",
      workerRole: "reviewer",
      boardColumn: "doing",
      priority: 7,
      dueDate: 123,
      estimatedMinutes: 45,
      actualMinutes: 30,
      awaitingUserInputReasonCode: "skill_parameters",
    });

    const updateSql = prepare.mock.calls.find(([sql]) => sql.startsWith("UPDATE tasks SET"))?.[0];
    expect(updateSql).toContain("assigned_agent_role_id = ?");
    expect(updateSql).toContain("worker_role = ?");
    expect(updateSql).toContain("board_column = ?");
    expect(updateSql).toContain("priority = ?");
    expect(updateSql).toContain("due_date = ?");
    expect(updateSql).toContain("estimated_minutes = ?");
    expect(updateSql).toContain("actual_minutes = ?");
    expect(updateSql).toContain("awaiting_user_input_reason_code = ?");
    expect(run).toHaveBeenCalledWith(
      "agent-1",
      "reviewer",
      "doing",
      7,
      123,
      45,
      30,
      "skill_parameters",
      expect.any(Number),
      "task-1",
    );
  });
});

function createRepository() {
  const all = vi.fn(() => [
    {
      id: "task-1",
      title: "Task",
      prompt: "Task",
      status: "pending",
      workspace_id: "workspace-1",
      created_at: 1,
      updated_at: 1,
      is_pinned: 0,
    },
  ]);
  const prepare = vi.fn(() => ({ all }));
  const repository = new TaskStore({ prepare } as unknown as ConstructorParameters<
    typeof TaskStore
  >[0]);

  return { repository, prepare, all };
}
