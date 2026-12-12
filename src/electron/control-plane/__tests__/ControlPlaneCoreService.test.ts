import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const nativeSqliteAvailable = await import("better-sqlite3")
  .then((module) => {
    try {
      const Database = module.default;
      const probe = new Database(":memory:");
      probe.close();
      return true;
    } catch {
      return false;
    }
  })
  .catch(() => false);

const describeWithSqlite = nativeSqliteAvailable ? describe : describe.skip;

describeWithSqlite("ControlPlaneCoreService", () => {
  let tmpDir: string;
  let previousUserDataDir: string | undefined;
  let manager: import("../../database/schema").DatabaseManager;
  let service: import("../ControlPlaneCoreService").ControlPlaneCoreService;
  let agentRoleRepo: import("../../agents/AgentRoleRepository").AgentRoleStore;
  let taskRepo: import("../../database/repositories").TaskStore;
  let db: ReturnType<import("../../database/schema").DatabaseManager["getDatabase"]>;

  const insertWorkspace = (name = "main") => {
    const workspace = {
      id: randomUUID(),
      name,
      path: path.join(tmpDir, name),
      createdAt: Date.now(),
      permissions: JSON.stringify({
        read: true,
        write: true,
        delete: true,
        network: true,
        shell: true,
      }),
    };
    fs.mkdirSync(workspace.path, { recursive: true });
    db.prepare(
      `
        INSERT INTO workspaces (id, name, path, created_at, permissions)
        VALUES (?, ?, ?, ?, ?)
      `,
    ).run(workspace.id, workspace.name, workspace.path, workspace.createdAt, workspace.permissions);
    return workspace;
  };

  const insertUsageEvent = (
    taskId: string,
    payload: { delta: { cost: number; inputTokens: number; outputTokens: number } },
  ) => {
    const timestamp = Date.now();
    db.prepare(
      `
        INSERT INTO task_events (id, task_id, timestamp, type, payload, schema_version)
        VALUES (?, ?, ?, 'llm_usage', ?, 2)
      `,
    ).run(randomUUID(), taskId, timestamp, JSON.stringify(payload));
  };

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-control-plane-"));
    previousUserDataDir = process.env.COWORK_USER_DATA_DIR;
    process.env.COWORK_USER_DATA_DIR = tmpDir;

    const [
      { DatabaseManager },
      { ControlPlaneCoreService },
      { AgentRoleStore: AgentRoleRepository },
      { TaskStore: TaskRepository },
    ] = await Promise.all([
      import("../../database/schema"),
      import("../ControlPlaneCoreService"),
      import("../../agents/AgentRoleRepository"),
      import("../../database/repositories"),
    ]);

    manager = new DatabaseManager();
    db = manager.getDatabase();
    service = new ControlPlaneCoreService(db);
    agentRoleRepo = new AgentRoleRepository(db);
    taskRepo = new TaskRepository(db);
  });

  afterEach(() => {
    manager?.close();
    if (previousUserDataDir === undefined) {
      delete process.env.COWORK_USER_DATA_DIR;
    } else {
      process.env.COWORK_USER_DATA_DIR = previousUserDataDir;
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("seeds a default company and round-trips export/import with collision-safe renaming", async () => {
    const workspace = insertWorkspace();
    const company = await service.getDefaultCompany();

    expect(company.name).toBe("Local Company");
    expect(company.slug).toBe("local");
    expect(company.isDefault).toBe(true);

    const goal = await service.createGoal({
      companyId: company.id,
      title: "Ship the control plane",
      description: "Expose the company/project/issue graph to operators.",
    });
    const project = await service.createProject({
      companyId: company.id,
      goalId: goal.id,
      name: "Mission Control",
      description: "Desktop and remote control plane surfaces.",
      monthlyBudgetCost: 75,
    });
    await service.linkProjectWorkspace({
      projectId: project.id,
      workspaceId: workspace.id,
      isPrimary: true,
    });
    const issue = await service.createIssue({
      companyId: company.id,
      goalId: goal.id,
      projectId: project.id,
      workspaceId: workspace.id,
      title: "Move Mission Control to issues",
      description: "Board state should reflect issue status, not raw task status.",
      priority: 2,
    });
    await service.createIssueComment({
      issueId: issue.id,
      authorType: "user",
      body: "Do not backfill historical tasks.",
    });

    const exported = await service.exportCompanyTemplate(company.id);
    const imported = await service.importCompanyTemplate(exported);

    expect(exported.goals).toHaveLength(1);
    expect(exported.projects).toHaveLength(1);
    expect(exported.issues).toHaveLength(1);
    expect(exported.projectWorkspaceLinks).toHaveLength(2);
    expect(exported.projectWorkspaceLinks.filter((link) => link.isPrimary)).toHaveLength(1);
    expect(exported.issueComments).toHaveLength(1);

    expect(imported.company.id).not.toBe(company.id);
    expect(imported.company.name).toBe("Local Company (2)");
    expect(imported.company.slug).toBe("local-2");
    expect(imported.goalCount).toBe(1);
    expect(imported.projectCount).toBe(1);
    expect(imported.issueCount).toBe(1);

    const importedProjects = await service.listProjects({
      companyId: imported.company.id,
      includeArchived: true,
    });
    const importedIssues = await service.listIssues({ companyId: imported.company.id, limit: 20 });

    expect(importedProjects).toHaveLength(1);
    expect(importedProjects[0].name).toBe(project.name);
    expect(importedIssues).toHaveLength(1);
    expect(importedIssues[0].title).toBe(issue.title);
  });

  it("provisions a default workspace for companies and auto-links projects to it", async () => {
    const company = await service.createCompany({
      name: "Workspace Co",
      slug: "workspace-co",
    });

    expect(company.defaultWorkspaceId).toBeTruthy();

    const reloaded = await service.getCompany(company.id);
    expect(reloaded?.defaultWorkspaceId).toBe(company.defaultWorkspaceId);

    const workspace = reloaded?.defaultWorkspaceId
      ? (db
          .prepare("SELECT * FROM workspaces WHERE id = ?")
          .get(reloaded.defaultWorkspaceId) as Any)
      : null;
    expect(workspace?.path).toContain(path.join("company-workspaces", "workspace-co"));
    expect(fs.existsSync(path.join(workspace.path, ".cowork"))).toBe(true);
    expect(fs.existsSync(path.join(workspace.path, "projects"))).toBe(true);

    const project = await service.createProject({
      companyId: company.id,
      name: "Default Workspace Project",
    });

    const links = await service.listProjectWorkspaces(project.id);
    expect(links).toHaveLength(1);
    expect(links[0]?.workspaceId).toBe(company.defaultWorkspaceId);
    expect(links[0]?.isPrimary).toBe(true);
  });

  it("does not recreate a deleted company workspace when provisioning after restart", async () => {
    const workspace = insertWorkspace("deleted-desktop-project");
    const company = await service.createCompany({ name: "Deleted Folder Co" });
    await service.updateCompany(company.id, { defaultWorkspaceId: workspace.id });
    fs.rmSync(workspace.path, { recursive: true });

    const { default: Database } = await import("better-sqlite3");
    const { ControlPlaneStore } = await import("../control-plane-sql");
    const restartedDb = new Database(manager.getDatabasePath());
    try {
      const restarted = new ControlPlaneStore(restartedDb, { provision: true });
      expect(fs.existsSync(workspace.path)).toBe(false);
      expect(restarted.getCompany(company.id)?.defaultWorkspaceId).toBe(workspace.id);
    } finally {
      restartedDb.close();
    }
  });

  it("creates companies directly with collision-safe names and a single default", async () => {
    const seededCompany = await service.getDefaultCompany();

    const created = await service.createCompany({
      name: seededCompany.name,
      slug: seededCompany.slug,
      isDefault: true,
      monthlyBudgetCost: 250,
    });

    expect(created.name).toBe("Local Company (2)");
    expect(created.slug).toBe("local-2");
    expect(created.isDefault).toBe(true);
    expect(created.monthlyBudgetCost).toBe(250);

    const refreshedSeeded = await service.getCompany(seededCompany.id);
    expect(refreshedSeeded?.isDefault).toBe(false);
    expect((await service.getDefaultCompany()).id).toBe(created.id);
  });

  it("normalizes canonical prompt fields when task callers omit rawPrompt and userPrompt", () => {
    const workspace = insertWorkspace();

    const task = taskRepo.create({
      title: "Canonical prompt test",
      prompt: "Keep this as the canonical request.",
      status: "pending",
      workspaceId: workspace.id,
      source: "manual",
    });
    const reloaded = taskRepo.findById(task.id);

    expect(task.rawPrompt).toBe("Keep this as the canonical request.");
    expect(task.userPrompt).toBe("Keep this as the canonical request.");
    expect(reloaded?.rawPrompt).toBe("Keep this as the canonical request.");
    expect(reloaded?.userPrompt).toBe("Keep this as the canonical request.");
  });

  it("enforces single active issue checkout and syncs task lifecycle into runs", async () => {
    const workspace = insertWorkspace();
    const company = await service.getDefaultCompany();
    const issue = await service.createIssue({
      companyId: company.id,
      workspaceId: workspace.id,
      title: "Claim one operator issue",
      description: "Only one active run should exist for the issue.",
    });

    const checkout = await service.checkoutIssue({
      issueId: issue.id,
      workspaceId: workspace.id,
    });

    expect(checkout.issue.status).toBe("in_progress");
    expect(checkout.run.status).toBe("queued");
    await expect(
      service.checkoutIssue({
        issueId: issue.id,
        workspaceId: workspace.id,
      }),
    ).rejects.toThrow(/already checked out/i);

    const task = taskRepo.create({
      title: "Execute issue",
      prompt: "Complete the control-plane implementation.",
      status: "planning",
      workspaceId: workspace.id,
      source: "manual",
    });

    const attached = await service.attachTaskToRun(checkout.run.id, task.id);
    const hydratedTask = taskRepo.findById(task.id);
    expect(attached.task.issueId).toBe(issue.id);
    expect(attached.task.heartbeatRunId).toBe(checkout.run.id);
    expect(hydratedTask?.issueId).toBe(issue.id);
    expect(hydratedTask?.heartbeatRunId).toBe(checkout.run.id);
    expect(attached.run.status).toBe("running");

    taskRepo.update(task.id, {
      status: "completed",
      terminalStatus: "ok",
      resultSummary: "Completed successfully",
    });
    await service.syncTaskLifecycle(task.id, {
      status: "completed",
      resultSummary: "Completed successfully",
    });

    const completedIssue = await service.getIssue(issue.id);
    const completedRun = await service.getRun(checkout.run.id);
    const runEvents = await service.getRunEvents(checkout.run.id);

    expect(completedIssue?.status).toBe("done");
    expect(completedIssue?.activeRunId).toBeUndefined();
    expect(completedRun?.status).toBe("completed");
    expect(completedRun?.summary).toBe("Completed successfully");
    expect(runEvents.some((event) => event.type === "run.task_attached")).toBe(true);
    expect(runEvents.some((event) => event.type === "task.completed")).toBe(true);
  });

  it.each([
    { terminalStatus: "ok", outcomeReason: "tool_outcome_unknown", expected: "review" },
    { terminalStatus: "ok", outcomeReason: "ledger_unavailable", expected: "review" },
    { terminalStatus: "ok", providerStop: "max_tokens", expected: "review" },
    { terminalStatus: "ok", providerStop: "refusal", expected: "blocked" },
    { terminalStatus: "needs_user_action", expected: "review" },
    { terminalStatus: "partial_success", expected: "review" },
    { terminalStatus: undefined, expected: "review" },
    { terminalStatus: "ok", verificationVerdict: "FAIL", expected: "blocked" },
  ] as const)("keeps incomplete issue results out of done ($terminalStatus)", async (row) => {
    const workspace = insertWorkspace();
    const company = await service.getDefaultCompany();
    const issue = await service.createIssue({
      companyId: company.id,
      workspaceId: workspace.id,
      title: "Review delivery",
    });
    const checkout = await service.checkoutIssue({ issueId: issue.id, workspaceId: workspace.id });
    const task = taskRepo.create({
      title: "Work",
      prompt: "Check changes",
      status: "planning",
      workspaceId: workspace.id,
    });
    await service.attachTaskToRun(checkout.run.id, task.id);
    taskRepo.update(task.id, { status: "blocked", terminalStatus: "awaiting_verification" });
    await service.syncTaskLifecycle(task.id);
    expect((await service.getRun(checkout.run.id))?.status).toBe("running");
    const { expected, ...result } = row;
    taskRepo.update(task.id, { status: "completed", ...result });
    await service.syncTaskLifecycle(task.id);
    expect((await service.getIssue(issue.id))?.status).toBe(expected);
    expect((await service.getRun(checkout.run.id))?.status).toBe("failed");
    expect((await service.getRunEvents(checkout.run.id)).at(-1)?.type).toBe("task.failed");
  });

  it("rolls up project and agent cost usage and auto-pauses agents over budget", async () => {
    const workspace = insertWorkspace();
    const company = await service.getDefaultCompany();
    const agent = agentRoleRepo.create({
      name: "ops",
      displayName: "Ops",
      description: "Operator agent",
      capabilities: ["ops"],
      heartbeatEnabled: true,
      monthlyBudgetCost: 0.1,
    });
    const project = await service.createProject({
      companyId: company.id,
      name: "Budget Guardrails",
      description: "Cost-based auto-pause coverage.",
    });
    const issue = await service.createIssue({
      companyId: company.id,
      projectId: project.id,
      workspaceId: workspace.id,
      assigneeAgentRoleId: agent.id,
      title: "Pause heartbeat agent after budget breach",
    });
    const checkout = await service.checkoutIssue({
      issueId: issue.id,
      agentRoleId: agent.id,
      workspaceId: workspace.id,
    });
    const task = taskRepo.create({
      title: "Track spend",
      prompt: "Measure the current run cost.",
      status: "executing",
      workspaceId: workspace.id,
      source: "manual",
      assignedAgentRoleId: agent.id,
    });

    await service.attachTaskToRun(checkout.run.id, task.id);
    insertUsageEvent(task.id, {
      delta: {
        cost: 0.25,
        inputTokens: 120,
        outputTokens: 80,
      },
    });

    const projectCost = await service.summarizeCostsByProject(project.id);
    const agentCost = await service.summarizeCostsByAgent(agent.id);
    const paused = await service.enforceAgentBudgets([agent.id]);
    const updatedAgent = agentRoleRepo.findById(agent.id);

    expect(projectCost.totalCost).toBeCloseTo(0.25, 5);
    expect(projectCost.totalTokens).toBe(200);
    expect(projectCost.taskCount).toBe(1);

    expect(agentCost.totalCost).toBeCloseTo(0.25, 5);
    expect(agentCost.totalTokens).toBe(200);
    expect(agentCost.taskCount).toBe(1);

    expect(paused).toHaveLength(1);
    expect(updatedAgent?.heartbeatEnabled).toBe(false);
    expect(updatedAgent?.autoPausedAt).toBeTypeOf("number");
  });
});
