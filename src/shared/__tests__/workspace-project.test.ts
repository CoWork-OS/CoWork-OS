import { describe, expect, it } from "vitest";
import type { Task } from "../types";
import {
  buildProjectTaskPrompt,
  deriveWorkspaceProjectOverview,
  isValidProjectDueAt,
  normalizeProjectPlanTasks,
  PROJECT_MAX_TASKS,
  type WorkspaceProjectOverviewRecords,
  type WorkspaceProjectPlan,
  type WorkspaceProjectPlanTask,
} from "../workspace-project";

const planTask = (
  key: string,
  dependsOn: string[] = [],
  overrides: Partial<WorkspaceProjectPlanTask> = {},
): WorkspaceProjectPlanTask => ({
  key,
  title: `Task ${key}`,
  instructions: `Do ${key}.`,
  output: `${key}.md`,
  delivery: { version: 1, kind: "file", path: `${key}.md` } as const,
  check: `${key}.md exists`,
  dependsOn,
  ...overrides,
});

describe("normalizeProjectPlanTasks", () => {
  it("trims fields and drops repeated dependencies", () => {
    const [first, second] = normalizeProjectPlanTasks([
      planTask("brief", [], { title: "  Launch brief  " }),
      planTask("announce", ["brief", " brief "]),
    ]);
    expect(first.title).toBe("Launch brief");
    expect(second.dependsOn).toEqual(["brief"]);
  });

  it.each([
    [[], "Add at least one task."],
    [[planTask("a"), planTask("a")], 'Two tasks use the key "a".'],
    [[planTask("a", ["a"])], '"Task a" cannot depend on itself.'],
    [[planTask("a", ["missing"])], '"Task a" depends on an unknown task "missing".'],
    [
      [planTask("a", ["c"]), planTask("b", ["a"]), planTask("c", ["b"])],
      "The task dependencies form a loop. Remove one dependency.",
    ],
    [
      [planTask("Bad Key")],
      "Task 1 needs a key of lowercase letters, digits and dashes (at most 40).",
    ],
    [[planTask("a", [], { check: "  " })], "Task 1 check is required."],
  ])("refuses an invalid plan (%#)", (tasks, message) => {
    expect(() => normalizeProjectPlanTasks(tasks)).toThrow(message);
  });

  it("requires a typed output on older plans without inferring one from prose", () => {
    expect(() =>
      normalizeProjectPlanTasks([planTask("brief", [], { delivery: undefined })]),
    ).toThrow("choose an output type");
    expect(() =>
      normalizeProjectPlanTasks([
        { ...planTask("brief"), delivery: { version: 2, kind: "file", path: "brief.md" } },
      ]),
    ).toThrow("choose an output type");
  });

  it.each([
    "../brief.md",
    "/tmp/brief.md",
    "C:\\reports\\brief.md",
    "docs//brief.md",
    "docs/./brief.md",
  ])("rejects ambiguous project paths %s", (path) => {
    expect(() =>
      normalizeProjectPlanTasks([
        planTask("brief", [], {
          delivery: { version: 1, kind: "file", path },
        }),
      ]),
    ).toThrow("exact output path");
  });

  it("rejects a shared output path and malformed receipt sources", () => {
    expect(() =>
      normalizeProjectPlanTasks([
        planTask("brief", [], { delivery: { version: 1, kind: "file", path: "RéSUMÉ.md" } }),
        planTask("qa", [], {
          delivery: { version: 1, kind: "file", path: "résumé.md".normalize("NFD") },
        }),
      ]),
    ).toThrow("different output path");
    expect(() =>
      normalizeProjectPlanTasks([
        planTask("brief"),
        planTask("qa", [], {
          delivery: { version: 1, kind: "file", path: "brief.md" },
        }),
      ]),
    ).toThrow("different output path");
    expect(() =>
      normalizeProjectPlanTasks([
        planTask("brief", [], {
          delivery: { version: 1, kind: "external_receipt", source: "posted successfully" },
        }),
      ]),
    ).toThrow("receipt source");
  });

  it("caps the number of tasks", () => {
    const tasks = Array.from({ length: PROJECT_MAX_TASKS + 1 }, (_, i) => planTask(`t${i}`));
    expect(() => normalizeProjectPlanTasks(tasks)).toThrow(
      `A project plan can have at most ${PROJECT_MAX_TASKS} tasks.`,
    );
  });
});

describe("buildProjectTaskPrompt", () => {
  it("carries the goal, constraints and typed output separately from human guidance", () => {
    const prompt = buildProjectTaskPrompt(
      { name: "Launch packet", goal: "Ship Friday", constraints: "Plain English" },
      planTask("brief"),
    );
    expect(prompt).toContain('one task of the project "Launch packet"');
    expect(prompt).toContain("Ship Friday");
    expect(prompt).toContain("Plain English");
    expect(prompt).toContain("Deliver:\nbrief.md");
    expect(prompt).toContain("Required output: File at brief.md");
    expect(prompt).not.toContain("brief.md exists");
    expect(prompt).toContain("Do not publish, send or post anything outside the workspace.");
  });
});

describe("deriveWorkspaceProjectOverview", () => {
  const plan: WorkspaceProjectPlan = {
    id: "plan-1",
    projectId: "project-1",
    revision: 1,
    name: "Launch packet",
    goal: "Ship Friday",
    tasks: [planTask("brief"), planTask("qa"), planTask("announce", ["brief"])],
    createdAt: 1,
  };
  const base: WorkspaceProjectOverviewRecords = {
    project: {
      id: "project-1",
      workspaceId: "ws-1",
      name: "Launch packet",
      goal: "Ship Friday",
      status: "active",
      createdAt: 1,
      updatedAt: 1,
    },
    plan,
    nodes: [],
    tasks: [],
    approvals: [],
    inputRequests: [],
  };
  const task = (id: string, status: Task["status"], extra: Partial<Task> = {}) =>
    ({
      id,
      title: id,
      prompt: "",
      workspaceId: "ws-1",
      status,
      agentConfig: {
        workspaceProjectTask: {
          projectId: plan.projectId,
          runId: "run-1",
          key: id.replace(/^t-/, ""),
        },
      },
      ...(status === "completed" ? { terminalStatus: "ok" } : {}),
      createdAt: 1,
      updatedAt: 1,
      ...extra,
    }) as Task;
  const run = {
    id: "run-1",
    projectId: "project-1",
    planId: "plan-1",
    planRevision: 1,
    rootTaskId: "run-1",
    createdAt: 2,
  };

  const evidence = (key: string) => ({
    version: 1,
    kind: "file",
    taskKey: key,
    runId: run.id,
    taskId: `t-${key}`,
    taskRunId: `t-${key}`,
    path: `${key}.md`,
    sha256: "a".repeat(64),
    artifactId: `artifact-${key}`,
  });

  it("is planning before any run, with every task not started", () => {
    const overview = deriveWorkspaceProjectOverview(base);
    expect(overview.phase).toBe("planning");
    expect(overview.tasks.map((entry) => entry.state)).toEqual(["waiting", "waiting", "waiting"]);
  });

  it("puts a pending decision first and counts working and waiting tasks", () => {
    const overview = deriveWorkspaceProjectOverview({
      ...base,
      run,
      runPlan: plan,
      graphRun: { id: "run-1", status: "running" },
      nodes: [
        { id: "run-1:brief", key: "brief", status: "running", taskId: "t-brief" },
        { id: "run-1:qa", key: "qa", status: "running", taskId: "t-qa" },
        { id: "run-1:announce", key: "announce", status: "pending" },
      ],
      tasks: [task("t-brief", "executing"), task("t-qa", "paused")],
      inputRequests: [
        {
          id: "input-1",
          taskId: "t-qa",
          questions: [
            { header: "Scope", id: "scope", question: "Include beta users?", options: [] },
          ],
          status: "pending",
          requestedAt: 5,
        },
      ],
    });
    expect(overview.phase).toBe("needs_you");
    expect(overview.runStatus).toBe("running");
    expect(overview.counts).toEqual({
      working: 1,
      needsYou: 1,
      queued: 1,
      done: 0,
      failed: 0,
      blocked: 0,
    });
    expect(overview.decisions).toEqual([
      {
        kind: "input_request",
        id: "input-1",
        taskId: "t-qa",
        taskKey: "qa",
        summary: "Include beta users?",
        requestedAt: 5,
      },
    ]);
    expect(overview.tasks.find((entry) => entry.key === "announce")?.label).toBe(
      "Waiting on earlier tasks",
    );
  });

  it("lists an approval asked as a card once, as the card the person answers", () => {
    const overview = deriveWorkspaceProjectOverview({
      ...base,
      run,
      runPlan: plan,
      graphRun: { id: "run-1", status: "running" },
      nodes: [
        { id: "run-1:brief", key: "brief", status: "running", taskId: "t-brief" },
        { id: "run-1:qa", key: "qa", status: "running", taskId: "t-qa" },
      ],
      tasks: [task("t-brief", "blocked"), task("t-qa", "blocked")],
      approvals: [
        {
          id: "approval-card",
          taskId: "t-brief",
          type: "run_command",
          description: "Run printf",
          details: {},
          status: "pending",
          requestedAt: 4,
        },
        {
          id: "approval-row",
          taskId: "t-qa",
          type: "run_command",
          description: "Run ls",
          details: {},
          status: "pending",
          requestedAt: 6,
        },
      ],
      inputRequests: [
        {
          id: "card-1",
          taskId: "t-brief",
          questions: [
            {
              header: "Approval",
              id: "approval_decision",
              question: "Run printf?",
              options: [],
            },
          ],
          status: "pending",
          requestedAt: 5,
        },
      ],
    });
    expect(overview.decisions.map((entry) => [entry.kind, entry.id])).toEqual([
      ["input_request", "card-1"],
      ["approval", "approval-row"],
    ]);
    expect(overview.counts.needsYou).toBe(2);
  });

  it.each(["approved", "denied", "resolved", "stopped", "finished", "foreign"])(
    "omits a stale %s approval after reload",
    (reason) => {
      const overview = deriveWorkspaceProjectOverview({
        ...base,
        run,
        runPlan: plan,
        graphRun: { id: run.id, status: reason === "stopped" ? "cancelled" : "running" },
        nodes: [{ id: "run-1:brief", key: "brief", taskId: "t-brief", status: "running" }],
        tasks: [
          task(
            "t-brief",
            reason === "finished" ? "completed" : "blocked",
            reason === "foreign" ? { workspaceId: "different" } : {},
          ),
        ],
        approvals: [
          {
            id: "decision",
            taskId: "t-brief",
            type: "run_command",
            description: "Run check",
            details: {},
            status: reason === "approved" || reason === "denied" ? reason : "pending",
            requestedAt: 4,
            ...(reason === "resolved" ? { resolvedAt: 6 } : {}),
          },
        ],
      });
      expect(overview.decisions).toEqual([]);
    },
  );

  it("keeps a finished task's files and blocks only the failed task's dependents", () => {
    const overview = deriveWorkspaceProjectOverview({
      ...base,
      run,
      runPlan: plan,
      graphRun: { id: "run-1", status: "failed" },
      nodes: [
        {
          id: "run-1:brief",
          key: "brief",
          status: "failed",
          taskId: "t-brief",
          error: "Model unavailable",
        },
        {
          id: "run-1:qa",
          key: "qa",
          status: "completed",
          taskId: "t-qa",
          metadata: {
            projectEvidence: evidence("qa"),
            deliverables: [{ path: "qa.md", sha256: "abc" }, { path: "" }],
          },
        },
        { id: "run-1:announce", key: "announce", status: "blocked" },
      ],
      tasks: [task("t-brief", "failed"), task("t-qa", "completed")],
    });
    expect(overview.phase).toBe("blocked");
    expect(overview.tasks.map((entry) => [entry.key, entry.state, entry.error])).toEqual([
      ["brief", "failed", "Model unavailable"],
      ["qa", "done", undefined],
      ["announce", "blocked", undefined],
    ]);
    expect(overview.deliverables).toEqual([
      {
        taskKey: "qa",
        taskId: "t-qa",
        path: "qa.md",
        sha256: "a".repeat(64),
        artifactId: "artifact-qa",
        runId: "run-1",
      },
    ]);
  });

  it("keeps files from earlier runs that no newer run listed", () => {
    const overview = deriveWorkspaceProjectOverview({
      ...base,
      run,
      runPlan: plan,
      graphRun: { id: "run-1", status: "cancelled" },
      nodes: [
        {
          id: "run-1:qa",
          key: "qa",
          status: "completed",
          taskId: "t-qa",
          metadata: { deliverables: [{ path: "qa.md", sha256: "new" }] },
        },
      ],
      tasks: [task("t-qa", "completed")],
      earlierNodes: [
        {
          key: "qa",
          title: "Check the copy",
          taskId: "t-old-qa",
          metadata: {
            deliverables: [
              { path: "qa.md", sha256: "old" },
              { path: "notes.md", sha256: "n1" },
            ],
          },
        },
        {
          key: "brief",
          title: "  ",
          taskId: "t-older-brief",
          metadata: {
            deliverables: [
              { path: "notes.md", sha256: "n0" },
              { path: "brief.md", sha256: "b0" },
            ],
          },
        },
      ],
    });
    expect(overview.deliverables).toEqual([
      { taskKey: "qa", taskId: "t-qa", path: "qa.md", sha256: "new" },
      {
        taskKey: "qa",
        taskId: "t-old-qa",
        path: "notes.md",
        sha256: "n1",
        earlierRun: { taskTitle: "Check the copy" },
      },
      {
        taskKey: "brief",
        taskId: "t-older-brief",
        path: "brief.md",
        sha256: "b0",
        earlierRun: { taskTitle: "brief" },
      },
    ]);
  });

  it("is ready for review only when every task finished", () => {
    const overview = deriveWorkspaceProjectOverview({
      ...base,
      run,
      runPlan: plan,
      graphRun: { id: "run-1", status: "completed" },
      nodes: plan.tasks.map((entry) => ({
        id: `run-1:${entry.key}`,
        key: entry.key,
        status: "completed" as const,
        taskId: `t-${entry.key}`,
        metadata: { projectEvidence: evidence(entry.key) },
      })),
      tasks: plan.tasks.map((entry) => task(`t-${entry.key}`, "completed")),
    });
    expect(overview.phase).toBe("ready_for_review");
    expect(overview.counts.done).toBe(3);
  });

  it("keeps an ambiguous or partly complete project out of review", () => {
    for (const terminalStatus of [undefined, "partial_success", "needs_user_action"] as const) {
      const overview = deriveWorkspaceProjectOverview({
        ...base,
        run,
        runPlan: plan,
        graphRun: { id: run.id, status: "completed" },
        nodes: plan.tasks.map(({ key }) => ({
          id: `run-1:${key}`,
          key,
          status: "completed",
          taskId: `t-${key}`,
          metadata: { projectEvidence: evidence(key) },
        })),
        tasks: plan.tasks.map(({ key }) => task(`t-${key}`, "completed", { terminalStatus })),
      });
      expect(overview.phase).toBe("blocked");
      expect(overview.counts.done).toBe(0);
    }
  });

  it("shows the run's own plan revision after the plan was edited", () => {
    const edited: WorkspaceProjectPlan = {
      ...plan,
      id: "plan-2",
      revision: 2,
      tasks: [planTask("only")],
    };
    const overview = deriveWorkspaceProjectOverview({
      ...base,
      plan: edited,
      run,
      runPlan: plan,
      graphRun: { id: "run-1", status: "cancelled" },
      nodes: [{ id: "run-1:brief", key: "brief", status: "cancelled", taskId: "t-brief" }],
    });
    expect(overview.plan?.revision).toBe(2);
    expect(overview.tasks.map((entry) => entry.key)).toEqual(["brief", "qa", "announce"]);
    expect(overview.phase).toBe("stopped");
  });

  it("is stopped when the run's graph is gone, not working forever", () => {
    const overview = deriveWorkspaceProjectOverview({ ...base, run, runPlan: plan });
    expect(overview.phase).toBe("stopped");
    expect(overview.runStatus).toBeUndefined();
  });

  it("tells an unknown outcome apart from waiting on a failed task", () => {
    const overview = deriveWorkspaceProjectOverview({
      ...base,
      run,
      runPlan: plan,
      graphRun: { id: "run-1", status: "failed" },
      nodes: [
        {
          id: "run-1:brief",
          key: "brief",
          status: "blocked",
          metadata: { dispatchOutcome: "unknown" },
        },
        { id: "run-1:qa", key: "qa", status: "completed", taskId: "t-qa" },
        { id: "run-1:announce", key: "announce", status: "blocked" },
      ],
    });
    expect(overview.tasks.map((entry) => entry.label)).toEqual([
      "Outcome unknown",
      "Output needs review",
      "Waiting on a failed task",
    ]);
    expect(overview.phase).toBe("blocked");
  });
});

describe("isValidProjectDueAt", () => {
  it("accepts only times a date can hold", () => {
    expect(isValidProjectDueAt(Date.UTC(2026, 11, 11))).toBe(true);
    expect(isValidProjectDueAt(8.7e15)).toBe(false);
    expect(isValidProjectDueAt(0)).toBe(false);
    expect(isValidProjectDueAt(1.5)).toBe(false);
    expect(isValidProjectDueAt("2026-12-11")).toBe(false);
  });

  it("never lets a due date break the task prompt", () => {
    const prompt = buildProjectTaskPrompt(
      { name: "Launch", goal: "Ship", dueAt: 8.7e15 },
      planTask("brief"),
    );
    expect(prompt).not.toContain("Planning context");
  });
});
